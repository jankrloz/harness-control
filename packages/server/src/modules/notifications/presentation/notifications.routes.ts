import type { Hono } from "hono";
import { z } from "zod";
import type { ApmDependency, SkillRecord } from "@harness-control/core";
import type { OutdatedResponse } from "../../../shared/infrastructure/daemon-client.js";
import {
  isHookBroken,
  type ServerRuntimeContext,
} from "../../../shared/infrastructure/server-runtime.js";

const ackNotificationsSchema = z.object({
  ids: z.array(z.string().min(1)).optional(),
  all: z.boolean().optional(),
});

export function registerNotificationsRoutes(app: Hono, ctx: ServerRuntimeContext): void {
  app.get("/api/notifications", async (c) => {
    if (c.req.query("client") === "desktop") {
      ctx.markDesktopClientSeen();
    }
    const refresh = c.req.query("refresh") === "true";
    const { notifications } = await ctx.ensureNotifications(refresh);
    return c.json(notifications);
  });

  app.post("/api/notifications/ack", async (c) => {
    const parsed = ackNotificationsSchema.parse(await c.req.json());
    const { notifications: current } = await ctx.ensureNotifications(false);
    const acknowledgedIds = ctx.notificationEngine.acknowledge(
      parsed.ids,
      Boolean(parsed.all),
      current.items,
    );
    const notifications = ctx.rebuildNotificationsFromCache();
    return c.json({ acknowledgedIds, notifications });
  });

  app.post("/api/daemon/rescan", async (c) => {
    const result = await ctx.rescan({ emitDesktopNotification: false });
    return c.json(result);
  });

  app.get("/api/outdated", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const { snapshot, apm, primitives, notifications } = await ctx.ensureNotifications(refresh);

    const skills: SkillRecord[] = snapshot.skills.filter(
      (s) => s.provenance.updateStatus.updateAvailable,
    );
    const outdatedApmDeps: ApmDependency[] = [];
    for (const manifest of apm.manifests) {
      for (const dep of manifest.dependencies) {
        if (dep.updateAvailable || dep.status === "outdated") {
          outdatedApmDeps.push(dep);
        }
      }
    }
    const brokenHooks = primitives.hooks.filter(isHookBroken);
    const brokenSymlinks = snapshot.skills.filter((s) => s.hasBrokenLinks);

    const payload: OutdatedResponse = {
      scannedAt: notifications.generatedAt,
      totalOutdated:
        skills.length + outdatedApmDeps.length + brokenHooks.length + brokenSymlinks.length,
      skills,
      apm: outdatedApmDeps,
      brokenHooks,
      brokenSymlinks,
      notifications,
    };
    return c.json(payload);
  });
}
