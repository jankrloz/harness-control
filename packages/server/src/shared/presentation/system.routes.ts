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

export function registerSystemRoutes(app: Hono, ctx: ServerRuntimeContext): void {
  app.get("/api/config", async (c) => {
    const cfg = await ctx.configStore.loadConfig();
    return c.json(cfg);
  });

  app.put("/api/config", async (c) => {
    const body = await c.req.json();
    await ctx.configStore.saveConfig(body);
    ctx.invalidateCaches({ usage: true });
    await ctx.onConfigUpdated();
    return c.json({ saved: true });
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
