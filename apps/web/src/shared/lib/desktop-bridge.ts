interface TauriInternals {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

function getTauriInternals(): TauriInternals | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
}

export function isDesktopApp(): boolean {
  return typeof getTauriInternals()?.invoke === "function";
}

export async function invokeDesktop<T = unknown>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T | null> {
  const invoke = getTauriInternals()?.invoke;
  if (typeof invoke !== "function") return null;
  return invoke<T>(cmd, args);
}

export async function sendTestDesktopNotification(): Promise<boolean> {
  if (!isDesktopApp()) return false;
  await invokeDesktop("send_test_notification");
  return true;
}

export async function getLaunchAtLogin(): Promise<boolean> {
  const result = await invokeDesktop<boolean>("get_launch_at_login");
  return Boolean(result);
}

export async function setLaunchAtLogin(enabled: boolean): Promise<boolean> {
  const result = await invokeDesktop<boolean>("set_launch_at_login", { enabled });
  return Boolean(result);
}

export async function restartDesktopDaemon(): Promise<boolean> {
  if (!isDesktopApp()) return false;
  await invokeDesktop("restart_daemon");
  return true;
}
