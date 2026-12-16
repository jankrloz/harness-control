import type { HarnessManagerConfig } from "../../../../domain/ports/config.port.js";
import type { Command } from "../../../cqrs/cqrs.types.js";

export class SaveConfigCommand implements Command<"shared.config.save"> {
  readonly type = "shared.config.save" as const;

  constructor(readonly config: HarnessManagerConfig) {}
}
