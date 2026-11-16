//! One persistent Typst process and fixed temporary workspace per active paper.
use super::{compiler, project};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc::{self, Receiver},
    thread,
    time::Duration,
};

pub struct CompilerWorker {
    child: Child,
    input: ChildStdin,
    replies: Receiver<Result<Value, String>>,
    workspace: tempfile::TempDir,
    binary: PathBuf,
    template: PathBuf,
    version: String,
    compatible: bool,
    font_generation: u64,
    files: HashMap<String, String>,
    assets: Option<Value>,
    revision: Option<u64>,
}

impl CompilerWorker {
    pub fn new(
        binary: &Path,
        project_root: &Path,
        template: &Path,
        files: &HashMap<String, String>,
        assets: Option<&Value>,
    ) -> Result<Self, String> {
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
        Ok(Self {
            child,
            input,
            replies,
            workspace,
            binary: binary.into(),
            template: template.into(),
            version,
            compatible,
            font_generation: compiler::font_generation(),
            files: files.clone(),
            assets: assets.cloned(),
            revision: None,
        })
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
        let changed = files
            .iter()
            .filter(|(name, content)| self.files.get(*name) != Some(*content))
            .map(|(name, content)| (name.clone(), content.clone()))
            .collect();
        project::write_generated(self.workspace.path(), &changed)?;
        if self.assets.as_ref() != assets {
            project::write_assets(self.workspace.path(), assets)?;
        }
        self.files = files.clone();
        self.assets = assets.cloned();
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
        let mut result = compiler::read_compilation(
            self.workspace.path(),
            revision,
            self.version.clone(),
            self.compatible,
            diagnostics,
        )?;
        result.layout["milliseconds"] = reply["milliseconds"].clone();
        self.revision = Some(revision);
        Ok(result)
    }

    /// Freeze PDF inputs while holding the worker lock, then release the lock
    /// before the slower PDF process runs. It cannot block the next edit.
    pub fn pdf_snapshot(&self, revision: u64) -> Result<(PathBuf, tempfile::TempDir), String> {
        if self.revision != Some(revision) {
            return Err("预览版本已改变，请读取当前排版结果".into());
        }
        let snapshot = compiler::snapshot(
            &self.workspace.path().to_string_lossy(),
            &self.files,
            self.assets.as_ref(),
            &self.template,
        )?;
        Ok((self.binary.clone(), snapshot))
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
        assert!(worker.pdf_snapshot(2).is_err());
        let (_, frozen) = worker.pdf_snapshot(3).unwrap();
        assert!(std::fs::read_to_string(frozen.path().join("main.typ"))
            .unwrap()
            .contains("重甲复"));

        files.insert("main.typ".into(), format!("{main}\n#unknown_glyph_test()"));
        assert!(worker.compile(4, &files, None).is_err());
        assert!(worker.pdf_snapshot(3).is_err());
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
        assert!(worker.usable(&binary));
        worker.child.kill().unwrap();
        worker.child.wait().unwrap();
        assert!(!worker.usable(&binary));
    }
}
