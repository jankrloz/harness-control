import type { SkillRecord } from "../../../../shared/domain/index.js";
import {
  mergeSourceCatalogs,
  type SourceCatalogGroup,
  type SourceCatalogPort,
} from "../../domain/index.js";

export class SourceCatalogService {
  constructor(private readonly catalogPort: SourceCatalogPort) {}

  async buildCatalog(
    installedSkills: readonly SkillRecord[],
    checkRemote: boolean,
  ): Promise<readonly SourceCatalogGroup[]> {
    const upstreamCatalogs = await this.catalogPort.discoverCatalogs(installedSkills, checkRemote);
    return mergeSourceCatalogs(installedSkills, upstreamCatalogs);
  }
}
