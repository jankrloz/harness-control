import type { Query } from "../../../../../../shared/application/index.js";
import type { SkillRecord } from "../../../../../../shared/domain/index.js";

export class GetGlobalTelemetryQuery implements Query<"telemetry.global-tokens.get"> {
  readonly type = "telemetry.global-tokens.get" as const;

  constructor(readonly skills: readonly SkillRecord[]) {}
}
