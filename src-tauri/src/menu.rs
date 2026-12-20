//! The native menu bar: Tauri's default menus plus "Settings…" (⌘,) in the app's menu and "Reload"
//! (⌘R) in the View menu.

use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
use tauri::{App, Emitter, Manager};

const RELOAD_ID: &str = "reload";
const SETTINGS_ID: &str = "settings";

pub fn install(app: &App) -> tauri::Result<()> {
    let handle = app.handle();
    let menu = Menu::default(handle)?;
    // The app's own menu comes first, with About and a line after it.
    if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.into_iter().next() {
        let settings = MenuItem::with_id(handle, SETTINGS_ID, "Settings…", true, Some("CmdOrCtrl+,"))?;
        app_menu.insert_items(&[&settings, &PredefinedMenuItem::separator(handle)?], 2)?;
    }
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
        } else if event.id() == SETTINGS_ID {
            let _ = app.emit("open-settings", ());
        }
    });
    Ok(())
}
