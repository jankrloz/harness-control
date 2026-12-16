#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Deserialize;
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

const DAEMON_ADDR: &str = "127.0.0.1:4318";
const LAUNCH_AGENT_LABEL: &str = "dev.harness-control.app";
const POLL_INTERVAL_SECS: u64 = 30;

struct DaemonProcess(Mutex<Option<Child>>);

#[derive(Clone)]
struct TrayHandles {
    daemon_item: MenuItem<Wry>,
    outdated_item: MenuItem<Wry>,
    broken_hooks_item: MenuItem<Wry>,
    launch_at_login_item: CheckMenuItem<Wry>,
    seen_outdated_ids: Arc<Mutex<HashSet<String>>>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct HealthResponse {
    #[serde(default)]
    version: String,
    #[serde(default)]
    outdated_count: usize,
    #[serde(default)]
    broken_hooks_count: usize,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct NotificationItem {
    id: String,
    kind: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    item_name: String,
    #[serde(default)]
    acknowledged: bool,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct NotificationsResponse {
    #[serde(default)]
    outdated_skills_count: usize,
    #[serde(default)]
    outdated_apm_count: usize,
    #[serde(default)]
    broken_hooks_count: usize,
    #[serde(default)]
    items: Vec<NotificationItem>,
}

fn is_daemon_running() -> bool {
    let addr: SocketAddr = DAEMON_ADDR.parse().expect("valid socket addr");
    TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok()
}

fn build_daemon_path() -> String {
    let mut entries: Vec<String> = Vec::new();
    if let Ok(home) = std::env::var("HOME") {
        entries.push(format!("{home}/Library/pnpm/bin"));
        entries.push(format!("{home}/.local/share/mise/shims"));
        entries.push(format!("{home}/.vite-plus/bin"));
        entries.push(format!("{home}/.local/bin"));
    }
    for extra in [
        "/Users/jc/.vite-plus/bin",
        "/opt/homebrew/bin",
        "/usr/local/bin",
    ] {
        if !entries.iter().any(|e| e == extra) {
            entries.push(extra.to_string());
        }
    }
    if let Ok(existing) = std::env::var("PATH") {
        for part in existing.split(':').filter(|s| !s.is_empty()) {
            if !entries.iter().any(|e| e == part) {
                entries.push(part.to_string());
            }
        }
    } else {
        for sys in ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
            entries.push(sys.to_string());
        }
    }
    entries.join(":")
}

fn resolve_node_bin() -> String {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(home) = std::env::var("HOME") {
        candidates.push(PathBuf::from(&home).join(".local/share/mise/shims/node"));
        candidates.push(PathBuf::from(&home).join(".vite-plus/bin/node"));
    }
    candidates.push(PathBuf::from("/Users/jc/.vite-plus/bin/node"));
    candidates.push(PathBuf::from("/opt/homebrew/bin/node"));
    candidates.push(PathBuf::from("/usr/local/bin/node"));

    for candidate in candidates {
        if candidate.is_file() {
            return candidate.to_string_lossy().into_owned();
        }
    }
    "node".to_string()
}

fn spawn_with_env(cmd: &mut Command, child_path: &str) -> Option<Child> {
    cmd.env("PATH", child_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()
}

fn spawn_daemon() -> Option<Child> {
    if is_daemon_running() {
        return None;
    }

    let child_path = build_daemon_path();

    if let Ok(home) = std::env::var("HOME") {
        let pnpm_daemon = PathBuf::from(home).join("Library/pnpm/bin/harness-controld");
        if pnpm_daemon.is_file() {
            if let Some(child) = spawn_with_env(&mut Command::new(&pnpm_daemon), &child_path) {
                return Some(child);
            }
        }
    }

    let dev_daemon = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../packages/server/dist/daemon.js");
    if dev_daemon.exists() {
        let node_bin = resolve_node_bin();
        let mut cmd = Command::new(node_bin);
        cmd.arg(&dev_daemon);
        if let Some(child) = spawn_with_env(&mut cmd, &child_path) {
            return Some(child);
        }
    }

    let fallback_candidates = [
        "harness-controld",
        "/opt/homebrew/bin/harness-controld",
        "/usr/local/bin/harness-controld",
    ];
    for bin in fallback_candidates {
        if let Some(child) = spawn_with_env(&mut Command::new(bin), &child_path) {
            return Some(child);
        }
    }

    None
}

fn kill_daemon(app: &AppHandle) {
    let state = app.state::<DaemonProcess>();
    if let Ok(mut guard) = state.0.lock() {
        if let Some(mut proc) = guard.take() {
            let _ = proc.kill();
            let _ = proc.wait();
        }
    }

    #[cfg(unix)]
    if let Ok(output) = Command::new("lsof").args(["-ti", "tcp:4318"]).output() {
        let stdout = String::from_utf8_lossy(&output.stdout);
        for line in stdout.lines() {
            let pid = line.trim();
            if !pid.is_empty() {
                let _ = Command::new("kill").args(["-TERM", pid]).status();
            }
        }
    }
}

fn ensure_daemon_running(app: &AppHandle) {
    if is_daemon_running() {
        return;
    }
    let child = spawn_daemon();
    let state = app.state::<DaemonProcess>();
    if let Ok(mut guard) = state.0.lock() {
        *guard = child;
    };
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

fn decode_chunked_body(raw: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut pos = 0;
    while pos < raw.len() {
        let rest = &raw[pos..];
        let line_end = rest.windows(2).position(|w| w == b"\r\n")?;
        let size_str = std::str::from_utf8(&rest[..line_end]).ok()?.trim();
        let size_hex = size_str.split(';').next()?.trim();
        let size = usize::from_str_radix(size_hex, 16).ok()?;
        pos += line_end + 2;
        if size == 0 {
            break;
        }
        if pos + size > raw.len() {
            return None;
        }
        out.extend_from_slice(&raw[pos..pos + size]);
        pos += size + 2;
    }
    Some(out)
}

fn http_request(method: &str, path: &str, body: Option<&str>, timeout_ms: u64) -> Option<String> {
    let addr: SocketAddr = DAEMON_ADDR.parse().ok()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(500)).ok()?;
    let timeout = Some(Duration::from_millis(timeout_ms));
    let _ = stream.set_read_timeout(timeout);
    let _ = stream.set_write_timeout(timeout);

    let payload = body.unwrap_or("");
    let request = if body.is_some() {
        format!(
            "{method} {path} HTTP/1.1\r\nHost: {DAEMON_ADDR}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
            payload.len()
        )
    } else {
        format!(
            "{method} {path} HTTP/1.1\r\nHost: {DAEMON_ADDR}\r\nConnection: close\r\n\r\n"
        )
    };

    stream.write_all(request.as_bytes()).ok()?;

    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).ok()?;

    let split = raw.windows(4).position(|w| w == b"\r\n\r\n")?;
    let headers_bytes = &raw[..split];
    let body_bytes = &raw[split + 4..];

    let headers_str = std::str::from_utf8(headers_bytes).ok()?;
    let status_line = headers_str.lines().next()?;
    let status_code: u16 = status_line.split_whitespace().nth(1)?.parse().ok()?;
    if !(200..300).contains(&status_code) {
        return None;
    }

    let is_chunked = headers_str
        .lines()
        .any(|line| line.to_ascii_lowercase().contains("transfer-encoding: chunked"));

    let decoded = if is_chunked {
        decode_chunked_body(body_bytes)?
    } else {
        body_bytes.to_vec()
    };

    String::from_utf8(decoded).ok()
}

fn fetch_health() -> Option<HealthResponse> {
    let body = http_request("GET", "/api/health", None, 2000)?;
    serde_json::from_str::<HealthResponse>(&body).ok()
}

fn fetch_notifications() -> Option<NotificationsResponse> {
    let body = http_request("GET", "/api/notifications", None, 3000)?;
    serde_json::from_str::<NotificationsResponse>(&body).ok()
}

fn trigger_rescan() -> bool {
    http_request("POST", "/api/daemon/rescan", Some("{}"), 15_000).is_some()
}

fn acknowledge_all_notifications() -> bool {
    http_request("POST", "/api/notifications/ack", Some(r#"{"all":true}"#), 5_000).is_some()
}

fn escape_applescript(input: &str) -> String {
    input.replace('\\', "\\\\").replace('"', "\\\"")
}

fn send_macos_notification(title: &str, subtitle: &str, message: &str) {
    #[cfg(target_os = "macos")]
    {
        let script = format!(
            "display notification \"{}\" with title \"{}\" subtitle \"{}\"",
            escape_applescript(message),
            escape_applescript(title),
            escape_applescript(subtitle)
        );
        let _ = Command::new("osascript")
            .args(["-e", &script])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (title, subtitle, message);
    }
}

fn launch_agent_plist_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    Some(
        PathBuf::from(home)
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{LAUNCH_AGENT_LABEL}.plist")),
    )
}

fn is_launch_agent_installed() -> bool {
    launch_agent_plist_path()
        .map(|p| p.exists())
        .unwrap_or(false)
}

fn toggle_launch_at_login() -> bool {
    let Some(plist_path) = launch_agent_plist_path() else {
        return false;
    };

    if plist_path.exists() {
        #[cfg(target_os = "macos")]
        {
            let _ = Command::new("launchctl")
                .args(["unload", "-w"])
                .arg(&plist_path)
                .status();
        }
        let _ = fs::remove_file(&plist_path);
        return false;
    }

    let Ok(exe) = std::env::current_exe() else {
        return false;
    };
    let Some(parent) = plist_path.parent() else {
        return false;
    };
    if fs::create_dir_all(parent).is_err() {
        return false;
    }

    let exe_str = exe.to_string_lossy();
    let plist = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{LAUNCH_AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>{exe_str}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
"#
    );

    if fs::write(&plist_path, plist).is_err() {
        return false;
    }

    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("launchctl")
            .args(["load", "-w"])
            .arg(&plist_path)
            .status();
    }

    true
}

fn refresh_tray_status(app: &AppHandle, notify_on_new: bool, notify_if_manual_empty: bool) {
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
        None => (health_data.outdated_count, health_data.broken_hooks_count, Vec::new()),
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

fn spawn_status_poller(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(2));
        loop {
            refresh_tray_status(&app, true, false);
            std::thread::sleep(Duration::from_secs(POLL_INTERVAL_SECS));
        }
    });
}

fn main() {
    let child = spawn_daemon();

    tauri::Builder::default()
        .manage(DaemonProcess(Mutex::new(child)))
        .setup(|app| {
            let daemon_item =
                MenuItem::with_id(app, "status-daemon", "Daemon: Checking...", false, None::<&str>)?;
            let outdated_item =
                MenuItem::with_id(app, "status-outdated", "Outdated: —", true, None::<&str>)?;
            let broken_hooks_item =
                MenuItem::with_id(app, "status-hooks", "Broken hooks: —", true, None::<&str>)?;
            let sep_status = PredefinedMenuItem::separator(app)?;

            let open_item =
                MenuItem::with_id(app, "open", "Open harness-control", true, None::<&str>)?;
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
            let ack_all_item = MenuItem::with_id(
                app,
                "ack-all",
                "Acknowledge All Alerts",
                true,
                None::<&str>,
            )?;
            let sep_actions = PredefinedMenuItem::separator(app)?;

            let launch_at_login_item = CheckMenuItem::with_id(
                app,
                "launch-at-login",
                "Launch at Login",
                true,
                is_launch_agent_installed(),
                None::<&str>,
            )?;
            let restart_item =
                MenuItem::with_id(app, "restart", "Restart Daemon", true, None::<&str>)?;
            let sep_quit = PredefinedMenuItem::separator(app)?;
            let quit_item =
                MenuItem::with_id(app, "quit", "Quit harness-control", true, None::<&str>)?;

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
                .on_menu_event(|app, event| match event.id.as_ref() {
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
                            let _ = acknowledge_all_notifications();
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
                })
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

            if let Ok(tray_icon) =
                tauri::image::Image::from_bytes(include_bytes!("../icons/tray-icon.png"))
            {
                builder = builder.icon(tray_icon).icon_as_template(true);
            } else if let Some(icon) = app.default_window_icon() {
                builder = builder.icon(icon.clone());
            }

            let _tray = builder.build(app)?;
            spawn_status_poller(app.handle().clone());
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
