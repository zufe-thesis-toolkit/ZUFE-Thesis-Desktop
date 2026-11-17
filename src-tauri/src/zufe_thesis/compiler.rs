//! All previews and exports use the same pinned, patched native compiler.
//! Requests are immutable snapshots; late preview generations are discarded.
use super::project;
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, OnceLock,
    },
    thread,
    time::{Duration, Instant},
};

static FONT_DIRECTORY: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
static FONT_GENERATION: AtomicU64 = AtomicU64::new(0);
type SystemFontDirectories = HashMap<PathBuf, (u64, Vec<PathBuf>)>;
static SYSTEM_FONT_DIRECTORIES: OnceLock<Mutex<SystemFontDirectories>> = OnceLock::new();
pub fn font_generation() -> u64 {
    FONT_GENERATION.load(Ordering::Acquire)
}
pub fn set_font_directory(path: Option<PathBuf>) -> Result<(), String> {
    let mut directory = FONT_DIRECTORY
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|e| e.to_string())?;
    *directory = path;
    // Publish the generation before a reader can acquire the new directory.
    FONT_GENERATION.fetch_add(1, Ordering::Release);
    Ok(())
}
pub fn font_directory() -> Option<PathBuf> {
    FONT_DIRECTORY
        .get_or_init(|| Mutex::new(None))
        .lock()
        .ok()
        .and_then(|v| v.clone())
}

#[derive(Default)]
pub struct CompilerState {
    pub latest: Mutex<HashMap<String, u64>>,
    pub workers: Mutex<HashMap<String, super::worker::CompilerWorker>>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Compilation {
    pub revision: u64,
    pub pages: Vec<String>,
    pub diagnostics: Vec<String>,
    pub mappings: Vec<Value>,
    pub references: Vec<Value>,
    pub citations: Vec<Value>,
    pub compiler_version: String,
    pub compatibility: bool,
    pub layout: Value,
}

/// The browser keeps the last complete frame. Null pages refer only to the
/// explicitly acknowledged base revision, never to an implicit worker cache.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompilationUpdate {
    pub revision: u64,
    pub base_revision: Option<u64>,
    pub pages: Vec<Option<String>>,
    pub diagnostics: Vec<String>,
    pub mappings: Vec<Value>,
    pub references: Vec<Value>,
    pub citations: Vec<Value>,
    pub compiler_version: String,
    pub compatibility: bool,
    pub layout: Value,
}
impl CompilationUpdate {
    pub fn from_compilation(result: Compilation, base: Option<(u64, &[String])>) -> Self {
        let pages = result
            .pages
            .into_iter()
            .enumerate()
            .map(|(index, page)| {
                if base.is_some_and(|(_, pages)| pages.get(index) == Some(&page)) {
                    None
                } else {
                    Some(page)
                }
            })
            .collect();
        Self {
            revision: result.revision,
            base_revision: base.map(|(revision, _)| revision),
            pages,
            diagnostics: result.diagnostics,
            mappings: result.mappings,
            references: result.references,
            citations: result.citations,
            compiler_version: result.compiler_version,
            compatibility: result.compatibility,
            layout: result.layout,
        }
    }
}

pub fn execute(binary: &Path, args: &[String]) -> Result<(bool, Vec<u8>, String), String> {
    execute_while(binary, args, || true)
}
fn execute_while(
    binary: &Path,
    args: &[String],
    is_current: impl Fn() -> bool,
) -> Result<(bool, Vec<u8>, String), String> {
    if !is_current() {
        return Err("已取消过期 PDF 预览".into());
    }
    let mut command = Command::new(binary);
    command
        .args(args)
        .env("TYPST_ZUFE_COMPAT", "1")
        .env("SOURCE_DATE_EPOCH", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("无法运行 Typst：{e}"))?;
    let mut stdout = child.stdout.take().ok_or("无法读取排版结果")?;
    let mut stderr = child.stderr.take().ok_or("无法读取排版诊断")?;
    let out = thread::spawn(move || {
        let mut bytes = vec![];
        stdout.read_to_end(&mut bytes).map(|_| bytes)
    });
    let err = thread::spawn(move || {
        let mut bytes = vec![];
        stderr.read_to_end(&mut bytes).map(|_| bytes)
    });
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if !is_current() {
            let _ = child.kill();
            let _ = child.wait();
            let _ = out.join();
            let _ = err.join();
            return Err("已取消过期 PDF 预览".into());
        }
        if start.elapsed() > Duration::from_secs(45) {
            let _ = child.kill();
            let _ = child.wait();
            let _ = out.join();
            let _ = err.join();
            return Err("排版超过 45 秒，已结束编译进程。论文编辑内容仍被保留。".into());
        }
        thread::sleep(Duration::from_millis(15));
    };
    let bytes = out
        .join()
        .map_err(|_| "读取排版结果失败")?
        .map_err(|e| e.to_string())?;
    let errors = err
        .join()
        .map_err(|_| "读取排版诊断失败")?
        .map_err(|e| e.to_string())?;
    Ok((
        status.success(),
        bytes,
        String::from_utf8_lossy(&errors).into_owned(),
    ))
}

pub fn resolve_binary(resource: &Path) -> Result<PathBuf, String> {
    let executable = if cfg!(windows) {
        "zufe-typst.exe"
    } else {
        "zufe-typst"
    };
    let mut candidates = vec![];
    if let Some(path) = std::env::var_os("ZUFE_TYPST_BIN") {
        candidates.push(PathBuf::from(path));
    }
    if let Ok(current) = std::env::current_exe() {
        if let Some(parent) = current.parent() {
            candidates.push(parent.join(executable));
        }
    }
    candidates.push(resource.join(executable));
    let target = env!("ZUFE_BUILD_TARGET");
    let suffix = if cfg!(windows) { ".exe" } else { "" };
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(format!("zufe-typst-{target}{suffix}")),
    );
    candidates.into_iter().find(|p| p.is_file()).ok_or_else(|| {
        "尚未准备 ZUFE 原生排版引擎。开发环境请运行 pnpm zufe:compiler:build。".into()
    })
}
pub fn identity(binary: &Path) -> Result<(String, bool), String> {
    let (ok, bytes, errors) = execute(binary, &["--version".into()])?;
    if !ok {
        return Err(errors);
    }
    let version = String::from_utf8_lossy(&bytes).trim().to_owned();
    let compatible = version.contains("0.15.1+zufe.1");
    if !compatible && std::env::var("ZUFE_ALLOW_UNPATCHED").as_deref() != Ok("1") {
        return Err(format!(
            "排版引擎版本不匹配：{version}；需要 0.15.1+zufe.1。"
        ));
    }
    Ok((version, compatible))
}
pub fn template_path(resource: &Path) -> Result<PathBuf, String> {
    let candidates = [
        resource.join("template"),
        resource.join("resources/template"),
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../resources/template"),
    ];
    candidates
        .into_iter()
        .find(|p| p.join(".zufe/lib.typ").is_file())
        .ok_or_else(|| "安装包缺少学校论文模板".into())
}
pub fn snapshot(
    path: &str,
    files: &HashMap<String, String>,
    assets: Option<&Value>,
    template: &Path,
) -> Result<tempfile::TempDir, String> {
    let temp = tempfile::tempdir().map_err(|e| e.to_string())?;
    // The application owns its fixed template. Project-local fonts and assets
    // are copied, but old template copies never replace the current renderer.
    project::copy_tree(&template.join(".zufe"), &temp.path().join(".zufe"))?;
    if !path.is_empty() {
        let root = fs::canonicalize(path).map_err(|e| e.to_string())?;
        for name in [".zufe/fonts", "assets"] {
            let source = root.join(name);
            if source.exists() {
                if fs::symlink_metadata(&source)
                    .map_err(|e| e.to_string())?
                    .file_type()
                    .is_symlink()
                {
                    return Err("项目资源不能是符号链接".into());
                }
                project::copy_tree(&source, &temp.path().join(name))?;
            }
        }
    }
    project::write_generated(temp.path(), files)?;
    project::write_assets(temp.path(), assets)?;
    if !temp.path().join("main.typ").exists() {
        return Err("论文缺少编译入口 main.typ".into());
    }
    Ok(temp)
}
pub const REQUIRED_FONT_FAMILIES: [&str; 10] = [
    "Times New Roman",
    "SimSun",
    "SimHei",
    "KaiTi",
    "FangSong",
    "LiSu",
    "ZUFE Native Math",
    "Latin Modern Math",
    "Latin Modern Mono 9",
    "Latin Modern Mono 12",
];

#[derive(Debug, PartialEq)]
pub struct FontVariantFile {
    pub family: String,
    pub path: Option<PathBuf>,
    attributes: HashMap<String, String>,
}
impl FontVariantFile {
    #[cfg(test)]
    fn regular(&self) -> bool {
        self.attributes
            .get("Style")
            .is_some_and(|style| style == "Normal")
            && self
                .attributes
                .get("Weight")
                .is_some_and(|weight| axis_contains(weight, 400.0))
            && self
                .attributes
                .get("Stretch")
                .is_none_or(|stretch| axis_contains(stretch, 100.0))
    }
}
fn axis_contains(value: &str, desired: f64) -> bool {
    let range = value
        .split(" (Default:")
        .next()
        .unwrap_or(value)
        .replace('%', "");
    if let Some((min, max)) = range.split_once('-') {
        min.trim()
            .parse::<f64>()
            .ok()
            .zip(max.trim().parse::<f64>().ok())
            .is_some_and(|(min, max)| min <= desired && desired <= max)
    } else {
        range.trim().parse::<f64>().ok() == Some(desired)
    }
}

/// Parse the pinned CLI's tree output. Non-final variants retain a vertical
/// continuation bar before their style fields; it is not part of a field name.
pub fn parse_font_variants(output: &str) -> Vec<FontVariantFile> {
    let mut variants = Vec::new();
    let mut family = String::new();
    let mut current: Option<FontVariantFile> = None;
    for raw in output.lines() {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let line = trimmed.trim_start_matches('│').trim_start();
        let font_path = line
            .strip_prefix("└ ")
            .or_else(|| line.strip_prefix("├ "))
            .or_else(|| line.strip_prefix("Path: "));
        if let Some(path) = font_path {
            if let Some(previous) = current.take() {
                variants.push(previous);
            }
            let path = path.strip_suffix(" (Variable)").unwrap_or(path);
            current = Some(FontVariantFile {
                family: family.clone(),
                path: (path != "(Embedded)").then(|| PathBuf::from(path)),
                attributes: HashMap::new(),
            });
        } else if !raw.starts_with(char::is_whitespace) && !trimmed.starts_with('│') {
            if let Some(previous) = current.take() {
                variants.push(previous);
            }
            family = trimmed.to_owned();
        } else if let Some(variant) = current.as_mut() {
            for field in line.split(',') {
                if let Some((name, value)) = field.trim().split_once(':') {
                    variant
                        .attributes
                        .insert(name.trim().to_owned(), value.trim().to_owned());
                }
            }
        }
    }
    if let Some(previous) = current {
        variants.push(previous);
    }
    variants
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontFaceData {
    pub family: String,
    pub bytes_base64: String,
    pub style: String,
    pub weight: u16,
}

/// Preserve FontBook order independently for every face. Local paragraph layout
/// must measure the compiler's real bold/italic files, not synthesized variants.
pub fn font_face_data(output: &str) -> Result<Vec<FontFaceData>, String> {
    use base64::Engine;
    let mut result = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut total = 0u64;
    for variant in parse_font_variants(output) {
        if !REQUIRED_FONT_FAMILIES.contains(&variant.family.as_str())
            || variant
                .attributes
                .get("Stretch")
                .is_some_and(|v| !axis_contains(v, 100.0))
        {
            continue;
        }
        let style = match variant.attributes.get("Style").map(String::as_str) {
            Some("Normal") => "normal",
            Some("Italic") => "italic",
            _ => continue,
        };
        let Some(path) = &variant.path else { continue };
        for weight in [400u16, 700] {
            let key = (variant.family.clone(), style.to_owned(), weight);
            if seen.contains(&key)
                || !variant
                    .attributes
                    .get("Weight")
                    .is_some_and(|v| axis_contains(v, f64::from(weight)))
            {
                continue;
            }
            let length = fs::metadata(path)
                .map_err(|e| format!("无法读取字体 {}：{e}", path.display()))?
                .len();
            if length > 40_000_000 || total + length > 160_000_000 {
                return Err(format!(
                    "字体 {} 超出编辑层加载上限（单文件 40 MB，总计 160 MB）",
                    variant.family
                ));
            }
            let bytes =
                fs::read(path).map_err(|e| format!("无法读取字体 {}：{e}", path.display()))?;
            if bytes.len() > 40_000_000 || total + bytes.len() as u64 > 160_000_000 {
                return Err(format!(
                    "字体 {} 在读取时超出编辑层加载上限",
                    variant.family
                ));
            }
            total += bytes.len() as u64;
            seen.insert(key);
            result.push(FontFaceData {
                family: variant.family.clone(),
                style: style.into(),
                weight,
                bytes_base64: base64::engine::general_purpose::STANDARD.encode(bytes),
            });
        }
    }
    Ok(result)
}

pub fn font_args(binary: &Path, root: &Path) -> Vec<String> {
    // Typst otherwise scans system fonts before --font-path. Enumerate their
    // containing directories and reinsert them after explicitly selected fonts.
    let mut paths = vec![root.join(".zufe/fonts")];
    if let Some(path) = font_directory() {
        paths.push(path);
    }
    if let Some(path) = std::env::var_os("ZUFE_FONT_PATH") {
        paths.extend(std::env::split_paths(&path));
    }
    if let Ok(mut cache) = SYSTEM_FONT_DIRECTORIES
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
    {
        let generation = font_generation();
        if cache
            .get(binary)
            .is_none_or(|(cached_generation, _)| *cached_generation != generation)
        {
            if let Ok((true, output, _)) = execute(binary, &["fonts".into(), "--variants".into()]) {
                let mut directories = Vec::new();
                for variant in parse_font_variants(&String::from_utf8_lossy(&output)) {
                    if let Some(parent) = variant.path.as_deref().and_then(Path::parent) {
                        if !directories.iter().any(|p| p == parent) {
                            directories.push(parent.to_path_buf());
                        }
                    }
                }
                cache.insert(binary.into(), (generation, directories));
            }
        }
        if let Some((_, directories)) = cache.get(binary) {
            for path in directories {
                if !paths.contains(path) {
                    paths.push(path.clone());
                }
            }
        }
    }
    let mut args = vec!["--ignore-system-fonts".into()];
    for path in paths.into_iter().filter(|p| p.is_dir()) {
        args.extend(["--font-path".into(), path.to_string_lossy().into_owned()]);
    }
    args
}
pub(super) fn compile_args(binary: &Path, root: &Path, anonymous: bool, map: bool) -> Vec<String> {
    let mut args = vec![
        "--root".into(),
        root.to_string_lossy().into_owned(),
        "--input".into(),
        format!("anonymous={anonymous}"),
        "--input".into(),
        format!("desktop-map={map}"),
        "--diagnostic-format".into(),
        "short".into(),
    ];
    args.extend(font_args(binary, root));
    args
}
pub(super) const INTROSPECTION: &str = r#"{
        import ".zufe/src/styles/body.typ": number-at
        let mappings = query(metadata).filter(it => type(it.value) == dictionary and "zufe-editor" in it.value).map(it => { let target = it.value.at("target", default: none); let loc = if target != none and query(label(target)).len() > 0 { query(label(target)).first().location() } else { it.location() }; let p = loc.position(); (..it.value, page: p.page, x: p.x / 1pt, y: p.y / 1pt) })
        let references = query(selector(figure).or(math.equation).or(heading)).filter(it => it.has("label")).map(it => (label: str(it.label), page: it.location().page(), x: it.location().position().x / 1pt, y: it.location().position().y / 1pt, number: if it.func() == heading { counter(heading).at(it.location()).map(str).join(".") } else { number-at(it) }))
        let citations = query(cite).map(c => (key: str(c.key), numbers: query(metadata).filter(m => type(m.value) == dictionary and m.value.at("kind", default: none) == "zufe-citation-number" and m.value.group == c.location()).map(m => str(m.value.number))))
        (mappings: mappings, references: references, citations: citations)
    }"#;

pub fn compile(
    binary: &Path,
    root: &Path,
    revision: u64,
    anonymous: bool,
) -> Result<Compilation, String> {
    let (version, compatible) = identity(binary)?;
    let mut args = vec!["compile".into()];
    args.extend(compile_args(binary, root, anonymous, true));
    args.extend([
        "--zufe-layout".into(),
        root.join("layout.json").to_string_lossy().into_owned(),
        "--zufe-query".into(),
        INTROSPECTION.into(),
        root.join("main.typ").to_string_lossy().into_owned(),
        root.join("page-{0p}.svg").to_string_lossy().into_owned(),
    ]);
    let (ok, _, error) = execute(binary, &args)?;
    if !ok {
        return Err(error);
    }
    read_compilation(
        root,
        revision,
        version,
        compatible,
        error
            .lines()
            .filter(|line| !line.trim().is_empty())
            .map(str::to_owned)
            .collect(),
    )
}

pub(super) fn read_compilation(
    root: &Path,
    revision: u64,
    version: String,
    compatible: bool,
    mut diagnostics: Vec<String>,
) -> Result<Compilation, String> {
    let mut layout: Value =
        serde_json::from_slice(&fs::read(root.join("layout.json")).map_err(|e| e.to_string())?)
            .map_err(|e| format!("字形定位数据无效：{e}"))?;
    if layout["version"] != 1 || layout["units"] != "pt" {
        return Err("字形定位版本不匹配，请重新构建排版引擎".into());
    }
    let count = layout["pages"].as_array().ok_or("字形定位缺少页面")?.len();
    if count == 0 {
        return Err("排版没有生成任何页面".into());
    }
    let width = count.to_string().len();
    // Read exactly this revision's pages; the persistent export cache can leave
    // older trailing SVG files after the document becomes shorter.
    let pages = (1..=count)
        .map(|number| fs::read_to_string(root.join(format!("page-{number:0width$}.svg"))))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let introspection = layout
        .as_object_mut()
        .and_then(|value| value.remove("introspection"))
        .ok_or("字形定位缺少同版本引用数据")?;
    let values = |key: &str| {
        introspection
            .get(key)
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
    };
    if !compatible {
        diagnostics.push("当前使用开发测试用官方编译器，尚未验证 ZUFE 精确排版。".into());
    }
    Ok(Compilation {
        revision,
        pages,
        diagnostics,
        mappings: values("mappings"),
        references: values("references"),
        citations: values("citations"),
        compiler_version: version,
        compatibility: compatible,
        layout,
    })
}

pub fn export(binary: &Path, root: &Path, anonymous: bool, output: &Path) -> Result<(), String> {
    export_while(binary, root, anonymous, output, || true)
}
pub fn export_while(
    binary: &Path,
    root: &Path,
    anonymous: bool,
    output: &Path,
    is_current: impl Fn() -> bool,
) -> Result<(), String> {
    if !is_current() {
        return Err("已取消过期 PDF 预览".into());
    }
    identity(binary)?;
    let mut args = vec!["compile".into()];
    args.extend(compile_args(binary, root, anonymous, false));
    args.extend([
        "--format".into(),
        "pdf".into(),
        root.join("main.typ").to_string_lossy().into_owned(),
        "-".into(),
    ]);
    let (ok, bytes, errors) = execute_while(binary, &args, is_current)?;
    if !ok {
        return Err(errors);
    }
    if !bytes.starts_with(b"%PDF-") {
        return Err("排版引擎未生成有效的 PDF".into());
    }
    project::atomic_write(output, &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn page_updates_require_an_acknowledged_base_and_remove_trailing_pages() {
        let complete = || Compilation {
            revision: 8,
            pages: vec!["cover".into(), "changed".into()],
            diagnostics: vec![],
            mappings: vec![],
            references: vec![],
            citations: vec![],
            compiler_version: "test".into(),
            compatibility: true,
            layout: Value::Null,
        };
        let previous = vec!["cover".into(), "body".into(), "removed".into()];
        let update = CompilationUpdate::from_compilation(complete(), Some((7, &previous)));
        assert_eq!(update.base_revision, Some(7));
        assert_eq!(update.pages, vec![None, Some("changed".into())]);
        let full = CompilationUpdate::from_compilation(complete(), None);
        assert_eq!(full.base_revision, None);
        assert!(full.pages.iter().all(Option::is_some));
    }

    #[test]
    fn font_variant_parser_handles_single_and_tree_variants_with_spaces() {
        let output = "SimSun\n  └ /fonts/simsun.ttf\n      Style: Normal, Weight: 400, Stretch: 100%\n\nTimes New Roman\n  ├ /selected fonts/Times New Roman.ttf\n  │   Style: Normal, Weight: 400, Stretch: 100%\n  ├ /selected fonts/Times Bold.ttf\n  │   Style: Normal, Weight: 700, Stretch: 100%\n  └ /selected fonts/Times Italic.ttf\n      Style: Italic, Weight: 400, Stretch: 100%\n";
        let variants = parse_font_variants(output);
        assert_eq!(variants.len(), 4);
        assert!(variants[0].regular());
        assert_eq!(variants[1].family, "Times New Roman");
        assert_eq!(
            variants[1].path.as_deref(),
            Some(Path::new("/selected fonts/Times New Roman.ttf"))
        );
        assert!(variants[1].regular());
        assert!(!variants[2].regular());
        assert!(!variants[3].regular());
    }

    #[test]
    fn font_variant_parser_handles_variable_and_embedded_faces() {
        let output = "Times New Roman\n  ├ /font dir/Variable Roman.ttf (Variable)\n  │   Style: Normal\n  │   Stretch: 100%\n  │   Weight: 100-900 (Default: 300)\n  └ (Embedded)\n      Style: Normal, Weight: 400, Stretch: 100%\n";
        let variants = parse_font_variants(output);
        assert_eq!(
            variants[0].path.as_deref(),
            Some(Path::new("/font dir/Variable Roman.ttf"))
        );
        assert!(variants[0].regular());
        assert!(variants[1].path.is_none());
    }

    #[test]
    fn font_payload_preserves_large_bytes_and_selected_directory_order() {
        use base64::Engine;
        let temp = tempfile::tempdir().unwrap();
        let selected = temp.path().join("Selected Times Regular.ttf");
        let system = temp.path().join("System Times Regular.ttf");
        let original: Vec<u8> = (0..2_000_003).map(|i| (i % 251) as u8).collect();
        fs::write(&selected, &original).unwrap();
        fs::write(&system, b"system fallback").unwrap();
        let output = format!("Times New Roman\n  ├ {}\n  │   Style: Normal, Weight: 400, Stretch: 100%\n  └ {}\n      Style: Normal, Weight: 400, Stretch: 100%\n", selected.display(), system.display());
        let faces = font_face_data(&output).unwrap();
        assert_eq!(faces.len(), 1);
        assert_eq!(faces[0].family, "Times New Roman");
        assert_eq!(
            base64::engine::general_purpose::STANDARD
                .decode(&faces[0].bytes_base64)
                .unwrap(),
            original
        );
        assert_eq!(REQUIRED_FONT_FAMILIES.len(), 10);
        for family in ["LiSu", "Latin Modern Mono 9", "Latin Modern Mono 12"] {
            assert!(REQUIRED_FONT_FAMILIES.contains(&family));
        }
    }

    #[test]
    fn editor_fonts_keep_real_bold_italic_faces_and_priority_per_variant() {
        use base64::Engine;
        let temp = tempfile::tempdir().unwrap();
        let mut output = String::from("Times New Roman\n");
        for (name, style, weight) in [
            ("selected-regular", "Normal", 400),
            ("selected-bold", "Normal", 700),
            ("selected-italic", "Italic", 400),
            ("selected-bold-italic", "Italic", 700),
            ("system-bold", "Normal", 700),
        ] {
            let path = temp.path().join(name);
            fs::write(&path, name.as_bytes()).unwrap();
            output.push_str(&format!(
                "  ├ {}\n  │   Style: {style}, Weight: {weight}, Stretch: 100%\n",
                path.display()
            ));
        }
        let faces = font_face_data(&output).unwrap();
        assert_eq!(faces.len(), 4);
        for (style, weight, expected) in [
            ("normal", 400, "selected-regular"),
            ("normal", 700, "selected-bold"),
            ("italic", 400, "selected-italic"),
            ("italic", 700, "selected-bold-italic"),
        ] {
            let face = faces
                .iter()
                .find(|face| face.style == style && face.weight == weight)
                .unwrap();
            assert_eq!(
                base64::engine::general_purpose::STANDARD
                    .decode(&face.bytes_base64)
                    .unwrap(),
                expected.as_bytes()
            );
        }
    }

    #[test]
    fn oversized_editor_font_reports_an_error_instead_of_disappearing() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("large.ttf");
        fs::File::create(&path)
            .unwrap()
            .set_len(40_000_001)
            .unwrap();
        let output = format!(
            "SimSun\n  └ {}\n      Style: Normal, Weight: 400, Stretch: 100%\n",
            path.display()
        );
        assert!(font_face_data(&output).err().unwrap().contains("40 MB"));
    }

    #[test]
    #[ignore = "requires bundled compiler and ZUFE_FONT_PATH with all thesis fonts"]
    fn native_font_listing_preserves_priority_and_all_required_families() {
        use base64::Engine;
        let font_root =
            PathBuf::from(std::env::var_os("ZUFE_FONT_PATH").expect("Set ZUFE_FONT_PATH"));
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../resources");
        let binary = resolve_binary(&resources).unwrap();
        identity(&binary).unwrap();
        let project = tempfile::tempdir().unwrap();
        let font_dir = project.path().join(".zufe/fonts");
        fs::create_dir_all(&font_dir).unwrap();
        let selected = font_dir.join("Project Times Regular.ttf");
        fs::copy(font_root.join("times.ttf"), &selected).unwrap();
        let mut args = vec!["fonts".into(), "--variants".into()];
        args.extend(font_args(&binary, project.path()));
        let (ok, output, errors) = execute(&binary, &args).unwrap();
        assert!(ok, "{errors}");
        let output = String::from_utf8(output).unwrap();
        let variants = parse_font_variants(&output);
        let times = variants
            .iter()
            .find(|v| v.family == "Times New Roman" && v.regular())
            .unwrap();
        assert_eq!(times.path.as_ref(), Some(&selected));
        let faces = font_face_data(&output).unwrap();
        assert_eq!(
            faces
                .iter()
                .filter(|f| f.style == "normal" && f.weight == 400)
                .count(),
            REQUIRED_FONT_FAMILIES.len()
        );
        for family in REQUIRED_FONT_FAMILIES {
            let face = faces
                .iter()
                .find(|f| f.family == family && f.style == "normal" && f.weight == 400)
                .unwrap();
            let variant = variants
                .iter()
                .find(|v| v.family == family && v.regular() && v.path.is_some())
                .unwrap();
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(&face.bytes_base64)
                .unwrap();
            assert_eq!(
                bytes,
                fs::read(variant.path.as_ref().unwrap()).unwrap(),
                "{family}"
            );
        }
    }

    #[test]
    fn snapshot_copies_hidden_template_and_unsaved_content() {
        let template = tempfile::tempdir().unwrap();
        fs::create_dir(template.path().join(".zufe")).unwrap();
        fs::write(template.path().join(".zufe/lib.typ"), "// template").unwrap();
        let files = HashMap::from([("main.typ".into(), "unsaved".into())]);
        let snapshot = snapshot("", &files, None, template.path()).unwrap();
        assert!(snapshot.path().join(".zufe/lib.typ").exists());
        assert_eq!(
            fs::read_to_string(snapshot.path().join("main.typ")).unwrap(),
            "unsaved"
        );
    }
    #[test]
    #[ignore = "requires bundled patched compiler; run cargo test --lib -- --ignored"]
    fn native_template_preview_mapping_and_export() {
        let resource = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../resources");
        let binary = resolve_binary(&resource).unwrap();
        let template = template_path(&resource).unwrap();
        let source = r#"
#import ".zufe/lib.typ": thesis, abstract-cn, abstract-en, thesis-conclusion, acknowledgements
#import ".zufe/desktop.typ": desktop-block, desktop-table
#show: thesis.with(info: (title: "原生集成验证", author: "Smoke Author", degree: "bachelor"), references: read("references.bib", encoding: none))
#abstract-cn[#desktop-block("empty-abstract")[]]
#abstract-en[#desktop-block("empty-abstract-en")[]]
#desktop-block("chapter")[
= 验证章节 <sec:chapter>
]

#desktop-block("empty-before")[]

#desktop-block("paragraph")[中文段落与文献 @smith2024，参见 @tbl:sample。]

#desktop-block("table")[
#figure(desktop-table(columns: 2, cells: (
 (x: 0, y: 0, colspan: 2, body: [合并表头]),
 (x: 0, y: 1, body: [变量]), (x: 1, y: 1, body: [数值]),
)), caption: [合并表格]) <tbl:sample>
]

#desktop-block("empty-after")[]

#thesis-conclusion[#desktop-block("empty-conclusion")[]]
#acknowledgements[#desktop-block("empty-ack")[]]
"#;
        let files = HashMap::from([
            ("main.typ".into(), source.into()),
            ("references.bib".into(), "@article{smith2024,author={Smith, Alice},title={Native test},year={2024},journal={Test Journal}}".into()),
        ]);
        let snapshot = snapshot("", &files, None, &template).unwrap();
        let result = compile(&binary, snapshot.path(), 7, false).unwrap();
        assert_eq!(result.revision, 7);
        assert!(result.compatibility);
        assert!(result.pages.len() >= 3);
        assert!(result
            .mappings
            .iter()
            .any(|value| value["zufe-editor"] == "paragraph"));
        assert!(result
            .references
            .iter()
            .any(|value| value["label"] == "tbl:sample" && value["number"] == "1.1"));
        assert!(result
            .citations
            .iter()
            .any(|value| value["key"] == "smith2024"
                && value["numbers"].as_array().is_some_and(|n| !n.is_empty())));
        for id in [
            "empty-abstract",
            "empty-abstract-en",
            "empty-before",
            "empty-after",
            "empty-conclusion",
            "empty-ack",
        ] {
            let anchor = |role: &str| {
                result
                    .mappings
                    .iter()
                    .find(|value| value["zufe-editor"] == id && value["role"] == role)
                    .unwrap_or_else(|| panic!("Missing {role} anchor for {id}"))
            };
            let (start, caret, end) = (anchor("start"), anchor("caret"), anchor("end"));
            assert!(start["page"].as_u64().unwrap() > 0);
            assert_eq!(start["page"], end["page"], "Empty {id} is one line");
            assert_eq!(caret["page"], start["page"]);
            let height = caret["height"].as_f64().unwrap();
            let top = caret["y"].as_f64().unwrap();
            let baseline = top + caret["baselineOffset"].as_f64().unwrap();
            let start_y = start["y"].as_f64().unwrap();
            let end_y = end["y"].as_f64().unwrap();
            assert!(height > 0.0, "Empty {id} needs a visible insertion caret");
            assert!(
                end_y - start_y >= height,
                "Empty {id} must reserve a real paragraph row"
            );
            // The glyph's descent can extend below an inline box. Its baseline,
            // rather than its ink bottom, must belong to the reserved row.
            assert!(
                top >= start_y && baseline > top && baseline <= end_y + 1e-6,
                "Empty {id} caret baseline must belong to its paragraph row"
            );
            assert_eq!(caret["fontSize"].as_f64().unwrap(), 12.0);
        }
        let mut plain_args = vec!["compile".into()];
        plain_args.extend(compile_args(&binary, snapshot.path(), false, false));
        plain_args.extend([
            snapshot
                .path()
                .join("main.typ")
                .to_string_lossy()
                .into_owned(),
            snapshot
                .path()
                .join("plain-{0p}.svg")
                .to_string_lossy()
                .into_owned(),
        ]);
        let (ok, _, error) = execute(&binary, &plain_args).unwrap();
        assert!(ok, "{error}");
        let mut plain_pages = 0;
        for entry in fs::read_dir(snapshot.path()).unwrap() {
            let path = entry.unwrap().path();
            let name = path.file_name().unwrap().to_string_lossy();
            if name.starts_with("plain-") && name.ends_with(".svg") {
                plain_pages += 1;
                let mapped = snapshot.path().join(name.replacen("plain-", "page-", 1));
                assert_eq!(
                    fs::read(&path).unwrap(),
                    fs::read(mapped).unwrap(),
                    "Editor anchors changed {name}"
                );
            }
        }
        assert_eq!(
            plain_pages,
            result.pages.len(),
            "Editor and export pagination"
        );
        for anonymous in [false, true] {
            let destination = snapshot.path().join(format!("export-{anonymous}.pdf"));
            export(&binary, snapshot.path(), anonymous, &destination).unwrap();
            assert!(fs::read(destination).unwrap().starts_with(b"%PDF-"));
        }
    }
    #[test]
    #[ignore = "requires bundled compiler and ZUFE_FONT_PATH with all thesis fonts"]
    fn blank_theses_compile_and_export_for_every_document_type() {
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../resources");
        let binary = resolve_binary(&resources).unwrap();
        let template = template_path(&resources).unwrap();
        for (degree, style) in [
            ("bachelor", 0),
            ("bachelor", 1),
            ("bachelor", 2),
            ("master", 0),
            ("doctor", 0),
        ] {
            let main = format!(
                r#"#import ".zufe/lib.typ": thesis
#show: thesis.with(info: (title: "空稿回归", title-en: "", author: "", degree: "{degree}", report-style: {style}, keywords-cn: (), keywords-en: ()), references: none)
#include "chapters/blank.typ"
"#
            );
            let chapter = format!(
                r#"#import "../.zufe/lib.typ": *
#import "../.zufe/desktop.typ": desktop-block
#abstract-cn[]
#abstract-en[]
#desktop-block("empty-heading")[#heading(level: 1)[绪论] <sec:empty-heading>]
#thesis-conclusion[]
{}
"#,
                if degree != "bachelor" || style == 0 {
                    "#acknowledgements[]"
                } else {
                    ""
                }
            );
            let files = HashMap::from([
                ("main.typ".into(), main),
                ("chapters/blank.typ".into(), chapter),
                ("references.bib".into(), String::new()),
            ]);
            let snapshot = snapshot("", &files, None, &template).unwrap();
            let result = compile(&binary, snapshot.path(), 0, false)
                .unwrap_or_else(|error| panic!("{degree}/{style}: {error}"));
            assert!(!result.pages.is_empty(), "{degree}/{style}");
            for anonymous in [false, true] {
                let output = snapshot.path().join(format!("blank-{anonymous}.pdf"));
                export(&binary, snapshot.path(), anonymous, &output)
                    .unwrap_or_else(|error| panic!("{degree}/{style}/{anonymous}: {error}"));
                assert!(fs::read(output).unwrap().starts_with(b"%PDF-"));
            }
        }
    }
}
