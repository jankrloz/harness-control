import { describe, expect, it, vi } from "vitest";
import {
  ActionService,
  InventoryService,
  type ApmSnapshot,
  type CommandExecutorPort,
  type ConfigPort,
  type GitInspectorPort,
  type HarnessManagerConfig,
  type HarnessProfile,
  type NativeCliPort,
  type PrimitivesSnapshot,
  type SkillScannerPort,
  type UsageDashboardSnapshot,
  TiktokenCounter,
} from "@harness-control/core";
import {
  createServerApp,
  createServerRuntime,
  DaemonClient,
  NotificationEngine,
  SERVER_VERSION,
  type DesktopNotificationPayload,
  type ServerDeps,
} from "../../src/index.js";

function makeTestHarness(overrides: Partial<ServerDeps> = {}) {
  let config: HarnessManagerConfig = {
    workspaceRoots: ["/tmp/ws"],
    customHarnesses: [],
    maxScanDepth: 3,
    checkRemoteUpdates: false,
    profiles: [{ harnessId: "claude", name: "konfio", path: "/tmp/.claude-konfio" }],
    daemonScanIntervalMinutes: 15,
  };

  const configStore: ConfigPort = {
    loadConfig: async () => config,
    saveConfig: async (next) => {
      config = next;
    },
  };

  let skillUpdateAvailable = true;
  let brokenSkillLink = false;
  const scanner: SkillScannerPort = {
    scanGlobalHarnesses: async () => [
      {
        skillName: "demo-skill",
        harnessId: "claude",
        scope: "global",
        profile: "default",
        profilePath: "/tmp/.claude",
        path: "/tmp/.claude/skills/demo-skill",
        skillFilePath: "/tmp/.claude/skills/demo-skill/SKILL.md",
        linkType: brokenSkillLink ? "symlink-broken" : "physical-copy",
        rawContent: "---\nname: demo-skill\ndescription: Demo\n---\n# Demo\n",
        frontmatterRaw: "name: demo-skill\ndescription: Demo",
        bodyRaw: "# Demo\n",
        metadata: {
          name: "demo-skill",
          description: "Demo",
          author: "acme",
          rawFrontmatter: {},
        },
      },
    ],
    scanWorkspaces: async () => [],
  };

  const cli: NativeCliPort = {
    discoverAll: async () => ({
      entries: [
        {
          name: "demo-skill",
          owningManager: "apm",
          managedId: "acme/demo-skill",
          version: "1.0.0",
          latestVersion: skillUpdateAvailable ? "1.1.0" : "1.0.0",
          updateAvailable: skillUpdateAvailable,
        },
      ],
      warnings: [],
    }),
  };

  const git: GitInspectorPort = { inspectPath: async () => null };
  const executor: CommandExecutorPort = {
    executeCommand: async (cmd) => ({ ...cmd, exitCode: 0, stdout: "ok", stderr: "" }),
    applyPathChange: async () => undefined,
  };

  let apmScanCalls = 0;
  let lastApmOptions: unknown = null;
  let apmOutdated = true;
  const apmScanner = {
    scan: async (options?: {
      workspaceRoots?: readonly string[];
      maxDepth?: number;
      checkOutdated?: boolean;
    }): Promise<ApmSnapshot> => {
      apmScanCalls += 1;
      lastApmOptions = options;
      return {
        scannedAt: `2026-12-15T20:00:0${apmScanCalls}.000Z`,
        manifests: [
          {
            id: "user-apm",
            name: "global-apm",
            version: "1.0.0",
            scope: "user",
            rootDir: "/tmp/.apm",
            manifestPath: "/tmp/.apm/apm.yml",
            hasLockfile: true,
            lockfilePath: "/tmp/.apm/apm.lock.yaml",
            dependencies: [
              {
                name: "shared-rules",
                source: "acme/shared-rules",
                scope: "user",
                currentVersion: "1.0.0",
                latestVersion: apmOutdated ? "2.0.0" : "1.0.0",
                updateAvailable: apmOutdated,
                status: apmOutdated ? "outdated" : "installed",
                manifestPath: "/tmp/.apm/apm.yml",
                deployedPaths: ["/tmp/.claude/skills/shared-rules"],
              },
            ],
            mcpDependencies: [],
            outdatedCount: apmOutdated ? 1 : 0,
            totalDependencies: 1,
          },
          {
            id: "proj-apm",
            name: "my-app",
            version: "0.1.0",
            scope: "project",
            rootDir: "/tmp/ws/my-app",
            manifestPath: "/tmp/ws/my-app/apm.yml",
            hasLockfile: false,
            dependencies: [
              {
                name: "local-skill",
                source: "acme/local-skill",
                scope: "project",
                currentVersion: "0.2.0",
                latestVersion: "0.2.0",
                updateAvailable: false,
                status: "installed",
                manifestPath: "/tmp/ws/my-app/apm.yml",
                deployedPaths: [],
              },
            ],
            mcpDependencies: [],
            outdatedCount: 0,
            totalDependencies: 1,
          },
        ],
        totalManifests: 2,
        totalDependencies: 2,
        outdatedCount: apmOutdated ? 1 : 0,
        warnings: [],
      };
    },
  };

  let primitivesScanCalls = 0;
  let lastPrimitivesOptions: unknown = null;
  let brokenHookPresent = true;
  const scanPrimitivesFn = async (options?: {
    workspaceRoots?: readonly string[];
    maxScanDepth?: number;
    profiles?: readonly { harnessId: string; name: string; path: string }[];
  }): Promise<PrimitivesSnapshot> => {
    primitivesScanCalls += 1;
    lastPrimitivesOptions = options;
    return {
      scannedAt: `2026-12-15T20:01:0${primitivesScanCalls}.000Z`,
      mcpServers: [],
      commands: [],
      prompts: [],
      lsps: [],
      hooks: [
        {
          id: "hook-orca-1",
          kind: "hook",
          name: "PreToolUse:orca",
          harnessId: "claude",
          profile: "default",
          path: "/tmp/.claude/settings.json",
          detail: "orca check",
          scope: "global",
          owningManager: "manual",
          exposures: [
            {
              harnessId: "claude",
              scope: "global",
              profile: "default",
              profilePath: "/tmp/.claude",
              path: "/tmp/.claude/settings.json",
              linkType: "config",
            },
          ],
          hasDrift: false,
          estimatedTokens: 20,
          hook: {
            event: "PreToolUse",
            matcher: "Bash",
            command: "/usr/local/bin/orca check",
            targetPath: "/usr/local/bin/orca",
            targetExists: true,
            toolGroup: "orca",
            profile: "default",
            profilePath: "/tmp/.claude",
            configPath: "/tmp/.claude/settings.json",
            broken: false,
          },
        },
        ...(brokenHookPresent
          ? [
              {
                id: "hook-broken-2",
                kind: "hook" as const,
                name: "PostToolUse:codebase-memory",
                harnessId: "claude",
                profile: "konfio",
                path: "/tmp/.claude-konfio/settings.json",
                detail: "/Users/jc/.local/bin/codebase-memory-mcp",
                scope: "global" as const,
                owningManager: "manual" as const,
                exposures: [
                  {
                    harnessId: "claude",
                    scope: "global" as const,
                    profile: "konfio",
                    profilePath: "/tmp/.claude-konfio",
                    path: "/tmp/.claude-konfio/settings.json",
                    linkType: "config" as const,
                  },
                ],
                hasDrift: false,
                estimatedTokens: 25,
                hook: {
                  event: "PostToolUse",
                  command: "/Users/jc/.local/bin/codebase-memory-mcp",
                  targetPath: "/Users/jc/.local/bin/codebase-memory-mcp",
                  targetExists: false,
                  toolGroup: "tokenade",
                  profile: "konfio",
                  profilePath: "/tmp/.claude-konfio",
                  configPath: "/tmp/.claude-konfio/settings.json",
                  broken: true,
                },
              },
            ]
          : []),
      ],
      summary: {
        totalPrimitives: brokenHookPresent ? 2 : 1,
        driftedCount: 0,
        totalEstimatedTokens: 45,
      },
    };
  };

  let usageScanCalls = 0;
  let lastUsageOptions: unknown = null;
  const scanUsageMetricsFn = async (options?: {
    profiles?: readonly { harnessId: string; name: string; path: string }[];
  }): Promise<UsageDashboardSnapshot> => {
    usageScanCalls += 1;
    lastUsageOptions = options;
    return {
      scannedAt: `2026-12-15T20:02:0${usageScanCalls}.000Z`,
      totalRequests: 10,
      totalTokensProcessed: 5000,
      totalInputTokens: 3000,
      totalOutputTokens: 1500,
      totalCacheReadTokens: 500,
      activeDays: 2,
      cacheHitRatePct: 14.3,
      estimatedCostUsd: 0.12,
      hourly: [],
      daily: [],
      byModel: [],
      byHarness: [],
      recentRequests: [],
    };
  };

  const discoverProfilesFn = (
    customProfiles: readonly { harnessId: string; name: string; path: string }[] = [],
  ): readonly HarnessProfile[] => [
    {
      id: "claude:default",
      harnessId: "claude",
      name: "default",
      path: "/tmp/.claude",
      source: "default",
      exists: true,
    },
    ...customProfiles.map((p) => ({
      id: `${p.harnessId}:${p.name}`,
      harnessId: p.harnessId,
      name: p.name,
      path: p.path,
      source: "custom" as const,
      exists: true,
    })),
  ];

  const desktopNotifications: DesktopNotificationPayload[] = [];
  const runtime = createServerRuntime({
    inventoryService: new InventoryService(scanner, cli, new TiktokenCounter(), git),
    actionService: new ActionService(executor),
    configStore,
    apmScanner,
    scanPrimitivesFn,
    scanUsageMetricsFn,
    discoverProfilesFn,
    enableDesktopNotifications: true,
    desktopNotifier: async (payload) => {
      desktopNotifications.push(payload);
    },
    ...overrides,
  });

  return {
    runtime,
    app: runtime.app,
    getCounts: () => ({
      apmScanCalls,
      primitivesScanCalls,
      usageScanCalls,
      lastApmOptions,
      lastPrimitivesOptions,
      lastUsageOptions,
      desktopNotifications,
    }),
    setState: (opts: {
      skillUpdateAvailable?: boolean;
      brokenSkillLink?: boolean;
      apmOutdated?: boolean;
      brokenHookPresent?: boolean;
    }) => {
      if (opts.skillUpdateAvailable !== undefined) skillUpdateAvailable = opts.skillUpdateAvailable;
      if (opts.brokenSkillLink !== undefined) brokenSkillLink = opts.brokenSkillLink;
      if (opts.apmOutdated !== undefined) apmOutdated = opts.apmOutdated;
      if (opts.brokenHookPresent !== undefined) brokenHookPresent = opts.brokenHookPresent;
    },
  };
}

describe("server API", () => {
  it("returns health v0.3.0, inventory, and dry-run remove preview", async () => {
    const { app } = makeTestHarness();

    const healthRes = await app.request("/api/health");
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { version: string; schedulerRunning: boolean };
    expect(health.version).toBe(SERVER_VERSION);
    expect(SERVER_VERSION).toMatch(/^\d+\.\d+\.\d+/);
    expect(health.schedulerRunning).toBe(false);

    const invRes = await app.request("/api/inventory");
    expect(invRes.status).toBe(200);
    const invBody = (await invRes.json()) as {
      snapshot: { skills: Array<{ id: string }> };
      telemetry: { totalUniqueSkills: number };
    };
    expect(invBody.telemetry.totalUniqueSkills).toBe(1);
    const skillId = invBody.snapshot.skills[0]!.id;

    const previewRes = await app.request("/api/actions/remove/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skillId }),
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as { commands: Array<{ command: string }> };
    expect(preview.commands[0]?.command).toBe("apm");
  });

  it("manages profiles via GET/PUT /api/profiles and invalidates caches", async () => {
    const { app, getCounts } = makeTestHarness();

    const initialRes = await app.request("/api/profiles");
    expect(initialRes.status).toBe(200);
    const initial = (await initialRes.json()) as {
      profiles: HarnessProfile[];
      configured: Array<{ name: string }>;
    };
    expect(initial.profiles.map((p) => p.name)).toEqual(["default", "konfio"]);
    expect(initial.configured).toHaveLength(1);

    // Warm primitives cache first
    await app.request("/api/primitives");
    expect(getCounts().primitivesScanCalls).toBe(1);

    const putRes = await app.request("/api/profiles", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        profiles: [
          { harnessId: "claude", name: "konfio", path: "/tmp/.claude-konfio" },
          { harnessId: "codex", name: "work", path: "/tmp/.codex-work" },
        ],
      }),
    });
    expect(putRes.status).toBe(200);
    const updated = (await putRes.json()) as { saved: boolean; profiles: HarnessProfile[] };
    expect(updated.saved).toBe(true);
    expect(updated.profiles.map((p) => p.name)).toContain("work");

    // Cache should have been invalidated so /api/primitives re-scans with updated profiles
    await app.request("/api/primitives");
    expect(getCounts().primitivesScanCalls).toBe(2);
    expect(getCounts().lastPrimitivesOptions).toMatchObject({
      workspaceRoots: ["/tmp/ws"],
      maxScanDepth: 3,
    });
  });

  it("caches /api/primitives and /api/usage-metrics and supports ?refresh=true", async () => {
    const { app, getCounts } = makeTestHarness();

    await app.request("/api/primitives");
    await app.request("/api/primitives");
    expect(getCounts().primitivesScanCalls).toBe(1);

    await app.request("/api/primitives?refresh=true");
    expect(getCounts().primitivesScanCalls).toBe(2);

    await app.request("/api/usage-metrics");
    await app.request("/api/usage-metrics");
    expect(getCounts().usageScanCalls).toBe(1);

    await app.request("/api/usage-metrics?refresh=true");
    expect(getCounts().usageScanCalls).toBe(2);
    expect(getCounts().lastUsageOptions).toMatchObject({
      profiles: expect.arrayContaining([expect.objectContaining({ name: "konfio" })]),
    });
  });

  it("exposes GET /api/apm with scope and outdated filters", async () => {
    const { app, getCounts } = makeTestHarness();

    const allRes = await app.request("/api/apm");
    expect(allRes.status).toBe(200);
    const allBody = (await allRes.json()) as ApmSnapshot;
    expect(allBody.totalManifests).toBe(2);
    expect(allBody.outdatedCount).toBe(1);
    expect(getCounts().lastApmOptions).toMatchObject({
      workspaceRoots: ["/tmp/ws"],
      maxDepth: 3,
      checkOutdated: true,
    });

    const userOutdatedRes = await app.request("/api/apm?scope=user&outdated=true");
    expect(userOutdatedRes.status).toBe(200);
    const userOutdated = (await userOutdatedRes.json()) as ApmSnapshot;
    expect(userOutdated.totalManifests).toBe(1);
    expect(userOutdated.manifests[0]?.scope).toBe("user");
    expect(userOutdated.outdatedCount).toBe(1);
  });

  it("exposes GET /api/hooks filtering and POST /api/hooks/cleanup/{preview,execute}", async () => {
    const { app, getCounts } = makeTestHarness();

    const allHooksRes = await app.request("/api/hooks");
    expect(allHooksRes.status).toBe(200);
    const allHooks = (await allHooksRes.json()) as {
      total: number;
      brokenCount: number;
      byToolGroup: Record<string, number>;
      byProfile: Record<string, number>;
    };
    expect(allHooks.total).toBe(2);
    expect(allHooks.brokenCount).toBe(1);
    expect(allHooks.byToolGroup).toEqual({ orca: 1, tokenade: 1 });
    expect(allHooks.byProfile).toEqual({ default: 1, konfio: 1 });

    const brokenRes = await app.request("/api/hooks?broken=true&profile=konfio");
    expect(brokenRes.status).toBe(200);
    const broken = (await brokenRes.json()) as { total: number; hooks: Array<{ id: string }> };
    expect(broken.total).toBe(1);
    expect(broken.hooks[0]?.id).toBe("hook-broken-2");

    const invalidPreview = await app.request("/api/hooks/cleanup/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targets: [] }),
    });
    expect(invalidPreview.status).toBe(400);

    const target = {
      hookId: "hook-broken-2",
      name: "PostToolUse:codebase-memory",
      harnessId: "claude",
      profile: "konfio",
      profilePath: "/tmp/.claude-konfio",
      path: "/tmp/.claude-konfio/settings.json",
      owningManager: "manual",
      event: "PostToolUse",
      command: "/Users/jc/.local/bin/codebase-memory-mcp",
      scope: "global",
    };

    const previewRes = await app.request("/api/hooks/cleanup/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targets: [target], mode: "remove", confirmManual: true }),
    });
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as { action: string; items: unknown[] };
    expect(previewBody.action).toBe("hook-cleanup");
    expect(previewBody.items).toHaveLength(1);

    const execRes = await app.request("/api/hooks/cleanup/execute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targets: [target], mode: "remove", confirmManual: true }),
    });
    expect(execRes.status).toBe(200);
    const execBody = (await execRes.json()) as { success: boolean };
    expect(execBody.success).toBe(true);

    // Execute should invalidate primitives cache
    await app.request("/api/hooks");
    expect(getCounts().primitivesScanCalls).toBe(2);
  });

  it("tracks outdated items, notifications, ack, and daemon rescan", async () => {
    const { app, runtime, getCounts } = makeTestHarness();

    const outdatedRes = await app.request("/api/outdated");
    expect(outdatedRes.status).toBe(200);
    const outdated = (await outdatedRes.json()) as {
      totalOutdated: number;
      skills: unknown[];
      apm: unknown[];
      brokenHooks: unknown[];
      notifications: { totalCount: number; unreadCount: number };
    };
    expect(outdated.skills).toHaveLength(1);
    expect(outdated.apm).toHaveLength(1);
    expect(outdated.brokenHooks).toHaveLength(1);
    expect(outdated.totalOutdated).toBe(3);

    const notifRes = await app.request("/api/notifications");
    expect(notifRes.status).toBe(200);
    const notifs = (await notifRes.json()) as {
      totalCount: number;
      unreadCount: number;
      items: Array<{ id: string; acknowledged: boolean }>;
    };
    expect(notifs.totalCount).toBe(3);
    expect(notifs.unreadCount).toBe(3);

    const firstId = notifs.items[0]!.id;
    const ackOneRes = await app.request("/api/notifications/ack", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [firstId] }),
    });
    expect(ackOneRes.status).toBe(200);
    const ackOne = (await ackOneRes.json()) as {
      acknowledgedIds: string[];
      notifications: { unreadCount: number };
    };
    expect(ackOne.acknowledgedIds).toEqual([firstId]);
    expect(ackOne.notifications.unreadCount).toBe(2);

    const ackAllRes = await app.request("/api/notifications/ack", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ all: true }),
    });
    expect(ackAllRes.status).toBe(200);
    const ackAll = (await ackAllRes.json()) as { notifications: { unreadCount: number } };
    expect(ackAll.notifications.unreadCount).toBe(0);

    const rescanRes = await app.request("/api/daemon/rescan", { method: "POST" });
    expect(rescanRes.status).toBe(200);
    const rescanBody = (await rescanRes.json()) as {
      skillsCount: number;
      apmOutdatedCount: number;
      brokenHooksCount: number;
    };
    expect(rescanBody.skillsCount).toBe(1);
    expect(rescanBody.apmOutdatedCount).toBe(1);
    expect(rescanBody.brokenHooksCount).toBe(1);
    // HTTP rescan should not emit desktop notification
    expect(getCounts().desktopNotifications).toHaveLength(0);

    runtime.stopScheduler();
  });

  it("runs background scheduler and dedupes macOS desktop notifications", async () => {
    const { runtime, getCounts, setState } = makeTestHarness({ scanIntervalMs: 50 });

    const first = await runtime.rescan({ emitDesktopNotification: true });
    expect(first.newNotificationsCount).toBe(3);
    expect(getCounts().desktopNotifications).toHaveLength(1);
    expect(getCounts().desktopNotifications[0]?.message).toContain("1 outdated skill(s)");

    // Second tick with same items must not spam desktop notifications
    const second = await runtime.rescan({ emitDesktopNotification: true });
    expect(second.newNotificationsCount).toBe(0);
    expect(getCounts().desktopNotifications).toHaveLength(1);

    // Introduce a new broken symlink -> notifies once for the newly detected item
    setState({ brokenSkillLink: true });
    const third = await runtime.rescan({ emitDesktopNotification: true });
    expect(third.newNotificationsCount).toBe(1);
    expect(getCounts().desktopNotifications).toHaveLength(2);

    // Scheduler starts and stops cleanly
    runtime.startScheduler();
    const healthDuring = await (await runtime.app.request("/api/health")).json();
    expect((healthDuring as { schedulerRunning: boolean }).schedulerRunning).toBe(true);
    runtime.stopScheduler();
    const healthAfter = await (await runtime.app.request("/api/health")).json();
    expect((healthAfter as { schedulerRunning: boolean }).schedulerRunning).toBe(false);
  });

  it("supports DaemonClient methods against the Hono app", async () => {
    const { app } = makeTestHarness();
    const origFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const parsed = new URL(url);
      return app.request(`${parsed.pathname}${parsed.search}`, init);
    });

    try {
      const client = new DaemonClient("http://127.0.0.1:4318");
      const status = await client.getStatus();
      expect(status?.version).toBe(SERVER_VERSION);

      const profiles = await client.getProfiles();
      expect(profiles.profiles.length).toBeGreaterThan(0);

      const apm = await client.getApm({ scope: "user" });
      expect(apm.totalManifests).toBe(1);

      const hooks = await client.getHooks({ broken: true });
      expect(hooks.total).toBe(1);

      const outdated = await client.getOutdated();
      expect(outdated.totalOutdated).toBe(3);

      const notifs = await client.getNotifications();
      expect(notifs.totalCount).toBe(3);

      const acked = await client.ackNotifications({ all: true });
      expect(acked.notifications.unreadCount).toBe(0);

      const rescan = await client.rescanDaemon();
      expect(rescan.skillsCount).toBe(1);
    } finally {
      vi.stubGlobal("fetch", origFetch);
    }
  });

  it("createServerApp returns a Hono app without starting scheduler by default", async () => {
    const app = createServerApp({
      configStore: {
        loadConfig: async () => ({
          workspaceRoots: [],
          customHarnesses: [],
          maxScanDepth: 2,
          checkRemoteUpdates: false,
          profiles: [],
          daemonScanIntervalMinutes: 30,
        }),
        saveConfig: async () => undefined,
      },
    });
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { version: string; schedulerRunning: boolean };
    expect(body.version).toBe(SERVER_VERSION);
    expect(body.schedulerRunning).toBe(false);
  });

  it("NotificationEngine ignores acknowledged items and detects resolved-then-reopened items", async () => {
    const engine = new NotificationEngine();
    const calls: DesktopNotificationPayload[] = [];
    const baseSnapshot = {
      generatedAt: "2026-12-15T20:00:00.000Z",
      totalCount: 1,
      unreadCount: 1,
      outdatedSkillsCount: 0,
      outdatedApmCount: 1,
      brokenHooksCount: 0,
      brokenSymlinksCount: 0,
      items: [
        {
          id: "apm:shared",
          kind: "outdated-apm" as const,
          severity: "warning" as const,
          title: "shared",
          message: "1.0.0 -> 2.0.0",
          itemId: "shared",
          itemName: "shared",
          latestVersion: "2.0.0",
          detectedAt: "2026-12-15T20:00:00.000Z",
          acknowledged: false,
        },
      ],
    };

    const count1 = await engine.notifyIfNeeded(baseSnapshot, true, async (p) => {
      calls.push(p);
    });
    expect(count1).toBe(1);
    expect(calls).toHaveLength(1);

    // Item resolves
    await engine.notifyIfNeeded(
      { ...baseSnapshot, totalCount: 0, unreadCount: 0, outdatedApmCount: 0, items: [] },
      true,
      async (p) => {
        calls.push(p);
      },
    );
    expect(calls).toHaveLength(1);

    // Item reappears -> notifies again
    const count3 = await engine.notifyIfNeeded(baseSnapshot, true, async (p) => {
      calls.push(p);
    });
    expect(count3).toBe(1);
    expect(calls).toHaveLength(2);
  });

  it("merges partial PUT /api/config updates without dropping existing fields", async () => {
    const { app } = makeTestHarness();
    const putRes = await app.request("/api/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ desktopNotificationsEnabled: false, maxScanDepth: 6 }),
    });
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as {
      saved: boolean;
      config: {
        maxScanDepth: number;
        desktopNotificationsEnabled: boolean;
        workspaceRoots: string[];
      };
    };
    expect(putBody.saved).toBe(true);
    expect(putBody.config.desktopNotificationsEnabled).toBe(false);
    expect(putBody.config.maxScanDepth).toBe(6);
    expect(putBody.config.workspaceRoots.length).toBeGreaterThan(0);

    const getRes = await app.request("/api/config");
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as {
      maxScanDepth: number;
      desktopNotificationsEnabled: boolean;
    };
    expect(getBody.desktopNotificationsEnabled).toBe(false);
    expect(getBody.maxScanDepth).toBe(6);
  });

  it("suppresses daemon desktop notifications when desktop app client is active or disabled in config", async () => {
    const { runtime, app, getCounts } = makeTestHarness();

    // Mark desktop app client as recently active
    const healthRes = await app.request("/api/health?client=desktop");
    expect(healthRes.status).toBe(200);

    await runtime.rescan({ emitDesktopNotification: true });
    expect(getCounts().desktopNotifications).toHaveLength(0);

    // Fresh runtime with desktopNotificationsEnabled: false suppresses even without active client
    const disabledHarness = makeTestHarness();
    await disabledHarness.app.request("/api/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ desktopNotificationsEnabled: false }),
    });
    await disabledHarness.runtime.rescan({ emitDesktopNotification: true });
    expect(disabledHarness.getCounts().desktopNotifications).toHaveLength(0);
  });
});
