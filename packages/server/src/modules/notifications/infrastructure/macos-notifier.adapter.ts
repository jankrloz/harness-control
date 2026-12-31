import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { DesktopNotificationPayload } from "../../../shared/infrastructure/server-runtime.js";

const execFileAsync = promisify(execFile);

function escapeAppleScriptString(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n]+/g, " ");
}

let terminalNotifierAvailable: boolean | null = null;

async function hasTerminalNotifier(): Promise<boolean> {
  if (terminalNotifierAvailable !== null) return terminalNotifierAvailable;
  try {
    await execFileAsync("which", ["terminal-notifier"], { timeout: 2000 });
    terminalNotifierAvailable = true;
  } catch {
    terminalNotifierAvailable = false;
  }
  return terminalNotifierAvailable;
}

export async function sendMacOsNotification(payload: DesktopNotificationPayload): Promise<void> {
  if (process.platform !== "darwin") return;

  if (await hasTerminalNotifier()) {
    const args = [
      "-title",
      payload.title,
      "-message",
      payload.message,
      "-activate",
      "dev.harness-control.app",
    ];
    if (payload.subtitle) {
      args.push("-subtitle", payload.subtitle);
    }
    await execFileAsync("terminal-notifier", args, { timeout: 5000 });
    return;
  }

  // Avoid osascript by default: clicking Script Editor notifications opens Finder's script picker.
  if (process.env["HARNESS_CONTROL_OSASCRIPT_FALLBACK"] !== "1") {
    return;
  }

  const title = escapeAppleScriptString(payload.title);
  const message = escapeAppleScriptString(payload.message);
  const subtitlePart = payload.subtitle
    ? ` subtitle "${escapeAppleScriptString(payload.subtitle)}"`
    : "";
  const script = `display notification "${message}" with title "${title}"${subtitlePart}`;
  await execFileAsync("osascript", ["-e", script], { timeout: 5000 });
}
