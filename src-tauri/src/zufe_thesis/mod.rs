//! Native services for local thesis documents, independent of the application shell.
pub mod compiler;
pub mod library;
mod preview_cache;
pub mod project;
mod worker;
use preview_cache::{PreviewCache, PreviewIdentity};
use serde::Serialize;
use serde_json::Value;
use std::{collections::HashMap, path::PathBuf, sync::Mutex};
use tauri::Manager;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThesisSession {
    project_id: String,
    document_path: &'static str,
    project: Value,
}
fn session(project_id: String, project: Value) -> ThesisSession {
    ThesisSession {
        project_id,
        document_path: ".thesis/document.json",
        project,
    }
}
#[derive(Default)]
pub struct PreviewState(Mutex<PreviewCache>);
fn resource(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().resource_dir().map_err(|e| e.to_string())
}
fn root(project_id: &str) -> Result<PathBuf, String> {
    library::root(project_id)
}
fn require_thesis(project_id: &str) -> Result<PathBuf, String> {
    let root = root(project_id)?;
    if !root.join(".thesis/document.json").is_file() {
        return Err("此项目不是 ZUFE 结构化论文".into());
    }
    Ok(root)
}

pub fn setup(app: &tauri::App) -> Result<(), String> {
    library::setup(app.path().app_local_data_dir().map_err(|e| e.to_string())?)?;
    {
        let directory = library::data()?;
        if let Ok(bytes) = std::fs::read(directory.join("fonts.json")) {
            if let Ok(value) = serde_json::from_slice::<Value>(&bytes) {
                if let Some(path) = value.get("directory").and_then(Value::as_str) {
                    let _ = compiler::set_font_directory(Some(PathBuf::from(path)));
                }
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn zufe_project_list() -> Result<Vec<library::LibraryEntry>, String> {
    library::list()
}

#[tauri::command]
pub fn zufe_library_info() -> Result<Value, String> {
    Ok(serde_json::json!({"directory": library::data()?.join("projects")}))
}

#[tauri::command]
pub async fn zufe_project_import(
    app: tauri::AppHandle,
    directory: String,
) -> Result<ThesisSession, String> {
    crate::path_grants::require_open(&directory)?;
    tauri::async_runtime::spawn_blocking(move || {
        let project_id = library::register(std::path::Path::new(&directory))?;
        let _lock = crate::worktree_lock::ProjectWorktreeLock::exclusive(&project_id)?;
        let document = project::open(
            &require_thesis(&project_id)?,
            &app.state::<project::ProjectState>(),
        )?;
        Ok(session(project_id, document))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn zufe_project_open(
    app: tauri::AppHandle,
    project_id: String,
) -> Result<Option<ThesisSession>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        let root = root(&project_id)?;
        if !root.join(".thesis/document.json").exists() {
            return Ok(None);
        }
        let document = project::open(&root, &app.state::<project::ProjectState>())?;
        Ok(Some(session(project_id, document)))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn zufe_project_create(
    app: tauri::AppHandle,
    name: String,
    project: Value,
    files: HashMap<String, String>,
) -> Result<ThesisSession, String> {
    let template = compiler::template_path(&resource(&app)?)?;
    tauri::async_runtime::spawn_blocking(move || {
        project::validate_project(&project)?;
        let (project_id, root) = library::create(&name)?;
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::exclusive(&project_id)?;
        let initialize = || -> Result<(), String> {
            project::initialize(
                &root,
                &project,
                &template,
                &app.state::<project::ProjectState>(),
            )?;
            project::save(
                &root,
                &project,
                &files,
                &app.state::<project::ProjectState>(),
            )
        };
        if let Err(error) = initialize() {
            // This unique folder was reserved by this call. Never publish a
            // half-created thesis as a successful new library entry.
            let _ = std::fs::remove_dir_all(&root);
            return Err(error);
        }
        Ok(session(project_id, project))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn zufe_project_save(
    app: tauri::AppHandle,
    project_id: String,
    project: Value,
    files: HashMap<String, String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::exclusive(&project_id)?;
        project::save(
            &require_thesis(&project_id)?,
            &project,
            &files,
            &app.state::<project::ProjectState>(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opt-in development instrumentation. No document content is retained, and
/// release builds do not write any timing file.
#[tauri::command]
pub async fn zufe_record_input_latency(
    app: tauri::AppHandle,
    revision: u64,
    input_to_paint_ms: f64,
    timings: Option<HashMap<String, f64>>,
) -> Result<(), String> {
    #[cfg(debug_assertions)]
    {
        use std::{collections::VecDeque, sync::OnceLock};
        static SAMPLES: OnceLock<Mutex<VecDeque<String>>> = OnceLock::new();
        if !input_to_paint_ms.is_finite() || input_to_paint_ms < 0.0 {
            return Err("无效输入耗时".into());
        }
        let directory = app.path().app_cache_dir().map_err(|e| e.to_string())?;
        let mut samples = SAMPLES
            .get_or_init(|| Mutex::new(VecDeque::new()))
            .lock()
            .map_err(|e| e.to_string())?;
        let mut sample =
            serde_json::json!({"revision": revision, "inputToPaintMs": input_to_paint_ms});
        if let Some(timings) = timings {
            for key in [
                "inputToCompilationMs",
                "renderMs",
                "paintWaitMs",
                "generateMs",
                "invokeMs",
                "nativeCompileMs",
                "nativeReadMs",
                "nativeWorkerMs",
                "localFeedback",
                "paragraphReflow",
            ] {
                if let Some(value) = timings
                    .get(key)
                    .filter(|value| value.is_finite() && **value >= 0.0)
                {
                    sample[key] = serde_json::json!(value);
                }
            }
        }
        samples.push_back(format!("{sample}\n"));
        if samples.len() > 256 {
            samples.pop_front();
        }
        std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        std::fs::write(
            directory.join("input-latency.jsonl"),
            samples
                .iter()
                .flat_map(|sample| sample.bytes())
                .collect::<Vec<_>>(),
        )
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(debug_assertions))]
    let _ = (app, revision, input_to_paint_ms, timings);
    Ok(())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)] // Named IPC fields include Tauri's injected app handle.
pub async fn zufe_compile_project(
    app: tauri::AppHandle,
    project_id: String,
    revision: u64,
    base_revision: Option<u64>,
    files: HashMap<String, String>,
    anonymous: Option<bool>,
    assets: Option<Value>,
    reuse_assets: Option<bool>,
) -> Result<compiler::CompilationUpdate, String> {
    if anonymous.unwrap_or(false) {
        return Err("正常预览始终使用实名稿；匿名仅用于导出".into());
    }
    let resources = resource(&app)?;
    let identity = PreviewIdentity::new(revision, compiler::font_generation());
    app.state::<compiler::CompilerState>()
        .latest
        .lock()
        .map_err(|e| e.to_string())?
        .insert(project_id.clone(), revision);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<compiler::CompilerState>();
        let mut workers = state.workers.lock().map_err(|e| e.to_string())?;
        if !identity.is_current(
            state
                .latest
                .lock()
                .map_err(|e| e.to_string())?
                .get(&project_id)
                .copied(),
            compiler::font_generation(),
        ) {
            return Err("已跳过过期排版请求".into());
        }
        let root = require_thesis(&project_id)?;
        let binary = compiler::resolve_binary(&resources)?;
        let usable = workers
            .get_mut(&project_id)
            .is_some_and(|worker| worker.usable(&binary));
        if !usable {
            if reuse_assets.unwrap_or(false) {
                return Err("ZUFE_ASSETS_REQUIRED: 排版服务需要重新接收资源".into());
            }
            let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
            let template = compiler::template_path(&resources)?;
            // Bound retained font/document caches. The UI edits one paper at a time.
            if workers.len() >= 2 {
                workers.clear();
            }
            workers.insert(
                project_id.clone(),
                worker::CompilerWorker::new(&binary, &root, &template, &files, assets.as_ref())?,
            );
        }
        let result = workers
            .get_mut(&project_id)
            .ok_or("排版服务未就绪")?
            .compile_update(
                revision,
                base_revision,
                &files,
                assets.as_ref(),
                reuse_assets.unwrap_or(false),
            )?;
        if !identity.is_current(
            state
                .latest
                .lock()
                .map_err(|e| e.to_string())?
                .get(&project_id)
                .copied(),
            compiler::font_generation(),
        ) {
            return Err("排版结果已过期".into());
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn zufe_read_compiled_pdf(
    app: tauri::AppHandle,
    project_id: String,
    revision: u64,
) -> Result<tauri::ipc::Response, String> {
    let identity = PreviewIdentity::new(revision, compiler::font_generation());
    tauri::async_runtime::spawn_blocking(move || {
        let compiler = app.state::<compiler::CompilerState>();
        let is_current = || {
            compiler.latest.lock().is_ok_and(|latest| {
                identity.is_current(
                    latest.get(&project_id).copied(),
                    compiler::font_generation(),
                )
            })
        };
        if !is_current() {
            return Err("预览版本已改变，请读取当前排版结果".into());
        }
        let cached = {
            let previews = app.state::<PreviewState>();
            let previews = previews.0.lock().map_err(|e| e.to_string())?;
            previews.get(&project_id, identity)
        };
        if let Some(bytes) = cached {
            if !is_current() {
                return Err("预览版本或字体已改变，请读取当前排版结果".into());
            }
            return Ok(tauri::ipc::Response::new(bytes));
        }
        let inputs = {
            let workers = compiler.workers.lock().map_err(|e| e.to_string())?;
            workers
                .get(&project_id)
                .ok_or("论文尚无准确预览，请先排版")?
                .pdf_inputs(identity)?
        };
        let (binary, snapshot) = inputs.snapshot()?;
        let pdf_path = snapshot.path().join("zufe-preview.pdf");
        compiler::export_while(&binary, snapshot.path(), false, &pdf_path, is_current)?;
        let bytes = std::fs::read(pdf_path).map_err(|e| e.to_string())?;
        let latest = compiler.latest.lock().map_err(|e| e.to_string())?;
        if !app
            .state::<PreviewState>()
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .publish(
                project_id.clone(),
                identity,
                latest.get(&project_id).copied(),
                compiler::font_generation(),
                bytes.clone(),
            )
        {
            return Err("预览版本或字体已改变，请读取当前排版结果".into());
        }
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn zufe_export_project(
    app: tauri::AppHandle,
    project_id: String,
    files: HashMap<String, String>,
    anonymous: bool,
    output: String,
    assets: Option<Value>,
) -> Result<(), String> {
    crate::path_grants::require_save(&output)?;
    let resources = resource(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let snapshot = {
            let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
            let root = require_thesis(&project_id)?;
            let template = compiler::template_path(&resources)?;
            compiler::snapshot(&root.to_string_lossy(), &files, assets.as_ref(), &template)?
        };
        compiler::export(
            &compiler::resolve_binary(&resources)?,
            snapshot.path(),
            anonymous,
            &PathBuf::from(output),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn zufe_native_fragment(
    app: tauri::AppHandle,
    source: String,
    project_id: Option<String>,
) -> Result<String, String> {
    let resources = resource(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let binary = compiler::resolve_binary(&resources)?;
        compiler::identity(&binary)?;
        let template = compiler::template_path(&resources)?;
        let temp = tempfile::tempdir().map_err(|e| e.to_string())?;
        project::copy_tree(&template.join(".zufe"), &temp.path().join(".zufe"))?;
        if let Some(project_id) = project_id {
            let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
            let fonts = require_thesis(&project_id)?.join(".zufe/fonts");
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
pub async fn zufe_project_set_fonts(
    project_id: Option<String>,
    directory: String,
) -> Result<Value, String> {
    if let Some(project_id) = project_id {
        require_thesis(&project_id)?;
    }
    crate::path_grants::require_open(&directory)?;
    let selected = std::fs::canonicalize(directory).map_err(|e| format!("字体目录不可用：{e}"))?;
    if !selected.is_dir() {
        return Err("请选择字体文件夹".into());
    }
    let settings = library::data()?.join("fonts.json");
    let value = serde_json::json!({"directory": selected});
    project::atomic_write(
        &settings,
        &serde_json::to_vec_pretty(&value).map_err(|e| e.to_string())?,
    )?;
    compiler::set_font_directory(Some(selected))?;
    Ok(value)
}
#[tauri::command]
pub async fn zufe_font_status(
    app: tauri::AppHandle,
    project_id: Option<String>,
) -> Result<Value, String> {
    let resources = resource(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let binary = compiler::resolve_binary(&resources)?;
        compiler::identity(&binary)?;
        let root = project_id
            .as_deref()
            .map(root)
            .transpose()?
            .unwrap_or_default();
        let mut args = vec!["fonts".into()];
        args.extend(compiler::font_args(&binary, &root));
        let (ok, output, errors) = compiler::execute(&binary, &args)?;
        if !ok {
            return Err(errors);
        }
        let names = String::from_utf8_lossy(&output);
        let missing: Vec<_> = compiler::REQUIRED_FONT_FAMILIES
            .into_iter()
            .filter(|name| !names.lines().any(|n| n.trim() == *name))
            .collect();
        Ok(serde_json::json!({"directory": compiler::font_directory(), "missing": missing}))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn zufe_font_faces(
    app: tauri::AppHandle,
    project_id: Option<String>,
) -> Result<Vec<compiler::FontFaceData>, String> {
    let resources = resource(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let binary = compiler::resolve_binary(&resources)?;
        compiler::identity(&binary)?;
        let root = project_id
            .as_deref()
            .map(root)
            .transpose()?
            .unwrap_or_default();
        let mut args = vec!["fonts".into(), "--variants".into()];
        args.extend(compiler::font_args(&binary, &root));
        let (ok, output, errors) = compiler::execute(&binary, &args)?;
        if !ok {
            return Err(errors);
        }
        compiler::font_face_data(&String::from_utf8_lossy(&output))
    })
    .await
    .map_err(|e| e.to_string())?
}
