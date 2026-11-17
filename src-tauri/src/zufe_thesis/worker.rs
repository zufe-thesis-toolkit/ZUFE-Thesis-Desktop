//! One persistent Typst process and fixed temporary workspace per active paper.
use super::{compiler, preview_cache::PreviewIdentity, project};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        mpsc::{self, Receiver},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

pub struct CompilerWorker {
    child: Child,
    input: ChildStdin,
    replies: Receiver<Result<Value, String>>,
    workspace: Arc<tempfile::TempDir>,
    binary: PathBuf,
    template: PathBuf,
    version: String,
    compatible: bool,
    font_generation: u64,
    files: HashMap<String, String>,
    assets: Option<Value>,
    revision: Option<u64>,
    pages: Vec<String>,
}

impl CompilerWorker {
    pub fn new(
        binary: &Path,
        project_root: &Path,
        template: &Path,
        files: &HashMap<String, String>,
        assets: Option<&Value>,
    ) -> Result<Self, String> {
        // Capture this before resolving any font arguments. A font change
        // during startup must not label an old-font process as the new one.
        let font_generation = compiler::font_generation();
        let (version, compatible) = compiler::identity(binary)?;
        let workspace =
            compiler::snapshot(&project_root.to_string_lossy(), files, assets, template)?;
        let mut args = vec!["compile".into(), "--zufe-server".into()];
        args.extend(compiler::compile_args(
            binary,
            workspace.path(),
            false,
            true,
        ));
        args.extend([
            "--zufe-layout".into(),
            workspace
                .path()
                .join("layout.json")
                .to_string_lossy()
                .into_owned(),
            "--zufe-query".into(),
            compiler::INTROSPECTION.into(),
            workspace
                .path()
                .join("main.typ")
                .to_string_lossy()
                .into_owned(),
            workspace
                .path()
                .join("page-{0p}.svg")
                .to_string_lossy()
                .into_owned(),
        ]);
        let mut command = Command::new(binary);
        command
            .args(args)
            .env("TYPST_ZUFE_COMPAT", "1")
            .env("SOURCE_DATE_EPOCH", "0")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command
            .spawn()
            .map_err(|e| format!("无法启动论文排版服务：{e}"))?;
        let input = child.stdin.take().ok_or("无法连接排版输入")?;
        let stdout = child.stdout.take().ok_or("无法读取排版输出")?;
        let (send, replies) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let reply = line.map_err(|e| e.to_string()).and_then(|line| {
                    serde_json::from_str(&line).map_err(|e| format!("排版服务响应无效：{e}"))
                });
                if send.send(reply).is_err() {
                    break;
                }
            }
        });
        let worker = Self {
            child,
            input,
            replies,
            workspace: Arc::new(workspace),
            binary: binary.into(),
            template: template.into(),
            version,
            compatible,
            font_generation,
            files: files.clone(),
            assets: assets.cloned(),
            revision: None,
            pages: Vec::new(),
        };
        if font_generation != compiler::font_generation() {
            return Err("字体配置已改变，请重新排版".into());
        }
        Ok(worker)
    }

    pub fn usable(&mut self, binary: &Path) -> bool {
        self.binary == binary
            && self.font_generation == compiler::font_generation()
            && matches!(self.child.try_wait(), Ok(None))
    }

    pub fn compile(
        &mut self,
        revision: u64,
        files: &HashMap<String, String>,
        assets: Option<&Value>,
    ) -> Result<compiler::Compilation, String> {
        self.compile_request(revision, files, assets, false)
    }

    fn compile_request(
        &mut self,
        revision: u64,
        files: &HashMap<String, String>,
        assets: Option<&Value>,
        reuse_assets: bool,
    ) -> Result<compiler::Compilation, String> {
        if self.font_generation != compiler::font_generation() {
            return Err("字体配置已改变，请重新排版".into());
        }
        let started = Instant::now();
        let changed = files
            .iter()
            .filter(|(name, content)| self.files.get(*name) != Some(*content))
            .map(|(name, content)| (name.clone(), content.clone()))
            .collect();
        project::write_preview_generated(self.workspace.path(), &changed)?;
        if !reuse_assets && self.assets.as_ref() != assets {
            project::write_assets(self.workspace.path(), assets)?;
            project::prune_assets(self.workspace.path(), self.assets.as_ref(), assets)?;
            self.assets = assets.cloned();
        }
        self.files = files.clone();
        self.revision = None;
        writeln!(self.input, "{}", json!({"revision": revision})).map_err(|e| e.to_string())?;
        self.input.flush().map_err(|e| e.to_string())?;
        let reply = match self.replies.recv_timeout(Duration::from_secs(45)) {
            Ok(reply) => reply?,
            Err(error) => {
                let _ = self.child.kill();
                return Err(format!("论文排版服务未及时响应：{error}；内容仍已保留"));
            }
        };
        if reply["revision"].as_u64() != Some(revision) {
            return Err("排版服务返回了错误的文档版本".into());
        }
        let diagnostics = reply["diagnostics"]
            .as_array()
            .map(|values| {
                values
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        if reply["ok"] != true {
            return Err(diagnostics.join("\n"));
        }
        let reading = Instant::now();
        let mut result = compiler::read_compilation(
            self.workspace.path(),
            revision,
            self.version.clone(),
            self.compatible,
            diagnostics,
        )?;
        result.layout["milliseconds"] = reply["milliseconds"].clone();
        result.layout["readMilliseconds"] = json!(reading.elapsed().as_secs_f64() * 1000.0);
        result.layout["workerMilliseconds"] = json!(started.elapsed().as_secs_f64() * 1000.0);
        if self.font_generation != compiler::font_generation() {
            return Err("字体配置已改变，请重新排版".into());
        }
        self.pages.clone_from(&result.pages);
        self.revision = Some(revision);
        Ok(result)
    }

    pub fn compile_update(
        &mut self,
        revision: u64,
        base_revision: Option<u64>,
        files: &HashMap<String, String>,
        assets: Option<&Value>,
        reuse_assets: bool,
    ) -> Result<compiler::CompilationUpdate, String> {
        let base = self
            .revision
            .filter(|previous| Some(*previous) == base_revision);
        let previous_pages = std::mem::take(&mut self.pages);
        let result = if reuse_assets {
            self.compile_request(revision, files, None, true)?
        } else {
            self.compile(revision, files, assets)?
        };
        Ok(compiler::CompilationUpdate::from_compilation(
            result,
            base.map(|revision| (revision, previous_pages.as_slice())),
        ))
    }

    /// Capture immutable input references under the worker lock. Asset/font
    /// copying happens later, so PDF generation cannot stall an editing request.
    pub fn pdf_inputs(&self, identity: PreviewIdentity) -> Result<PdfInputs, String> {
        if !identity.is_current(self.revision, self.font_generation)
            || identity.font_generation != compiler::font_generation()
        {
            return Err("预览版本或字体已改变，请读取当前排版结果".into());
        }
        Ok(PdfInputs {
            binary: self.binary.clone(),
            workspace: Arc::clone(&self.workspace),
            template: self.template.clone(),
            files: self.files.clone(),
            assets: self.assets.clone(),
        })
    }
}

pub struct PdfInputs {
    binary: PathBuf,
    workspace: Arc<tempfile::TempDir>,
    template: PathBuf,
    files: HashMap<String, String>,
    assets: Option<Value>,
}
impl PdfInputs {
    pub fn snapshot(self) -> Result<(PathBuf, tempfile::TempDir), String> {
        let snapshot = compiler::snapshot(
            &self.workspace.path().to_string_lossy(),
            &self.files,
            self.assets.as_ref(),
            &self.template,
        )?;
        Ok((self.binary, snapshot))
    }
}

impl Drop for CompilerWorker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn preview(revision: u64) -> PreviewIdentity {
        PreviewIdentity::new(revision, compiler::font_generation())
    }

    #[test]
    #[ignore = "requires bundled glyph compiler and ZUFE_FONT_PATH with thesis fonts"]
    fn persistent_glyph_layout_tracks_sources_revisions_and_page_count() {
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../resources");
        let binary = compiler::resolve_binary(&resources).unwrap();
        let template = compiler::template_path(&resources).unwrap();
        let root = tempfile::tempdir().unwrap();
        let main = r#"#import ".zufe/lib.typ": thesis, abstract-cn
#import ".zufe/desktop.typ": desktop-block, desktop-table
#show: thesis.with(info: (title: "字形回归", author: "测试"), references: none)
#abstract-cn[#desktop-block("abstract")[中文摘要重复中文。]]
#desktop-block("heading")[= 标题]

#desktop-block("paragraph")[中文重复中文，*粗体* repeated repeated English.]

#desktop-block("table")[#figure(desktop-table(columns:2,cells:((x:0,y:0,body:[列一]),(x:1,y:0,body:[列二]),(x:0,y:1,body:[重复中文]),(x:1,y:1,body:[123]),)),caption:[题注])]
"#;
        let mut files = HashMap::from([("main.typ".into(), main.into())]);
        let mut worker =
            CompilerWorker::new(&binary, root.path(), &template, &files, None).unwrap();
        let first = worker.compile(1, &files, None).unwrap();
        let first_count = first.pages.len();
        let glyphs = first.layout["pages"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|page| page["glyphs"].as_array().unwrap())
            .collect::<Vec<_>>();
        for block in ["abstract", "heading", "paragraph", "table"] {
            let mapped = glyphs
                .iter()
                .filter(|glyph| {
                    glyph["blockId"] == block
                        && glyph["source"]["file"] == "main.typ"
                        && glyph["source"]["kind"] == "text"
                })
                .collect::<Vec<_>>();
            assert!(
                !mapped.is_empty(),
                "{block} must retain original source spans"
            );
            for glyph in mapped {
                let start = glyph["source"]["start"].as_u64().unwrap() as usize;
                let end = glyph["source"]["end"].as_u64().unwrap() as usize;
                assert_eq!(&main[start..end], glyph["text"].as_str().unwrap());
                assert!(glyph["baselineX"].as_f64().unwrap().is_finite());
                assert!(glyph["height"].as_f64().unwrap() > 0.0);
            }
        }
        let repeated = glyphs
            .iter()
            .filter(|glyph| glyph["blockId"] == "paragraph" && glyph["text"] == "中")
            .map(|glyph| glyph["source"]["start"].as_u64().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(repeated.len(), 2);
        assert_ne!(
            repeated[0], repeated[1],
            "repeated text must not use a text search"
        );

        let warm = worker.compile(2, &files, None).unwrap();
        assert_eq!(first.pages, warm.pages);
        files.insert(
            "main.typ".into(),
            main.replace("中文重复中文", "中文重甲复中文"),
        );
        let edited = worker.compile(3, &files, None).unwrap();
        eprintln!(
            "glyph worker cold={}ms warm={}ms single-character={}ms",
            first.layout["milliseconds"],
            warm.layout["milliseconds"],
            edited.layout["milliseconds"]
        );
        assert!(worker.pdf_inputs(preview(2)).is_err());
        let (_, frozen) = worker.pdf_inputs(preview(3)).unwrap().snapshot().unwrap();
        assert!(std::fs::read_to_string(frozen.path().join("main.typ"))
            .unwrap()
            .contains("重甲复"));

        files.insert("main.typ".into(), format!("{main}\n#unknown_glyph_test()"));
        assert!(worker.compile(4, &files, None).is_err());
        assert!(worker.pdf_inputs(preview(3)).is_err());
        files.insert(
            "main.typ".into(),
            format!("{main}{}", "\n#pagebreak()\n新增页面".repeat(8)),
        );
        let long = worker.compile(5, &files, None).unwrap();
        assert!(long.pages.len() >= 10);
        files.insert("main.typ".into(), main.into());
        let recovered = worker.compile(6, &files, None).unwrap();
        assert_eq!(
            recovered.pages.len(),
            first_count,
            "stale trailing SVGs must not return"
        );
        assert_eq!(recovered.pages, first.pages);
        let delta = worker
            .compile_update(7, Some(6), &files, None, false)
            .unwrap();
        assert_eq!(delta.base_revision, Some(6));
        assert!(delta.pages.iter().all(Option::is_none));
        files.insert(
            "main.typ".into(),
            main.replace("中文重复中文", "中文重复新中文"),
        );
        let edited_delta = worker
            .compile_update(8, Some(7), &files, None, true)
            .unwrap();
        assert_eq!(edited_delta.base_revision, Some(7));
        assert!(edited_delta.pages.iter().any(Option::is_none));
        assert!(edited_delta.pages.iter().any(Option::is_some));
        // A browser that missed a result must receive complete SVGs again.
        let full = worker
            .compile_update(9, Some(6), &files, None, true)
            .unwrap();
        assert_eq!(full.base_revision, None);
        assert!(full.pages.iter().all(Option::is_some));
        let assets = json!({"assets/cache-proof.png": "YWJj"});
        worker
            .compile_update(10, Some(9), &files, Some(&assets), false)
            .unwrap();
        worker
            .compile_update(11, Some(10), &files, None, true)
            .unwrap();
        assert_eq!(worker.assets, Some(assets.clone()));
        let (_, retained) = worker.pdf_inputs(preview(11)).unwrap().snapshot().unwrap();
        assert_eq!(
            std::fs::read(retained.path().join("assets/cache-proof.png")).unwrap(),
            b"abc"
        );
        let replacement = json!({"assets/cache-proof.png": "ZGVm"});
        worker
            .compile_update(12, Some(11), &files, Some(&replacement), false)
            .unwrap();
        worker
            .compile_update(13, Some(12), &files, None, true)
            .unwrap();
        assert_eq!(worker.assets, Some(replacement));
        let (_, updated) = worker.pdf_inputs(preview(13)).unwrap().snapshot().unwrap();
        assert_eq!(
            std::fs::read(updated.path().join("assets/cache-proof.png")).unwrap(),
            b"def"
        );
        let empty_assets = json!({});
        worker
            .compile_update(14, Some(13), &files, Some(&empty_assets), false)
            .unwrap();
        assert!(!worker
            .workspace
            .path()
            .join("assets/cache-proof.png")
            .exists());
        let (_, removed) = worker.pdf_inputs(preview(14)).unwrap().snapshot().unwrap();
        assert!(!removed.path().join("assets/cache-proof.png").exists());
        assert!(worker.usable(&binary));
        worker.child.kill().unwrap();
        worker.child.wait().unwrap();
        assert!(!worker.usable(&binary));
    }
}
