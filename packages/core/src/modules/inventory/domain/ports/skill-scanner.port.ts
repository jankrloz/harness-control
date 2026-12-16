import type {
  HarnessDefinition,
  HarnessId,
  HarnessProfile,
  LinkType,
  PackageManager,
  Scope,
  SkillMetadata,
} from "../../../../shared/domain/index.js";

export interface DiscoveredSkillExposure {
  readonly skillName: string;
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
  readonly rawContent?: string;
  readonly frontmatterRaw?: string;
  readonly bodyRaw?: string;
  readonly metadata?: SkillMetadata;
  readonly hintedManager?: PackageManager;
  readonly hintedManagedId?: string;
  readonly hintedAuthor?: string;
  readonly hintedSourceRepo?: string;
}

export interface SkillScannerPort {
  scanGlobalHarnesses(
    harnesses: readonly HarnessDefinition[],
    profiles?: readonly HarnessProfile[],
  ): Promise<readonly DiscoveredSkillExposure[]>;
  scanWorkspaces(
    workspaceRoots: readonly string[],
    harnesses: readonly HarnessDefinition[],
    maxDepth: number,
  ): Promise<readonly DiscoveredSkillExposure[]>;
}
