use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager};

pub const DAEMON_ADDR: &str = "127.0.0.1:4318";

pub struct DaemonProcess(pub Mutex<Option<Child>>);

pub fn is_daemon_running() -> bool {
    let addr: SocketAddr = DAEMON_ADDR.parse().expect("valid socket addr");
    TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok()
}

pub fn build_daemon_path() -> String {
    let mut entries: Vec<PathBuf> = Vec::new();
    let mut push_unique = |candidate: PathBuf| {
        if !candidate.as_os_str().is_empty() && !entries.iter().any(|e| e == &candidate) {
            entries.push(candidate);
        }
    };

    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        let home_path = PathBuf::from(home);
        push_unique(home_path.join("Library").join("pnpm").join("bin"));
        push_unique(
            home_path
                .join(".local")
                .join("share")
                .join("mise")
                .join("shims"),
        );
        push_unique(home_path.join(".vite-plus").join("bin"));
        push_unique(home_path.join(".local").join("bin"));
    }

    #[cfg(unix)]
    for extra in ["/opt/homebrew/bin", "/usr/local/bin"] {
        push_unique(PathBuf::from(extra));
    }

    if let Some(existing) = std::env::var_os("PATH") {
        for part in std::env::split_paths(&existing) {
            push_unique(part);
        }
    } else {
        #[cfg(unix)]
        for sys in ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
            push_unique(PathBuf::from(sys));
        }
    }

    std::env::join_paths(&entries)
        .map(|joined| joined.to_string_lossy().into_owned())
        .unwrap_or_else(|_| {
            entries
                .iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join(if cfg!(windows) { ";" } else { ":" })
        })
}

fn resolve_node_bin() -> String {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        let home_path = PathBuf::from(home);
        candidates.push(home_path.join(".local/share/mise/shims/node"));
        candidates.push(home_path.join(".vite-plus/bin/node"));
    }
    #[cfg(unix)]
    {
        candidates.push(PathBuf::from("/opt/homebrew/bin/node"));
        candidates.push(PathBuf::from("/usr/local/bin/node"));
    }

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

pub fn spawn_daemon() -> Option<Child> {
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

pub fn kill_daemon(app: &AppHandle, force_external: bool) {
    let state = app.state::<DaemonProcess>();
    if let Ok(mut guard) = state.0.lock() {
        if let Some(mut proc) = guard.take() {
            let _ = proc.kill();
            let _ = proc.wait();
        }
    };

    #[cfg(unix)]
    if force_external {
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
    #[cfg(not(unix))]
    let _ = force_external;
}

pub fn ensure_daemon_running(app: &AppHandle) {
    if is_daemon_running() {
        return;
    }
    let child = spawn_daemon();
    let state = app.state::<DaemonProcess>();
    if let Ok(mut guard) = state.0.lock() {
        *guard = child;
    };
}
