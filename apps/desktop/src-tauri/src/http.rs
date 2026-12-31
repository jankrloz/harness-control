use crate::daemon::DAEMON_ADDR;
use serde::Deserialize;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HealthResponse {
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub last_scan_at: Option<String>,
    #[serde(default)]
    pub outdated_count: usize,
    #[serde(default)]
    pub broken_hooks_count: usize,
    #[serde(default)]
    pub notifications_count: usize,
    #[serde(default)]
    pub unread_notifications_count: usize,
    #[serde(default)]
    pub rescan_in_progress: bool,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NotificationItem {
    pub id: String,
    pub kind: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub item_id: String,
    #[serde(default)]
    pub item_name: String,
    #[serde(default)]
    pub acknowledged: bool,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsResponse {
    #[serde(default)]
    pub outdated_skills_count: usize,
    #[serde(default)]
    pub outdated_apm_count: usize,
    #[serde(default)]
    pub broken_hooks_count: usize,
    #[serde(default)]
    pub broken_symlinks_count: usize,
    #[serde(default)]
    pub items: Vec<NotificationItem>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppConfigResponse {
    #[serde(default = "default_true")]
    pub desktop_notifications_enabled: bool,
    #[serde(default = "default_true")]
    pub notify_on_outdated: bool,
    #[serde(default = "default_true")]
    pub notify_on_broken_hooks: bool,
    #[serde(default)]
    pub notify_on_broken_symlinks: bool,
}

impl Default for AppConfigResponse {
    fn default() -> Self {
        Self {
            desktop_notifications_enabled: true,
            notify_on_outdated: true,
            notify_on_broken_hooks: true,
            notify_on_broken_symlinks: false,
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
        format!("{method} {path} HTTP/1.1\r\nHost: {DAEMON_ADDR}\r\nConnection: close\r\n\r\n")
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

    let is_chunked = headers_str.lines().any(|line| {
        line.to_ascii_lowercase()
            .contains("transfer-encoding: chunked")
    });

    let decoded = if is_chunked {
        decode_chunked_body(body_bytes)?
    } else {
        body_bytes.to_vec()
    };

    String::from_utf8(decoded).ok()
}

pub fn fetch_health() -> Option<HealthResponse> {
    let body = http_request("GET", "/api/health?client=desktop", None, 2000)?;
    serde_json::from_str::<HealthResponse>(&body).ok()
}

pub fn fetch_notifications() -> Option<NotificationsResponse> {
    let body = http_request("GET", "/api/notifications?client=desktop", None, 3000)?;
    serde_json::from_str::<NotificationsResponse>(&body).ok()
}

pub fn fetch_config() -> Option<AppConfigResponse> {
    let body = http_request("GET", "/api/config", None, 2000)?;
    serde_json::from_str::<AppConfigResponse>(&body).ok()
}

pub fn update_desktop_notifications(enabled: bool) -> bool {
    let body = format!(r#"{{"desktopNotificationsEnabled":{enabled}}}"#);
    http_request("PUT", "/api/config", Some(&body), 3000).is_some()
}

pub fn trigger_rescan() -> bool {
    http_request("POST", "/api/daemon/rescan", Some("{}"), 15_000).is_some()
}

pub fn ack_all_notifications() -> bool {
    http_request(
        "POST",
        "/api/notifications/ack",
        Some(r#"{"all":true}"#),
        5_000,
    )
    .is_some()
}
