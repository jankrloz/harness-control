import type { HookCleanupMode, PrimitiveKind } from "@harness-control/core";
import type { Command } from "commander";
import { connectOrStartDaemon } from "../../../shared/daemon-bridge.js";
import {
  confirmAndExecuteAction,
  printPreview,
  toHookCleanupTarget,
} from "../../../shared/output.helper.js";

export function registerHooksCommands(program: Command): void {
  program
    .command("primitives")
    .description("List non-skill primitives (MCP servers, hooks, commands, LSPs, prompts)")
    .option("--kind <kind>", "Filter by kind: mcp | hook | command | lsp | prompt")
    .option("--harness <id>", "Filter by harness ID")
    .option("--drift", "Only show drifted primitives")
    .option("--json", "Output JSON")
    .action(async (opts: { kind?: string; harness?: string; drift?: boolean; json?: boolean }) => {
      const client = await connectOrStartDaemon();
      const prims = await client.getPrimitives();
      const validKinds = new Set<Exclude<PrimitiveKind, "skill">>([
        "mcp",
        "hook",
        "command",
        "lsp",
        "prompt",
      ]);
      const kind =
        opts.kind && validKinds.has(opts.kind as Exclude<PrimitiveKind, "skill">)
          ? (opts.kind as Exclude<PrimitiveKind, "skill">)
          : undefined;

      if (opts.json && !kind && !opts.harness && !opts.drift) {
        console.log(JSON.stringify(prims, null, 2));
        return;
      }

      const matchEntry = (e: { harnessId: string; hasDrift: boolean }) =>
        (!opts.harness || e.harnessId === opts.harness) && (!opts.drift || e.hasDrift);

      const filtered = {
        mcpServers:
          !kind || kind === "mcp"
            ? prims.mcpServers.filter(
                (m) =>
                  (!opts.harness || m.harnesses.includes(opts.harness)) &&
                  (!opts.drift || m.hasDrift),
              )
            : [],
        hooks: !kind || kind === "hook" ? prims.hooks.filter(matchEntry) : [],
        commands: !kind || kind === "command" ? prims.commands.filter(matchEntry) : [],
        lsps: !kind || kind === "lsp" ? prims.lsps.filter(matchEntry) : [],
        prompts: !kind || kind === "prompt" ? prims.prompts.filter(matchEntry) : [],
      };

      if (opts.json) {
        console.log(JSON.stringify({ scannedAt: prims.scannedAt, ...filtered }, null, 2));
        return;
      }

      console.log(
        `Primitives: MCP=${filtered.mcpServers.length} Hooks=${filtered.hooks.length} Commands=${filtered.commands.length} LSPs=${filtered.lsps.length} Prompts=${filtered.prompts.length}`,
      );
      for (const m of filtered.mcpServers) {
        console.log(
          `  [mcp]     ${m.name.padEnd(26)} ${m.transport.padEnd(6)} ${m.scope.padEnd(7)} [${m.harnesses.join(",")}]${m.hasDrift ? " [DRIFT]" : ""}`,
        );
      }
      for (const group of [
        ...filtered.hooks,
        ...filtered.commands,
        ...filtered.lsps,
        ...filtered.prompts,
      ]) {
        console.log(
          `  [${group.kind.padEnd(7)}] ${group.name.slice(0, 26).padEnd(26)} ${group.harnessId.padEnd(10)} ${group.scope.padEnd(7)} ${String(group.estimatedTokens).padStart(4)}t${group.hasDrift ? " [DRIFT]" : ""}`,
        );
      }
    });

  const hooksCmd = program
    .command("hooks")
    .description("Audit cross-harness hooks, inspect broken targets, or safely remove a hook")
    .option("--harness <id>", "Filter by harness ID")
    .option("--profile <name>", "Filter by profile name")
    .option("--tool <group>", "Filter by toolGroup (orca, vibe-island, tokenade, apm, ...)")
    .option("--broken", "Only show hooks whose target binary/script is missing")
    .option("--unused", "Only show unused or broken hooks")
    .option("--refresh", "Force a fresh scan")
    .option("--json", "Output JSON")
    .action(
      async (opts: {
        harness?: string;
        profile?: string;
        tool?: string;
        broken?: boolean;
        unused?: boolean;
        refresh?: boolean;
        json?: boolean;
      }) => {
        const client = await connectOrStartDaemon();
        const res = await client.getHooks({
          ...(opts.refresh ? { refresh: true } : {}),
          ...(opts.harness ? { harness: opts.harness } : {}),
          ...(opts.profile ? { profile: opts.profile } : {}),
          ...(opts.tool ? { tool: opts.tool } : {}),
          ...(opts.broken ? { broken: true } : {}),
          ...(opts.unused ? { unused: true } : {}),
        });
        if (opts.json) {
          console.log(JSON.stringify(res, null, 2));
          return;
        }
        console.log(`Hooks: ${res.total} matched | ${res.brokenCount} broken target(s)`);
        if (res.hooks.length === 0) {
          console.log("No hooks matched the specified filters.");
          return;
        }
        for (const h of res.hooks) {
          const details = h.hook;
          const tool = details?.toolGroup ?? "-";
          const prof = h.profile ?? details?.profile ?? "default";
          const event = details?.event ?? h.name;
          const broken = Boolean(details?.broken || details?.targetExists === false);
          const targetInfo = details?.targetPath ? ` -> ${details.targetPath}` : "";
          console.log(
            `${h.id}\n  [${h.harnessId}:${prof}] ${event} (${tool}) mgr=${h.owningManager}${broken ? " [BROKEN]" : ""}${targetInfo}`,
          );
          if (details?.command) {
            console.log(`  cmd: ${details.command}`);
          }
        }
      },
    );

  hooksCmd
    .command("remove <id>")
    .description("Preview or execute safe removal/disable of a hook by ID")
    .option("--disable", "Disable the hook instead of deleting it when supported")
    .option("-y, --yes", "Execute cleanup after preview (confirms manual JSON/file edits)")
    .action(async (id: string, opts: { disable?: boolean; yes?: boolean }) => {
      const client = await connectOrStartDaemon();
      const res = await client.getHooks({ refresh: false });
      const hook =
        res.hooks.find((h) => h.id === id) ??
        (() => {
          const byName = res.hooks.filter((h) => h.name === id);
          return byName.length === 1 ? byName[0] : undefined;
        })();

      if (!hook) {
        console.error(`Hook not found: ${id}`);
        process.exitCode = 1;
        return;
      }

      const mode: HookCleanupMode = opts.disable ? "disable" : "remove";
      const req = {
        targets: [toHookCleanupTarget(hook)],
        mode,
        confirmManual: Boolean(opts.yes),
      };
      const preview = await client.previewHookCleanup(req);
      printPreview(preview);
      for (const item of preview.items) {
        console.log(
          `  plan: [${item.strategy}] ${item.description}${item.backupPath ? ` (backup: ${item.backupPath})` : ""}`,
        );
      }
      await confirmAndExecuteAction(
        opts.yes,
        () => client.executeHookCleanup(req),
        "Hook cleanup executed.",
      );
    });
}
