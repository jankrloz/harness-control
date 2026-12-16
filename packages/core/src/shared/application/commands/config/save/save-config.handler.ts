import type { ConfigPort } from "../../../../domain/ports/config.port.js";
import type { CommandHandler } from "../../../cqrs/cqrs.types.js";
import type { SaveConfigCommand } from "./save-config.command.js";

export class SaveConfigHandler implements CommandHandler<SaveConfigCommand, void> {
  constructor(private readonly configPort: ConfigPort) {}

  execute(command: SaveConfigCommand): Promise<void> {
    return this.configPort.saveConfig(command.config);
  }
}
