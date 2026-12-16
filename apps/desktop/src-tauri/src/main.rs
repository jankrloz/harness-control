#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod daemon;
mod http;
mod launch_agent;
mod notifications;
mod tray;

use std::sync::Mutex;

fn main() {
    let child = daemon::spawn_daemon();

    tauri::Builder::default()
        .manage(daemon::DaemonProcess(Mutex::new(child)))
        .setup(|app| {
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
        .run(tauri::generate_context!())
        .expect("error while running harness-control desktop");
}
