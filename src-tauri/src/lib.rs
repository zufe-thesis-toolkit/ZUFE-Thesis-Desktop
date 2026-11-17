//! Oleafly's desktop shell, reduced to the local ZUFE thesis services.
mod path_grants;
mod worktree_lock;
pub mod zufe_thesis;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(zufe_thesis::project::ProjectState::default())
        .manage(zufe_thesis::compiler::CompilerState::default())
        .manage(zufe_thesis::PreviewState::default())
        .setup(|app| {
            zufe_thesis::setup(app).map_err(std::io::Error::other)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            path_grants::pick_open_paths,
            path_grants::pick_save_path,
            zufe_thesis::zufe_library_info,
            zufe_thesis::zufe_project_list,
            zufe_thesis::zufe_project_create,
            zufe_thesis::zufe_project_open,
            zufe_thesis::zufe_project_import,
            zufe_thesis::zufe_project_save,
            zufe_thesis::zufe_compile_project,
            zufe_thesis::zufe_record_input_latency,
            zufe_thesis::zufe_read_compiled_pdf,
            zufe_thesis::zufe_export_project,
            zufe_thesis::zufe_native_fragment,
            zufe_thesis::zufe_project_set_fonts,
            zufe_thesis::zufe_font_status,
            zufe_thesis::zufe_font_faces,
        ])
        .build(tauri::generate_context!())
        .expect("无法启动 ZUFE 论文编辑器")
        .run(|app, event| {
            // Native Quit (including Cmd+Q) must use the same save-before-close
            // flow as the window close button. The frontend destroys the window
            // only after its editor transaction has been durably saved.
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                if let Some(window) = app.get_webview_window("main") {
                    api.prevent_exit();
                    let _ = window.close();
                }
            }
        });
}
