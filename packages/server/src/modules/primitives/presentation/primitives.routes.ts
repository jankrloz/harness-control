import type { Hono } from "hono";
import { z } from "zod";
import type {
  HookCleanupRequest,
  HookCleanupTarget,
  PrimitiveActionRequest,
  PrimitiveEntry,
} from "@harness-control/core";
import type { HooksResponse } from "../../../shared/infrastructure/daemon-client.js";
import {
  isHookBroken,
  type ServerRuntimeContext,
} from "../../../shared/infrastructure/server-runtime.js";

const primitiveActionSchema = z.object({
  action: z.enum(["upgrade", "migrate-to-apm", "remove"]),
  kind: z.enum(["mcp", "hook", "command", "lsp", "prompt"]),
  name: z.string().min(1),
  harnessId: z.string().optional(),
  owningManager: z.string().optional(),
  scope: z.enum(["global", "project", "mixed"]).optional(),
  path: z.string().optional(),
  source: z.string().optional(),
  profile: z.string().optional(),
  profilePath: z.string().optional(),
});

const hookCleanupTargetSchema = z.object({
  hookId: z.string().min(1),
  name: z.string().min(1),
  harnessId: z.string().min(1),
  profile: z.string().optional(),
  profilePath: z.string().optional(),
  path: z.string().min(1),
  owningManager: z.enum([
    "apm",
    "npx-skills",
    "claude-plugin",
    "antigravity-plugin",
    "gemini-extension",
    "git-clone",
    "manual",
  ]),
  managedId: z.string().optional(),
  event: z.string().optional(),
  matcher: z.string().optional(),
  command: z.string().optional(),
  scope: z.enum(["global", "project"]).optional(),
});

const hookCleanupSchema = z.object({
  targets: z.array(hookCleanupTargetSchema).min(1),
  mode: z.enum(["remove", "disable"]).optional(),
  confirmManual: z.boolean().optional(),
});

function isHookUnused(hook: PrimitiveEntry): boolean {
  const maybeUnused = (hook as { readonly unused?: boolean }).unused;
  return Boolean(maybeUnused) || isHookBroken(hook);
}

function buildHookCleanupTarget(raw: z.infer<typeof hookCleanupTargetSchema>): HookCleanupTarget {
  return {
    hookId: raw.hookId,
    name: raw.name,
    harnessId: raw.harnessId,
    path: raw.path,
    owningManager: raw.owningManager,
    ...(raw.profile !== undefined ? { profile: raw.profile } : {}),
    ...(raw.profilePath !== undefined ? { profilePath: raw.profilePath } : {}),
    ...(raw.managedId !== undefined ? { managedId: raw.managedId } : {}),
    ...(raw.event !== undefined ? { event: raw.event } : {}),
    ...(raw.matcher !== undefined ? { matcher: raw.matcher } : {}),
    ...(raw.command !== undefined ? { command: raw.command } : {}),
    ...(raw.scope !== undefined ? { scope: raw.scope } : {}),
  };
}

function buildHookCleanupRequest(parsed: z.infer<typeof hookCleanupSchema>): HookCleanupRequest {
  return {
    targets: parsed.targets.map(buildHookCleanupTarget),
    ...(parsed.mode !== undefined ? { mode: parsed.mode } : {}),
    ...(parsed.confirmManual !== undefined ? { confirmManual: parsed.confirmManual } : {}),
  };
}

function buildPrimitiveActionRequest(
  parsed: z.infer<typeof primitiveActionSchema>,
): PrimitiveActionRequest {
  return {
    action: parsed.action,
    kind: parsed.kind,
    name: parsed.name,
    ...(parsed.harnessId ? { harnessId: parsed.harnessId } : {}),
    ...(parsed.owningManager ? { owningManager: parsed.owningManager } : {}),
    ...(parsed.scope ? { scope: parsed.scope } : {}),
    ...(parsed.path ? { path: parsed.path } : {}),
    ...(parsed.source ? { source: parsed.source } : {}),
    ...(parsed.profile ? { profile: parsed.profile } : {}),
    ...(parsed.profilePath ? { profilePath: parsed.profilePath } : {}),
  };
}

export function registerPrimitivesRoutes(app: Hono, ctx: ServerRuntimeContext): void {
  app.get("/api/primitives", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const primitives = await ctx.ensurePrimitives(refresh);
    return c.json(primitives);
  });

  app.post("/api/primitives/action/preview", async (c) => {
    const parsed = primitiveActionSchema.parse(await c.req.json());
    return c.json(ctx.actionService.previewPrimitiveAction(buildPrimitiveActionRequest(parsed)));
  });

  app.post("/api/primitives/action/execute", async (c) => {
    const parsed = primitiveActionSchema.parse(await c.req.json());
    const result = await ctx.actionService.executePrimitiveAction(
      buildPrimitiveActionRequest(parsed),
    );
    if (result.success) ctx.invalidateCaches();
    return c.json(result);
  });

  app.get("/api/hooks", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const harnessFilter = c.req.query("harness");
    const profileFilter = c.req.query("profile");
    const toolFilter = c.req.query("tool");
    const brokenOnly = c.req.query("broken") === "true";
    const unusedOnly = c.req.query("unused") === "true";

    const primitives = await ctx.ensurePrimitives(refresh);
    const hooks = primitives.hooks.filter((h) => {
      if (harnessFilter && h.harnessId !== harnessFilter) return false;
      const hookProfile = h.hook?.profile ?? h.profile;
      if (profileFilter && hookProfile !== profileFilter) return false;
      if (toolFilter && h.hook?.toolGroup !== toolFilter) return false;
      if (brokenOnly && !isHookBroken(h)) return false;
      if (unusedOnly && !isHookUnused(h)) return false;
      return true;
    });

    const byToolGroup: Record<string, number> = {};
    const byHarness: Record<string, number> = {};
    const byProfile: Record<string, number> = {};
    let brokenCount = 0;

    for (const h of hooks) {
      if (isHookBroken(h)) brokenCount += 1;
      const toolGroup = h.hook?.toolGroup ?? "other";
      byToolGroup[toolGroup] = (byToolGroup[toolGroup] ?? 0) + 1;
      byHarness[h.harnessId] = (byHarness[h.harnessId] ?? 0) + 1;
      const profileName = h.hook?.profile ?? h.profile ?? "default";
      byProfile[profileName] = (byProfile[profileName] ?? 0) + 1;
    }

    const payload: HooksResponse = {
      scannedAt: primitives.scannedAt,
      total: hooks.length,
      brokenCount,
      hooks,
      byToolGroup,
      byHarness,
      byProfile,
    };
    return c.json(payload);
  });

  app.post("/api/hooks/cleanup/preview", async (c) => {
    const parsed = hookCleanupSchema.parse(await c.req.json());
    return c.json(ctx.actionService.previewHookCleanup(buildHookCleanupRequest(parsed)));
  });

  app.post("/api/hooks/cleanup/execute", async (c) => {
    const parsed = hookCleanupSchema.parse(await c.req.json());
    const result = await ctx.actionService.executeHookCleanup(buildHookCleanupRequest(parsed));
    if (result.success) ctx.invalidateCaches();
    return c.json(result);
  });
}
