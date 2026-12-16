import type { Query } from "../../../cqrs/cqrs.types.js";

export class GetConfigQuery implements Query<"shared.config.get"> {
  readonly type = "shared.config.get" as const;
}
