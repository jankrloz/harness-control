import type { HarnessId } from "./harness-id.type.js";
import type { PackageManager, UpdateStatus } from "./package-manager.type.js";
import type { PrimitiveKind } from "./primitive-kind.type.js";
import type { Scope } from "./scope.type.js";
import type { TokenFootprint } from "./tokens.type.js";

export type LinkType = "symlink-healthy" | "symlink-broken" | "physical-copy";

export interface SkillExposure {
  readonly harnessId: HarnessId;
  readonly scope: Scope;
  readonly profile?: string;
  readonly profilePath?: string;
  readonly path: string;
  readonly skillFilePath: string;
  readonly linkType: LinkType;
  readonly symlinkTarget?: string;
  readonly projectRoot?: string;
  readonly contentHash?: string;
  readonly modifiedAt?: string;
  readonly version?: string;
}

export interface SkillMetadata {
  readonly name: string;
  readonly description: string;
  readonly author?: string;
  readonly version?: string;
  readonly license?: string;
  readonly deprecated?: boolean;
  readonly deprecationReason?: string;
  readonly replacedBy?: string;
  readonly rawFrontmatter: Record<string, unknown>;
}

export interface SkillUsageInfo {
  readonly lastUsedAt?: string;
  readonly activationCount: number;
  readonly lastHarness?: string;
}

export type DriftReason =
  | "global-project-overlap"
  | "content-divergence"
  | "multiple-copies"
  | "multiple-managers"
  | "duplicate-source"
  | "unmanaged-copy";

export type RelativeAge = "same" | "newer" | "older" | "different";

export interface DriftCopyInfo {
  readonly path: string;
  readonly scope: Scope;
  readonly harnessId: string;
  readonly profile?: string;
  readonly linkType: SkillExposure["linkType"];
  readonly contentHash?: string;
  readonly manager?: PackageManager;
  readonly isUnmanaged: boolean;
  readonly modifiedAt?: string;
  readonly version?: string;
  readonly relativeToGlobal?: RelativeAge;
  readonly differsFromGlobalManager?: boolean;
}

export interface DriftDetails {
  readonly reasons: readonly DriftReason[];
  readonly summary: string;
  readonly hasGlobalAndProject: boolean;
  readonly distinctHashes: number;
  readonly physicalCopies: number;
  readonly managers: readonly PackageManager[];
  readonly unmanagedPaths: readonly string[];
  readonly copies: readonly DriftCopyInfo[];
}

export type DuplicateReason =
  | "same-content-hash"
  | "same-normalized-name"
  | "multiple-physical-copies";

export interface DuplicateInfo {
  readonly reasons: readonly DuplicateReason[];
  readonly siblingIds: readonly string[];
  readonly siblingNames: readonly string[];
  readonly physicalCopies: number;
}

export interface Provenance {
  readonly author: string;
  readonly sourceRepo?: string;
  readonly owningManager: PackageManager;
  readonly managedId?: string;
  readonly updateStatus: UpdateStatus;
}

export interface SkillRecord {
  readonly id: string;
  readonly primitive: PrimitiveKind;
  readonly name: string;
  readonly description: string;
  readonly provenance: Provenance;
  readonly tokens: TokenFootprint;
  readonly exposures: readonly SkillExposure[];
  readonly projectPaths: readonly string[];
  readonly projectCount: number;
  readonly hasDrift: boolean;
  readonly driftDetails?: DriftDetails;
  readonly duplicates?: DuplicateInfo;
  readonly hasBrokenLinks: boolean;
  readonly usage?: SkillUsageInfo;
  readonly metadata: SkillMetadata;
}

export interface InventorySnapshot {
  readonly scannedAt: string;
  readonly skills: readonly SkillRecord[];
  readonly harnessesScanned: readonly string[];
  readonly warnings: readonly string[];
}
