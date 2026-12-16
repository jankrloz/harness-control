import type { Hono } from "hono";
import { z } from "zod";
import {
  buildCleanupCandidates,
  executeCleanupQueue,
  previewCleanupQueue,
  type CleanupQueueItem,
} from "@harness-control/core";
import type { ServerRuntimeContext } from "../../../shared/infrastructure/server-runtime.js";

const cleanupQueueSchema = z.object({
  items: z.array(
    z.object({
      skillId: z.string().min(1),
      category: z.enum(["duplicates", "drift", "unused", "untracked", "broken", "outdated"]),
      action: z.enum(["remove", "migrate-to-apm", "upgrade", "skip"]),
      targetScope: z.enum(["all", "global", "project", "selected-projects"]).optional(),
      projectPaths: z.array(z.string().min(1)).optional(),
    }),
  ),
});

function mapCleanupItems(parsed: z.infer<typeof cleanupQueueSchema>): CleanupQueueItem[] {
  return parsed.items.map((item) => ({
    skillId: item.skillId,
    category: item.category,
    action: item.action,
    ...(item.targetScope ? { targetScope: item.targetScope } : {}),
    ...(item.projectPaths ? { projectPaths: item.projectPaths } : {}),
  }));
}

export function registerCleanupRoutes(app: Hono, ctx: ServerRuntimeContext): void {
  app.get("/api/cleanup/plan", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const { snapshot } = await ctx.ensureSnapshot(refresh);
    const candidates = buildCleanupCandidates(snapshot.skills);
    return c.json({ candidates, totalSkills: snapshot.skills.length });
  });

  app.post("/api/cleanup/preview", async (c) => {
    const parsed = cleanupQueueSchema.parse(await c.req.json());
    const { snapshot } = await ctx.ensureSnapshot(false);
    return c.json(previewCleanupQueue(ctx.actionService, snapshot.skills, mapCleanupItems(parsed)));
  });

  app.post("/api/cleanup/execute", async (c) => {
    const parsed = cleanupQueueSchema.parse(await c.req.json());
    const { snapshot } = await ctx.ensureSnapshot(false);
    const result = await executeCleanupQueue(
      ctx.actionService,
      snapshot.skills,
      mapCleanupItems(parsed),
    );
    if (result.success) ctx.invalidateCaches();
    return c.json(result);
  });
}
