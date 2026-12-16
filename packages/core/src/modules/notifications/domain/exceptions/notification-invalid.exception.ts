import { DomainException } from "../../../../shared/domain/index.js";

export class NotificationInvalidException extends DomainException {
  constructor(message: string, details?: Readonly<Record<string, unknown>>) {
    super("NOTIFICATION_INVALID", message, details);
  }
}
