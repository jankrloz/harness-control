import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ConfigPort, HarnessManagerConfig, HarnessProfileConfig } from "../../domain/index.js";

function sanitizeProfiles(raw: unknown): readonly HarnessProfileConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: HarnessProfileConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const harnessId = typeof obj["harnessId"] === "string" ? obj["harnessId"].trim() : "";
    const name = typeof obj["name"] === "string" ? obj["name"].trim() : "";
    const profilePath = typeof obj["path"] === "string" ? obj["path"].trim() : "";
    if (!harnessId || !name || !profilePath) continue;
    out.push({ harnessId, name, path: profilePath });
  }
  return out;
}

export class ConfigStore implements ConfigPort {
  private readonly configPath: string;

  constructor(configPath?: string) {
    const xdg = process.env["XDG_CONFIG_HOME"] || path.join(os.homedir(), ".config");
    this.configPath = configPath ?? path.join(xdg, "harness-control", "config.json");
  }

  async loadConfig(): Promise<HarnessManagerConfig> {
    try {
      const raw = await fs.readFile(this.configPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<HarnessManagerConfig>;
      return {
        workspaceRoots: Array.isArray(parsed.workspaceRoots)
          ? parsed.workspaceRoots.filter((r): r is string => typeof r === "string")
          : [path.join(os.homedir(), "dev")],
        customHarnesses: Array.isArray(parsed.customHarnesses) ? parsed.customHarnesses : [],
        profiles: sanitizeProfiles(parsed.profiles),
        maxScanDepth: typeof parsed.maxScanDepth === "number" ? parsed.maxScanDepth : 4,
        checkRemoteUpdates: Boolean(parsed.checkRemoteUpdates),
        daemonScanIntervalMinutes:
          typeof parsed.daemonScanIntervalMinutes === "number" &&
          parsed.daemonScanIntervalMinutes > 0
            ? parsed.daemonScanIntervalMinutes
            : 30,
        desktopNotificationsEnabled:
          typeof parsed.desktopNotificationsEnabled === "boolean"
            ? parsed.desktopNotificationsEnabled
            : true,
        notifyOnOutdated:
          typeof parsed.notifyOnOutdated === "boolean" ? parsed.notifyOnOutdated : true,
        notifyOnBrokenHooks:
          typeof parsed.notifyOnBrokenHooks === "boolean" ? parsed.notifyOnBrokenHooks : true,
        notifyOnBrokenSymlinks:
          typeof parsed.notifyOnBrokenSymlinks === "boolean"
            ? parsed.notifyOnBrokenSymlinks
            : false,
      };
    } catch {
      return {
        workspaceRoots: [path.join(os.homedir(), "dev")],
        customHarnesses: [],
        profiles: [],
        maxScanDepth: 4,
        checkRemoteUpdates: false,
        daemonScanIntervalMinutes: 30,
        desktopNotificationsEnabled: true,
        notifyOnOutdated: true,
        notifyOnBrokenHooks: true,
        notifyOnBrokenSymlinks: false,
      };
    }
  }

  async saveConfig(config: HarnessManagerConfig): Promise<void> {
    await fs.mkdir(path.dirname(this.configPath), { recursive: true });
    await fs.writeFile(this.configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  }
}
