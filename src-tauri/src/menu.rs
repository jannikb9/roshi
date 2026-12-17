//! The native menu bar: Tauri's default menus plus "Reload" (⌘R) in the View menu.

use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
use tauri::{App, Manager};

const RELOAD_ID: &str = "reload";

pub fn install(app: &App) -> tauri::Result<()> {
    let handle = app.handle();
    let menu = Menu::default(handle)?;
    for item in menu.items()? {
        if let MenuItemKind::Submenu(submenu) = item {
            if submenu.text()? == "View" {
                let reload = MenuItem::with_id(handle, RELOAD_ID, "Reload", true, Some("CmdOrCtrl+R"))?;
                submenu.insert_items(&[&reload, &PredefinedMenuItem::separator(handle)?], 0)?;
            }
        }
    }
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        if event.id() == RELOAD_ID {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.reload();
            }
        }
    });
    Ok(())
}
