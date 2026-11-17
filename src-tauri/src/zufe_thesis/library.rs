//! Local thesis folders and explicitly imported project registrations.
use super::project;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::OnceLock,
    time::UNIX_EPOCH,
};

static DATA: OnceLock<PathBuf> = OnceLock::new();

pub fn setup(default: PathBuf) -> Result<(), String> {
    let directory = std::env::var_os("ZUFE_DATA_DIR")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or(default);
    fs::create_dir_all(directory.join("projects")).map_err(|e| e.to_string())?;
    let directory = directory.canonicalize().map_err(|e| e.to_string())?;
    DATA.set(directory)
        .map_err(|_| "论文库已经初始化".to_string())
}

pub fn data() -> Result<&'static Path, String> {
    DATA.get()
        .map(PathBuf::as_path)
        .ok_or_else(|| "论文库尚未初始化".into())
}

pub fn validate_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err("无效的论文编号".into());
    }
    Ok(())
}

fn real_directory(path: &Path) -> Result<PathBuf, String> {
    let metadata = fs::symlink_metadata(path).map_err(|e| format!("论文文件夹不可用：{e}"))?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("论文文件夹不能是符号链接".into());
    }
    path.canonicalize().map_err(|e| e.to_string())
}

fn read_json(path: &Path) -> Result<Value, String> {
    serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn resolve_at(data: &Path, id: &str) -> Result<PathBuf, String> {
    validate_id(id)?;
    let managed = data.join("projects").join(id);
    if managed.exists() {
        let projects = real_directory(&data.join("projects"))?;
        let path = real_directory(&managed)?;
        if path.parent() != Some(projects.as_path()) {
            return Err("论文路径超出论文库".into());
        }
        return Ok(path);
    }
    let imported = data.join("imports").join(format!("{id}.json"));
    if imported.exists() {
        let record: ImportRecord =
            serde_json::from_value(read_json(&imported)?).map_err(|e| e.to_string())?;
        return real_directory(&record.directory);
    }
    Err("找不到此论文，请重新打开论文文件夹".into())
}

pub fn root(id: &str) -> Result<PathBuf, String> {
    resolve_at(data()?, id)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryEntry {
    pub project_id: String,
    pub name: String,
    pub updated_at: u64,
}

#[derive(Serialize, Deserialize)]
struct ImportRecord {
    directory: PathBuf,
}

fn paper_name(document: &Value) -> String {
    if let Some(title) = document
        .pointer("/info/title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|title| !title.is_empty())
    {
        return title.into();
    }
    let degree = document.pointer("/info/degree").and_then(Value::as_str);
    match (
        degree,
        document
            .pointer("/info/reportStyle")
            .and_then(Value::as_u64)
            .unwrap_or(0),
    ) {
        (Some("master"), _) => "硕士学位论文",
        (Some("doctor"), _) => "博士学位论文",
        (_, 1) => "本科专业实践一",
        (_, 2) => "本科专业实践二",
        _ => "本科毕业论文",
    }
    .into()
}

fn entry_at(data: &Path, id: &str) -> Result<LibraryEntry, String> {
    let root = resolve_at(data, id)?;
    let document_path = root.join(".thesis/document.json");
    let document = read_json(&document_path)?;
    project::validate_project(&document)?;
    let updated_at = fs::metadata(document_path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(LibraryEntry {
        project_id: id.into(),
        name: paper_name(&document),
        updated_at,
    })
}

fn list_at(data: &Path) -> Result<Vec<LibraryEntry>, String> {
    let mut ids = std::collections::BTreeSet::new();
    for folder in ["projects", "imports"] {
        let entries = match fs::read_dir(data.join(folder)) {
            Ok(v) => v,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e.to_string()),
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = if folder == "imports" {
                path.file_stem()
            } else {
                path.file_name()
            };
            if let Some(id) = name.and_then(|v| v.to_str()) {
                ids.insert(id.to_owned());
            }
        }
    }
    let mut entries: Vec<_> = ids
        .into_iter()
        .filter_map(|id| entry_at(data, &id).ok())
        .collect();
    entries.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(entries)
}

pub fn list() -> Result<Vec<LibraryEntry>, String> {
    list_at(data()?)
}

fn validate_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 200 {
        return Err("论文名称须为 1—200 个字".into());
    }
    Ok(name)
}

pub fn create(name: &str) -> Result<(String, PathBuf), String> {
    let name = validate_name(name)?;
    let id = uuid::Uuid::new_v4().to_string();
    let root = data()?.join("projects").join(&id);
    fs::create_dir(&root).map_err(|e| e.to_string())?;
    if let Err(error) = project::atomic_write(
        &root.join("project.json"),
        &serde_json::to_vec_pretty(&json!({"schemaVersion":1,"name":name})).unwrap(),
    ) {
        let _ = fs::remove_dir(&root);
        return Err(error);
    }
    Ok((id, root))
}

fn register_at(data: &Path, directory: &Path) -> Result<String, String> {
    let directory = real_directory(directory)?;
    project::open(&directory, &project::ProjectState::default())?;
    for entry in list_at(data)? {
        if resolve_at(data, &entry.project_id)? == directory {
            return Ok(entry.project_id);
        }
    }
    let id = format!("local-{}", uuid::Uuid::new_v4());
    let record = ImportRecord { directory };
    project::atomic_write(
        &data.join("imports").join(format!("{id}.json")),
        &serde_json::to_vec_pretty(&record).map_err(|e| e.to_string())?,
    )?;
    Ok(id)
}
pub fn register(directory: &Path) -> Result<String, String> {
    register_at(data()?, directory)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn thesis(root: &Path, name: &str) {
        fs::create_dir_all(root.join(".thesis")).unwrap();
        let document =
            serde_json::to_vec(&json!({"schemaVersion":2,"resources":[],"info":{"title":name}}))
                .unwrap();
        fs::write(root.join(".thesis/document.json"), &document).unwrap();
        fs::write(
            root.join(".thesis/generated-hashes.json"),
            serde_json::to_vec(&json!({".thesis/document.json": project::digest(&document)}))
                .unwrap(),
        )
        .unwrap();
        fs::write(
            root.join("project.json"),
            serde_json::to_vec(&json!({"name":name})).unwrap(),
        )
        .unwrap();
    }
    #[test]
    fn managed_theses_are_listed_by_id_and_name() {
        let data = tempfile::tempdir().unwrap();
        thesis(&data.path().join("projects/paper-123"), "我的论文");
        fs::create_dir_all(data.path().join("projects/unrelated")).unwrap();
        let entries = list_at(data.path()).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].project_id, "paper-123");
        assert_eq!(entries[0].name, "我的论文");
    }
    #[test]
    fn imports_are_stable_and_leave_original_document_untouched() {
        let data = tempfile::tempdir().unwrap();
        let external = tempfile::tempdir().unwrap();
        thesis(external.path(), "外部论文");
        let before = fs::read(external.path().join(".thesis/document.json")).unwrap();
        let first = register_at(data.path(), external.path()).unwrap();
        assert_eq!(first, register_at(data.path(), external.path()).unwrap());
        assert_eq!(
            resolve_at(data.path(), &first).unwrap(),
            external.path().canonicalize().unwrap()
        );
        assert_eq!(
            before,
            fs::read(external.path().join(".thesis/document.json")).unwrap()
        );
        assert_eq!(list_at(data.path()).unwrap()[0].name, "外部论文");
    }
    #[test]
    fn titles_follow_saved_document_and_empty_titles_use_the_document_type() {
        let data = tempfile::tempdir().unwrap();
        let paper = data.path().join("projects/current-paper");
        thesis(&paper, "创建标题");
        assert_eq!(list_at(data.path()).unwrap()[0].name, "创建标题");
        fs::write(paper.join(".thesis/document.json"), serde_json::to_vec(&json!({"schemaVersion":2,"resources":[],"info":{"title":" 新标题 ","degree":"master","reportStyle":0}})).unwrap()).unwrap();
        assert_eq!(list_at(data.path()).unwrap()[0].name, "新标题");
        for (degree, style, expected) in [
            ("bachelor", 0, "本科毕业论文"),
            ("bachelor", 1, "本科专业实践一"),
            ("bachelor", 2, "本科专业实践二"),
            ("master", 0, "硕士学位论文"),
            ("doctor", 0, "博士学位论文"),
        ] {
            assert_eq!(
                paper_name(&json!({"info":{"title":"  ","degree":degree,"reportStyle":style}})),
                expected
            );
        }
    }
    #[test]
    fn unsafe_ids_and_non_theses_cannot_be_opened() {
        let data = tempfile::tempdir().unwrap();
        for id in ["../secret", "a/b", "a\\b", "", "."] {
            assert!(resolve_at(data.path(), id).is_err());
        }
        let external = tempfile::tempdir().unwrap();
        assert!(register_at(data.path(), external.path()).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn managed_directory_symlinks_cannot_escape_the_library() {
        let data = tempfile::tempdir().unwrap();
        let external = tempfile::tempdir().unwrap();
        thesis(external.path(), "外部");
        fs::create_dir(data.path().join("projects")).unwrap();
        std::os::unix::fs::symlink(external.path(), data.path().join("projects/escape")).unwrap();
        assert!(resolve_at(data.path(), "escape").is_err());
    }
}
