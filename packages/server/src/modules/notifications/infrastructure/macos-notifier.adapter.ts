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

export async function sendMacOsNotification(payload: DesktopNotificationPayload): Promise<void> {
  if (process.platform !== "darwin") return;
  const title = escapeAppleScriptString(payload.title);
  const message = escapeAppleScriptString(payload.message);
  const subtitlePart = payload.subtitle
    ? ` subtitle "${escapeAppleScriptString(payload.subtitle)}"`
    : "";
  const script = `display notification "${message}" with title "${title}"${subtitlePart}`;
  await execFileAsync("osascript", ["-e", script], { timeout: 5000 });
}
