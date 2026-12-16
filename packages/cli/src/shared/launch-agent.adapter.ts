import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DaemonClient } from "@harness-control/server";
import {
  DEFAULT_DAEMON_URL,
  daemonErrLogPath,
  daemonLogDir,
  daemonLogPath,
  resolveDaemonEntry,
  stopDaemon,
  waitForHealth,
} from "./daemon-bridge.js";

export const LAUNCH_AGENT_LABEL = "dev.harness-control.daemon";

export interface LaunchAgentStatus {
  readonly supported: boolean;
  readonly label: string;
  readonly plistPath: string;
  readonly logPath: string;
  readonly errLogPath: string;
  readonly installed: boolean;
  readonly loaded: boolean;
  readonly pid: number | null;
}

export function launchAgentPlistPath(): string {
  return path.join(os.homedir(), "Library", "LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function guiDomain(): string {
  const uid = typeof process.getuid === "function" ? process.getuid() : 501;
  return `gui/${uid}`;
}

export function buildLaunchAgentPlist(nodeExecPath: string, daemonEntry: string): string {
  const logOut = daemonLogPath();
  const logErr = daemonErrLogPath();
  const home = os.homedir();
  const envPath =
    process.env["PATH"] ?? "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escapeXml(LAUNCH_AGENT_LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(nodeExecPath)}</string>
    <string>${escapeXml(daemonEntry)}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>WorkingDirectory</key>
  <string>${escapeXml(home)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${escapeXml(envPath)}</string>
    <key>HOME</key>
    <string>${escapeXml(home)}</string>
  </dict>
  <key>StandardOutPath</key>
  <string>${escapeXml(logOut)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(logErr)}</string>
</dict>
</plist>
`;
}

export function getLaunchAgentStatus(): LaunchAgentStatus {
  const plistPath = launchAgentPlistPath();
  const logPath = daemonLogPath();
  const errLogPath = daemonErrLogPath();

  if (process.platform !== "darwin") {
    return {
      supported: false,
      label: LAUNCH_AGENT_LABEL,
      plistPath,
      logPath,
      errLogPath,
      installed: false,
      loaded: false,
      pid: null,
    };
  }

  const installed = fs.existsSync(plistPath);
  let loaded = false;
  let pid: number | null = null;
  try {
    const out = execFileSync("launchctl", ["list", LAUNCH_AGENT_LABEL], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    loaded = true;
    const pidMatch = out.match(/"PID"\s*=\s*(\d+)\s*;/);
    if (pidMatch?.[1]) {
      const parsed = Number(pidMatch[1]);
      if (Number.isInteger(parsed) && parsed > 0) pid = parsed;
    }
  } catch {
    loaded = false;
  }

  return {
    supported: true,
    label: LAUNCH_AGENT_LABEL,
    plistPath,
    logPath,
    errLogPath,
    installed,
    loaded,
    pid,
  };
}

function bootoutLaunchAgent(plistPath: string): void {
  try {
    execFileSync("launchctl", ["bootout", guiDomain(), plistPath], {
      stdio: ["ignore", "ignore", "ignore"],
    });
    return;
  } catch {
    // Fallback for older macOS launchctl or unloaded agents
  }
  try {
    execFileSync("launchctl", ["unload", "-w", plistPath], {
      stdio: ["ignore", "ignore", "ignore"],
    });
  } catch {
    // Ignore if not currently loaded
  }
}

export async function installLaunchAgent(): Promise<{
  plistPath: string;
  logPath: string;
  errLogPath: string;
  status: LaunchAgentStatus;
  daemonOnline: boolean;
}> {
  if (process.platform !== "darwin") {
    throw new Error("LaunchAgent installation is only supported on macOS (darwin).");
  }

  const plistPath = launchAgentPlistPath();
  const logDir = daemonLogDir();
  fs.mkdirSync(path.dirname(plistPath), { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });

  const daemonEntry = resolveDaemonEntry();
  const plistContent = buildLaunchAgentPlist(process.execPath, daemonEntry);

  bootoutLaunchAgent(plistPath);
  await stopDaemon(false);

  fs.writeFileSync(plistPath, plistContent, "utf8");

  try {
    execFileSync("launchctl", ["bootstrap", guiDomain(), plistPath], {
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    execFileSync("launchctl", ["load", "-w", plistPath], {
      stdio: ["ignore", "pipe", "pipe"],
    });
  }

  const client = new DaemonClient(DEFAULT_DAEMON_URL);
  const daemonOnline = await waitForHealth(client, 4000);
  return {
    plistPath,
    logPath: daemonLogPath(),
    errLogPath: daemonErrLogPath(),
    status: getLaunchAgentStatus(),
    daemonOnline,
  };
}

export async function uninstallLaunchAgent(): Promise<{
  removed: boolean;
  plistPath: string;
}> {
  if (process.platform !== "darwin") {
    throw new Error("LaunchAgent removal is only supported on macOS (darwin).");
  }

  const plistPath = launchAgentPlistPath();
  bootoutLaunchAgent(plistPath);

  let removed = false;
  if (fs.existsSync(plistPath)) {
    fs.unlinkSync(plistPath);
    removed = true;
  }
  await stopDaemon(false);
  return { removed, plistPath };
}
