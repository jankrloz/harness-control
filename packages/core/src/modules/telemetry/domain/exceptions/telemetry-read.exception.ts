import { DomainException } from "../../../../shared/domain/index.js";

export class TelemetryReadException extends DomainException {
  constructor(message: string, details?: Readonly<Record<string, unknown>>) {
    super("TELEMETRY_READ_ERROR", message, details);
  }
}
