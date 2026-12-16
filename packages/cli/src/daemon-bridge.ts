import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { HookCleanupTarget, PrimitiveEntry } from "@harness-control/core";
import { DaemonClient, type DaemonStatus, DEFAULT_DAEMON_PORT } from "@harness-control/server";

const DEFAULT_URL = process.env["HARNESS_MANAGER_URL"] ?? `http://127.0.0.1:${DEFAULT_DAEMON_PORT}`;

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

export interface DaemonLogTail {
  readonly logPath: string;
  readonly errLogPath: string;
  readonly lines: readonly string[];
  readonly errLines: readonly string[];
}

export function launchAgentPlistPath(): string {
  return path.join(os.homedir(), "Library", "LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`);
}

export function daemonLogDir(): string {
  return path.join(os.homedir(), "Library", "Logs", "harness-control");
}

export function daemonLogPath(): string {
  return path.join(daemonLogDir(), "daemon.log");
}

export function daemonErrLogPath(): string {
  return path.join(daemonLogDir(), "daemon.err.log");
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

async function waitForHealth(client: DaemonClient, timeoutMs = 4000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await client.health()) return true;
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

async function waitForDown(client: DaemonClient, timeoutMs = 3000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await client.health())) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

function resolveDaemonEntry(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../server/dist/daemon.js"),
    path.resolve(here, "../node_modules/@harness-control/server/dist/daemon.js"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0]!;
}

async function findDaemonPids(client: DaemonClient): Promise<number[]> {
  try {
    const status = await client.getStatus();
    if (status?.pid) return [status.pid];
  } catch {
    // Fall back to lsof below if HTTP status is unreachable
  }
  try {
    const out = execFileSync("lsof", ["-ti", `tcp:${DEFAULT_DAEMON_PORT}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out
      .split(/\r?\n/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    return [];
  }
}

function openDetachedLogFds(): { outFd: number; errFd: number } | null {
  try {
    fs.mkdirSync(daemonLogDir(), { recursive: true });
    const outFd = fs.openSync(daemonLogPath(), "a");
    const errFd = fs.openSync(daemonErrLogPath(), "a");
    return { outFd, errFd };
  } catch {
    return null;
  }
}

export async function connectOrStartDaemon(): Promise<DaemonClient> {
  const client = new DaemonClient(DEFAULT_URL);
  if (await client.health()) {
    return client;
  }

  const daemonEntry = resolveDaemonEntry();
  const fds = openDetachedLogFds();
  const child = spawn(process.execPath, [daemonEntry], {
    detached: true,
    stdio: fds ? ["ignore", fds.outFd, fds.errFd] : "ignore",
  });
  if (fds) {
    fs.closeSync(fds.outFd);
    fs.closeSync(fds.errFd);
  }
  child.unref();

  const ready = await waitForHealth(client);
  if (!ready) {
    throw new Error(`Failed to connect to or start harness-control daemon at ${DEFAULT_URL}`);
  }
  return client;
}

export async function getDaemonStatus(): Promise<DaemonStatus | null> {
  const client = new DaemonClient(DEFAULT_URL);
  try {
    return await client.getStatus();
  } catch {
    return null;
  }
}

export async function stopDaemon(forceKill = false): Promise<{ stoppedPids: number[] }> {
  const client = new DaemonClient(DEFAULT_URL);
  const pids = await findDaemonPids(client);
  if (pids.length === 0) return { stoppedPids: [] };

  const signal: NodeJS.Signals = forceKill ? "SIGKILL" : "SIGTERM";
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      // Ignore already exited
    }
  }
  await waitForDown(client);
  return { stoppedPids: pids };
}

export async function restartDaemon(): Promise<DaemonStatus | null> {
  await stopDaemon(false);
  const client = await connectOrStartDaemon();
  return client.getStatus().catch(() => null);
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

  const client = new DaemonClient(DEFAULT_URL);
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

function tailFileLines(filePath: string, lines: number): string[] {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  const all = raw.split(/\r?\n/);
  if (all.length > 0 && all[all.length - 1] === "") {
    all.pop();
  }
  return all.slice(-Math.max(1, lines));
}

export function getDaemonLogs(lines = 80): DaemonLogTail {
  const logPath = daemonLogPath();
  const errLogPath = daemonErrLogPath();
  return {
    logPath,
    errLogPath,
    lines: tailFileLines(logPath, lines),
    errLines: tailFileLines(errLogPath, lines),
  };
}

export function expandUserPath(inputPath: string): string {
  if (inputPath === "~") return os.homedir();
  if (inputPath.startsWith("~/")) return path.join(os.homedir(), inputPath.slice(2));
  return path.resolve(inputPath);
}

export function toHookCleanupTarget(hook: PrimitiveEntry): HookCleanupTarget {
  const profile = hook.hook?.profile ?? hook.profile;
  const profilePath = hook.hook?.profilePath;
  const event = hook.hook?.event;
  const matcher = hook.hook?.matcher;
  const command = hook.hook?.command ?? hook.detail;
  return {
    hookId: hook.id,
    name: hook.name,
    harnessId: hook.harnessId,
    path: hook.hook?.configPath ?? hook.path,
    owningManager: hook.owningManager,
    scope: hook.scope,
    ...(profile ? { profile } : {}),
    ...(profilePath ? { profilePath } : {}),
    ...(event ? { event } : {}),
    ...(matcher ? { matcher } : {}),
    ...(command ? { command } : {}),
  };
}
