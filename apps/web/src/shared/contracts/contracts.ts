import type {
  ActionResult,
  CleanupActionChoice,
  DryRunPreview,
  HarnessId,
  McpServerEntry,
  PrimitiveEntry,
  PrimitiveExposure,
  RemoveTargetScope,
  SkillRecord,
} from "@harness-control/core";
import type { DaemonStatus } from "@harness-control/server";

export type ExtendedDaemonStatus = DaemonStatus & {
  readonly lastPrimitivesScanAt?: string | null;
  readonly lastApmScanAt?: string | null;
  readonly lastUsageScanAt?: string | null;
  readonly outdatedCount?: number;
  readonly brokenHooksCount?: number;
  readonly notificationsCount?: number;
  readonly unreadNotificationsCount?: number;
  readonly schedulerRunning?: boolean;
  readonly scanIntervalMs?: number;
  readonly rescanInProgress?: boolean;
};

export interface HarnessProfileConfig {
  readonly harnessId: HarnessId;
  readonly name: string;
  readonly path: string;
}

export interface HarnessProfile {
  readonly id: string;
  readonly harnessId: HarnessId;
  readonly name: string;
  readonly path: string;
  readonly source: "auto" | "custom" | "env" | "default";
  readonly envVar?: string;
  readonly exists: boolean;
}

export interface ProfilesResponse {
  readonly profiles: readonly HarnessProfile[];
  readonly configured: readonly HarnessProfileConfig[];
}

export interface HookEntryDetails {
  readonly event: string;
  readonly matcher?: string;
  readonly command: string;
  readonly targetPath?: string;
  readonly targetExists?: boolean;
  readonly toolGroup?: string;
  readonly profile?: string;
  readonly profilePath?: string;
  readonly configPath?: string;
  readonly broken?: boolean;
}

export interface HookPrimitiveExposure extends PrimitiveExposure {
  readonly profile?: string;
  readonly profilePath?: string;
}

export interface HookPrimitiveEntry extends PrimitiveEntry {
  readonly profile?: string;
  readonly hook?: HookEntryDetails;
  readonly exposures: readonly HookPrimitiveExposure[];
}

export interface HooksResponse {
  readonly scannedAt: string;
  readonly total: number;
  readonly brokenCount: number;
  readonly hooks: readonly HookPrimitiveEntry[];
  readonly byToolGroup: Readonly<Record<string, number>>;
  readonly byHarness: Readonly<Record<string, number>>;
  readonly byProfile: Readonly<Record<string, number>>;
}

export type HookCleanupMode = "remove" | "disable";

export interface HookCleanupTarget {
  readonly hookId: string;
  readonly name: string;
  readonly harnessId: HarnessId;
  readonly profile?: string;
  readonly profilePath?: string;
  readonly path: string;
  readonly owningManager: string;
  readonly managedId?: string;
  readonly event?: string;
  readonly matcher?: string;
  readonly command?: string;
  readonly scope?: "global" | "project";
}

export interface HookCleanupRequest {
  readonly targets: readonly HookCleanupTarget[];
  readonly mode?: HookCleanupMode;
  readonly confirmManual?: boolean;
}

export interface HookCleanupItemPlan {
  readonly hookId: string;
  readonly strategy: "manager-cli" | "json-edit" | "file-backup-remove" | "blocked";
  readonly backupPath?: string;
  readonly requiresConfirmation: boolean;
  readonly description: string;
}

export interface HookCleanupPreview extends DryRunPreview {
  readonly items: readonly HookCleanupItemPlan[];
  readonly requiresConfirmation: boolean;
}

export type ApmScope = "user" | "project";

export type ApmDependencyStatus = "installed" | "outdated" | "missing" | "modified" | "unknown";

export interface ApmDependency {
  readonly name: string;
  readonly source: string;
  readonly virtualPath?: string;
  readonly host?: string;
  readonly scope: ApmScope;
  readonly currentVersion?: string;
  readonly currentCommit?: string;
  readonly latestVersion?: string;
  readonly latestCommit?: string;
  readonly updateAvailable: boolean;
  readonly status: ApmDependencyStatus;
  readonly manifestPath: string;
  readonly lockfilePath?: string;
  readonly deployedPaths: readonly string[];
}

export interface ApmMcpDependency {
  readonly name: string;
  readonly transport?: string;
  readonly command?: string;
  readonly args?: readonly string[];
  readonly registry?: string;
}

export interface ApmManifestRecord {
  readonly id: string;
  readonly name: string;
  readonly version?: string;
  readonly description?: string;
  readonly scope: ApmScope;
  readonly rootDir: string;
  readonly manifestPath: string;
  readonly lockfilePath?: string;
  readonly hasLockfile: boolean;
  readonly dependencies: readonly ApmDependency[];
  readonly mcpDependencies: readonly ApmMcpDependency[];
  readonly outdatedCount: number;
  readonly totalDependencies: number;
}

export interface ApmSnapshot {
  readonly scannedAt: string;
  readonly manifests: readonly ApmManifestRecord[];
  readonly totalManifests: number;
  readonly totalDependencies: number;
  readonly outdatedCount: number;
  readonly warnings: readonly string[];
}

export type NotificationKind = "outdated-skill" | "outdated-apm" | "broken-hook" | "broken-symlink";
export type NotificationSeverity = "info" | "warning" | "error";

export interface NotificationItem {
  readonly id: string;
  readonly kind: NotificationKind;
  readonly severity: NotificationSeverity;
  readonly title: string;
  readonly message: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly harnessId?: HarnessId;
  readonly profile?: string;
  readonly currentVersion?: string;
  readonly latestVersion?: string;
  readonly path?: string;
  readonly detectedAt: string;
  readonly acknowledged: boolean;
  readonly acknowledgedAt?: string;
}

export interface OutdatedNotification {
  readonly generatedAt: string;
  readonly totalCount: number;
  readonly unreadCount: number;
  readonly outdatedSkillsCount: number;
  readonly outdatedApmCount: number;
  readonly brokenHooksCount: number;
  readonly brokenSymlinksCount: number;
  readonly items: readonly NotificationItem[];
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

export interface OutdatedResponse {
  readonly scannedAt: string;
  readonly totalOutdated: number;
  readonly skills: readonly SkillRecord[];
  readonly apm: readonly ApmDependency[];
  readonly brokenHooks: readonly HookPrimitiveEntry[];
  readonly brokenSymlinks: readonly SkillRecord[];
  readonly notifications: OutdatedNotification;
}

export interface HookCleanupExecuteResult extends ActionResult {}

export type ViewId =
  | "home"
  | "inventory"
  | "cleanup"
  | "apm"
  | "discover"
  | "tokens"
  | "projects"
  | "sources"
  | "sessions"
  | "primitives";

export type SortColumn = "name" | "author" | "manager" | "descTokens" | "fullTokens" | "projects";
export type SortDirection = "ascending" | "descending";
export type HealthFilter = "all" | "broken" | "drift" | "duplicates" | "unused" | "updates";
export type ThemeMode = "dark" | "light";
export type PrimitiveTabId = "mcp" | "command" | "prompt" | "hook" | "lsp";

export type SelectedPrimitive = ({ readonly kind: "mcp" } & McpServerEntry) | PrimitiveEntry;

export interface PrimitiveActionRequest {
  readonly action: "upgrade" | "migrate-to-apm" | "remove";
  readonly kind: "mcp" | "hook" | "command" | "lsp" | "prompt";
  readonly name: string;
  readonly harnessId?: string;
  readonly owningManager?: string;
  readonly scope?: "global" | "project" | "mixed";
  readonly path?: string;
  readonly source?: string;
}

export interface RemoveModalContext {
  readonly scope: "skill" | "author";
  readonly skillId?: string;
  readonly author?: string;
  readonly availableProjects: readonly string[];
  readonly hasGlobal: boolean;
  readonly targetScope: "all" | "global" | "project" | "selected-projects";
  readonly selectedProjects: readonly string[];
}

export interface PreviewModalState {
  readonly preview: DryRunPreview;
  readonly execute: () => Promise<ActionResult>;
  readonly removeContext?: RemoveModalContext;
}

export interface CleanupDecision {
  readonly selected: boolean;
  readonly action: CleanupActionChoice;
  readonly targetScope: RemoveTargetScope;
}
