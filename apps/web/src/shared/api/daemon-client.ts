import type {
  ActionResult,
  CleanupCandidate,
  CleanupExecuteResponse,
  CleanupPreviewResponse,
  CleanupQueueItem,
  DryRunPreview,
  HarnessManagerConfig,
  PrimitivesSnapshot,
  SessionDetail,
  SessionSummary,
  UsageDashboardSnapshot,
} from "@harness-control/core";
import type {
  DiscoverResponse,
  InventoryResponse,
  SkillContentResponse,
} from "@harness-control/server";
import type {
  ApmSnapshot,
  DaemonRescanResponse,
  ExtendedDaemonStatus,
  HarnessProfileConfig,
  HookCleanupPreview,
  HookCleanupRequest,
  HooksResponse,
  OutdatedNotification,
  PrimitiveActionRequest,
  ProfilesResponse,
} from "@shared/contracts/contracts";

function resolveDaemonBaseUrl(): string {
  if (typeof window === "undefined") return "";
  const isTauri =
    window.location.protocol === "tauri:" ||
    window.location.hostname === "tauri.localhost" ||
    window.location.protocol === "file:";
  return isTauri ? "http://127.0.0.1:4318" : "";
}

export const API_BASE = resolveDaemonBaseUrl();

async function apiGet<T>(url: string): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`);
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return (await res.json()) as T;
}

async function apiPost<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return (await res.json()) as T;
}

async function apiPut<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return (await res.json()) as T;
}

export const daemonClient = {
  getStatus: () => apiGet<ExtendedDaemonStatus>("/api/health"),
  getInventory: (refresh = false) =>
    apiGet<InventoryResponse>(`/api/inventory${refresh ? "?refresh=true" : ""}`),
  getDiscover: (q: string, mode: "trending" | "search") =>
    apiGet<DiscoverResponse>(`/api/discover?q=${encodeURIComponent(q)}&mode=${mode}`),
  getSkillContent: (skillId: string) =>
    apiGet<SkillContentResponse>(`/api/skills/content?skillId=${encodeURIComponent(skillId)}`),
  previewInstall: (req: unknown) => apiPost<DryRunPreview>("/api/actions/install/preview", req),
  executeInstall: (req: unknown) => apiPost<ActionResult>("/api/actions/install/execute", req),
  previewRemove: (req: unknown) => apiPost<DryRunPreview>("/api/actions/remove/preview", req),
  executeRemove: (req: unknown) => apiPost<ActionResult>("/api/actions/remove/execute", req),
  previewUpgrade: (req: unknown) => apiPost<DryRunPreview>("/api/actions/upgrade/preview", req),
  executeUpgrade: (req: unknown) => apiPost<ActionResult>("/api/actions/upgrade/execute", req),
  previewMigrateToApm: (req: unknown) =>
    apiPost<DryRunPreview>("/api/actions/migrate-to-apm/preview", req),
  executeMigrateToApm: (req: unknown) =>
    apiPost<ActionResult>("/api/actions/migrate-to-apm/execute", req),
  getCleanupPlan: (refresh = false) =>
    apiGet<{ candidates: readonly CleanupCandidate[]; totalSkills: number }>(
      `/api/cleanup/plan${refresh ? "?refresh=true" : ""}`,
    ),
  previewCleanup: (items: readonly CleanupQueueItem[]) =>
    apiPost<CleanupPreviewResponse>("/api/cleanup/preview", { items }),
  executeCleanup: (items: readonly CleanupQueueItem[]) =>
    apiPost<CleanupExecuteResponse>("/api/cleanup/execute", { items }),
  getPrimitives: () => apiGet<PrimitivesSnapshot>("/api/primitives"),
  previewPrimitiveAction: (req: PrimitiveActionRequest) =>
    apiPost<DryRunPreview>("/api/primitives/action/preview", req),
  executePrimitiveAction: (req: PrimitiveActionRequest) =>
    apiPost<ActionResult>("/api/primitives/action/execute", req),
  getSessions: () =>
    apiGet<{ sessions: readonly SessionSummary[]; total: number }>("/api/sessions"),
  getSessionDetail: (transcriptPath: string, harnessId: string) =>
    apiGet<SessionDetail>(
      `/api/sessions/detail?path=${encodeURIComponent(transcriptPath)}&harnessId=${encodeURIComponent(harnessId)}`,
    ),
  revealPath: (targetPath: string) =>
    apiPost<{ ok: boolean }>("/api/system/reveal", { path: targetPath }),
  getConfig: () => apiGet<HarnessManagerConfig>("/api/config"),
  saveConfig: (patch: Partial<HarnessManagerConfig>) =>
    apiPut<{ saved: true; config: HarnessManagerConfig }>("/api/config", patch),
  getUsageMetrics: () => apiGet<UsageDashboardSnapshot>("/api/usage-metrics"),
  getProfiles: () => apiGet<ProfilesResponse>("/api/profiles"),
  saveProfiles: (profiles: readonly HarnessProfileConfig[]) =>
    apiPut<{ saved: true } & ProfilesResponse>("/api/profiles", { profiles }),
  getHooks: (refresh = false) =>
    apiGet<HooksResponse>(`/api/hooks${refresh ? "?refresh=true" : ""}`),
  previewHookCleanup: (req: HookCleanupRequest) =>
    apiPost<HookCleanupPreview>("/api/hooks/cleanup/preview", req),
  executeHookCleanup: (req: HookCleanupRequest) =>
    apiPost<ActionResult>("/api/hooks/cleanup/execute", req),
  getApm: (refresh = false) => apiGet<ApmSnapshot>(`/api/apm${refresh ? "?refresh=true" : ""}`),
  getNotifications: (refresh = false) =>
    apiGet<OutdatedNotification>(`/api/notifications${refresh ? "?refresh=true" : ""}`),
  ackNotifications: (req: { ids?: string[]; all?: boolean }) =>
    apiPost<{ acknowledgedIds: readonly string[]; notifications: OutdatedNotification }>(
      "/api/notifications/ack",
      req,
    ),
  rescanDaemon: () => apiPost<DaemonRescanResponse>("/api/daemon/rescan", {}),
};
