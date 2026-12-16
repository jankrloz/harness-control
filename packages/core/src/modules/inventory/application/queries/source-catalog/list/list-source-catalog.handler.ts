import type { QueryHandler } from "../../../../../../shared/application/index.js";
import type { SourceCatalogGroup } from "../../../../domain/index.js";
import type { SourceCatalogService } from "../../../services/source-catalog.service.js";
import type { ListSourceCatalogQuery } from "./list-source-catalog.query.js";

export class ListSourceCatalogHandler implements QueryHandler<
  ListSourceCatalogQuery,
  readonly SourceCatalogGroup[]
> {
  constructor(private readonly sourceCatalogService: SourceCatalogService) {}

  execute(query: ListSourceCatalogQuery): Promise<readonly SourceCatalogGroup[]> {
    return this.sourceCatalogService.buildCatalog(query.installedSkills, query.checkRemote);
  }
}
