import type { QueryHandler } from "../../../../../../shared/application/index.js";
import { computeGlobalTelemetry, type GlobalTokenTelemetry } from "../../../../domain/index.js";
import type { GetGlobalTelemetryQuery } from "./get-global-telemetry.query.js";

export class GetGlobalTelemetryHandler implements QueryHandler<
  GetGlobalTelemetryQuery,
  GlobalTokenTelemetry
> {
  execute(query: GetGlobalTelemetryQuery): GlobalTokenTelemetry {
    return computeGlobalTelemetry(query.skills);
  }
}
