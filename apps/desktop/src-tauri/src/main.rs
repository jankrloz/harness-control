#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod daemon;
mod http;
mod launch_agent;
mod notifications;
mod tray;

use std::sync::Mutex;
use tauri::menu::{MenuBuilder, MenuItem, PredefinedMenuItem, SubmenuBuilder};
use tauri::{AppHandle, Manager};

#[tauri::command]
fn send_test_notification() {
    tray::send_test_alert();
}

#[tauri::command]
fn get_launch_at_login() -> bool {
    launch_agent::is_launch_agent_installed()
}

#[tauri::command]
fn set_launch_at_login(app: AppHandle, enabled: bool) -> bool {
    let currently = launch_agent::is_launch_agent_installed();
    let result = if currently != enabled {
        launch_agent::toggle_launch_at_login()
    } else {
        currently
    };
    let handles = app.state::<tray::TrayHandles>();
    let _ = handles.launch_at_login_item.set_checked(result);
    result
}

#[tauri::command]
fn restart_daemon(app: AppHandle) {
    tray::restart_daemon_async(&app);
}

fn setup_app_menu(app: &tauri::App) -> tauri::Result<()> {
    let settings_item = MenuItem::with_id(
        app,
        "menu:settings",
        "Settings…",
        true,
        Some("CmdOrCtrl+,"),
    )?;
    let app_submenu = SubmenuBuilder::new(app, "harness-control")
        .about(None)
        .separator()
        .item(&settings_item)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&PredefinedMenuItem::quit(app, None)?)
        .build()?;

    let edit_submenu = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    let reload_item = MenuItem::with_id(app, "menu:reload", "Reload", true, Some("CmdOrCtrl+R"))?;
    let rescan_item = MenuItem::with_id(
        app,
        "menu:rescan",
        "Rescan All",
        true,
        Some("CmdOrCtrl+Shift+R"),
    )?;
    let home_item = MenuItem::with_id(app, "menu:home", "Home", true, Some("CmdOrCtrl+1"))?;
    let skills_item = MenuItem::with_id(app, "menu:skills", "Skills", true, Some("CmdOrCtrl+2"))?;
    let apm_item = MenuItem::with_id(app, "menu:apm", "APM Packages", true, Some("CmdOrCtrl+3"))?;
    let hooks_item =
        MenuItem::with_id(app, "menu:hooks", "Hooks Audit", true, Some("CmdOrCtrl+4"))?;
    let notifications_item = MenuItem::with_id(
        app,
        "menu:notifications",
        "Notifications Center",
        true,
        Some("CmdOrCtrl+5"),
    )?;

    let view_submenu = SubmenuBuilder::new(app, "View")
        .item(&reload_item)
        .item(&rescan_item)
        .separator()
        .item(&home_item)
        .item(&skills_item)
        .item(&apm_item)
        .item(&hooks_item)
        .item(&notifications_item)
        .build()?;

    let window_submenu = SubmenuBuilder::new(app, "Window")
        .minimize()
        .close_window()
        .build()?;

    let menu = MenuBuilder::new(app)
        .item(&app_submenu)
        .item(&edit_submenu)
        .item(&view_submenu)
        .item(&window_submenu)
        .build()?;

    app.set_menu(menu)?;
    app.on_menu_event(|app, event| match event.id.as_ref() {
        "menu:settings" => tray::show_main_window(app, Some("#/settings")),
        "menu:reload" => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.eval("window.location.reload();");
            }
        }
        "menu:rescan" => tray::trigger_check_now(app),
        "menu:home" => tray::show_main_window(app, Some("#/home")),
        "menu:skills" => tray::show_main_window(app, Some("#/skills")),
        "menu:apm" => tray::show_main_window(app, Some("#/apm")),
        "menu:hooks" => tray::show_main_window(app, Some("#/primitives/hook")),
        "menu:notifications" => tray::show_main_window(app, Some("#/outdated")),
        _ => {}
    });

    Ok(())
}

fn main() {
    let child = daemon::spawn_daemon();

    tauri::Builder::default()
        .manage(daemon::DaemonProcess(Mutex::new(child)))
        .invoke_handler(tauri::generate_handler![
            send_test_notification,
            get_launch_at_login,
            set_launch_at_login,
            restart_daemon,
        ])
        .setup(|app| {
            setup_app_menu(app)?;
            notifications::init_notifications(app.handle().clone());
            tray::setup_tray(app)?;
            tray::spawn_status_poller(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building harness-control desktop")
        .run(|_app_handle, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } = _event
            {
                tray::show_main_window(_app_handle, None);
            }
        });
}
