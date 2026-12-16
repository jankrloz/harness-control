import type { Hono } from "hono";
import { computeGlobalTelemetry, getSessionDetail } from "@harness-control/core";
import type { ServerRuntimeContext } from "../../../shared/infrastructure/server-runtime.js";

export function registerTelemetryRoutes(app: Hono, ctx: ServerRuntimeContext): void {
  app.get("/api/telemetry", async (c) => {
    const { snapshot } = await ctx.ensureSnapshot(false);
    return c.json(computeGlobalTelemetry(snapshot.skills));
  });

  app.get("/api/sessions", async (c) => {
    const cfg = await ctx.configStore.loadConfig();
    const profiles = ctx.discoverProfilesFn(cfg.profiles);
    const sessions = await ctx.scanSessionsFn({ profiles });
    return c.json({ sessions, total: sessions.length });
  });

  app.get("/api/sessions/detail", async (c) => {
    const transcriptPath = c.req.query("path");
    const harnessId = c.req.query("harnessId") || "claude";
    if (!transcriptPath) return c.json({ error: "path query parameter is required" }, 400);
    const detail = await getSessionDetail(transcriptPath, harnessId);
    return c.json(detail);
  });

  app.get("/api/usage-metrics", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const metrics = await ctx.ensureUsageMetrics(refresh);
    return c.json(metrics);
  });
}
