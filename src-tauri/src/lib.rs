mod compiler;
mod project;
use serde_json::Value;
use std::{collections::HashMap, path::PathBuf};
use tauri::Manager;

#[tauri::command]
fn save_text(path: String, contents: String) -> Result<(), String> {
    project::atomic_write(&PathBuf::from(path), contents.as_bytes())
}
#[tauri::command]
fn save_binary(path: String, contents: Vec<u8>) -> Result<(), String> {
    project::atomic_write(&PathBuf::from(path), &contents)
}
#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    std::fs::read_to_string(path).map_err(|e| e.to_string())
}
fn resource(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().resource_dir().map_err(|e| e.to_string())
}

#[tauri::command]
async fn project_create(app: tauri::AppHandle, path: String, project: Value) -> Result<(), String> {
    let template = compiler::template_path(&resource(&app)?)?;
    tauri::async_runtime::spawn_blocking(move || {
        project::create(
            &PathBuf::from(path),
            &project,
            &template,
            &app.state::<project::ProjectState>(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn project_open(app: tauri::AppHandle, path: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        project::open(&PathBuf::from(path), &app.state::<project::ProjectState>())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn project_save(
    app: tauri::AppHandle,
    path: String,
    project: Value,
    files: HashMap<String, String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        project::save(
            &PathBuf::from(path),
            &project,
            &files,
            &app.state::<project::ProjectState>(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn compile_project(
    app: tauri::AppHandle,
    path: String,
    revision: u64,
    files: HashMap<String, String>,
    anonymous: Option<bool>,
    assets: Option<Value>,
) -> Result<compiler::Compilation, String> {
    let resources = resource(&app)?;
    app.state::<compiler::CompilerState>()
        .latest
        .lock()
        .map_err(|e| e.to_string())?
        .insert(path.clone(), revision);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<compiler::CompilerState>();
        let _guard = state.gate.lock().map_err(|e| e.to_string())?;
        if state.latest.lock().map_err(|e| e.to_string())?.get(&path) != Some(&revision) {
            return Err("已跳过过期排版请求".into());
        }
        let binary = compiler::resolve_binary(&resources)?;
        let template = compiler::template_path(&resources)?;
        let snapshot = compiler::snapshot(&path, &files, assets.as_ref(), &template)?;
        compiler::compile(
            &binary,
            snapshot.path(),
            revision,
            anonymous.unwrap_or(false),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn export_project(
    app: tauri::AppHandle,
    path: String,
    files: HashMap<String, String>,
    anonymous: bool,
    output: String,
    assets: Option<Value>,
) -> Result<(), String> {
    let resources = resource(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let binary = compiler::resolve_binary(&resources)?;
        let template = compiler::template_path(&resources)?;
        let snapshot = compiler::snapshot(&path, &files, assets.as_ref(), &template)?;
        compiler::export(&binary, snapshot.path(), anonymous, &PathBuf::from(output))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn native_fragment(
    app: tauri::AppHandle,
    source: String,
    path: Option<String>,
) -> Result<String, String> {
    let resources = resource(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let binary = compiler::resolve_binary(&resources)?;
        compiler::identity(&binary)?;
        let template = compiler::template_path(&resources)?;
        let temp = tempfile::tempdir().map_err(|e| e.to_string())?;
        project::copy_tree(&template.join(".zufe"), &temp.path().join(".zufe"))?;
        if let Some(path) = path.filter(|p| !p.is_empty()) {
            let fonts = PathBuf::from(path).join(".zufe/fonts");
            if fonts.is_dir() { project::copy_tree(&fonts, &temp.path().join(".zufe/fonts"))?; }
        }
        let body = format!("#set page(width: auto, height: auto, margin: 2pt)\n#set text(size: 12pt)\n#show math.equation: set text(font: (\"ZUFE Native Math\", \"Latin Modern Math\"))\n{source}");
        std::fs::write(temp.path().join("main.typ"), body).map_err(|e| e.to_string())?;
        let mut args = vec!["compile".into()];
        args.extend(compiler::compile_args(&binary, temp.path(), false, false));
        args.extend([temp.path().join("main.typ").to_string_lossy().into_owned(), temp.path().join("fragment.svg").to_string_lossy().into_owned()]);
        let (ok, _, errors) = compiler::execute(&binary, &args)?;
        if !ok { return Err(errors); }
        std::fs::read_to_string(temp.path().join("fragment.svg")).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn project_set_fonts(
    app: tauri::AppHandle,
    path: String,
    directory: String,
) -> Result<Value, String> {
    if !path.is_empty() && !PathBuf::from(path).is_dir() {
        return Err("论文文件夹不存在".into());
    }
    let selected = std::fs::canonicalize(&directory).map_err(|e| format!("字体目录不可用：{e}"))?;
    if !selected.is_dir() {
        return Err("请选择字体文件夹".into());
    }
    let settings = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("fonts.json");
    let value = serde_json::json!({"directory": selected});
    project::atomic_write(
        &settings,
        &serde_json::to_vec_pretty(&value).map_err(|e| e.to_string())?,
    )?;
    compiler::set_font_directory(Some(selected))?;
    Ok(value)
}
#[tauri::command]
async fn font_status(app: tauri::AppHandle, path: Option<String>) -> Result<Value, String> {
    let resources = resource(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let binary = compiler::resolve_binary(&resources)?;
        compiler::identity(&binary)?;
        let root = PathBuf::from(path.unwrap_or_default());
        let mut args = vec!["fonts".into()];
        args.extend(compiler::font_args(&binary, &root));
        let (ok, output, error) = compiler::execute(&binary, &args)?;
        if !ok {
            return Err(error);
        }
        let names = String::from_utf8_lossy(&output);
        let missing = compiler::REQUIRED_FONT_FAMILIES
            .into_iter()
            .filter(|name| !names.lines().any(|n| n.trim() == *name))
            .collect::<Vec<_>>();
        Ok(serde_json::json!({"directory": compiler::font_directory(), "missing": missing}))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn font_faces(
    app: tauri::AppHandle,
    path: Option<String>,
) -> Result<Vec<compiler::FontFaceData>, String> {
    let resources = resource(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let binary = compiler::resolve_binary(&resources)?;
        compiler::identity(&binary)?;
        let root = PathBuf::from(path.unwrap_or_default());
        let mut args = vec!["fonts".into(), "--variants".into()];
        args.extend(compiler::font_args(&binary, &root));
        let (ok, output, error) = compiler::execute(&binary, &args)?;
        if !ok {
            return Err(error);
        }
        compiler::font_face_data(&String::from_utf8_lossy(&output))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if let Ok(directory) = app.path().app_local_data_dir() {
                if let Ok(bytes) = std::fs::read(directory.join("fonts.json")) {
                    if let Ok(value) = serde_json::from_slice::<Value>(&bytes) {
                        if let Some(path) = value.get("directory").and_then(Value::as_str) {
                            let _ = compiler::set_font_directory(Some(PathBuf::from(path)));
                        }
                    }
                }
            }
            Ok(())
        })
        .manage(project::ProjectState::default())
        .manage(compiler::CompilerState::default())
        .invoke_handler(tauri::generate_handler![
            save_text,
            save_binary,
            read_text,
            project_create,
            project_open,
            project_save,
            compile_project,
            export_project,
            native_fragment,
            project_set_fonts,
            font_status,
            font_faces
        ])
        .run(tauri::generate_context!())
        .expect("无法启动 ZUFE Thesis Desktop");
}
