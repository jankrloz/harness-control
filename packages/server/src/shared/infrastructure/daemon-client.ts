import type {
  ActionResult,
  ApmDependency,
  ApmScope,
  ApmSnapshot,
  CleanupCandidate,
  CleanupExecuteResponse,
  CleanupPreviewResponse,
  CleanupQueueItem,
  DryRunPreview,
  GlobalTokenTelemetry,
  HarnessDefinition,
  HarnessManagerConfig,
  HarnessProfile,
  HarnessProfileConfig,
  HookCleanupPreview,
  HookCleanupRequest,
  InventorySnapshot,
  MigrateToApmRequest,
  OutdatedNotification,
  PrimitiveEntry,
  PrimitivesSnapshot,
  RemoveSkillRequest,
  RepairLinkRequest,
  SessionDetail,
  SessionSummary,
  SkillRecord,
  SourceCatalogGroup,
  UpgradeRequest,
  UsageDashboardSnapshot,
} from "@harness-control/core";

export interface DaemonStatus {
  readonly status: "ok";
  readonly version: string;
  readonly pid: number;
  readonly host: string;
  readonly port: number;
  readonly startedAt: string;
  readonly uptimeSeconds: number;
  readonly lastScanAt: string | null;
  readonly cachedSkillsCount: number;
  readonly harnessesCount: number;
  readonly lastPrimitivesScanAt: string | null;
  readonly lastApmScanAt: string | null;
  readonly lastUsageScanAt: string | null;
  readonly outdatedCount: number;
  readonly brokenHooksCount: number;
  readonly notificationsCount: number;
  readonly unreadNotificationsCount: number;
  readonly schedulerRunning: boolean;
  readonly scanIntervalMs: number;
  readonly rescanInProgress: boolean;
}

export interface DiscoverSkillEntry {
  readonly id: string;
  readonly source: string;
  readonly skillId: string;
  readonly name: string;
  readonly installs: number;
  readonly skillsShUrl: string;
  readonly isInstalled: boolean;
}

export interface DiscoverResponse {
  readonly query: string;
  readonly mode: "search" | "trending";
  readonly provider: string;
  readonly skills: readonly DiscoverSkillEntry[];
}

export interface SkillContentResponse {
  readonly skillId: string;
  readonly skillFilePath: string;
  readonly rawContent: string;
  readonly frontmatterRaw: string;
  readonly bodyRaw: string;
  readonly skillsShUrl: string;
}

export interface InventoryResponse {
  readonly snapshot: InventorySnapshot;
  readonly telemetry: GlobalTokenTelemetry;
  readonly harnesses: readonly HarnessDefinition[];
  readonly sources: readonly SourceCatalogGroup[];
}

export interface ProfilesResponse {
  readonly saved?: boolean;
  readonly profiles: readonly HarnessProfile[];
  readonly configured: readonly HarnessProfileConfig[];
}

export interface HooksResponse {
  readonly scannedAt: string;
  readonly total: number;
  readonly brokenCount: number;
  readonly hooks: readonly PrimitiveEntry[];
  readonly byToolGroup: Readonly<Record<string, number>>;
  readonly byHarness: Readonly<Record<string, number>>;
  readonly byProfile: Readonly<Record<string, number>>;
}

export interface OutdatedResponse {
  readonly scannedAt: string;
  readonly totalOutdated: number;
  readonly skills: readonly SkillRecord[];
  readonly apm: readonly ApmDependency[];
  readonly brokenHooks: readonly PrimitiveEntry[];
  readonly brokenSymlinks: readonly SkillRecord[];
  readonly notifications: OutdatedNotification;
}

export interface DaemonRescanResponse {
  readonly rescannedAt: string;
  readonly skillsCount: number;
  readonly harnessesCount: number;
  readonly apmOutdatedCount: number;
  readonly brokenHooksCount: number;
  readonly notifications: OutdatedNotification;
  readonly newNotificationsCount: number;
}

export interface AckNotificationsRequest {
  readonly ids?: readonly string[];
  readonly all?: boolean;
}

export interface AckNotificationsResponse {
  readonly acknowledgedIds: readonly string[];
  readonly notifications: OutdatedNotification;
}

export class DaemonClient {
  constructor(private readonly baseUrl = "http://127.0.0.1:4318") {}

  async health(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/api/health`);
      return res.ok;
    } catch {
      return false;
    }
  }

  async getStatus(): Promise<DaemonStatus | null> {
    try {
      const res = await fetch(`${this.baseUrl}/api/health`);
      if (!res.ok) return null;
      return (await res.json()) as DaemonStatus;
    } catch {
      return null;
    }
  }

  async getInventory(refresh = false): Promise<InventoryResponse> {
    return this.request<InventoryResponse>(`/api/inventory${refresh ? "?refresh=true" : ""}`);
  }

  async getConfig(): Promise<HarnessManagerConfig> {
    return this.request<HarnessManagerConfig>("/api/config");
  }

  async saveConfig(config: HarnessManagerConfig): Promise<{ saved: boolean }> {
    return this.put<{ saved: boolean }>("/api/config", config);
  }

  async getProfiles(): Promise<ProfilesResponse> {
    return this.request<ProfilesResponse>("/api/profiles");
  }

  async saveProfiles(profiles: readonly HarnessProfileConfig[]): Promise<ProfilesResponse> {
    return this.put<ProfilesResponse>("/api/profiles", { profiles });
  }

  async getApm(opts?: {
    refresh?: boolean;
    scope?: ApmScope;
    outdated?: boolean;
  }): Promise<ApmSnapshot> {
    const params = new URLSearchParams();
    if (opts?.refresh) params.set("refresh", "true");
    if (opts?.scope) params.set("scope", opts.scope);
    if (opts?.outdated) params.set("outdated", "true");
    const qs = params.toString();
    return this.request<ApmSnapshot>(`/api/apm${qs ? `?${qs}` : ""}`);
  }

  async getHooks(opts?: {
    refresh?: boolean;
    harness?: string;
    profile?: string;
    tool?: string;
    broken?: boolean;
    unused?: boolean;
  }): Promise<HooksResponse> {
    const params = new URLSearchParams();
    if (opts?.refresh) params.set("refresh", "true");
    if (opts?.harness) params.set("harness", opts.harness);
    if (opts?.profile) params.set("profile", opts.profile);
    if (opts?.tool) params.set("tool", opts.tool);
    if (opts?.broken) params.set("broken", "true");
    if (opts?.unused) params.set("unused", "true");
    const qs = params.toString();
    return this.request<HooksResponse>(`/api/hooks${qs ? `?${qs}` : ""}`);
  }

  async previewHookCleanup(req: HookCleanupRequest): Promise<HookCleanupPreview> {
    return this.post("/api/hooks/cleanup/preview", req);
  }

  async executeHookCleanup(req: HookCleanupRequest): Promise<ActionResult> {
    return this.post("/api/hooks/cleanup/execute", req);
  }

  async getNotifications(refresh = false): Promise<OutdatedNotification> {
    return this.request<OutdatedNotification>(
      `/api/notifications${refresh ? "?refresh=true" : ""}`,
    );
  }

  async ackNotifications(req: AckNotificationsRequest): Promise<AckNotificationsResponse> {
    return this.post("/api/notifications/ack", req);
  }

  async rescanDaemon(): Promise<DaemonRescanResponse> {
    return this.post("/api/daemon/rescan", {});
  }

  async getOutdated(refresh = false): Promise<OutdatedResponse> {
    return this.request<OutdatedResponse>(`/api/outdated${refresh ? "?refresh=true" : ""}`);
  }

  async previewRemove(req: RemoveSkillRequest): Promise<DryRunPreview> {
    return this.post("/api/actions/remove/preview", req);
  }

  async executeRemove(req: RemoveSkillRequest): Promise<ActionResult> {
    return this.post("/api/actions/remove/execute", req);
  }

  async previewUpgrade(req: UpgradeRequest): Promise<DryRunPreview> {
    return this.post("/api/actions/upgrade/preview", req);
  }

  async executeUpgrade(req: UpgradeRequest): Promise<ActionResult> {
    return this.post("/api/actions/upgrade/execute", req);
  }

  async previewMigrateToApm(req: MigrateToApmRequest): Promise<DryRunPreview> {
    return this.post("/api/actions/migrate-to-apm/preview", req);
  }

  async executeMigrateToApm(req: MigrateToApmRequest): Promise<ActionResult> {
    return this.post("/api/actions/migrate-to-apm/execute", req);
  }

  async previewRepairLink(req: RepairLinkRequest): Promise<DryRunPreview> {
    return this.post("/api/actions/repair-link/preview", req);
  }

  async executeRepairLink(req: RepairLinkRequest): Promise<ActionResult> {
    return this.post("/api/actions/repair-link/execute", req);
  }

  async getCleanupPlan(refresh = false): Promise<{
    candidates: readonly CleanupCandidate[];
    totalSkills: number;
  }> {
    return this.request(`/api/cleanup/plan${refresh ? "?refresh=true" : ""}`);
  }

  async previewCleanup(items: readonly CleanupQueueItem[]): Promise<CleanupPreviewResponse> {
    return this.post("/api/cleanup/preview", { items });
  }

  async executeCleanup(items: readonly CleanupQueueItem[]): Promise<CleanupExecuteResponse> {
    return this.post("/api/cleanup/execute", { items });
  }

  async getPrimitives(refresh = false): Promise<PrimitivesSnapshot> {
    return this.request(`/api/primitives${refresh ? "?refresh=true" : ""}`);
  }

  async previewPrimitiveAction(req: {
    action: "upgrade" | "migrate-to-apm" | "remove";
    kind: "mcp" | "hook" | "command" | "lsp" | "prompt";
    name: string;
    harnessId?: string;
    owningManager?: string;
    scope?: "global" | "project" | "mixed";
    path?: string;
    source?: string;
    profile?: string;
    profilePath?: string;
  }): Promise<DryRunPreview> {
    return this.post("/api/primitives/action/preview", req);
  }

  async executePrimitiveAction(req: {
    action: "upgrade" | "migrate-to-apm" | "remove";
    kind: "mcp" | "hook" | "command" | "lsp" | "prompt";
    name: string;
    harnessId?: string;
    owningManager?: string;
    scope?: "global" | "project" | "mixed";
    path?: string;
    source?: string;
    profile?: string;
    profilePath?: string;
  }): Promise<ActionResult> {
    return this.post("/api/primitives/action/execute", req);
  }

  async getSessions(): Promise<{ sessions: readonly SessionSummary[]; total: number }> {
    return this.request("/api/sessions");
  }

  async getSessionDetail(transcriptPath: string, harnessId: string): Promise<SessionDetail> {
    return this.request(
      `/api/sessions/detail?path=${encodeURIComponent(transcriptPath)}&harnessId=${encodeURIComponent(harnessId)}`,
    );
  }

  async revealPath(targetPath: string): Promise<{ ok: boolean }> {
    return this.post("/api/system/reveal", { path: targetPath });
  }

  async getUsageMetrics(refresh = false): Promise<UsageDashboardSnapshot> {
    return this.request(`/api/usage-metrics${refresh ? "?refresh=true" : ""}`);
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, init);
    if (!res.ok) {
      throw new Error(`Daemon request failed (${res.status}): ${await res.text()}`);
    }
    return (await res.json()) as T;
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  private async put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>(path, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }
}
