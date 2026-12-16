import type { CommandHandler } from "../../../../../../shared/application/index.js";
import type { ConfigPort, HarnessProfileConfig } from "../../../../../../shared/domain/index.js";
import { validateHarnessProfileConfig } from "../../../../domain/index.js";
import type { SaveProfilesCommand } from "./save-profiles.command.js";

export class SaveProfilesHandler implements CommandHandler<
  SaveProfilesCommand,
  readonly HarnessProfileConfig[]
> {
  constructor(private readonly configPort: ConfigPort) {}

  async execute(command: SaveProfilesCommand): Promise<readonly HarnessProfileConfig[]> {
    const validated = command.profiles.map(validateHarnessProfileConfig);
    const current = await this.configPort.loadConfig();
    await this.configPort.saveConfig({
      ...current,
      profiles: validated,
    });
    return validated;
  }
}
