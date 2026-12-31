import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { Hono } from "hono";
import { z } from "zod";
import type { ServerRuntimeContext } from "../infrastructure/server-runtime.js";

const execFileAsync = promisify(execFile);

const revealSchema = z.object({
  path: z.string().min(1),
});

const partialConfigSchema = z.object({
  workspaceRoots: z.array(z.string().min(1)).optional(),
  customHarnesses: z.array(z.unknown()).optional(),
  profiles: z
    .array(
      z.object({
        harnessId: z.string().min(1),
        name: z.string().min(1),
        path: z.string().min(1),
      }),
    )
    .optional(),
  maxScanDepth: z.number().int().min(1).max(10).optional(),
  checkRemoteUpdates: z.boolean().optional(),
  daemonScanIntervalMinutes: z.number().min(1).max(1440).optional(),
  desktopNotificationsEnabled: z.boolean().optional(),
  notifyOnOutdated: z.boolean().optional(),
  notifyOnBrokenHooks: z.boolean().optional(),
  notifyOnBrokenSymlinks: z.boolean().optional(),
});

export function registerSystemRoutes(app: Hono, ctx: ServerRuntimeContext): void {
  app.get("/api/config", async (c) => {
    const cfg = await ctx.configStore.loadConfig();
    return c.json(cfg);
  });

  app.put("/api/config", async (c) => {
    const patch = partialConfigSchema.parse(await c.req.json());
    const current = await ctx.configStore.loadConfig();
    const merged = {
      ...current,
      ...(patch.workspaceRoots !== undefined ? { workspaceRoots: patch.workspaceRoots } : {}),
      ...(patch.customHarnesses !== undefined
        ? { customHarnesses: patch.customHarnesses as typeof current.customHarnesses }
        : {}),
      ...(patch.profiles !== undefined ? { profiles: patch.profiles } : {}),
      ...(patch.maxScanDepth !== undefined ? { maxScanDepth: patch.maxScanDepth } : {}),
      ...(patch.checkRemoteUpdates !== undefined
        ? { checkRemoteUpdates: patch.checkRemoteUpdates }
        : {}),
      ...(patch.daemonScanIntervalMinutes !== undefined
        ? { daemonScanIntervalMinutes: patch.daemonScanIntervalMinutes }
        : {}),
      ...(patch.desktopNotificationsEnabled !== undefined
        ? { desktopNotificationsEnabled: patch.desktopNotificationsEnabled }
        : {}),
      ...(patch.notifyOnOutdated !== undefined ? { notifyOnOutdated: patch.notifyOnOutdated } : {}),
      ...(patch.notifyOnBrokenHooks !== undefined
        ? { notifyOnBrokenHooks: patch.notifyOnBrokenHooks }
        : {}),
      ...(patch.notifyOnBrokenSymlinks !== undefined
        ? { notifyOnBrokenSymlinks: patch.notifyOnBrokenSymlinks }
        : {}),
    };
    await ctx.configStore.saveConfig(merged);
    ctx.invalidateCaches({ usage: true });
    await ctx.onConfigUpdated();
    return c.json({ saved: true, config: merged });
  });

  app.post("/api/system/reveal", async (c) => {
    const body = revealSchema.parse(await c.req.json());
    await fs.stat(body.path);
    if (process.platform === "darwin") {
      await execFileAsync("open", ["-R", body.path]);
    } else if (process.platform === "win32") {
      await execFileAsync("explorer", [`/select,${body.path}`]);
    } else {
      await execFileAsync("xdg-open", [path.dirname(body.path)]);
    }
    return c.json({ ok: true });
  });
}
