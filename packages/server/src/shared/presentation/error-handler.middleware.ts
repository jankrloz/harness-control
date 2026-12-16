import type { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";

export function registerErrorHandler(app: Hono): void {
  app.use("/api/*", cors());

  app.onError((err, c) => {
    if (err instanceof z.ZodError) {
      return c.json({ error: "Invalid request payload", issues: err.issues }, 400);
    }
    const message = err instanceof Error ? err.message : "Internal server error";
    return c.json({ error: message }, 500);
  });
}
