use std::fs;
use std::path::PathBuf;
#[cfg(target_os = "macos")]
use std::process::Command;

const LAUNCH_AGENT_LABEL: &str = "dev.harness-control.app";

pub fn launch_agent_plist_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    Some(
        PathBuf::from(home)
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{LAUNCH_AGENT_LABEL}.plist")),
    )
}

pub fn is_launch_agent_installed() -> bool {
    launch_agent_plist_path()
        .map(|p| p.exists())
        .unwrap_or(false)
}

pub fn toggle_launch_at_login() -> bool {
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
