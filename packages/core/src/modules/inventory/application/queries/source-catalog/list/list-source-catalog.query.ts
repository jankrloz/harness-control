import type { Query } from "../../../../../../shared/application/index.js";
import type { SkillRecord } from "../../../../../../shared/domain/index.js";

export class ListSourceCatalogQuery implements Query<"inventory.source-catalog.list"> {
  readonly type = "inventory.source-catalog.list" as const;

  constructor(
    readonly installedSkills: readonly SkillRecord[],
    readonly checkRemote: boolean,
  ) {}
}
