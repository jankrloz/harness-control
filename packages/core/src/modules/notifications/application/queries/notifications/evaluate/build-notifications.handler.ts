import type { QueryHandler } from "../../../../../../shared/application/index.js";
import { buildNotificationsSnapshot, type OutdatedNotification } from "../../../../domain/index.js";
import type { BuildNotificationsQuery } from "./build-notifications.query.js";

export class BuildNotificationsHandler implements QueryHandler<
  BuildNotificationsQuery,
  OutdatedNotification
> {
  execute(query: BuildNotificationsQuery): OutdatedNotification {
    return buildNotificationsSnapshot(query.input);
  }
}
