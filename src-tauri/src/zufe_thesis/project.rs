//! Durable local projects. The structured document is authoritative; generated files
//! are guarded against external modifications and can be regenerated after a crash.
use base64::Engine;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
    sync::Mutex,
};

#[derive(Default)]
pub struct ProjectState(pub Mutex<HashMap<PathBuf, HashMap<PathBuf, String>>>);

pub fn relative(path: &str) -> Result<PathBuf, String> {
    let value = PathBuf::from(path);
    if value.as_os_str().is_empty()
        || value
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
        || path.contains('\\')
        || path.contains(':')
    {
        return Err(format!("非法项目路径：{path}"));
    }
    Ok(value)
}
pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("路径没有父目录")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    temporary
        .write_all(bytes)
        .and_then(|_| temporary.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    temporary.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}
fn safe_target(root: &Path, relative: &Path) -> Result<PathBuf, String> {
    let target = root.join(relative);
    let mut current = root.to_path_buf();
    for part in relative.components() {
        current.push(part);
        if fs::symlink_metadata(&current).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err(format!("项目不支持符号链接：{}", current.display()));
        }
    }
    Ok(target)
}
pub fn copy_tree(source: &Path, target: &Path) -> Result<(), String> {
    fs::create_dir_all(target).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(source).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_symlink() {
            return Err(format!("项目包含符号链接：{}", entry.path().display()));
        }
        if kind.is_dir() {
            copy_tree(&entry.path(), &target.join(entry.file_name()))?;
        } else if kind.is_file() {
            fs::copy(entry.path(), target.join(entry.file_name())).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
pub fn validate_project(project: &Value) -> Result<(), String> {
    if !project.is_object() {
        return Err("论文数据不是对象".into());
    }
    let version = project
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .ok_or("论文缺少格式版本")?;
    if version != 2 {
        return Err(format!("不支持的论文格式版本：{version}"));
    }
    if !project.get("resources").is_some_and(Value::is_array) {
        return Err("论文缺少资源库".into());
    }
    Ok(())
}
fn collect_tracked(root: &Path) -> Result<HashMap<PathBuf, String>, String> {
    let mut files = HashMap::new();
    for name in [".thesis/document.json", "main.typ", "references.bib"] {
        let path = safe_target(root, Path::new(name))?;
        if path.exists() {
            files.insert(
                PathBuf::from(name),
                digest(&fs::read(path).map_err(|e| e.to_string())?),
            );
        }
    }
    fn collect(
        root: &Path,
        dir: &Path,
        files: &mut HashMap<PathBuf, String>,
    ) -> Result<(), String> {
        if !dir.exists() {
            return Ok(());
        }
        for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let kind = entry.file_type().map_err(|e| e.to_string())?;
            if kind.is_symlink() {
                return Err("项目章节不能是符号链接".into());
            }
            if kind.is_dir() {
                collect(root, &entry.path(), files)?;
            } else if kind.is_file() {
                files.insert(
                    entry.path().strip_prefix(root).unwrap().to_path_buf(),
                    digest(&fs::read(entry.path()).map_err(|e| e.to_string())?),
                );
            }
        }
        Ok(())
    }
    collect(root, &root.join("chapters"), &mut files)?;
    Ok(files)
}
fn persist_baseline(root: &Path, hashes: &HashMap<PathBuf, String>) -> Result<(), String> {
    let path = safe_target(root, Path::new(".thesis/generated-hashes.json"))?;
    atomic_write(
        &path,
        &serde_json::to_vec_pretty(hashes).map_err(|e| e.to_string())?,
    )
}
fn load_baseline(root: &Path) -> Result<HashMap<PathBuf, String>, String> {
    let path = safe_target(root, Path::new(".thesis/generated-hashes.json"))?;
    match fs::read(&path) {
        Ok(bytes) => {
            let hashes: HashMap<PathBuf, String> = serde_json::from_slice(&bytes)
                .map_err(|e| format!("论文生成文件校验记录损坏：{e}"))?;
            for path in hashes.keys() {
                relative(path.to_str().ok_or("论文校验记录包含无效路径")?)?;
            }
            if !hashes.contains_key(Path::new(".thesis/document.json")) {
                return Err("论文生成文件校验记录缺少文档记录".into());
            }
            Ok(hashes)
        }
        Err(error) => Err(format!("无法读取论文生成文件校验记录：{error}")),
    }
}
pub fn open(path: &Path, state: &ProjectState) -> Result<Value, String> {
    let root = fs::canonicalize(path).map_err(|e| format!("无法打开论文：{e}"))?;
    let document = safe_target(&root, Path::new(".thesis/document.json"))?;
    let bytes = fs::read(document).map_err(|e| format!("找不到论文数据：{e}"))?;
    let project: Value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("论文数据损坏：{e}；可从 .thesis/recovery 恢复"))?;
    validate_project(&project)?;
    state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .insert(root.clone(), load_baseline(&root)?);
    Ok(project)
}
#[cfg(test)]
pub fn create(
    path: &Path,
    project: &Value,
    template: &Path,
    state: &ProjectState,
) -> Result<(), String> {
    validate_project(project)?;
    if path.exists()
        && fs::read_dir(path)
            .map_err(|e| e.to_string())?
            .next()
            .is_some()
    {
        return Err("目标文件夹不是空的，请选择新的论文文件夹".into());
    }
    fs::create_dir_all(path).map_err(|e| e.to_string())?;
    let root = fs::canonicalize(path).map_err(|e| e.to_string())?;
    copy_tree(template, &root)?;
    fs::create_dir_all(root.join("assets")).map_err(|e| e.to_string())?;
    let bytes = serde_json::to_vec_pretty(project).map_err(|e| e.to_string())?;
    atomic_write(&root.join(".thesis/document.json"), &bytes)?;
    write_assets(&root, project.get("assets"))?;
    let hashes = collect_tracked(&root)?;
    persist_baseline(&root, &hashes)?;
    state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .insert(root, hashes);
    Ok(())
}
/// Initialize a freshly-created Oleafly managed project; its root already has
/// project.json and a default main.typ. Never call this for an existing thesis.
pub fn initialize(
    path: &Path,
    document: &Value,
    template: &Path,
    state: &ProjectState,
) -> Result<(), String> {
    validate_project(document)?;
    let root = fs::canonicalize(path).map_err(|e| e.to_string())?;
    if root.join(".thesis").exists() || root.join(".zufe").exists() {
        return Err("此项目已有论文数据或模板，不能重新初始化".into());
    }
    copy_tree(template, &root)?;
    fs::create_dir_all(root.join("assets")).map_err(|e| e.to_string())?;
    atomic_write(
        &root.join(".thesis/document.json"),
        &serde_json::to_vec_pretty(document).map_err(|e| e.to_string())?,
    )?;
    write_assets(&root, document.get("assets"))?;
    let hashes = collect_tracked(&root)?;
    persist_baseline(&root, &hashes)?;
    state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .insert(root, hashes);
    Ok(())
}

pub fn write_assets(root: &Path, assets: Option<&Value>) -> Result<(), String> {
    let Some(assets) = assets.and_then(Value::as_object) else {
        return Ok(());
    };
    for (name, value) in assets {
        let relative = relative(name)?;
        if !relative.starts_with("assets") {
            return Err("资源必须位于 assets 文件夹".into());
        }
        let encoded = value.as_str().ok_or("资源内容必须是 Base64")?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .map_err(|e| format!("资源编码损坏：{e}"))?;
        atomic_write(&safe_target(root, &relative)?, &bytes)?;
    }
    Ok(())
}

type RemovedAssets = Vec<(PathBuf, Vec<u8>)>;

fn restore_assets(removed: &RemovedAssets) -> Result<(), String> {
    for (path, bytes) in removed {
        if path.exists() {
            if fs::read(path).map_err(|e| e.to_string())? != *bytes {
                return Err(format!(
                    "资源清理后出现外部修改，无法回滚：{}",
                    path.display()
                ));
            }
        } else {
            atomic_write(path, bytes)?;
        }
    }
    Ok(())
}

/// Remove only bytes owned by the previous authoritative document. Unknown
/// files and externally edited assets belong to the user and remain untouched.
pub(super) fn prune_assets(
    root: &Path,
    previous: Option<&Value>,
    current: Option<&Value>,
) -> Result<RemovedAssets, String> {
    prune_assets_with(root, previous, current, |path| fs::remove_file(path))
}

fn prune_assets_with(
    root: &Path,
    previous: Option<&Value>,
    current: Option<&Value>,
    remove: impl Fn(&Path) -> std::io::Result<()>,
) -> Result<RemovedAssets, String> {
    let Some(previous) = previous.and_then(Value::as_object) else {
        return Ok(Vec::new());
    };
    let current = current.and_then(Value::as_object);
    let mut removed = Vec::new();
    let result: Result<(), String> = (|| {
        for (name, value) in previous {
            if current.is_some_and(|assets| assets.contains_key(name)) {
                continue;
            }
            let relative = relative(name)?;
            if !relative.starts_with("assets") {
                return Err("资源必须位于 assets 文件夹".into());
            }
            let path = safe_target(root, &relative)?;
            let expected = base64::engine::general_purpose::STANDARD
                .decode(value.as_str().ok_or("资源内容必须是 Base64")?)
                .map_err(|e| format!("资源编码损坏：{e}"))?;
            let actual = match fs::read(&path) {
                Ok(bytes) => bytes,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                Err(error) => return Err(error.to_string()),
            };
            if actual != expected {
                continue;
            }
            remove(&path).map_err(|e| format!("无法清理已移除的资源 {name}：{e}"))?;
            removed.push((path, actual));
        }
        Ok(())
    })();
    if let Err(error) = result {
        return match restore_assets(&removed) {
            Ok(()) => Err(error),
            Err(restore) => Err(format!("{error}；回滚资源失败：{restore}")),
        };
    }
    Ok(removed)
}
pub fn write_generated(root: &Path, files: &HashMap<String, String>) -> Result<(), String> {
    write_generated_with(root, files, atomic_write)
}
/// The compiler's private scratch files are disposable and have no concurrent
/// readers while a request is being written. Durability belongs to project save.
pub(super) fn write_preview_generated(
    root: &Path,
    files: &HashMap<String, String>,
) -> Result<(), String> {
    write_generated_with(root, files, |path, bytes| {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(path, bytes).map_err(|e| e.to_string())
    })
}
fn write_generated_with(
    root: &Path,
    files: &HashMap<String, String>,
    write: impl Fn(&Path, &[u8]) -> Result<(), String>,
) -> Result<(), String> {
    for (name, contents) in files {
        let rel = relative(name)?;
        if name != "main.typ" && name != "references.bib" && !rel.starts_with("chapters") {
            return Err(format!("不允许写入生成文件：{name}"));
        }
        write(&safe_target(root, &rel)?, contents.as_bytes())?;
    }
    Ok(())
}

pub fn save(
    path: &Path,
    project: &Value,
    files: &HashMap<String, String>,
    state: &ProjectState,
) -> Result<(), String> {
    save_with_asset_remover(path, project, files, state, |path| fs::remove_file(path))
}

fn save_with_asset_remover(
    path: &Path,
    project: &Value,
    files: &HashMap<String, String>,
    state: &ProjectState,
    remove: impl Fn(&Path) -> std::io::Result<()>,
) -> Result<(), String> {
    validate_project(project)?;
    let root = fs::canonicalize(path).map_err(|e| e.to_string())?;
    let mut states = state.0.lock().map_err(|e| e.to_string())?;
    let baseline = states.get(&root).ok_or("请先打开此论文")?;
    for (rel, original) in baseline {
        let actual = fs::read(safe_target(&root, rel)?)
            .map(|b| digest(&b))
            .unwrap_or_default();
        if &actual != original {
            return Err(format!(
                "检测到外部修改：{}。请另存论文副本，避免覆盖。",
                rel.display()
            ));
        }
    }
    for name in files.keys() {
        let rel = relative(name)?;
        if !baseline.contains_key(&rel) && root.join(&rel).exists() {
            return Err(format!("检测到外部新增文件：{name}。请另存论文副本。"));
        }
    }
    let document_path = safe_target(&root, Path::new(".thesis/document.json"))?;
    let previous_bytes = fs::read(&document_path).map_err(|e| e.to_string())?;
    let previous: Value = serde_json::from_slice(&previous_bytes).map_err(|e| e.to_string())?;
    write_assets(&root, project.get("assets"))?;
    {
        let recovery = root.join(".thesis/recovery");
        fs::create_dir_all(&recovery).map_err(|e| e.to_string())?;
        for n in (1..10).rev() {
            let source = recovery.join(format!("{n}.json"));
            if source.exists() {
                atomic_write(
                    &recovery.join(format!("{}.json", n + 1)),
                    &fs::read(source).map_err(|e| e.to_string())?,
                )?;
            }
        }
        atomic_write(&recovery.join("1.json"), &previous_bytes)?;
    }
    let encoded = serde_json::to_vec_pretty(project).map_err(|e| e.to_string())?;
    let removed = prune_assets_with(&root, previous.get("assets"), project.get("assets"), remove)?;
    // Generated output is recoverable. Restore removed asset files if the
    // authoritative document cannot be committed.
    if let Err(error) = atomic_write(&document_path, &encoded) {
        return match restore_assets(&removed) {
            Ok(()) => Err(error),
            Err(restore) => Err(format!("{error}；回滚资源失败：{restore}")),
        };
    }
    let result = write_generated(&root, files);
    let hashes = collect_tracked(&root)?;
    persist_baseline(&root, &hashes)?;
    states.insert(root, hashes);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_escape_paths() {
        for name in ["../x", "/tmp/x", "a/../x", "C:\\x", "assets\\x", ""] {
            assert!(relative(name).is_err(), "{name}");
        }
        assert!(relative("assets/中文 图片.png").is_ok());
    }
    #[test]
    fn durable_save_reopen_and_conflict() {
        let temp = tempfile::tempdir().unwrap();
        let template = temp.path().join("template");
        fs::create_dir(&template).unwrap();
        let root = temp.path().join("论文");
        let state = ProjectState::default();
        let first = serde_json::json!({"schemaVersion":2,"resources":[],"title":"旧"});
        create(&root, &first, &template, &state).unwrap();
        let changed = serde_json::json!({"schemaVersion":2,"resources":[],"title":"新"});
        let files = HashMap::from([("main.typ".into(), "正文".into())]);
        save(&root, &changed, &files, &state).unwrap();
        assert_eq!(open(&root, &state).unwrap(), changed);
        assert_eq!(
            serde_json::from_slice::<Value>(
                &fs::read(root.join(".thesis/recovery/1.json")).unwrap()
            )
            .unwrap(),
            first
        );
        fs::write(root.join("main.typ"), "外部修改").unwrap();
        assert!(save(&root, &first, &files, &state)
            .unwrap_err()
            .contains("外部修改"));
        assert_eq!(
            fs::read_to_string(root.join("main.typ")).unwrap(),
            "外部修改"
        );
    }
    #[test]
    fn initialize_managed_project_preserves_metadata_and_refuses_reinitialization() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("managed");
        let template = temp.path().join("template");
        fs::create_dir_all(template.join(".zufe")).unwrap();
        fs::write(template.join(".zufe/lib.typ"), "// pinned template").unwrap();
        fs::create_dir(&root).unwrap();
        fs::write(root.join("project.json"), "{\"engine\":\"typst\"}").unwrap();
        fs::write(root.join("main.typ"), "starter").unwrap();
        let document = serde_json::json!({"schemaVersion":2,"resources":[],"id":"document-id"});
        let state = ProjectState::default();
        initialize(&root, &document, &template, &state).unwrap();
        save(
            &root,
            &document,
            &HashMap::from([("main.typ".into(), "thesis".into())]),
            &state,
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(root.join("project.json")).unwrap(),
            "{\"engine\":\"typst\"}"
        );
        assert_eq!(fs::read_to_string(root.join("main.typ")).unwrap(), "thesis");
        assert_eq!(open(&root, &state).unwrap(), document);
        assert!(initialize(&root, &document, &template, &state).is_err());
    }

    #[test]
    fn rejects_unsupported_project() {
        assert!(validate_project(&serde_json::json!({"schemaVersion":1,"resources":[]})).is_err());
        assert!(validate_project(&serde_json::json!({"version":1})).is_err());
    }

    #[test]
    fn persisted_baseline_keeps_external_edits_safe_after_reopen() {
        let temp = tempfile::tempdir().unwrap();
        let template = temp.path().join("template");
        fs::create_dir(&template).unwrap();
        let root = temp.path().join("paper");
        let document = serde_json::json!({"schemaVersion":2,"resources":[]});
        let files = HashMap::from([("main.typ".into(), "generated".into())]);
        let first_session = ProjectState::default();
        create(&root, &document, &template, &first_session).unwrap();
        save(&root, &document, &files, &first_session).unwrap();
        // Unrelated settings and repeated serializer saves do not conflict.
        fs::write(root.join("project.json"), "{\"name\":\"renamed\"}").unwrap();
        save(&root, &document, &files, &first_session).unwrap();
        drop(first_session);
        fs::write(root.join("main.typ"), "external source edit").unwrap();
        let reopened = ProjectState::default();
        assert_eq!(open(&root, &reopened).unwrap(), document);
        assert!(save(&root, &document, &files, &reopened)
            .unwrap_err()
            .contains("外部修改"));
        assert_eq!(
            fs::read_to_string(root.join("main.typ")).unwrap(),
            "external source edit"
        );
    }

    #[test]
    fn resource_save_reclaims_owned_bytes_preserves_user_files_and_restores_undo_bytes() {
        let temp = tempfile::tempdir().unwrap();
        let template = temp.path().join("template");
        fs::create_dir(&template).unwrap();
        let root = temp.path().join("paper");
        let state = ProjectState::default();
        let first = serde_json::json!({"schemaVersion":2,"resources":[],"assets":{
            "assets/deleted.png":"YWJj", "assets/edited.png":"YWJj", "assets/shared.png":"ZGVm"
        }});
        create(&root, &first, &template, &state).unwrap();
        fs::write(root.join("assets/edited.png"), b"externally edited").unwrap();
        fs::write(root.join("assets/unknown.png"), b"not application owned").unwrap();
        let next = serde_json::json!({"schemaVersion":2,"resources":[],"assets":{"assets/shared.png":"ZGVm"}});
        save(&root, &next, &HashMap::new(), &state).unwrap();
        assert!(!root.join("assets/deleted.png").exists());
        assert_eq!(
            fs::read(root.join("assets/edited.png")).unwrap(),
            b"externally edited"
        );
        assert_eq!(
            fs::read(root.join("assets/unknown.png")).unwrap(),
            b"not application owned"
        );
        assert_eq!(fs::read(root.join("assets/shared.png")).unwrap(), b"def");
        assert_eq!(open(&root, &state).unwrap(), next);
        let recovery: Value =
            serde_json::from_slice(&fs::read(root.join(".thesis/recovery/1.json")).unwrap())
                .unwrap();
        let mut restored = next.clone();
        restored["assets"]["assets/deleted.png"] = recovery["assets"]["assets/deleted.png"].clone();
        save(&root, &restored, &HashMap::new(), &state).unwrap();
        assert_eq!(fs::read(root.join("assets/deleted.png")).unwrap(), b"abc");
        assert_eq!(
            fs::read(root.join("assets/edited.png")).unwrap(),
            b"externally edited"
        );
        assert_eq!(open(&root, &state).unwrap(), restored);
    }

    #[test]
    fn failed_resource_cleanup_restores_files_already_removed() {
        let temp = tempfile::tempdir().unwrap();
        let template = temp.path().join("template");
        fs::create_dir(&template).unwrap();
        let root = temp.path().join("paper");
        let state = ProjectState::default();
        let previous = serde_json::json!({"schemaVersion":2,"resources":[],"assets":{"assets/a.png":"YWJj", "assets/b.png":"ZGVm"}});
        create(&root, &previous, &template, &state).unwrap();
        let next = serde_json::json!({"schemaVersion":2,"resources":[],"assets":{}});
        let removals = std::cell::Cell::new(0);
        let result = save_with_asset_remover(&root, &next, &HashMap::new(), &state, |path| {
            removals.set(removals.get() + 1);
            if removals.get() == 2 {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "simulated cleanup failure",
                ));
            }
            fs::remove_file(path)
        });
        assert!(result.unwrap_err().contains("simulated cleanup failure"));
        assert_eq!(fs::read(root.join("assets/a.png")).unwrap(), b"abc");
        assert_eq!(fs::read(root.join("assets/b.png")).unwrap(), b"def");
        assert_eq!(open(&root, &state).unwrap(), previous);
        save(&root, &next, &HashMap::new(), &state).unwrap();
        assert_eq!(open(&root, &state).unwrap(), next);
        assert!(!root.join("assets/a.png").exists());
        assert!(!root.join("assets/b.png").exists());
    }
}
