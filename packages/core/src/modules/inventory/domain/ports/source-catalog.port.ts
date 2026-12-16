import type { PackageManager, SkillRecord } from "../../../../shared/domain/index.js";

export interface UpstreamSourceSkill {
  readonly name: string;
  readonly description?: string;
  readonly pathInSource?: string;
  readonly deprecated?: boolean;
  readonly deprecationReason?: string;
  readonly replacedBy?: string;
}

export interface UpstreamSourceCatalog {
  readonly sourceId: string;
  readonly author: string;
  readonly sourceRepo?: string;
  readonly marketplaceName?: string;
  readonly owningManager?: PackageManager;
  readonly catalogComplete: boolean;
  readonly skills: readonly UpstreamSourceSkill[];
}

export interface SourceCatalogPort {
  discoverCatalogs(
    installedSkills: readonly SkillRecord[],
    checkRemote: boolean,
  ): Promise<readonly UpstreamSourceCatalog[]>;
}
