import type { Hono } from "hono";
import { z } from "zod";
import type {
  InstallSkillRequest,
  MigrateToApmRequest,
  RemoveSkillRequest,
  UpgradeRequest,
} from "@harness-control/core";
import type { ServerRuntimeContext } from "../../../shared/infrastructure/server-runtime.js";

const installSchema = z.object({
  source: z.string().min(1),
  skillName: z.string().min(1),
  manager: z.enum(["npx-skills", "apm"]),
  scope: z.enum(["global", "project"]),
  projectPath: z.string().optional(),
});

const removeSchema = z
  .object({
    skillId: z.string().min(1).optional(),
    scope: z.enum(["skill", "author"]).optional(),
    author: z.string().min(1).optional(),
    targetScope: z.enum(["all", "global", "project", "selected-projects"]).optional(),
    projectPaths: z.array(z.string().min(1)).optional(),
    exposurePath: z.string().optional(),
    profile: z.string().optional(),
    profilePath: z.string().optional(),
    confirmUnmanaged: z.boolean().optional(),
  })
  .refine(
    (v) => Boolean(v.skillId) || (v.scope === "author" && Boolean(v.author)),
    "Either skillId or scope='author' with author is required.",
  );

const upgradeSchema = z.object({
  scope: z.enum(["all", "author", "skill"]),
  author: z.string().optional(),
  skillId: z.string().optional(),
  profile: z.string().optional(),
  profilePath: z.string().optional(),
});

const migrateSchema = z.object({
  skillIds: z.array(z.string().min(1)).min(1),
  apmManifestPath: z.string().optional(),
  cleanupLegacyLockfiles: z.boolean().optional(),
});

const repairSchema = z.object({
  brokenPath: z.string().min(1),
  newTargetPath: z.string().min(1),
});

function buildInstallRequest(parsed: z.infer<typeof installSchema>): InstallSkillRequest {
  return {
    source: parsed.source,
    skillName: parsed.skillName,
    manager: parsed.manager,
    scope: parsed.scope,
    ...(parsed.projectPath ? { projectPath: parsed.projectPath } : {}),
  };
}

function buildRemoveRequest(parsed: z.infer<typeof removeSchema>): RemoveSkillRequest {
  return {
    ...(parsed.skillId ? { skillId: parsed.skillId } : {}),
    ...(parsed.scope ? { scope: parsed.scope } : {}),
    ...(parsed.author ? { author: parsed.author } : {}),
    ...(parsed.targetScope ? { targetScope: parsed.targetScope } : {}),
    ...(parsed.projectPaths ? { projectPaths: parsed.projectPaths } : {}),
    ...(parsed.exposurePath ? { exposurePath: parsed.exposurePath } : {}),
    ...(parsed.profile ? { profile: parsed.profile } : {}),
    ...(parsed.profilePath ? { profilePath: parsed.profilePath } : {}),
    ...(parsed.confirmUnmanaged !== undefined ? { confirmUnmanaged: parsed.confirmUnmanaged } : {}),
  };
}

function buildUpgradeRequest(parsed: z.infer<typeof upgradeSchema>): UpgradeRequest {
  return {
    scope: parsed.scope,
    ...(parsed.author ? { author: parsed.author } : {}),
    ...(parsed.skillId ? { skillId: parsed.skillId } : {}),
    ...(parsed.profile ? { profile: parsed.profile } : {}),
    ...(parsed.profilePath ? { profilePath: parsed.profilePath } : {}),
  };
}

function buildMigrateRequest(parsed: z.infer<typeof migrateSchema>): MigrateToApmRequest {
  return {
    skillIds: parsed.skillIds,
    ...(parsed.apmManifestPath ? { apmManifestPath: parsed.apmManifestPath } : {}),
    ...(parsed.cleanupLegacyLockfiles !== undefined
      ? { cleanupLegacyLockfiles: parsed.cleanupLegacyLockfiles }
      : {}),
  };
}

export function registerActionsRoutes(app: Hono, ctx: ServerRuntimeContext): void {
  app.post("/api/actions/install/preview", async (c) => {
    const parsed = installSchema.parse(await c.req.json());
    return c.json(ctx.actionService.previewInstall(buildInstallRequest(parsed)));
  });

  app.post("/api/actions/install/execute", async (c) => {
    const parsed = installSchema.parse(await c.req.json());
    const result = await ctx.actionService.executeInstall(buildInstallRequest(parsed));
    if (result.success) ctx.invalidateCaches();
    return c.json(result);
  });

  app.post("/api/actions/remove/preview", async (c) => {
    const parsed = removeSchema.parse(await c.req.json());
    const { snapshot } = await ctx.ensureSnapshot(false);
    return c.json(ctx.actionService.previewRemove(snapshot.skills, buildRemoveRequest(parsed)));
  });

  app.post("/api/actions/remove/execute", async (c) => {
    const parsed = removeSchema.parse(await c.req.json());
    const { snapshot } = await ctx.ensureSnapshot(false);
    const result = await ctx.actionService.executeRemove(
      snapshot.skills,
      buildRemoveRequest(parsed),
    );
    if (result.success) ctx.invalidateCaches();
    return c.json(result);
  });

  app.post("/api/actions/upgrade/preview", async (c) => {
    const parsed = upgradeSchema.parse(await c.req.json());
    const { snapshot } = await ctx.ensureSnapshot(false);
    return c.json(ctx.actionService.previewUpgrade(snapshot.skills, buildUpgradeRequest(parsed)));
  });

  app.post("/api/actions/upgrade/execute", async (c) => {
    const parsed = upgradeSchema.parse(await c.req.json());
    const { snapshot } = await ctx.ensureSnapshot(false);
    const result = await ctx.actionService.executeUpgrade(
      snapshot.skills,
      buildUpgradeRequest(parsed),
    );
    if (result.success) ctx.invalidateCaches();
    return c.json(result);
  });

  app.post("/api/actions/migrate-to-apm/preview", async (c) => {
    const parsed = migrateSchema.parse(await c.req.json());
    const { snapshot } = await ctx.ensureSnapshot(false);
    return c.json(
      ctx.actionService.previewMigrateToApm(snapshot.skills, buildMigrateRequest(parsed)),
    );
  });

  app.post("/api/actions/migrate-to-apm/execute", async (c) => {
    const parsed = migrateSchema.parse(await c.req.json());
    const { snapshot } = await ctx.ensureSnapshot(false);
    const result = await ctx.actionService.executeMigrateToApm(
      snapshot.skills,
      buildMigrateRequest(parsed),
    );
    if (result.success) ctx.invalidateCaches();
    return c.json(result);
  });

  app.post("/api/actions/repair-link/preview", async (c) => {
    const parsed = repairSchema.parse(await c.req.json());
    return c.json(ctx.actionService.previewRepairLink(parsed));
  });

  app.post("/api/actions/repair-link/execute", async (c) => {
    const parsed = repairSchema.parse(await c.req.json());
    const result = await ctx.actionService.executeRepairLink(parsed);
    if (result.success) ctx.invalidateCaches();
    return c.json(result);
  });
}
