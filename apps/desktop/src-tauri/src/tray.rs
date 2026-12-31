use crate::daemon::{ensure_daemon_running, kill_daemon};
use crate::http::{
    ack_all_notifications, fetch_config, fetch_health, fetch_notifications, trigger_rescan,
    update_desktop_notifications, AppConfigResponse, NotificationItem,
};
use crate::launch_agent::{is_launch_agent_installed, toggle_launch_at_login};
use crate::notifications::send_context_notification;
use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{App, AppHandle, Manager, Wry};

const POLL_INTERVAL_SECS: u64 = 60;

type StatusFingerprint = (Option<String>, usize, usize);

#[derive(Clone)]
pub struct TrayHandles {
    daemon_item: MenuItem<Wry>,
    last_scan_item: MenuItem<Wry>,
    outdated_item: MenuItem<Wry>,
    broken_hooks_item: MenuItem<Wry>,
    broken_links_item: MenuItem<Wry>,
    desktop_notifications_item: CheckMenuItem<Wry>,
    pub launch_at_login_item: CheckMenuItem<Wry>,
    seen_item_ids: Arc<Mutex<HashSet<String>>>,
    last_fingerprint: Arc<Mutex<Option<StatusFingerprint>>>,
    cached_config: Arc<Mutex<AppConfigResponse>>,
}

fn url_encode_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    out
}

fn format_last_scan(ts: Option<&str>) -> String {
    match ts {
        Some(value) if !value.is_empty() => {
            if let Some((_, time_part)) = value.split_once('T') {
                let hhmm = time_part.chars().take(5).collect::<String>();
                format!("Last scan: {hhmm} UTC")
            } else {
                format!("Last scan: {value}")
            }
        }
        _ => "Last scan: pending".to_string(),
    }
}

fn notification_identifier(prefix: &str) -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("hc-{prefix}-{secs}")
}

fn resolve_target_hash(items: &[NotificationItem]) -> String {
    if items.is_empty() {
        return "#/outdated".to_string();
    }
    let first_kind = items[0].kind.as_str();
    let all_same_kind = items.iter().all(|i| i.kind == first_kind);
    if !all_same_kind {
        return "#/outdated".to_string();
    }
    match first_kind {
        "broken-hook" => "#/primitives/hook".to_string(),
        "outdated-apm" => "#/apm".to_string(),
        "broken-symlink" => "#/cleanup".to_string(),
        "outdated-skill" => {
            if items.len() == 1 && !items[0].item_id.is_empty() {
                format!("#/skills/{}", url_encode_component(&items[0].item_id))
            } else {
                "#/outdated/outdated-skill".to_string()
            }
        }
        _ => "#/outdated".to_string(),
    }
}

pub fn show_main_window(app: &AppHandle, hash: Option<&str>) {
    ensure_daemon_running(app);
    #[cfg(target_os = "macos")]
    {
        let _ = app.show();
    }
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

pub fn refresh_tray_status(
    app: &AppHandle,
    notify_on_new: bool,
    notify_if_manual_empty: bool,
    force_fetch: bool,
) {
    let handles = app.state::<TrayHandles>();
    let Some(health_data) = fetch_health() else {
        let _ = handles.daemon_item.set_text("Daemon: Offline");
        let _ = handles.last_scan_item.set_text("Last scan: —");
        let _ = handles.outdated_item.set_text("Outdated: —");
        let _ = handles.broken_hooks_item.set_text("Broken hooks: —");
        let _ = handles.broken_links_item.set_text("Broken links: —");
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
    let status_suffix = if health_data.rescan_in_progress {
        " · scanning"
    } else {
        ""
    };
    let _ = handles
        .daemon_item
        .set_text(format!("Daemon: Online ({version_tag}{status_suffix})"));
    let _ = handles
        .last_scan_item
        .set_text(format_last_scan(health_data.last_scan_at.as_deref()));

    let fingerprint: StatusFingerprint = (
        health_data.last_scan_at.clone(),
        health_data.notifications_count,
        health_data.unread_notifications_count,
    );

    let should_fetch_details = force_fetch
        || handles
            .last_fingerprint
            .lock()
            .map(|prev| prev.as_ref() != Some(&fingerprint))
            .unwrap_or(true);

    if !should_fetch_details && !notify_if_manual_empty {
        return;
    }

    if let Ok(mut prev) = handles.last_fingerprint.lock() {
        *prev = Some(fingerprint);
    }

    let config = match fetch_config() {
        Some(cfg) => {
            if let Ok(mut cached) = handles.cached_config.lock() {
                *cached = cfg.clone();
            }
            cfg
        }
        None => handles
            .cached_config
            .lock()
            .map(|c| c.clone())
            .unwrap_or_default(),
    };
    let _ = handles
        .desktop_notifications_item
        .set_checked(config.desktop_notifications_enabled);

    let notifications = fetch_notifications();
    let (outdated_total, broken_hooks, broken_links, items) = match notifications {
        Some(n) => (
            n.outdated_skills_count + n.outdated_apm_count,
            n.broken_hooks_count,
            n.broken_symlinks_count,
            n.items,
        ),
        None => (
            health_data.outdated_count,
            health_data.broken_hooks_count,
            0,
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
    let _ = handles
        .broken_links_item
        .set_text(format!("Broken links: {broken_links}"));

    if let Some(tray) = app.tray_by_id("main-tray") {
        let tooltip = format!(
            "harness-control ({version_tag}) · Outdated: {outdated_total} · Broken hooks: {broken_hooks} · Broken links: {broken_links}"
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

    if notify_on_new && config.desktop_notifications_enabled {
        let mut newly_detected: Vec<NotificationItem> = Vec::new();
        if let Ok(mut seen) = handles.seen_item_ids.lock() {
            for item in &items {
                if item.acknowledged {
                    continue;
                }
                let allowed = match item.kind.as_str() {
                    "outdated-skill" | "outdated-apm" => config.notify_on_outdated,
                    "broken-hook" => config.notify_on_broken_hooks,
                    "broken-symlink" => config.notify_on_broken_symlinks,
                    _ => false,
                };
                if allowed && !seen.contains(&item.id) {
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
            let target_hash = resolve_target_hash(&newly_detected);
            send_context_notification(
                "harness-control",
                &format!("{count} new issue{}", if count == 1 { "" } else { "s" }),
                &format!("{preview_names}{suffix}"),
                &target_hash,
                &notification_identifier("alert"),
            );
        } else if notify_if_manual_empty && outdated_total == 0 && broken_hooks == 0 {
            send_context_notification(
                "harness-control",
                "All harnesses up to date",
                "No outdated skills, APM dependencies, or broken hooks.",
                "#/home",
                &notification_identifier("ok"),
            );
        }
    }
}

pub fn spawn_status_poller(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(2));
        refresh_tray_status(&app, true, false, true);
        loop {
            std::thread::sleep(Duration::from_secs(POLL_INTERVAL_SECS));
            refresh_tray_status(&app, true, false, false);
        }
    });
}

pub fn trigger_check_now(app: &AppHandle) {
    let app_handle = app.clone();
    std::thread::spawn(move || {
        ensure_daemon_running(&app_handle);
        let _ = trigger_rescan();
        refresh_tray_status(&app_handle, true, true, true);
    });
}

pub fn restart_daemon_async(app: &AppHandle) {
    let app_handle = app.clone();
    std::thread::spawn(move || {
        kill_daemon(&app_handle, true);
        std::thread::sleep(Duration::from_millis(300));
        ensure_daemon_running(&app_handle);
        std::thread::sleep(Duration::from_millis(900));
        refresh_tray_status(&app_handle, false, false, true);
    });
}

pub fn send_test_alert() {
    send_context_notification(
        "harness-control",
        "Test Notification",
        "Clicking this alert opens the Notifications Center.",
        "#/outdated",
        &notification_identifier("test"),
    );
}

fn handle_tray_menu_event(app: &AppHandle, id: &str) {
    match id {
        "tray:open" => show_main_window(app, Some("#/home")),
        "tray:open-skills" => show_main_window(app, Some("#/skills")),
        "tray:open-apm" => show_main_window(app, Some("#/apm")),
        "tray:open-hooks" | "tray:status-hooks" => show_main_window(app, Some("#/primitives/hook")),
        "tray:open-links" | "tray:status-links" => show_main_window(app, Some("#/cleanup")),
        "tray:open-outdated" | "tray:status-outdated" => show_main_window(app, Some("#/outdated")),
        "tray:open-profiles" => show_main_window(app, Some("#/profiles")),
        "tray:open-settings" => show_main_window(app, Some("#/settings")),
        "tray:check-now" => trigger_check_now(app),
        "tray:ack-all" => {
            let app_handle = app.clone();
            std::thread::spawn(move || {
                ensure_daemon_running(&app_handle);
                let _ = ack_all_notifications();
                refresh_tray_status(&app_handle, false, false, true);
            });
        }
        "tray:test-notification" => send_test_alert(),
        "tray:desktop-notifications" => {
            let app_handle = app.clone();
            let next_enabled = app
                .state::<TrayHandles>()
                .cached_config
                .lock()
                .map(|c| !c.desktop_notifications_enabled)
                .unwrap_or(false);
            if let Ok(mut cached) = app.state::<TrayHandles>().cached_config.lock() {
                cached.desktop_notifications_enabled = next_enabled;
            }
            let _ = app
                .state::<TrayHandles>()
                .desktop_notifications_item
                .set_checked(next_enabled);
            std::thread::spawn(move || {
                let _ = update_desktop_notifications(next_enabled);
                refresh_tray_status(&app_handle, false, false, true);
            });
        }
        "tray:launch-at-login" => {
            let enabled = toggle_launch_at_login();
            let handles = app.state::<TrayHandles>();
            let _ = handles.launch_at_login_item.set_checked(enabled);
        }
        "tray:restart" => restart_daemon_async(app),
        "tray:quit" => {
            kill_daemon(app, false);
            app.exit(0);
        }
        _ => {}
    }
}

pub fn setup_tray(app: &App) -> tauri::Result<()> {
    let daemon_item = MenuItem::with_id(
        app,
        "tray:status-daemon",
        "Daemon: Checking...",
        false,
        None::<&str>,
    )?;
    let last_scan_item =
        MenuItem::with_id(app, "tray:last-scan", "Last scan: —", false, None::<&str>)?;
    let outdated_item =
        MenuItem::with_id(app, "tray:status-outdated", "Outdated: —", true, None::<&str>)?;
    let broken_hooks_item =
        MenuItem::with_id(app, "tray:status-hooks", "Broken hooks: —", true, None::<&str>)?;
    let broken_links_item =
        MenuItem::with_id(app, "tray:status-links", "Broken links: —", true, None::<&str>)?;
    let sep_status = PredefinedMenuItem::separator(app)?;

    let open_item =
        MenuItem::with_id(app, "tray:open", "Open harness-control", true, None::<&str>)?;
    let open_skills_item =
        MenuItem::with_id(app, "tray:open-skills", "Skills", true, None::<&str>)?;
    let open_apm_item =
        MenuItem::with_id(app, "tray:open-apm", "APM Packages", true, None::<&str>)?;
    let open_hooks_item =
        MenuItem::with_id(app, "tray:open-hooks", "Hooks Audit", true, None::<&str>)?;
    let open_outdated_item = MenuItem::with_id(
        app,
        "tray:open-outdated",
        "Notifications Center",
        true,
        None::<&str>,
    )?;
    let open_profiles_item =
        MenuItem::with_id(app, "tray:open-profiles", "Profiles", true, None::<&str>)?;
    let open_settings_item =
        MenuItem::with_id(app, "tray:open-settings", "Settings…", true, None::<&str>)?;
    let sep_nav = PredefinedMenuItem::separator(app)?;

    let check_now_item = MenuItem::with_id(
        app,
        "tray:check-now",
        "Check for Outdated Now",
        true,
        None::<&str>,
    )?;
    let ack_all_item = MenuItem::with_id(
        app,
        "tray:ack-all",
        "Acknowledge All Alerts",
        true,
        None::<&str>,
    )?;
    let test_notification_item = MenuItem::with_id(
        app,
        "tray:test-notification",
        "Send Test Notification",
        true,
        None::<&str>,
    )?;
    let sep_actions = PredefinedMenuItem::separator(app)?;

    let desktop_notifications_item = CheckMenuItem::with_id(
        app,
        "tray:desktop-notifications",
        "Desktop Notifications",
        true,
        true,
        None::<&str>,
    )?;
    let launch_at_login_item = CheckMenuItem::with_id(
        app,
        "tray:launch-at-login",
        "Launch at Login",
        true,
        is_launch_agent_installed(),
        None::<&str>,
    )?;
    let restart_item =
        MenuItem::with_id(app, "tray:restart", "Restart Daemon", true, None::<&str>)?;
    let sep_quit = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(
        app,
        "tray:quit",
        "Quit harness-control",
        true,
        None::<&str>,
    )?;

    let menu = Menu::with_items(
        app,
        &[
            &daemon_item,
            &last_scan_item,
            &outdated_item,
            &broken_hooks_item,
            &broken_links_item,
            &sep_status,
            &open_item,
            &open_skills_item,
            &open_apm_item,
            &open_hooks_item,
            &open_outdated_item,
            &open_profiles_item,
            &open_settings_item,
            &sep_nav,
            &check_now_item,
            &ack_all_item,
            &test_notification_item,
            &sep_actions,
            &desktop_notifications_item,
            &launch_at_login_item,
            &restart_item,
            &sep_quit,
            &quit_item,
        ],
    )?;

    app.manage(TrayHandles {
        daemon_item,
        last_scan_item,
        outdated_item,
        broken_hooks_item,
        broken_links_item,
        desktop_notifications_item,
        launch_at_login_item,
        seen_item_ids: Arc::new(Mutex::new(HashSet::new())),
        last_fingerprint: Arc::new(Mutex::new(None)),
        cached_config: Arc::new(Mutex::new(AppConfigResponse::default())),
    });

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("harness-control")
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| handle_tray_menu_event(app, event.id.as_ref()));

    if let Ok(tray_icon) = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-icon.png"))
    {
        builder = builder.icon(tray_icon).icon_as_template(true);
    } else if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    let _tray = builder.build(app)?;
    Ok(())
}
