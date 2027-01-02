mod artifact;
mod board;
mod cli;
mod due;
mod linear;
mod link;
mod menu;
mod revision;
mod schedule;
mod updates;
mod webview;
mod workspace;

use tauri::Manager;

/// Runs a command an agent gave, if `args` is one, and says with what exit code it ended.
pub fn command(args: &[String]) -> Option<i32> {
    cli::run(args)
}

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
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::default())
        .setup(|app| {
            menu::install(app)?;
            webview::render_at_display_rate(app);
            board::watch(app.handle().clone());
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol(artifact::SCHEME, artifact::serve)
        .invoke_handler(tauri::generate_handler![
            workspace::workspaces,
            workspace::save_workspace,
            workspace::delete_workspace,
            workspace::import_workspace,
            board::load_board,
            board::save_space,
            board::delete_space,
            board::arrange,
            board::save_note,
            board::delete_note,
            board::save_group,
            board::move_space,
            board::move_group,
            board::delete_group,
            board::save_task,
            board::set_task_schedule,
            board::set_task_disabled,
            board::set_task_no_suggestions,
            board::set_task_message,
            board::delete_task,
            board::start_run,
            board::complete_run,
            board::set_run_reviewed,
            board::set_run_useful,
            board::save_action_item,
            board::add_suggestion,
            board::set_action_item_progress,
            board::set_action_item_labels,
            board::delete_action_item,
            due::due_tasks,
            due::set_due_order,
            due::arrange_due,
            due::set_run_limit,
            due::set_run_expiry,
            due::forget_agent,
            revision::revisions,
            revision::save_revision,
            revision::delete_revision,
            revision::preview_restore,
            revision::restore_revision,
            revision::export_board,
            revision::pick_board,
            revision::preview_import,
            revision::import_board,
            linear::linear_teams,
            linear::set_linear_team,
            linear::set_linear_status,
            linear::set_linear_priority,
            linear::linear_connect,
            linear::linear_login,
            linear::linear_login_cancel,
            linear::linear_disconnect,
            linear::create_ticket,
            linear::open_ticket,
            link::open_link,
            updates::check_update,
            updates::download_update,
            updates::install_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
