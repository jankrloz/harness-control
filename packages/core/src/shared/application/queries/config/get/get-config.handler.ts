import type { ConfigPort, HarnessManagerConfig } from "../../../../domain/ports/config.port.js";
import type { QueryHandler } from "../../../cqrs/cqrs.types.js";
import type { GetConfigQuery } from "./get-config.query.js";

export class GetConfigHandler implements QueryHandler<GetConfigQuery, HarnessManagerConfig> {
  constructor(private readonly configPort: ConfigPort) {}

  execute(_query: GetConfigQuery): Promise<HarnessManagerConfig> {
    return this.configPort.loadConfig();
  }
}
