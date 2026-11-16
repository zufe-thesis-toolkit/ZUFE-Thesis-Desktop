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
        .or_else(|| project.get("version"))
        .and_then(Value::as_u64)
        .ok_or("论文缺少格式版本")?;
    if version != 1 {
        return Err(format!("不支持的论文格式版本：{version}"));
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
        .insert(root.clone(), collect_tracked(&root)?);
    Ok(project)
}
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
    state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .insert(root.clone(), collect_tracked(&root)?);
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
pub fn write_generated(root: &Path, files: &HashMap<String, String>) -> Result<(), String> {
    for (name, contents) in files {
        let rel = relative(name)?;
        if name != "main.typ" && name != "references.bib" && !rel.starts_with("chapters") {
            return Err(format!("不允许写入生成文件：{name}"));
        }
        atomic_write(&safe_target(root, &rel)?, contents.as_bytes())?;
    }
    Ok(())
}
pub fn save(
    path: &Path,
    project: &Value,
    files: &HashMap<String, String>,
    state: &ProjectState,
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
    write_assets(&root, project.get("assets"))?;
    let document_path = safe_target(&root, Path::new(".thesis/document.json"))?;
    if document_path.exists() {
        let old = fs::read(&document_path).map_err(|e| e.to_string())?;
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
        atomic_write(&recovery.join("1.json"), &old)?;
    }
    // Commit authoritative data first. Generated output is recoverable.
    atomic_write(
        &document_path,
        &serde_json::to_vec_pretty(project).map_err(|e| e.to_string())?,
    )?;
    let result = write_generated(&root, files);
    states.insert(root.clone(), collect_tracked(&root)?);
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
        let first = serde_json::json!({"schemaVersion":1,"title":"旧"});
        create(&root, &first, &template, &state).unwrap();
        let changed = serde_json::json!({"schemaVersion":1,"title":"新"});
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
    fn rejects_unsupported_project() {
        assert!(validate_project(&serde_json::json!({"schemaVersion":2})).is_err());
    }
}
