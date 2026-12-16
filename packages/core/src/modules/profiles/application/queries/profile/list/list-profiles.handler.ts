import type { QueryHandler } from "../../../../../../shared/application/index.js";
import type { ConfigPort, HarnessProfile } from "../../../../../../shared/domain/index.js";
import type { ProfileRegistryPort } from "../../../../domain/index.js";
import type { ListProfilesQuery } from "./list-profiles.query.js";

export class ListProfilesHandler implements QueryHandler<
  ListProfilesQuery,
  readonly HarnessProfile[]
> {
  constructor(
    private readonly configPort: ConfigPort,
    private readonly registryPort: ProfileRegistryPort,
  ) {}

  async execute(query: ListProfilesQuery): Promise<readonly HarnessProfile[]> {
    const config = await this.configPort.loadConfig();
    return this.registryPort.discoverProfiles(config.profiles ?? [], query.overrideHome);
  }
}
