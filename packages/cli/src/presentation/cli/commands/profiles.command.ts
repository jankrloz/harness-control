import type { Command } from "commander";
import { connectOrStartDaemon } from "../../../shared/daemon-bridge.js";
import { expandUserPath } from "../../../shared/output.helper.js";

export function registerProfilesCommands(program: Command): void {
  const profilesCmd = program
    .command("profiles")
    .description("List, add, or remove custom harness profile paths");

  profilesCmd
    .command("list", { isDefault: true })
    .description("List all discovered and custom harness profiles")
    .option("--json", "Output JSON")
    .action(async (opts: { json?: boolean }) => {
      const client = await connectOrStartDaemon();
      const res = await client.getProfiles();
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      if (res.profiles.length === 0) {
        console.log("No harness profiles discovered.");
        return;
      }
      for (const p of res.profiles) {
        console.log(
          `[${p.harnessId.padEnd(12)}] ${p.name.padEnd(18)} (${p.source}${p.envVar ? `:${p.envVar}` : ""}) ${p.exists ? "[exists] " : "[missing]"} ${p.path}`,
        );
      }
    });

  profilesCmd
    .command("add <harnessId> <name> <path>")
    .description("Register a custom harness profile directory")
    .action(async (harnessId: string, name: string, rawPath: string) => {
      const client = await connectOrStartDaemon();
      const resolvedPath = expandUserPath(rawPath);
      const { configured } = await client.getProfiles();
      const next = [
        ...configured.filter((p) => !(p.harnessId === harnessId && p.name === name)),
        { harnessId, name, path: resolvedPath },
      ];
      const saved = await client.saveProfiles(next);
      console.log(
        `Saved profile ${harnessId}:${name} -> ${resolvedPath} (${saved.profiles.length} total active profile(s)).`,
      );
    });

  profilesCmd
    .command("remove <harnessId> <name>")
    .description("Remove a custom harness profile configuration")
    .action(async (harnessId: string, name: string) => {
      const client = await connectOrStartDaemon();
      const { configured } = await client.getProfiles();
      const next = configured.filter((p) => !(p.harnessId === harnessId && p.name === name));
      if (next.length === configured.length) {
        console.error(`Custom profile not found: ${harnessId}:${name}`);
        process.exitCode = 1;
        return;
      }
      const saved = await client.saveProfiles(next);
      console.log(
        `Removed custom profile ${harnessId}:${name} (${saved.profiles.length} active profile(s) remaining).`,
      );
    });
}
