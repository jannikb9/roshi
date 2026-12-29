//! The native menu bar: Tauri's default menus plus "Check for Updates…" and "Settings…" (⌘,) in the
//! app's menu, "Save…" (⌘S) and "Revisions" (⇧⌘S) in the File menu, and "Reload" (⌘R) in the View menu.

use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
use tauri::{App, Emitter, Manager};

const RELOAD_ID: &str = "reload";
const SETTINGS_ID: &str = "settings";
const UPDATES_ID: &str = "check-for-updates";
const SAVE_ID: &str = "save";
const REVISIONS_ID: &str = "revisions";

pub fn install(app: &App) -> tauri::Result<()> {
    let handle = app.handle();
    let menu = Menu::default(handle)?;
    // The app's own menu comes first, with About and a line after it.
    if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.into_iter().next() {
        let settings = MenuItem::with_id(handle, SETTINGS_ID, "Settings…", true, Some("CmdOrCtrl+,"))?;
        let updates = MenuItem::with_id(handle, UPDATES_ID, "Check for Updates…", true, None::<&str>)?;
        app_menu.insert_items(&[&updates, &settings, &PredefinedMenuItem::separator(handle)?], 2)?;
    }
    for item in menu.items()? {
        if let MenuItemKind::Submenu(submenu) = item {
            if submenu.text()? == "View" {
                let reload = MenuItem::with_id(handle, RELOAD_ID, "Reload", true, Some("CmdOrCtrl+R"))?;
                submenu.insert_items(&[&reload, &PredefinedMenuItem::separator(handle)?], 0)?;
            } else if submenu.text()? == "File" {
                let save = MenuItem::with_id(handle, SAVE_ID, "Save…", true, Some("CmdOrCtrl+S"))?;
                let revisions = MenuItem::with_id(handle, REVISIONS_ID, "Revisions", true, Some("CmdOrCtrl+Shift+S"))?;
                submenu.insert_items(&[&save, &revisions, &PredefinedMenuItem::separator(handle)?], 0)?;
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
        } else if event.id() == UPDATES_ID {
            let _ = app.emit("check-for-updates", ());
        } else if event.id() == SAVE_ID {
            let _ = app.emit("open-save", ());
        } else if event.id() == REVISIONS_ID {
            let _ = app.emit("open-revisions", ());
        }
    });
    Ok(())
}
