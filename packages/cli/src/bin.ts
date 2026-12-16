#!/usr/bin/env node
import { Command } from "commander";
import { registerApmCommands } from "./presentation/cli/commands/apm.command.js";
import { registerDaemonCommands } from "./presentation/cli/commands/daemon.command.js";
import { registerHooksCommands } from "./presentation/cli/commands/hooks.command.js";
import { registerNotificationsCommands } from "./presentation/cli/commands/notifications.command.js";
import { registerProfilesCommands } from "./presentation/cli/commands/profiles.command.js";
import { registerSkillsCommands } from "./presentation/cli/commands/skills.command.js";
import { registerTelemetryCommands } from "./presentation/cli/commands/telemetry.command.js";
import { registerTuiCommand } from "./presentation/cli/commands/tui.command.js";

const program = new Command();
program
  .name("harness-control")
  .description("Unified visibility dashboard and orchestration wrapper across AI coding harnesses")
  .version("0.3.0");

registerDaemonCommands(program);
registerTuiCommand(program);
registerSkillsCommands(program);
registerTelemetryCommands(program);
registerHooksCommands(program);
registerApmCommands(program);
registerProfilesCommands(program);
registerNotificationsCommands(program);

await program.parseAsync(process.argv);
