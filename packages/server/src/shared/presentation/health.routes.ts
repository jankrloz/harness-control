import type { Hono } from "hono";
import type { ServerRuntimeContext } from "../infrastructure/server-runtime.js";

export function registerHealthRoutes(app: Hono, ctx: ServerRuntimeContext): void {
  app.get("/api/health", (c) => {
    return c.json(ctx.getHealthSnapshot());
  });
}
