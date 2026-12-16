import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import {
  ActionService,
  ApmScanner,
  buildCleanupCandidates,
  buildNotificationsSnapshot,
  computeGlobalTelemetry,
  ConfigStore,
  discoverHarnessProfiles,
  executeCleanupQueue,
  FsSkillScanner,
  getSessionDetail,
  GitInspector,
  InventoryService,
  NativeCliAdapter,
  parseSkillMd,
  previewCleanupQueue,
  resolveHarnesses,
  scanPrimitives,
  scanSessions,
  scanUsageMetrics,
  ShellExecutor,
  SourceCatalogAdapter,
  SourceCatalogService,
  TiktokenCounter,
  UsageLogInspector,
  type ApmDependency,
  type ApmScope,
  type ApmSnapshot,
  type ConfigPort,
  type HarnessDefinition,
  type HarnessProfile,
  type HarnessProfileConfig,
  type HookCleanupTarget,
  type InventorySnapshot,
  type OutdatedNotification,
  type PrimitiveEntry,
  type PrimitivesSnapshot,
  type SessionSummary,
  type SkillRecord,
  type SourceCatalogGroup,
  type UsageDashboardSnapshot,
} from "@harness-control/core";
import type { DaemonRescanResponse, HooksResponse, OutdatedResponse } from "./client.js";
import {
  NotificationEngine,
  sendMacOsNotification,
  type DesktopNotifier,
} from "./notifications.js";

export const SERVER_VERSION = "0.3.0";
export const DEFAULT_SCAN_INTERVAL_MS = 30 * 60 * 1000;

export interface ApmScannerPort {
  scan(options?: {
    workspaceRoots?: readonly string[];
    maxDepth?: number;
    checkOutdated?: boolean;
    homeOverride?: string;
  }): Promise<ApmSnapshot>;
}

export interface ServerPrimitivesScanOptions {
  readonly homeOverride?: string;
  readonly workspaceRoots?: readonly string[];
  readonly maxScanDepth?: number;
  readonly profiles?: readonly HarnessProfileConfig[];
}

export interface ServerUsageScanOptions {
  readonly homeOverride?: string;
  readonly profiles?: readonly HarnessProfileConfig[];
  readonly maxFilesPerHarness?: number;
}

export interface ServerSessionsScanOptions {
  readonly homeOverride?: string;
  readonly limit?: number;
  readonly profiles?: readonly HarnessProfileConfig[];
}

export interface ServerDeps {
  readonly inventoryService?: InventoryService;
  readonly actionService?: ActionService;
  readonly sourceCatalogService?: SourceCatalogService;
  readonly configStore?: ConfigPort;
  readonly apmScanner?: ApmScannerPort;
  readonly scanPrimitivesFn?: (
    options?: ServerPrimitivesScanOptions,
  ) => Promise<PrimitivesSnapshot>;
  readonly scanUsageMetricsFn?: (
    options?: ServerUsageScanOptions,
  ) => Promise<UsageDashboardSnapshot>;
  readonly scanSessionsFn?: (options?: ServerSessionsScanOptions) => Promise<SessionSummary[]>;
  readonly discoverProfilesFn?: (
    customProfiles?: readonly HarnessProfileConfig[],
  ) => readonly HarnessProfile[];
  readonly scanIntervalMs?: number;
  readonly enableScheduler?: boolean;
  readonly enableDesktopNotifications?: boolean;
  readonly desktopNotifier?: DesktopNotifier;
}

export interface ServerRuntime {
  readonly app: Hono;
  readonly startScheduler: () => void;
  readonly stopScheduler: () => void;
  readonly rescan: (opts?: { emitDesktopNotification?: boolean }) => Promise<DaemonRescanResponse>;
}

const execFileAsync = promisify(execFile);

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

const profileConfigSchema = z.object({
  harnessId: z.string().min(1),
  name: z.string().min(1),
  path: z.string().min(1),
});

const profilesPutSchema = z.object({
  profiles: z.array(profileConfigSchema),
});

const ackNotificationsSchema = z.object({
  ids: z.array(z.string().min(1)).optional(),
  all: z.boolean().optional(),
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

function parseEnvIntervalMs(): number | undefined {
  const raw = process.env["HARNESS_CONTROL_SCAN_INTERVAL_MS"];
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function isHookBroken(hook: PrimitiveEntry): boolean {
  return Boolean(hook.hook?.broken || hook.hook?.targetExists === false);
}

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

function filterApmSnapshot(
  snapshot: ApmSnapshot,
  scope?: ApmScope,
  onlyOutdated = false,
): ApmSnapshot {
  if (!scope && !onlyOutdated) return snapshot;

  const filteredManifests = snapshot.manifests
    .filter((m) => (!scope ? true : m.scope === scope))
    .map((m) => {
      if (!onlyOutdated) return m;
      const deps = m.dependencies.filter((d) => d.updateAvailable || d.status === "outdated");
      return {
        ...m,
        dependencies: deps,
        outdatedCount: deps.length,
        totalDependencies: deps.length,
      };
    })
    .filter((m) => (!onlyOutdated ? true : m.dependencies.length > 0));

  let totalDependencies = 0;
  let outdatedCount = 0;
  for (const m of filteredManifests) {
    totalDependencies += m.dependencies.length;
    outdatedCount += m.dependencies.filter(
      (d) => d.updateAvailable || d.status === "outdated",
    ).length;
  }

  return {
    ...snapshot,
    manifests: filteredManifests,
    totalManifests: filteredManifests.length,
    totalDependencies,
    outdatedCount,
  };
}

export function createServerRuntime(deps: ServerDeps = {}): ServerRuntime {
  const app = new Hono();
  app.use("/api/*", cors());

  app.onError((err, c) => {
    if (err instanceof z.ZodError) {
      return c.json({ error: "Invalid request payload", issues: err.issues }, 400);
    }
    const message = err instanceof Error ? err.message : "Internal server error";
    return c.json({ error: message }, 500);
  });

  const configStore = deps.configStore ?? new ConfigStore();
  const inventoryService =
    deps.inventoryService ??
    new InventoryService(
      new FsSkillScanner(),
      new NativeCliAdapter(),
      new TiktokenCounter(),
      new GitInspector(),
      new UsageLogInspector(),
    );
  const actionService = deps.actionService ?? new ActionService(new ShellExecutor());
  const sourceCatalogService =
    deps.sourceCatalogService ?? new SourceCatalogService(new SourceCatalogAdapter());
  const apmScanner: ApmScannerPort = deps.apmScanner ?? new ApmScanner();
  const scanPrimitivesFn =
    deps.scanPrimitivesFn ?? ((options?: ServerPrimitivesScanOptions) => scanPrimitives(options));
  const scanUsageMetricsFn =
    deps.scanUsageMetricsFn ?? ((options?: ServerUsageScanOptions) => scanUsageMetrics(options));
  const scanSessionsFn =
    deps.scanSessionsFn ?? ((options?: ServerSessionsScanOptions) => scanSessions(options));
  const discoverProfilesFn =
    deps.discoverProfilesFn ??
    ((customProfiles?: readonly HarnessProfileConfig[]) => discoverHarnessProfiles(customProfiles));
  const desktopNotifier = deps.desktopNotifier ?? sendMacOsNotification;
  const desktopNotificationsEnabled = deps.enableDesktopNotifications ?? false;

  const notificationEngine = new NotificationEngine();

  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  let cachedSnapshot: InventorySnapshot | null = null;
  let cachedHarnesses: readonly HarnessDefinition[] = [];
  let cachedSources: readonly SourceCatalogGroup[] = [];
  let cachedPrimitives: PrimitivesSnapshot | null = null;
  let cachedApm: ApmSnapshot | null = null;
  let cachedUsageMetrics: UsageDashboardSnapshot | null = null;
  let cachedNotifications: OutdatedNotification | null = null;

  let snapshotInFlight: Promise<{
    snapshot: InventorySnapshot;
    harnesses: readonly HarnessDefinition[];
    sources: readonly SourceCatalogGroup[];
  }> | null = null;
  let primitivesInFlight: Promise<PrimitivesSnapshot> | null = null;
  let apmInFlight: Promise<ApmSnapshot> | null = null;
  let usageInFlight: Promise<UsageDashboardSnapshot> | null = null;
  let rescanInFlight: Promise<DaemonRescanResponse> | null = null;

  let activeScanIntervalMs =
    deps.scanIntervalMs ?? parseEnvIntervalMs() ?? DEFAULT_SCAN_INTERVAL_MS;
  let schedulerTimer: ReturnType<typeof setInterval> | null = null;

  function invalidateCaches(opts?: { usage?: boolean }): void {
    cachedSnapshot = null;
    cachedPrimitives = null;
    cachedApm = null;
    cachedNotifications = null;
    if (opts?.usage) {
      cachedUsageMetrics = null;
    }
  }

  async function ensureSnapshot(refresh = false): Promise<{
    snapshot: InventorySnapshot;
    harnesses: readonly HarnessDefinition[];
    sources: readonly SourceCatalogGroup[];
  }> {
    if (cachedSnapshot && !refresh) {
      return { snapshot: cachedSnapshot, harnesses: cachedHarnesses, sources: cachedSources };
    }
    if (snapshotInFlight && !refresh) {
      return snapshotInFlight;
    }
    const run = (async () => {
      const cfg = await configStore.loadConfig();
      cachedHarnesses = resolveHarnesses(cfg.customHarnesses, undefined, cfg.profiles);
      cachedSnapshot = await inventoryService.scan(cachedHarnesses, cfg);
      cachedSources = await sourceCatalogService.buildCatalog(
        cachedSnapshot.skills,
        cfg.checkRemoteUpdates,
      );
      cachedNotifications = null;
      return { snapshot: cachedSnapshot, harnesses: cachedHarnesses, sources: cachedSources };
    })();
    snapshotInFlight = run;
    try {
      return await run;
    } finally {
      if (snapshotInFlight === run) snapshotInFlight = null;
    }
  }

  async function ensurePrimitives(refresh = false): Promise<PrimitivesSnapshot> {
    if (cachedPrimitives && !refresh) return cachedPrimitives;
    if (primitivesInFlight && !refresh) return primitivesInFlight;

    const run = (async () => {
      const cfg = await configStore.loadConfig();
      const profiles = discoverProfilesFn(cfg.profiles);
      cachedPrimitives = await scanPrimitivesFn({
        workspaceRoots: cfg.workspaceRoots,
        maxScanDepth: cfg.maxScanDepth,
        profiles,
      });
      cachedNotifications = null;
      return cachedPrimitives;
    })();
    primitivesInFlight = run;
    try {
      return await run;
    } finally {
      if (primitivesInFlight === run) primitivesInFlight = null;
    }
  }

  async function ensureApm(refresh = false): Promise<ApmSnapshot> {
    if (cachedApm && !refresh) return cachedApm;
    if (apmInFlight && !refresh) return apmInFlight;

    const run = (async () => {
      const cfg = await configStore.loadConfig();
      cachedApm = await apmScanner.scan({
        workspaceRoots: cfg.workspaceRoots,
        maxDepth: cfg.maxScanDepth,
        checkOutdated: true,
      });
      cachedNotifications = null;
      return cachedApm;
    })();
    apmInFlight = run;
    try {
      return await run;
    } finally {
      if (apmInFlight === run) apmInFlight = null;
    }
  }

  async function ensureUsageMetrics(refresh = false): Promise<UsageDashboardSnapshot> {
    if (cachedUsageMetrics && !refresh) return cachedUsageMetrics;
    if (usageInFlight && !refresh) return usageInFlight;

    const run = (async () => {
      const cfg = await configStore.loadConfig();
      const profiles = discoverProfilesFn(cfg.profiles);
      cachedUsageMetrics = await scanUsageMetricsFn({ profiles });
      return cachedUsageMetrics;
    })();
    usageInFlight = run;
    try {
      return await run;
    } finally {
      if (usageInFlight === run) usageInFlight = null;
    }
  }

  function rebuildNotificationsFromCache(): OutdatedNotification {
    const notifications = buildNotificationsSnapshot({
      ...(cachedSnapshot ? { skills: cachedSnapshot.skills } : {}),
      ...(cachedApm ? { apm: cachedApm } : {}),
      ...(cachedPrimitives ? { primitives: cachedPrimitives } : {}),
      acknowledgedMap: notificationEngine.getAcknowledgedMap(),
    });
    cachedNotifications = notifications;
    return notifications;
  }

  async function ensureNotifications(refresh = false): Promise<{
    snapshot: InventorySnapshot;
    apm: ApmSnapshot;
    primitives: PrimitivesSnapshot;
    notifications: OutdatedNotification;
  }> {
    if (!refresh && cachedSnapshot && cachedApm && cachedPrimitives && cachedNotifications) {
      return {
        snapshot: cachedSnapshot,
        apm: cachedApm,
        primitives: cachedPrimitives,
        notifications: cachedNotifications,
      };
    }
    const [{ snapshot }, apm, primitives] = await Promise.all([
      ensureSnapshot(refresh),
      ensureApm(refresh),
      ensurePrimitives(refresh),
    ]);
    const notifications = rebuildNotificationsFromCache();
    return { snapshot, apm, primitives, notifications };
  }

  async function rescan(
    opts: { emitDesktopNotification?: boolean } = {},
  ): Promise<DaemonRescanResponse> {
    if (rescanInFlight) return rescanInFlight;

    const run = (async () => {
      const [{ snapshot, harnesses }, apm, primitives] = await Promise.all([
        ensureSnapshot(true),
        ensureApm(true),
        ensurePrimitives(true),
        ensureUsageMetrics(true),
      ]);
      const notifications = rebuildNotificationsFromCache();
      const newNotificationsCount = await notificationEngine.notifyIfNeeded(
        notifications,
        Boolean(opts.emitDesktopNotification) && desktopNotificationsEnabled,
        desktopNotifier,
      );
      const brokenHooksCount = primitives.hooks.filter(isHookBroken).length;
      return {
        rescannedAt: notifications.generatedAt,
        skillsCount: snapshot.skills.length,
        harnessesCount: harnesses.length,
        apmOutdatedCount: apm.outdatedCount,
        brokenHooksCount,
        notifications,
        newNotificationsCount,
      };
    })();

    rescanInFlight = run;
    try {
      return await run;
    } finally {
      if (rescanInFlight === run) rescanInFlight = null;
    }
  }

  async function resolveEffectiveIntervalMs(): Promise<number> {
    if (deps.scanIntervalMs && deps.scanIntervalMs > 0) return deps.scanIntervalMs;
    const envMs = parseEnvIntervalMs();
    if (envMs) return envMs;
    try {
      const cfg = await configStore.loadConfig();
      if (
        typeof cfg.daemonScanIntervalMinutes === "number" &&
        Number.isFinite(cfg.daemonScanIntervalMinutes) &&
        cfg.daemonScanIntervalMinutes > 0
      ) {
        return cfg.daemonScanIntervalMinutes * 60 * 1000;
      }
    } catch {
      // Fall back to default 30m interval
    }
    return DEFAULT_SCAN_INTERVAL_MS;
  }

  function scheduleWithInterval(intervalMs: number): void {
    activeScanIntervalMs = intervalMs;
    if (schedulerTimer) clearInterval(schedulerTimer);
    schedulerTimer = setInterval(() => {
      void rescan({ emitDesktopNotification: true }).catch(() => {
        // Periodic background scan errors should never terminate the daemon
      });
    }, intervalMs);
    schedulerTimer.unref();
  }

  function startScheduler(): void {
    if (schedulerTimer) return;
    scheduleWithInterval(activeScanIntervalMs);
    void resolveEffectiveIntervalMs().then((resolved) => {
      if (schedulerTimer && resolved !== activeScanIntervalMs) {
        scheduleWithInterval(resolved);
      }
    });
  }

  function stopScheduler(): void {
    if (!schedulerTimer) return;
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }

  app.get("/api/health", (c) => {
    const brokenHooksCount = cachedPrimitives
      ? cachedPrimitives.hooks.filter(isHookBroken).length
      : 0;
    const outdatedSkillsCount = cachedSnapshot
      ? cachedSnapshot.skills.filter((s) => s.provenance.updateStatus.updateAvailable).length
      : 0;
    const outdatedApmCount = cachedApm?.outdatedCount ?? 0;
    return c.json({
      status: "ok",
      version: SERVER_VERSION,
      pid: process.pid,
      host: "127.0.0.1",
      port: Number(process.env["HARNESS_CONTROL_PORT"] ?? 4318),
      startedAt,
      uptimeSeconds: Math.floor((Date.now() - startedMs) / 1000),
      lastScanAt: cachedSnapshot?.scannedAt ?? null,
      cachedSkillsCount: cachedSnapshot?.skills.length ?? 0,
      harnessesCount: cachedHarnesses.length,
      lastPrimitivesScanAt: cachedPrimitives?.scannedAt ?? null,
      lastApmScanAt: cachedApm?.scannedAt ?? null,
      lastUsageScanAt: cachedUsageMetrics?.scannedAt ?? null,
      outdatedCount: outdatedSkillsCount + outdatedApmCount,
      brokenHooksCount,
      notificationsCount: cachedNotifications?.totalCount ?? 0,
      unreadNotificationsCount: cachedNotifications?.unreadCount ?? 0,
      schedulerRunning: schedulerTimer !== null,
      scanIntervalMs: activeScanIntervalMs,
      rescanInProgress: rescanInFlight !== null,
    });
  });

  app.get("/api/inventory", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const { snapshot, harnesses, sources } = await ensureSnapshot(refresh);
    const telemetry = computeGlobalTelemetry(snapshot.skills);
    return c.json({ snapshot, telemetry, harnesses, sources });
  });

  app.post("/api/inventory/scan", async (c) => {
    const { snapshot, harnesses, sources } = await ensureSnapshot(true);
    const telemetry = computeGlobalTelemetry(snapshot.skills);
    return c.json({ snapshot, telemetry, harnesses, sources });
  });

  app.get("/api/sources", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const { sources } = await ensureSnapshot(refresh);
    return c.json(sources);
  });

  app.get("/api/skills/content", async (c) => {
    const skillId = c.req.query("skillId");
    if (!skillId) {
      return c.json({ error: "Missing skillId" }, 400);
    }
    const { snapshot } = await ensureSnapshot(false);
    const skill = snapshot.skills.find((s) => s.id === skillId);
    if (!skill) {
      return c.json({ error: "Skill not found" }, 404);
    }
    const exposure = skill.exposures.find((e) => e.linkType !== "symlink-broken");
    if (!exposure) {
      return c.json({ error: "No readable SKILL.md exposure found" }, 404);
    }
    try {
      const rawContent = await fs.readFile(exposure.skillFilePath, "utf8");
      const parsed = parseSkillMd(rawContent, skill.name);
      const ghMatch = skill.provenance.sourceRepo?.match(
        /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/,
      );
      const skillsShUrl = ghMatch?.[1]
        ? `https://skills.sh/${ghMatch[1]}/${encodeURIComponent(skill.name)}`
        : `https://skills.sh/?q=${encodeURIComponent(skill.name)}`;
      return c.json({
        skillId: skill.id,
        skillFilePath: exposure.skillFilePath,
        rawContent,
        frontmatterRaw: parsed.frontmatterRaw,
        bodyRaw: parsed.bodyRaw,
        skillsShUrl,
      });
    } catch {
      return c.json({ error: "Failed to read SKILL.md" }, 500);
    }
  });

  app.get("/api/telemetry", async (c) => {
    const { snapshot } = await ensureSnapshot(false);
    return c.json(computeGlobalTelemetry(snapshot.skills));
  });

  app.get("/api/config", async (c) => {
    const cfg = await configStore.loadConfig();
    return c.json(cfg);
  });

  app.put("/api/config", async (c) => {
    const body = await c.req.json();
    await configStore.saveConfig(body);
    invalidateCaches({ usage: true });
    if (schedulerTimer) {
      const resolved = await resolveEffectiveIntervalMs();
      if (resolved !== activeScanIntervalMs) {
        scheduleWithInterval(resolved);
      }
    }
    return c.json({ saved: true });
  });

  app.get("/api/profiles", async (c) => {
    const cfg = await configStore.loadConfig();
    const configured = cfg.profiles ?? [];
    const profiles = discoverProfilesFn(configured);
    return c.json({ profiles, configured });
  });

  app.put("/api/profiles", async (c) => {
    const parsed = profilesPutSchema.parse(await c.req.json());
    const cfg = await configStore.loadConfig();
    const configured: readonly HarnessProfileConfig[] = parsed.profiles.map((p) => ({
      harnessId: p.harnessId,
      name: p.name,
      path: p.path,
    }));
    await configStore.saveConfig({ ...cfg, profiles: configured });
    invalidateCaches({ usage: true });
    const profiles = discoverProfilesFn(configured);
    return c.json({ saved: true, profiles, configured });
  });

  app.get("/api/apm", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const scopeParam = c.req.query("scope");
    const scope: ApmScope | undefined =
      scopeParam === "user" || scopeParam === "project" ? scopeParam : undefined;
    const onlyOutdated = c.req.query("outdated") === "true";
    const apm = await ensureApm(refresh);
    return c.json(filterApmSnapshot(apm, scope, onlyOutdated));
  });

  app.get("/api/hooks", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const harnessFilter = c.req.query("harness");
    const profileFilter = c.req.query("profile");
    const toolFilter = c.req.query("tool");
    const brokenOnly = c.req.query("broken") === "true";
    const unusedOnly = c.req.query("unused") === "true";

    const primitives = await ensurePrimitives(refresh);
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
    const preview = actionService.previewHookCleanup({
      targets: parsed.targets.map(buildHookCleanupTarget),
      ...(parsed.mode !== undefined ? { mode: parsed.mode } : {}),
      ...(parsed.confirmManual !== undefined ? { confirmManual: parsed.confirmManual } : {}),
    });
    return c.json(preview);
  });

  app.post("/api/hooks/cleanup/execute", async (c) => {
    const parsed = hookCleanupSchema.parse(await c.req.json());
    const result = await actionService.executeHookCleanup({
      targets: parsed.targets.map(buildHookCleanupTarget),
      ...(parsed.mode !== undefined ? { mode: parsed.mode } : {}),
      ...(parsed.confirmManual !== undefined ? { confirmManual: parsed.confirmManual } : {}),
    });
    if (result.success) invalidateCaches();
    return c.json(result);
  });

  app.get("/api/notifications", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const { notifications } = await ensureNotifications(refresh);
    return c.json(notifications);
  });

  app.post("/api/notifications/ack", async (c) => {
    const parsed = ackNotificationsSchema.parse(await c.req.json());
    const { notifications: current } = await ensureNotifications(false);
    const acknowledgedIds = notificationEngine.acknowledge(
      parsed.ids,
      Boolean(parsed.all),
      current.items,
    );
    const notifications = rebuildNotificationsFromCache();
    return c.json({ acknowledgedIds, notifications });
  });

  app.post("/api/daemon/rescan", async (c) => {
    const result = await rescan({ emitDesktopNotification: false });
    return c.json(result);
  });

  app.get("/api/outdated", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const { snapshot, apm, primitives, notifications } = await ensureNotifications(refresh);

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

  app.get("/api/discover", async (c) => {
    const q = (c.req.query("q") ?? "").trim();
    const mode = c.req.query("mode") === "trending" ? "trending" : "search";
    const searchQuery = q.length >= 2 ? q : "agent";

    const { snapshot } = await ensureSnapshot(false);
    const installedNames = new Set(snapshot.skills.map((s) => s.name.toLowerCase()));

    try {
      const url = `https://skills.sh/api/search?q=${encodeURIComponent(searchQuery)}&limit=36`;
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "harness-control" },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          skills?: Array<{
            id: string;
            source: string;
            skillId: string;
            name: string;
            installs?: number;
          }>;
        };
        const raw = json.skills ?? [];
        const sorted =
          mode === "trending"
            ? [...raw].sort((a, b) => (b.installs ?? 0) - (a.installs ?? 0))
            : raw;
        return c.json({
          query: q,
          mode,
          provider: "skills.sh",
          skills: sorted.map((item) => ({
            id: item.id,
            source: item.source,
            skillId: item.skillId,
            name: item.name,
            installs: item.installs ?? 0,
            skillsShUrl: `https://skills.sh/${item.source}/${encodeURIComponent(item.skillId)}`,
            isInstalled: installedNames.has(item.name.toLowerCase()),
          })),
        });
      }
    } catch {
      // Fallback to npx skills find below
    }

    // Fallback: invoke npx --no-install skills find
    try {
      const { stdout } = await execFileAsync(
        "npx",
        ["--no-install", "skills", "find", searchQuery],
        { timeout: 8000 },
      );
      const parsed: Array<{
        id: string;
        source: string;
        skillId: string;
        name: string;
        installs: number;
        skillsShUrl: string;
        isInstalled: boolean;
      }> = [];
      const lines = stdout.split(/\r?\n/);
      for (const line of lines) {
        const m = line.match(/^([^/\s]+\/[^@\s]+)@([^\s]+)\s+([\d.]+[KM]?)\s+installs/i);
        if (m?.[1] && m[2]) {
          parsed.push({
            id: `${m[1]}/${m[2]}`,
            source: m[1],
            skillId: m[2],
            name: m[2],
            installs: 0,
            skillsShUrl: `https://skills.sh/${m[1]}/${encodeURIComponent(m[2])}`,
            isInstalled: installedNames.has(m[2].toLowerCase()),
          });
        }
      }
      return c.json({ query: q, mode, provider: "npx-skills", skills: parsed });
    } catch {
      return c.json({ query: q, mode, provider: "offline", skills: [] });
    }
  });

  app.post("/api/actions/install/preview", async (c) => {
    const parsed = installSchema.parse(await c.req.json());
    const preview = actionService.previewInstall({
      source: parsed.source,
      skillName: parsed.skillName,
      manager: parsed.manager,
      scope: parsed.scope,
      ...(parsed.projectPath ? { projectPath: parsed.projectPath } : {}),
    });
    return c.json(preview);
  });

  app.post("/api/actions/install/execute", async (c) => {
    const parsed = installSchema.parse(await c.req.json());
    const result = await actionService.executeInstall({
      source: parsed.source,
      skillName: parsed.skillName,
      manager: parsed.manager,
      scope: parsed.scope,
      ...(parsed.projectPath ? { projectPath: parsed.projectPath } : {}),
    });
    if (result.success) invalidateCaches();
    return c.json(result);
  });

  app.post("/api/actions/remove/preview", async (c) => {
    const parsed = removeSchema.parse(await c.req.json());
    const { snapshot } = await ensureSnapshot(false);
    const preview = actionService.previewRemove(snapshot.skills, {
      ...(parsed.skillId ? { skillId: parsed.skillId } : {}),
      ...(parsed.scope ? { scope: parsed.scope } : {}),
      ...(parsed.author ? { author: parsed.author } : {}),
      ...(parsed.targetScope ? { targetScope: parsed.targetScope } : {}),
      ...(parsed.projectPaths ? { projectPaths: parsed.projectPaths } : {}),
      ...(parsed.exposurePath ? { exposurePath: parsed.exposurePath } : {}),
      ...(parsed.profile ? { profile: parsed.profile } : {}),
      ...(parsed.profilePath ? { profilePath: parsed.profilePath } : {}),
      ...(parsed.confirmUnmanaged !== undefined
        ? { confirmUnmanaged: parsed.confirmUnmanaged }
        : {}),
    });
    return c.json(preview);
  });

  app.post("/api/actions/remove/execute", async (c) => {
    const parsed = removeSchema.parse(await c.req.json());
    const { snapshot } = await ensureSnapshot(false);
    const result = await actionService.executeRemove(snapshot.skills, {
      ...(parsed.skillId ? { skillId: parsed.skillId } : {}),
      ...(parsed.scope ? { scope: parsed.scope } : {}),
      ...(parsed.author ? { author: parsed.author } : {}),
      ...(parsed.targetScope ? { targetScope: parsed.targetScope } : {}),
      ...(parsed.projectPaths ? { projectPaths: parsed.projectPaths } : {}),
      ...(parsed.exposurePath ? { exposurePath: parsed.exposurePath } : {}),
      ...(parsed.profile ? { profile: parsed.profile } : {}),
      ...(parsed.profilePath ? { profilePath: parsed.profilePath } : {}),
      ...(parsed.confirmUnmanaged !== undefined
        ? { confirmUnmanaged: parsed.confirmUnmanaged }
        : {}),
    });
    if (result.success) invalidateCaches();
    return c.json(result);
  });

  app.post("/api/actions/upgrade/preview", async (c) => {
    const parsed = upgradeSchema.parse(await c.req.json());
    const { snapshot } = await ensureSnapshot(false);
    const preview = actionService.previewUpgrade(snapshot.skills, {
      scope: parsed.scope,
      ...(parsed.author ? { author: parsed.author } : {}),
      ...(parsed.skillId ? { skillId: parsed.skillId } : {}),
      ...(parsed.profile ? { profile: parsed.profile } : {}),
      ...(parsed.profilePath ? { profilePath: parsed.profilePath } : {}),
    });
    return c.json(preview);
  });

  app.post("/api/actions/upgrade/execute", async (c) => {
    const parsed = upgradeSchema.parse(await c.req.json());
    const { snapshot } = await ensureSnapshot(false);
    const result = await actionService.executeUpgrade(snapshot.skills, {
      scope: parsed.scope,
      ...(parsed.author ? { author: parsed.author } : {}),
      ...(parsed.skillId ? { skillId: parsed.skillId } : {}),
      ...(parsed.profile ? { profile: parsed.profile } : {}),
      ...(parsed.profilePath ? { profilePath: parsed.profilePath } : {}),
    });
    if (result.success) invalidateCaches();
    return c.json(result);
  });

  app.post("/api/actions/migrate-to-apm/preview", async (c) => {
    const parsed = migrateSchema.parse(await c.req.json());
    const { snapshot } = await ensureSnapshot(false);
    const preview = actionService.previewMigrateToApm(snapshot.skills, {
      skillIds: parsed.skillIds,
      ...(parsed.apmManifestPath ? { apmManifestPath: parsed.apmManifestPath } : {}),
      ...(parsed.cleanupLegacyLockfiles !== undefined
        ? { cleanupLegacyLockfiles: parsed.cleanupLegacyLockfiles }
        : {}),
    });
    return c.json(preview);
  });

  app.post("/api/actions/migrate-to-apm/execute", async (c) => {
    const parsed = migrateSchema.parse(await c.req.json());
    const { snapshot } = await ensureSnapshot(false);
    const result = await actionService.executeMigrateToApm(snapshot.skills, {
      skillIds: parsed.skillIds,
      ...(parsed.apmManifestPath ? { apmManifestPath: parsed.apmManifestPath } : {}),
      ...(parsed.cleanupLegacyLockfiles !== undefined
        ? { cleanupLegacyLockfiles: parsed.cleanupLegacyLockfiles }
        : {}),
    });
    if (result.success) invalidateCaches();
    return c.json(result);
  });

  app.post("/api/actions/repair-link/preview", async (c) => {
    const parsed = repairSchema.parse(await c.req.json());
    return c.json(actionService.previewRepairLink(parsed));
  });

  app.post("/api/actions/repair-link/execute", async (c) => {
    const parsed = repairSchema.parse(await c.req.json());
    const result = await actionService.executeRepairLink(parsed);
    if (result.success) invalidateCaches();
    return c.json(result);
  });

  app.get("/api/cleanup/plan", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const { snapshot } = await ensureSnapshot(refresh);
    const candidates = buildCleanupCandidates(snapshot.skills);
    return c.json({ candidates, totalSkills: snapshot.skills.length });
  });

  app.post("/api/cleanup/preview", async (c) => {
    const parsed = cleanupQueueSchema.parse(await c.req.json());
    const { snapshot } = await ensureSnapshot(false);
    const items = parsed.items.map((item) => ({
      skillId: item.skillId,
      category: item.category,
      action: item.action,
      ...(item.targetScope ? { targetScope: item.targetScope } : {}),
      ...(item.projectPaths ? { projectPaths: item.projectPaths } : {}),
    }));
    return c.json(previewCleanupQueue(actionService, snapshot.skills, items));
  });

  app.post("/api/cleanup/execute", async (c) => {
    const parsed = cleanupQueueSchema.parse(await c.req.json());
    const { snapshot } = await ensureSnapshot(false);
    const items = parsed.items.map((item) => ({
      skillId: item.skillId,
      category: item.category,
      action: item.action,
      ...(item.targetScope ? { targetScope: item.targetScope } : {}),
      ...(item.projectPaths ? { projectPaths: item.projectPaths } : {}),
    }));
    const result = await executeCleanupQueue(actionService, snapshot.skills, items);
    if (result.success) invalidateCaches();
    return c.json(result);
  });

  app.get("/api/primitives", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const primitives = await ensurePrimitives(refresh);
    return c.json(primitives);
  });

  app.post("/api/primitives/action/preview", async (c) => {
    const parsed = primitiveActionSchema.parse(await c.req.json());
    return c.json(
      actionService.previewPrimitiveAction({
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
      }),
    );
  });

  app.post("/api/primitives/action/execute", async (c) => {
    const parsed = primitiveActionSchema.parse(await c.req.json());
    const result = await actionService.executePrimitiveAction({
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
    });
    if (result.success) invalidateCaches();
    return c.json(result);
  });

  app.get("/api/sessions", async (c) => {
    const cfg = await configStore.loadConfig();
    const profiles = discoverProfilesFn(cfg.profiles);
    const sessions = await scanSessionsFn({ profiles });
    return c.json({ sessions, total: sessions.length });
  });

  app.get("/api/sessions/detail", async (c) => {
    const transcriptPath = c.req.query("path");
    const harnessId = c.req.query("harnessId") || "claude";
    if (!transcriptPath) return c.json({ error: "path query parameter is required" }, 400);
    const detail = await getSessionDetail(transcriptPath, harnessId);
    return c.json(detail);
  });

  app.post("/api/system/reveal", async (c) => {
    const body = z.object({ path: z.string().min(1) }).parse(await c.req.json());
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

  app.get("/api/usage-metrics", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const metrics = await ensureUsageMetrics(refresh);
    return c.json(metrics);
  });

  return { app, startScheduler, stopScheduler, rescan };
}

export function createServerApp(deps: ServerDeps = {}): Hono {
  const runtime = createServerRuntime(deps);
  if (deps.enableScheduler) {
    runtime.startScheduler();
  }
  return runtime.app;
}
