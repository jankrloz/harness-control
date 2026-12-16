import type { Command } from "commander";
import { connectOrStartDaemon } from "../../../shared/daemon-bridge.js";
import { launchTui } from "../../tui/tui-app.js";

export function registerTuiCommand(program: Command): void {
  program
    .command("tui", { isDefault: true })
    .description("Launch the interactive terminal UI")
    .action(async () => {
      const client = await connectOrStartDaemon();
      await launchTui(client);
    });
}
