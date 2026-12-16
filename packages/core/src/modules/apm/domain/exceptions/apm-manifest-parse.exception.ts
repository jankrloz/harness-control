import { DomainException } from "../../../../shared/domain/index.js";

export class ApmManifestParseException extends DomainException {
  constructor(message: string, details?: Readonly<Record<string, unknown>>) {
    super("APM_MANIFEST_PARSE_ERROR", message, details);
  }
}
