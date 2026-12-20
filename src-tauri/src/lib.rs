mod board;
mod menu;
mod webview;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // First, so that opening the app again reaches the running one.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            menu::install(app)?;
            webview::render_at_display_rate(app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            board::load_board,
            board::save_space,
            board::delete_space,
            board::save_group,
            board::move_group,
            board::delete_group,
            board::save_task,
            board::delete_task,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
