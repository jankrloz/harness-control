import type {
  CommandExecutionRecord,
  PackageManager,
  PlannedCommand,
  PlannedPathChange,
} from "../../../../shared/domain/index.js";
import type { RemoveTargetScope } from "./action.value-object.js";

export type CleanupCategory =
  | "duplicates"
  | "drift"
  | "unused"
  | "untracked"
  | "broken"
  | "outdated";

export type CleanupActionChoice = "remove" | "migrate-to-apm" | "upgrade" | "skip";

export interface CleanupCandidate {
  readonly skillId: string;
  readonly skillName: string;
  readonly author: string;
  readonly owningManager: PackageManager;
  readonly category: CleanupCategory;
  readonly reason: string;
  readonly recommendedAction: CleanupActionChoice;
  readonly recommendedScope: RemoveTargetScope;
  readonly hasGlobal: boolean;
  readonly projectPaths: readonly string[];
  readonly descriptionTokens: number;
  readonly fullTokens: number;
  readonly canCliRemove: boolean;
  readonly canCliMigrate: boolean;
  readonly canCliUpgrade: boolean;
}

export interface CleanupQueueItem {
  readonly skillId: string;
  readonly category: CleanupCategory;
  readonly action: CleanupActionChoice;
  readonly targetScope?: RemoveTargetScope;
  readonly projectPaths?: readonly string[];
}

export interface CleanupImpact {
  readonly totalCandidates: number;
  readonly selectedCount: number;
  readonly removeCount: number;
  readonly migrateCount: number;
  readonly upgradeCount: number;
  readonly byCategorySelected: Record<CleanupCategory, number>;
  readonly tokensSavedDesc: number;
  readonly tokensSavedFull: number;
  readonly tokensSavedDescPct: number;
  readonly tokensSavedFullPct: number;
}

export interface CleanupPreviewResponse {
  readonly summary: string;
  readonly impact: CleanupImpact;
  readonly commands: readonly PlannedCommand[];
  readonly pathChanges: readonly PlannedPathChange[];
  readonly warnings: readonly string[];
}

export interface CleanupExecuteResponse {
  readonly success: boolean;
  readonly preview: CleanupPreviewResponse;
  readonly executedCommands: readonly CommandExecutionRecord[];
  readonly errors: readonly string[];
}
