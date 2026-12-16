import { DomainException } from "../../../../shared/domain/index.js";

export class InvalidProfileException extends DomainException {
  constructor(message: string, details?: Readonly<Record<string, unknown>>) {
    super("INVALID_PROFILE", message, details);
  }
}
