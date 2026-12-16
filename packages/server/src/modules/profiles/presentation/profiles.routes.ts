import type { Hono } from "hono";
import { z } from "zod";
import type { HarnessProfileConfig } from "@harness-control/core";
import type { ServerRuntimeContext } from "../../../shared/infrastructure/server-runtime.js";

const profileConfigSchema = z.object({
  harnessId: z.string().min(1),
  name: z.string().min(1),
  path: z.string().min(1),
});

const profilesPutSchema = z.object({
  profiles: z.array(profileConfigSchema),
});

export function registerProfilesRoutes(app: Hono, ctx: ServerRuntimeContext): void {
  app.get("/api/profiles", async (c) => {
    const cfg = await ctx.configStore.loadConfig();
    const configured = cfg.profiles ?? [];
    const profiles = ctx.discoverProfilesFn(configured);
    return c.json({ profiles, configured });
  });

  app.put("/api/profiles", async (c) => {
    const parsed = profilesPutSchema.parse(await c.req.json());
    const cfg = await ctx.configStore.loadConfig();
    const configured: readonly HarnessProfileConfig[] = parsed.profiles.map((p) => ({
      harnessId: p.harnessId,
      name: p.name,
      path: p.path,
    }));
    await ctx.configStore.saveConfig({ ...cfg, profiles: configured });
    ctx.invalidateCaches({ usage: true });
    const profiles = ctx.discoverProfilesFn(configured);
    return c.json({ saved: true, profiles, configured });
  });
}
