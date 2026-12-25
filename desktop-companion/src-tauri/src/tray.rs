use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager};

pub const MENU_OPEN: &str = "open_companion";
pub const MENU_STOP_CAPTURE: &str = "stop_capture";
pub const MENU_KILL_SWITCH: &str = "kill_switch_stop";
pub const MENU_QUIT: &str = "disconnect_quit";

pub fn build_system_tray(app: &AppHandle) -> tauri::Result<()> {
    let open_item = MenuItem::with_id(app, MENU_OPEN, "Open RAVION Companion", true, None::<&str>)?;
    let stop_cap_item = MenuItem::with_id(app, MENU_STOP_CAPTURE, "Stop Capture", true, None::<&str>)?;
    let kill_item = MenuItem::with_id(app, MENU_KILL_SWITCH, "Stop — Kill Switch (Esc×2)", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, "Disconnect & Quit", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&open_item, &stop_cap_item, &kill_item, &quit_item])?;

    let _tray = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("RAVION Desktop Companion — Press Esc twice to Stop")
        .on_menu_event(|app, event| match event.id.as_ref() {
            MENU_OPEN => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            MENU_STOP_CAPTURE => {
                let _ = app.emit("ravion://stop-capture", ());
            }
            MENU_KILL_SWITCH => {
                let _ = app.emit("ravion://kill-switch-triggered", "Tray Stop button");
            }
            MENU_QUIT => {
                let _ = app.emit("ravion://disconnect-and-quit", ());
                app.exit(0);
            }
            _ => {}
        })
        .build(app)?;

    Ok(())
}
