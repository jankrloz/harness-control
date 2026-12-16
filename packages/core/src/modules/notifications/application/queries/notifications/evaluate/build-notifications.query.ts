import type { Query } from "../../../../../../shared/application/index.js";
import type { BuildNotificationsInput } from "../../../../domain/index.js";

export class BuildNotificationsQuery implements Query<"notifications.build"> {
  readonly type = "notifications.build" as const;

  constructor(readonly input: BuildNotificationsInput) {}
}
