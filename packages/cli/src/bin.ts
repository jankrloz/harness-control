#!/usr/bin/env node
import fs from "node:fs";
import { Command } from "commander";
import { registerApmCommands } from "./presentation/cli/commands/apm.command.js";
import { registerDaemonCommands } from "./presentation/cli/commands/daemon.command.js";
import { registerHooksCommands } from "./presentation/cli/commands/hooks.command.js";
import { registerNotificationsCommands } from "./presentation/cli/commands/notifications.command.js";
import { registerProfilesCommands } from "./presentation/cli/commands/profiles.command.js";
import { registerSkillsCommands } from "./presentation/cli/commands/skills.command.js";
import { registerTelemetryCommands } from "./presentation/cli/commands/telemetry.command.js";
import { registerTuiCommand } from "./presentation/cli/commands/tui.command.js";

function readCliVersion(): string {
  try {
    const raw = fs.readFileSync(new URL("../package.json", import.meta.url), "utf8");
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === "string" && parsed.version ? parsed.version : "0.3.0";
  } catch {
    return "0.3.0";
  }
}

const program = new Command();
program
  .name("harness-control")
  .description("Unified visibility dashboard and orchestration wrapper across AI coding harnesses")
  .version(readCliVersion());

registerDaemonCommands(program);
registerTuiCommand(program);
registerSkillsCommands(program);
registerTelemetryCommands(program);
registerHooksCommands(program);
registerApmCommands(program);
registerProfilesCommands(program);
registerNotificationsCommands(program);

await program.parseAsync(process.argv);
