import { DomainException } from "../../../../shared/domain/index.js";

export class InvalidPrimitiveException extends DomainException {
  constructor(message: string, details?: Readonly<Record<string, unknown>>) {
    super("INVALID_PRIMITIVE", message, details);
  }
}
