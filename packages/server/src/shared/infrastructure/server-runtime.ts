import fs from "node:fs";
import type { Hono } from "hono";
import {
  ActionService,
  ApmScanner,
  buildNotificationsSnapshot,
  ConfigStore,
  discoverHarnessProfiles,
  FsSkillScanner,
  GitInspector,
  InventoryService,
  NativeCliAdapter,
  resolveHarnesses,
  scanPrimitives,
  scanSessions,
  scanUsageMetrics,
  ShellExecutor,
  SourceCatalogAdapter,
  SourceCatalogService,
  TiktokenCounter,
  UsageLogInspector,
  type ApmSnapshot,
  type ConfigPort,
  type HarnessDefinition,
  type HarnessProfile,
  type HarnessProfileConfig,
  type InventorySnapshot,
  type NotificationItem,
  type OutdatedNotification,
  type PrimitiveEntry,
  type PrimitivesSnapshot,
  type SessionSummary,
  type SourceCatalogGroup,
  type UsageDashboardSnapshot,
} from "@harness-control/core";
import type { DaemonRescanResponse, DaemonStatus } from "./daemon-client.js";

function readServerVersion(): string {
  try {
    const raw = fs.readFileSync(new URL("../../../package.json", import.meta.url), "utf8");
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === "string" && parsed.version ? parsed.version : "0.3.0";
  } catch {
    return "0.3.0";
  }
}

export const SERVER_VERSION = readServerVersion();
export const DEFAULT_SCAN_INTERVAL_MS = 30 * 60 * 1000;

export interface DesktopNotificationPayload {
  readonly title: string;
  readonly subtitle?: string;
  readonly message: string;
}

export type DesktopNotifier = (payload: DesktopNotificationPayload) => Promise<void>;

export interface NotificationTrackerPort {
  getAcknowledgedMap(): ReadonlyMap<string, string>;
  acknowledge(
    ids?: readonly string[],
    all?: boolean,
    currentItems?: readonly NotificationItem[],
  ): readonly string[];
  notifyIfNeeded(
    snapshot: OutdatedNotification,
    emitDesktop: boolean,
    notifier?: DesktopNotifier,
  ): Promise<number>;
}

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
  readonly rescan: (opts?: {
    emitDesktopNotification?: boolean;
    includeUsageMetrics?: boolean;
  }) => Promise<DaemonRescanResponse>;
}

export interface RuntimeInfrastructureDeps {
  readonly notificationEngine: NotificationTrackerPort;
  readonly defaultDesktopNotifier: DesktopNotifier;
}

export interface InventoryCacheResult {
  readonly snapshot: InventorySnapshot;
  readonly harnesses: readonly HarnessDefinition[];
  readonly sources: readonly SourceCatalogGroup[];
}

export interface NotificationsCacheResult {
  readonly snapshot: InventorySnapshot;
  readonly apm: ApmSnapshot;
  readonly primitives: PrimitivesSnapshot;
  readonly notifications: OutdatedNotification;
}

export interface ServerRuntimeContext {
  readonly configStore: ConfigPort;
  readonly actionService: ActionService;
  readonly notificationEngine: NotificationTrackerPort;
  readonly scanSessionsFn: (options?: ServerSessionsScanOptions) => Promise<SessionSummary[]>;
  readonly discoverProfilesFn: (
    customProfiles?: readonly HarnessProfileConfig[],
  ) => readonly HarnessProfile[];
  readonly ensureSnapshot: (refresh?: boolean) => Promise<InventoryCacheResult>;
  readonly ensurePrimitives: (refresh?: boolean) => Promise<PrimitivesSnapshot>;
  readonly ensureApm: (refresh?: boolean) => Promise<ApmSnapshot>;
  readonly ensureUsageMetrics: (refresh?: boolean) => Promise<UsageDashboardSnapshot>;
  readonly ensureNotifications: (refresh?: boolean) => Promise<NotificationsCacheResult>;
  readonly rebuildNotificationsFromCache: () => OutdatedNotification;
  readonly invalidateCaches: (opts?: { usage?: boolean }) => void;
  readonly markDesktopClientSeen: () => void;
  readonly isDesktopClientActive: () => boolean;
  readonly rescan: (opts?: {
    emitDesktopNotification?: boolean;
    includeUsageMetrics?: boolean;
  }) => Promise<DaemonRescanResponse>;
  readonly startScheduler: () => void;
  readonly stopScheduler: () => void;
  readonly onConfigUpdated: () => Promise<void>;
  readonly getHealthSnapshot: () => DaemonStatus;
}

export function isHookBroken(hook: PrimitiveEntry): boolean {
  return Boolean(hook.hook?.broken || hook.hook?.targetExists === false);
}

function parseEnvIntervalMs(): number | undefined {
  const raw = process.env["HARNESS_CONTROL_SCAN_INTERVAL_MS"];
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function createRuntimeContext(
  deps: ServerDeps,
  infraDeps: RuntimeInfrastructureDeps,
): ServerRuntimeContext {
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
  const desktopNotifier = deps.desktopNotifier ?? infraDeps.defaultDesktopNotifier;
  const desktopNotificationsEnabled = deps.enableDesktopNotifications ?? false;
  const notificationEngine = infraDeps.notificationEngine;

  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  let cachedSnapshot: InventorySnapshot | null = null;
  let cachedHarnesses: readonly HarnessDefinition[] = [];
  let cachedSources: readonly SourceCatalogGroup[] = [];
  let cachedPrimitives: PrimitivesSnapshot | null = null;
  let cachedApm: ApmSnapshot | null = null;
  let cachedUsageMetrics: UsageDashboardSnapshot | null = null;
  let cachedNotifications: OutdatedNotification | null = null;

  let snapshotInFlight: Promise<InventoryCacheResult> | null = null;
  let primitivesInFlight: Promise<PrimitivesSnapshot> | null = null;
  let apmInFlight: Promise<ApmSnapshot> | null = null;
  let usageInFlight: Promise<UsageDashboardSnapshot> | null = null;
  let rescanInFlight: Promise<DaemonRescanResponse> | null = null;

  let activeScanIntervalMs =
    deps.scanIntervalMs ?? parseEnvIntervalMs() ?? DEFAULT_SCAN_INTERVAL_MS;
  let schedulerTimer: ReturnType<typeof setInterval> | null = null;
  let lastDesktopClientSeenMs = 0;

  function markDesktopClientSeen(): void {
    lastDesktopClientSeenMs = Date.now();
  }

  function isDesktopClientActive(): boolean {
    return lastDesktopClientSeenMs > 0 && Date.now() - lastDesktopClientSeenMs < 120_000;
  }

  function invalidateCaches(opts?: { usage?: boolean }): void {
    cachedSnapshot = null;
    cachedPrimitives = null;
    cachedApm = null;
    cachedNotifications = null;
    if (opts?.usage) {
      cachedUsageMetrics = null;
    }
  }

  async function ensureSnapshot(refresh = false): Promise<InventoryCacheResult> {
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

  async function ensureNotifications(refresh = false): Promise<NotificationsCacheResult> {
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
    opts: { emitDesktopNotification?: boolean; includeUsageMetrics?: boolean } = {},
  ): Promise<DaemonRescanResponse> {
    if (rescanInFlight) return rescanInFlight;

    const run = (async () => {
      const scanTasks: [
        Promise<InventoryCacheResult>,
        Promise<ApmSnapshot>,
        Promise<PrimitivesSnapshot>,
        ...Promise<unknown>[],
      ] = [ensureSnapshot(true), ensureApm(true), ensurePrimitives(true)];
      if (opts.includeUsageMetrics) {
        scanTasks.push(ensureUsageMetrics(true));
      }
      const [{ snapshot, harnesses }, apm, primitives] = await Promise.all(scanTasks);
      const notifications = rebuildNotificationsFromCache();
      let shouldEmit = Boolean(opts.emitDesktopNotification) && desktopNotificationsEnabled;
      if (shouldEmit) {
        if (isDesktopClientActive()) {
          shouldEmit = false;
        } else {
          try {
            const cfg = await configStore.loadConfig();
            if (cfg.desktopNotificationsEnabled === false) {
              shouldEmit = false;
            }
          } catch {
            // Keep default shouldEmit when config cannot be read
          }
        }
      }
      const newNotificationsCount = await notificationEngine.notifyIfNeeded(
        notifications,
        shouldEmit,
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
      void rescan({ emitDesktopNotification: true, includeUsageMetrics: false }).catch(() => {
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

  async function onConfigUpdated(): Promise<void> {
    if (!schedulerTimer) return;
    const resolved = await resolveEffectiveIntervalMs();
    if (resolved !== activeScanIntervalMs) {
      scheduleWithInterval(resolved);
    }
  }

  function getHealthSnapshot(): DaemonStatus {
    const brokenHooksCount = cachedPrimitives
      ? cachedPrimitives.hooks.filter(isHookBroken).length
      : 0;
    const outdatedSkillsCount = cachedSnapshot
      ? cachedSnapshot.skills.filter((s) => s.provenance.updateStatus.updateAvailable).length
      : 0;
    const outdatedApmCount = cachedApm?.outdatedCount ?? 0;
    return {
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
    };
  }

  return {
    configStore,
    actionService,
    notificationEngine,
    scanSessionsFn,
    discoverProfilesFn,
    ensureSnapshot,
    ensurePrimitives,
    ensureApm,
    ensureUsageMetrics,
    ensureNotifications,
    rebuildNotificationsFromCache,
    invalidateCaches,
    markDesktopClientSeen,
    isDesktopClientActive,
    rescan,
    startScheduler,
    stopScheduler,
    onConfigUpdated,
    getHealthSnapshot,
  };
}
