use crate::daemon::{ensure_daemon_running, kill_daemon};
use crate::http::{
    ack_all_notifications, fetch_health, fetch_notifications, trigger_rescan, NotificationItem,
};
use crate::launch_agent::{is_launch_agent_installed, toggle_launch_at_login};
use crate::notifications::send_macos_notification;
use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager, Wry};

const POLL_INTERVAL_SECS: u64 = 30;

#[derive(Clone)]
pub struct TrayHandles {
    daemon_item: MenuItem<Wry>,
    outdated_item: MenuItem<Wry>,
    broken_hooks_item: MenuItem<Wry>,
    launch_at_login_item: CheckMenuItem<Wry>,
    seen_outdated_ids: Arc<Mutex<HashSet<String>>>,
}

fn show_main_window(app: &AppHandle, hash: Option<&str>) {
    ensure_daemon_running(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        if let Some(target_hash) = hash {
            let js = format!("window.location.hash = {};", serde_json::json!(target_hash));
            let _ = window.eval(&js);
        }
    }
}

pub fn refresh_tray_status(app: &AppHandle, notify_on_new: bool, notify_if_manual_empty: bool) {
    let handles = app.state::<TrayHandles>();
    let health = fetch_health();
    let notifications = fetch_notifications();

    let Some(health_data) = health else {
        let _ = handles.daemon_item.set_text("Daemon: Offline");
        let _ = handles.outdated_item.set_text("Outdated: —");
        let _ = handles.broken_hooks_item.set_text("Broken hooks: —");
        if let Some(tray) = app.tray_by_id("main-tray") {
            let _ = tray.set_tooltip(Some("harness-control · Daemon Offline"));
            #[cfg(target_os = "macos")]
            let _ = tray.set_title(None::<&str>);
        }
        return;
    };

    let version_tag = if health_data.version.is_empty() {
        "online".to_string()
    } else {
        format!("v{}", health_data.version)
    };
    let _ = handles
        .daemon_item
        .set_text(format!("Daemon: Online ({version_tag})"));

    let (outdated_total, broken_hooks, items) = match notifications {
        Some(n) => (
            n.outdated_skills_count + n.outdated_apm_count,
            n.broken_hooks_count,
            n.items,
        ),
        None => (
            health_data.outdated_count,
            health_data.broken_hooks_count,
            Vec::new(),
        ),
    };

    let item_word = if outdated_total == 1 { "item" } else { "items" };
    let _ = handles
        .outdated_item
        .set_text(format!("Outdated: {outdated_total} {item_word}"));
    let _ = handles
        .broken_hooks_item
        .set_text(format!("Broken hooks: {broken_hooks}"));

    if let Some(tray) = app.tray_by_id("main-tray") {
        let tooltip = format!(
            "harness-control ({version_tag}) · Outdated: {outdated_total} · Broken hooks: {broken_hooks}"
        );
        let _ = tray.set_tooltip(Some(&tooltip));
        #[cfg(target_os = "macos")]
        {
            let title = match (outdated_total > 0, broken_hooks > 0) {
                (true, true) => Some(format!(" {outdated_total} !{broken_hooks}")),
                (true, false) => Some(format!(" {outdated_total}")),
                (false, true) => Some(format!(" !{broken_hooks}")),
                (false, false) => None,
            };
            let _ = tray.set_title(title.as_deref());
        }
    }

    if notify_on_new {
        let mut newly_detected: Vec<NotificationItem> = Vec::new();
        if let Ok(mut seen) = handles.seen_outdated_ids.lock() {
            for item in &items {
                if item.acknowledged {
                    continue;
                }
                if (item.kind == "outdated-skill" || item.kind == "outdated-apm")
                    && !seen.contains(&item.id)
                {
                    seen.insert(item.id.clone());
                    newly_detected.push(item.clone());
                }
            }
        }

        if !newly_detected.is_empty() {
            let count = newly_detected.len();
            let preview_names = newly_detected
                .iter()
                .take(3)
                .map(|i| {
                    if !i.item_name.is_empty() {
                        i.item_name.as_str()
                    } else {
                        i.title.as_str()
                    }
                })
                .collect::<Vec<_>>()
                .join(", ");
            let suffix = if count > 3 {
                format!(" (+{} more)", count - 3)
            } else {
                String::new()
            };
            send_macos_notification(
                "harness-control",
                &format!("{count} outdated item{}", if count == 1 { "" } else { "s" }),
                &format!("{preview_names}{suffix}"),
            );
        } else if notify_if_manual_empty && outdated_total == 0 && broken_hooks == 0 {
            send_macos_notification(
                "harness-control",
                "All harnesses up to date",
                "No outdated skills, APM dependencies, or broken hooks.",
            );
        }
    }
}

pub fn spawn_status_poller(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(2));
        loop {
            refresh_tray_status(&app, true, false);
            std::thread::sleep(Duration::from_secs(POLL_INTERVAL_SECS));
        }
    });
}

fn handle_menu_event(app: &AppHandle, id: &str) {
    match id {
        "open" => show_main_window(app, None),
        "open-hooks" | "status-hooks" => show_main_window(app, Some("#/primitives/hook")),
        "open-outdated" | "status-outdated" => show_main_window(app, Some("#/outdated")),
        "check-now" => {
            let app_handle = app.clone();
            std::thread::spawn(move || {
                ensure_daemon_running(&app_handle);
                let _ = trigger_rescan();
                refresh_tray_status(&app_handle, true, true);
            });
        }
        "ack-all" => {
            let app_handle = app.clone();
            std::thread::spawn(move || {
                ensure_daemon_running(&app_handle);
                let _ = ack_all_notifications();
                refresh_tray_status(&app_handle, false, false);
            });
        }
        "launch-at-login" => {
            let enabled = toggle_launch_at_login();
            let handles = app.state::<TrayHandles>();
            let _ = handles.launch_at_login_item.set_checked(enabled);
        }
        "restart" => {
            let app_handle = app.clone();
            std::thread::spawn(move || {
                kill_daemon(&app_handle);
                std::thread::sleep(Duration::from_millis(250));
                ensure_daemon_running(&app_handle);
                std::thread::sleep(Duration::from_millis(800));
                refresh_tray_status(&app_handle, false, false);
            });
        }
        "quit" => {
            kill_daemon(app);
            app.exit(0);
        }
        _ => {}
    }
}

pub fn setup_tray(app: &App) -> tauri::Result<()> {
    let daemon_item = MenuItem::with_id(
        app,
        "status-daemon",
        "Daemon: Checking...",
        false,
        None::<&str>,
    )?;
    let outdated_item =
        MenuItem::with_id(app, "status-outdated", "Outdated: —", true, None::<&str>)?;
    let broken_hooks_item =
        MenuItem::with_id(app, "status-hooks", "Broken hooks: —", true, None::<&str>)?;
    let sep_status = PredefinedMenuItem::separator(app)?;

    let open_item = MenuItem::with_id(app, "open", "Open harness-control", true, None::<&str>)?;
    let open_hooks_item =
        MenuItem::with_id(app, "open-hooks", "Open Hooks Audit", true, None::<&str>)?;
    let open_outdated_item =
        MenuItem::with_id(app, "open-outdated", "Open Outdated", true, None::<&str>)?;
    let check_now_item = MenuItem::with_id(
        app,
        "check-now",
        "Check for Outdated Now",
        true,
        None::<&str>,
    )?;
    let ack_all_item =
        MenuItem::with_id(app, "ack-all", "Acknowledge All Alerts", true, None::<&str>)?;
    let sep_actions = PredefinedMenuItem::separator(app)?;

    let launch_at_login_item = CheckMenuItem::with_id(
        app,
        "launch-at-login",
        "Launch at Login",
        true,
        is_launch_agent_installed(),
        None::<&str>,
    )?;
    let restart_item = MenuItem::with_id(app, "restart", "Restart Daemon", true, None::<&str>)?;
    let sep_quit = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit harness-control", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &daemon_item,
            &outdated_item,
            &broken_hooks_item,
            &sep_status,
            &open_item,
            &open_hooks_item,
            &open_outdated_item,
            &check_now_item,
            &ack_all_item,
            &sep_actions,
            &launch_at_login_item,
            &restart_item,
            &sep_quit,
            &quit_item,
        ],
    )?;

    app.manage(TrayHandles {
        daemon_item,
        outdated_item,
        broken_hooks_item,
        launch_at_login_item: launch_at_login_item.clone(),
        seen_outdated_ids: Arc::new(Mutex::new(HashSet::new())),
    });

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("harness-control")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| handle_menu_event(app, event.id.as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle(), None);
            }
        });

    if let Ok(tray_icon) = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-icon.png"))
    {
        builder = builder.icon(tray_icon).icon_as_template(true);
    } else if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    let _tray = builder.build(app)?;
    Ok(())
}
