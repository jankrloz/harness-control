import { DomainException } from "../../../../shared/domain/index.js";

export class ActionBlockedException extends DomainException {
  constructor(message: string, details?: Readonly<Record<string, unknown>>) {
    super("ACTION_BLOCKED", message, details);
  }
}
