#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import type { DryRunPreview, HookCleanupMode, PrimitiveKind } from "@harness-control/core";
import { startDaemon } from "@harness-control/server";
import { Command } from "commander";
import {
  connectOrStartDaemon,
  expandUserPath,
  getDaemonLogs,
  getDaemonStatus,
  getLaunchAgentStatus,
  installLaunchAgent,
  restartDaemon,
  stopDaemon,
  toHookCleanupTarget,
  uninstallLaunchAgent,
} from "./daemon-bridge.js";
import { launchTui } from "./tui.js";

function printPreview(preview: DryRunPreview): void {
  console.log(`\nDRY-RUN PREVIEW: ${preview.summary}`);
  if (preview.commands.length > 0) {
    console.log("Commands:");
    for (const c of preview.commands) {
      console.log(`  $ ${c.command} ${c.args.join(" ")}${c.cwd ? ` (cwd: ${c.cwd})` : ""}`);
    }
  }
  if (preview.pathChanges.length > 0) {
    console.log("Path changes:");
    for (const p of preview.pathChanges) {
      console.log(`  [${p.operation}] ${p.path}${p.target ? ` -> ${p.target}` : ""}`);
    }
  }
  if (preview.warnings.length > 0) {
    console.log("Warnings:");
    for (const w of preview.warnings) console.log(`  ! ${w}`);
  }
}

const program = new Command();
program
  .name("harness-control")
  .description("Unified visibility dashboard and orchestration wrapper across AI coding harnesses")
  .version("0.3.0");

program
  .command("serve")
  .description("Run the local harness-control daemon in the foreground")
  .option("-p, --port <port>", "Port to listen on", "4318")
  .action(async (opts: { port: string }) => {
    await startDaemon(Number(opts.port));
  });

const daemonCmd = program
  .command("daemon")
  .description("Control the background harness-control daemon");

daemonCmd
  .command("start")
  .description("Start the background daemon if not already running")
  .option("-f, --foreground", "Run in the foreground instead of detaching")
  .option("-p, --port <port>", "Port to listen on (foreground only)", "4318")
  .action(async (opts: { foreground?: boolean; port: string }) => {
    if (opts.foreground) {
      await startDaemon(Number(opts.port));
      return;
    }
    const existing = await getDaemonStatus();
    if (existing) {
      console.log(`Daemon already running (pid ${existing.pid}, port ${existing.port}).`);
      return;
    }
    const client = await connectOrStartDaemon();
    const st = await client.getStatus();
    console.log(
      st
        ? `Started harness-controld (pid ${st.pid}, port ${st.port}).`
        : "Started harness-controld.",
    );
  });

daemonCmd
  .command("stop")
  .description("Gracefully stop the background daemon (SIGTERM)")
  .action(async () => {
    const { stoppedPids } = await stopDaemon(false);
    if (stoppedPids.length === 0) {
      console.log("Daemon is not running.");
      return;
    }
    console.log(`Stopped harness-controld (pid ${stoppedPids.join(", ")}).`);
  });

daemonCmd
  .command("kill")
  .description("Force-kill the background daemon (SIGKILL)")
  .action(async () => {
    const { stoppedPids } = await stopDaemon(true);
    if (stoppedPids.length === 0) {
      console.log("Daemon is not running.");
      return;
    }
    console.log(`Killed harness-controld (pid ${stoppedPids.join(", ")}).`);
  });

daemonCmd
  .command("restart")
  .description("Restart the background daemon")
  .action(async () => {
    const st = await restartDaemon();
    if (st) {
      console.log(`Restarted harness-controld (pid ${st.pid}, port ${st.port}).`);
    } else {
      console.log("Restarted harness-controld.");
    }
  });

daemonCmd
  .command("status")
  .description("Check background daemon and LaunchAgent status")
  .option("--json", "Output JSON")
  .action(async (opts: { json?: boolean }) => {
    const [st, agent] = await Promise.all([
      getDaemonStatus(),
      Promise.resolve(getLaunchAgentStatus()),
    ]);
    if (opts.json) {
      console.log(JSON.stringify({ daemon: st, launchAgent: agent }, null, 2));
      if (!st) process.exitCode = 1;
      return;
    }
    if (!st) {
      console.log("Daemon: OFFLINE");
      process.exitCode = 1;
    } else {
      console.log(`Daemon: ONLINE (pid ${st.pid}, port ${st.port}, uptime ${st.uptimeSeconds}s)`);
    }
    if (agent.supported) {
      const agentState = agent.installed
        ? agent.loaded
          ? `installed & loaded${agent.pid ? ` (pid ${agent.pid})` : ""}`
          : "installed (not loaded)"
        : "not installed";
      console.log(`LaunchAgent: ${agentState} [${agent.plistPath}]`);
      console.log(`Logs: ${agent.logPath}`);
    } else {
      console.log("LaunchAgent: unsupported on this OS");
    }
  });

daemonCmd
  .command("install")
  .description("Install and load macOS LaunchAgent for the background daemon")
  .action(async () => {
    const res = await installLaunchAgent();
    console.log(`Installed LaunchAgent: ${res.plistPath}`);
    console.log(`Logs: ${res.logPath} (stderr: ${res.errLogPath})`);
    console.log(
      `Status: ${res.status.loaded ? "loaded" : "not loaded"}${res.status.pid ? ` (pid ${res.status.pid})` : ""} | Daemon: ${res.daemonOnline ? "ONLINE" : "STARTING"}`,
    );
  });

daemonCmd
  .command("uninstall")
  .description("Unload and remove the macOS LaunchAgent for the background daemon")
  .action(async () => {
    const res = await uninstallLaunchAgent();
    console.log(
      res.removed
        ? `Uninstalled LaunchAgent: ${res.plistPath}`
        : `LaunchAgent plist was not present (${res.plistPath}); ensured daemon is stopped.`,
    );
  });

daemonCmd
  .command("logs")
  .description("Show or follow background daemon logs")
  .option("-n, --lines <n>", "Number of lines to display", "80")
  .option("-f, --follow", "Stream log output continuously")
  .action(async (opts: { lines: string; follow?: boolean }) => {
    const lineCount = Math.max(1, Number(opts.lines) || 80);
    const tail = getDaemonLogs(lineCount);
    if (opts.follow) {
      const targets = [tail.logPath, tail.errLogPath].filter((p) => fs.existsSync(p));
      if (targets.length === 0) {
        console.log(`No daemon log files yet at ${tail.logPath}`);
        return;
      }
      await new Promise<void>((resolve, reject) => {
        const child = spawn("tail", ["-n", String(lineCount), "-f", ...targets], {
          stdio: "inherit",
        });
        child.on("exit", () => resolve());
        child.on("error", reject);
      });
      return;
    }
    if (tail.lines.length === 0 && tail.errLines.length === 0) {
      console.log(`No daemon logs yet (${tail.logPath}).`);
      return;
    }
    if (tail.lines.length > 0) {
      console.log(`==> ${tail.logPath} <==`);
      for (const line of tail.lines) console.log(line);
    }
    if (tail.errLines.length > 0) {
      console.log(`==> ${tail.errLogPath} <==`);
      for (const line of tail.errLines) console.log(line);
    }
  });

program
  .command("tui", { isDefault: true })
  .description("Launch the interactive terminal UI")
  .action(async () => {
    const client = await connectOrStartDaemon();
    await launchTui(client);
  });

program
  .command("list")
  .description("List discovered skills across harnesses and projects")
  .option("--json", "Output JSON")
  .option("--refresh", "Force a fresh scan")
  .option("--harness <id>", "Filter by harness ID")
  .option("--profile <name>", "Filter by profile name")
  .option("--author <name>", "Filter by author")
  .option("--broken", "Only show skills with broken symlinks")
  .option("--drift", "Only show skills with project drift")
  .option("--updates", "Only show skills with upstream updates available")
  .option("--sort <field>", "Sort by: name | desc | full | projects", "name")
  .action(
    async (opts: {
      json?: boolean;
      refresh?: boolean;
      harness?: string;
      profile?: string;
      author?: string;
      broken?: boolean;
      drift?: boolean;
      updates?: boolean;
      sort?: string;
    }) => {
      const client = await connectOrStartDaemon();
      const res = await client.getInventory(Boolean(opts.refresh));
      let skills = [...res.snapshot.skills];
      if (opts.harness) {
        skills = skills.filter((s) => s.exposures.some((e) => e.harnessId === opts.harness));
      }
      if (opts.profile) {
        skills = skills.filter((s) => s.exposures.some((e) => e.profile === opts.profile));
      }
      if (opts.author) {
        skills = skills.filter(
          (s) => s.provenance.author.toLowerCase() === opts.author!.toLowerCase(),
        );
      }
      if (opts.broken) skills = skills.filter((s) => s.hasBrokenLinks);
      if (opts.drift) skills = skills.filter((s) => s.hasDrift);
      if (opts.updates) skills = skills.filter((s) => s.provenance.updateStatus.updateAvailable);

      skills.sort((a, b) => {
        switch (opts.sort) {
          case "desc":
            return b.tokens.descriptionTokens - a.tokens.descriptionTokens;
          case "full":
            return b.tokens.fullTokens - a.tokens.fullTokens;
          case "projects":
            return b.projectCount - a.projectCount;
          default:
            return a.name.localeCompare(b.name);
        }
      });

      if (opts.json) {
        console.log(JSON.stringify(skills, null, 2));
        return;
      }
      if (skills.length === 0) {
        console.log("No skills matched the specified filters.");
        return;
      }
      let sumDesc = 0;
      let sumFull = 0;
      for (const s of skills) {
        sumDesc += s.tokens.descriptionTokens;
        sumFull += s.tokens.fullTokens;
        const harnesses = Array.from(new Set(s.exposures.map((e) => e.harnessId))).join(",");
        const flags = `${s.hasBrokenLinks ? " [BROKEN]" : ""}${s.hasDrift ? " [DRIFT]" : ""}`;
        console.log(
          `${s.id.slice(0, 32).padEnd(33)} ${s.provenance.owningManager.padEnd(15)} desc:${String(s.tokens.descriptionTokens).padStart(4)}t full:${String(s.tokens.fullTokens).padStart(5)}t proj:${String(s.projectCount).padStart(2)} [${harnesses}]${flags}`,
        );
      }
      console.log(`\nTotal: ${skills.length} skill(s) | desc=${sumDesc}t | full=${sumFull}t`);
    },
  );

program
  .command("tokens")
  .description("Show multi-level token usage (global, per-harness, per-author)")
  .option("--json", "Output JSON")
  .action(async (opts: { json?: boolean }) => {
    const client = await connectOrStartDaemon();
    const { telemetry } = await client.getInventory(false);
    if (opts.json) {
      console.log(JSON.stringify(telemetry, null, 2));
      return;
    }
    console.log(
      `Global: ${telemetry.totalUniqueSkills} skills | desc=${telemetry.totalTokens.descriptionTokens}t | full=${telemetry.totalTokens.fullTokens}t`,
    );
    console.log(
      `Projects: ${telemetry.byProject.length} workspace(s) | desc=${telemetry.projectTokens.descriptionTokens}t | full=${telemetry.projectTokens.fullTokens}t`,
    );
    console.log("\nBy Harness (Global):");
    for (const h of telemetry.byHarness) {
      console.log(
        `  ${h.harnessId.padEnd(18)} skills=${String(h.skillCount).padStart(3)} desc=${String(h.tokens.descriptionTokens).padStart(5)}t full=${String(h.tokens.fullTokens).padStart(6)}t`,
      );
    }
    console.log("\nHeaviest Projects:");
    for (const p of telemetry.byProject.slice(0, 10)) {
      console.log(
        `  ${p.projectRoot.slice(-40).padEnd(41)} skills=${String(p.skillCount).padStart(3)} desc=${String(p.tokens.descriptionTokens).padStart(5)}t full=${String(p.tokens.fullTokens).padStart(6)}t`,
      );
    }
    console.log("\nBy Source:");
    for (const a of telemetry.byAuthor) {
      console.log(
        `  ${a.author.padEnd(22)} skills=${String(a.skillCount).padStart(3)} desc=${String(a.tokens.descriptionTokens).padStart(5)}t full=${String(a.tokens.fullTokens).padStart(6)}t`,
      );
    }
  });

program
  .command("sources")
  .description("List skills grouped by source (installed, available, deprecated)")
  .option("--json", "Output JSON")
  .option("--source <name>", "Filter by author, repo, or marketplace")
  .action(async (opts: { json?: boolean; source?: string }) => {
    const client = await connectOrStartDaemon();
    const res = await client.getInventory(false);
    let sources = res.sources;
    if (opts.source) {
      const q = opts.source.toLowerCase();
      sources = sources.filter(
        (s) =>
          s.author.toLowerCase().includes(q) ||
          (s.sourceRepo ?? "").toLowerCase().includes(q) ||
          (s.marketplaceName ?? "").toLowerCase().includes(q),
      );
    }
    if (opts.json) {
      console.log(JSON.stringify(sources, null, 2));
      return;
    }
    for (const src of sources) {
      console.log(
        `\n${src.marketplaceName ?? src.sourceRepo ?? src.author} [${src.owningManager}] (installed:${src.installedCount} available:${src.availableCount} deprecated:${src.deprecatedCount})`,
      );
      for (const sk of src.skills) {
        const tag =
          sk.lifecycle === "installed"
            ? "[INSTALLED]"
            : sk.lifecycle === "available"
              ? "[AVAILABLE]"
              : `[DEPRECATED${sk.replacedBy ? ` -> ${sk.replacedBy}` : ""}]`;
        console.log(`  ${tag.padEnd(20)} ${sk.name}`);
      }
    }
  });

program
  .command("remove <skillId>")
  .description("Preview or execute removal of a skill via its owning manager")
  .option("--profile <name>", "Target a specific harness profile")
  .option("-y, --yes", "Execute after preview")
  .action(async (skillId: string, opts: { profile?: string; yes?: boolean }) => {
    const client = await connectOrStartDaemon();
    const req = {
      skillId,
      confirmUnmanaged: Boolean(opts.yes),
      ...(opts.profile ? { profile: opts.profile } : {}),
    };
    const preview = await client.previewRemove(req);
    printPreview(preview);
    if (!opts.yes) {
      console.log("\nDry-run only. Re-run with --yes to execute.");
      return;
    }
    const result = await client.executeRemove(req);
    console.log(result.success ? "Removed." : `Errors: ${result.errors.join("; ")}`);
    process.exitCode = result.success ? 0 : 1;
  });

program
  .command("upgrade [skillId]")
  .description("Preview or execute upgrades (all, by author, or single skill)")
  .option("--all", "Upgrade all skills")
  .option("--author <name>", "Upgrade all skills by author")
  .option("--profile <name>", "Target a specific harness profile")
  .option("-y, --yes", "Execute after preview")
  .action(
    async (
      skillId: string | undefined,
      opts: { all?: boolean; author?: string; profile?: string; yes?: boolean },
    ) => {
      const client = await connectOrStartDaemon();
      const scope = opts.all ? "all" : opts.author ? "author" : "skill";
      const req = {
        scope,
        ...(opts.author ? { author: opts.author } : {}),
        ...(skillId ? { skillId } : {}),
        ...(opts.profile ? { profile: opts.profile } : {}),
      } as const;
      const preview = await client.previewUpgrade(req);
      printPreview(preview);
      if (!opts.yes) {
        console.log("\nDry-run only. Re-run with --yes to execute.");
        return;
      }
      const result = await client.executeUpgrade(req);
      console.log(result.success ? "Upgraded." : `Errors: ${result.errors.join("; ")}`);
      process.exitCode = result.success ? 0 : 1;
    },
  );

program
  .command("migrate-apm <skillIds...>")
  .description("Migrate selected skills to declarative APM dependencies")
  .option("--cleanup", "Clean up legacy lockfiles/copies")
  .option("-y, --yes", "Execute after preview")
  .action(async (skillIds: string[], opts: { cleanup?: boolean; yes?: boolean }) => {
    const client = await connectOrStartDaemon();
    const req = { skillIds, cleanupLegacyLockfiles: Boolean(opts.cleanup) };
    const preview = await client.previewMigrateToApm(req);
    printPreview(preview);
    if (!opts.yes) {
      console.log("\nDry-run only. Re-run with --yes to execute.");
      return;
    }
    const result = await client.executeMigrateToApm(req);
    console.log(result.success ? "Migrated." : `Errors: ${result.errors.join("; ")}`);
    process.exitCode = result.success ? 0 : 1;
  });

program
  .command("repair-link <brokenPath> <newTarget>")
  .description("Repair a dangling symlink")
  .option("-y, --yes", "Execute after preview")
  .action(async (brokenPath: string, newTarget: string, opts: { yes?: boolean }) => {
    const client = await connectOrStartDaemon();
    const req = { brokenPath, newTargetPath: newTarget };
    const preview = await client.previewRepairLink(req);
    printPreview(preview);
    if (!opts.yes) {
      console.log("\nDry-run only. Re-run with --yes to execute.");
      return;
    }
    const result = await client.executeRepairLink(req);
    console.log(result.success ? "Repaired." : `Errors: ${result.errors.join("; ")}`);
    process.exitCode = result.success ? 0 : 1;
  });

program
  .command("cleanup")
  .description("Analyze duplicates, drift, unused, untracked, and broken skills")
  .option(
    "--only <categories>",
    "Comma-separated categories: duplicates,drift,unused,untracked,broken,outdated",
  )
  .option("-y, --yes", "Execute queued manager commands after preview")
  .action(async (opts: { only?: string; yes?: boolean }) => {
    const client = await connectOrStartDaemon();
    const { candidates } = await client.getCleanupPlan(false);
    const allowed = opts.only
      ? new Set(
          opts.only
            .split(",")
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean),
        )
      : null;
    const filtered = candidates.filter(
      (c) => (!allowed || allowed.has(c.category)) && c.recommendedAction !== "skip",
    );
    const queue = filtered.map((c) => ({
      skillId: c.skillId,
      category: c.category,
      action: c.recommendedAction,
      ...(c.recommendedAction === "remove" ? { targetScope: c.recommendedScope } : {}),
    }));
    const preview = await client.previewCleanup(queue);
    const { impact } = preview;

    console.log(
      `Cleanup Plan: ${candidates.length} total candidates · ${impact.selectedCount} actionable`,
    );
    console.log(
      `  Duplicates: ${impact.byCategorySelected.duplicates} | Drift: ${impact.byCategorySelected.drift} | Unused: ${impact.byCategorySelected.unused} | Untracked: ${impact.byCategorySelected.untracked} | Broken: ${impact.byCategorySelected.broken} | Outdated: ${impact.byCategorySelected.outdated}`,
    );
    console.log(
      `  Expected Result: ${impact.removeCount} remove, ${impact.migrateCount} migrate, ${impact.upgradeCount} upgrade · -${impact.tokensSavedDesc} desc (-${impact.tokensSavedDescPct}%), -${impact.tokensSavedFull} full (-${impact.tokensSavedFullPct}%)`,
    );
    if (preview.commands.length > 0) {
      console.log("\nPlanned manager commands:");
      for (const cmd of preview.commands) {
        console.log(
          `  $ ${cmd.command} ${cmd.args.join(" ")}${cmd.cwd ? ` (cwd: ${cmd.cwd})` : ""}`,
        );
      }
    }
    if (preview.warnings.length > 0) {
      console.log(`\nWarnings (${preview.warnings.length}):`);
      for (const w of preview.warnings.slice(0, 5)) console.log(`  ! ${w}`);
    }

    if (!opts.yes) {
      console.log("\nDry-run only. Re-run with --yes to execute.");
      return;
    }
    const result = await client.executeCleanup(queue);
    console.log(result.success ? "Cleanup executed." : `Errors: ${result.errors.join("; ")}`);
    process.exitCode = result.success ? 0 : 1;
  });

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

program
  .command("sessions")
  .description("List recent AI harness transcripts or inspect one by path")
  .option("--harness <id>", "Filter by harness ID")
  .option("--limit <n>", "Maximum sessions to display", "25")
  .option("--detail <transcriptPath>", "Inspect full messages and cost for a transcript path")
  .option("--json", "Output JSON")
  .action(async (opts: { harness?: string; limit: string; detail?: string; json?: boolean }) => {
    const client = await connectOrStartDaemon();
    if (opts.detail) {
      const detail = await client.getSessionDetail(opts.detail, opts.harness ?? "claude");
      if (opts.json) {
        console.log(JSON.stringify(detail, null, 2));
        return;
      }
      console.log(`${detail.title} [${detail.harnessId}]`);
      console.log(
        `Model: ${detail.model ?? "-"} | Prompts: ${detail.promptCount} | Tokens: ${detail.totalTokens.toLocaleString()} | Cost: $${detail.estimatedCostUsd.toFixed(4)}`,
      );
      console.log(`Path: ${detail.transcriptPath}\n`);
      for (const msg of detail.messages.slice(-10)) {
        console.log(`[${msg.role}] ${msg.content.replace(/\s+/g, " ").slice(0, 140)}`);
      }
      return;
    }

    const res = await client.getSessions();
    let list = [...res.sessions];
    if (opts.harness) {
      list = list.filter((s) => s.harnessId === opts.harness);
    }
    const limit = Math.max(1, Number(opts.limit) || 25);
    const sliced = list.slice(0, limit);
    if (opts.json) {
      console.log(JSON.stringify({ total: list.length, sessions: sliced }, null, 2));
      return;
    }
    if (sliced.length === 0) {
      console.log("No sessions discovered.");
      return;
    }
    for (const s of sliced) {
      console.log(
        `[${s.harnessId.padEnd(10)}] ${s.title.slice(0, 42).padEnd(42)} ${(s.model ?? "-").slice(0, 22).padEnd(22)} msgs:${String(s.messageCount).padStart(3)} ${s.updatedAt.slice(0, 10)}`,
      );
    }
    console.log(`\nShowing ${sliced.length} of ${list.length} session(s).`);
  });

program
  .command("usage")
  .description("Show token consumption and estimated cost across harnesses and models")
  .option("--json", "Output JSON")
  .action(async (opts: { json?: boolean }) => {
    const client = await connectOrStartDaemon();
    const metrics = await client.getUsageMetrics();
    if (opts.json) {
      console.log(JSON.stringify(metrics, null, 2));
      return;
    }
    console.log(
      `Usage: ${metrics.totalRequests} reqs | ${metrics.totalTokensProcessed.toLocaleString()} tokens | Cache Hit: ${metrics.cacheHitRatePct.toFixed(1)}% | Est Cost: $${metrics.estimatedCostUsd.toFixed(4)} (${metrics.activeDays} active days)`,
    );
    console.log("\nBy Harness:");
    for (const h of metrics.byHarness) {
      console.log(
        `  ${h.harnessId.padEnd(14)} reqs=${String(h.requests).padStart(5)} in=${String(h.inputTokens).padStart(9)} out=${String(h.outputTokens).padStart(8)} cache=${String(h.cacheReadTokens).padStart(9)} $${h.estimatedCostUsd.toFixed(4)}`,
      );
    }
    console.log("\nTop Models:");
    for (const m of metrics.byModel.slice(0, 10)) {
      console.log(
        `  ${m.model.slice(0, 32).padEnd(32)} reqs=${String(m.requests).padStart(5)} $${m.estimatedCostUsd.toFixed(4)}`,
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
    if (!opts.yes) {
      console.log("\nDry-run only. Re-run with --yes to execute.");
      return;
    }
    const result = await client.executeHookCleanup(req);
    console.log(result.success ? "Hook cleanup executed." : `Errors: ${result.errors.join("; ")}`);
    process.exitCode = result.success ? 0 : 1;
  });

program
  .command("apm")
  .description(
    "Inspect user-level and recursive project apm.yml/yaml manifests and outdated status",
  )
  .option("--outdated", "Only show outdated APM dependencies")
  .option("--scope <scope>", "Filter by scope: user | project")
  .option("--refresh", "Force a fresh APM scan")
  .option("--json", "Output JSON")
  .action(
    async (opts: { outdated?: boolean; scope?: string; refresh?: boolean; json?: boolean }) => {
      if (opts.scope && opts.scope !== "user" && opts.scope !== "project") {
        console.error(`Invalid --scope '${opts.scope}'. Expected 'user' or 'project'.`);
        process.exitCode = 1;
        return;
      }
      const scope = opts.scope as "user" | "project" | undefined;
      const client = await connectOrStartDaemon();
      const apm = await client.getApm({
        ...(opts.refresh ? { refresh: true } : {}),
        ...(scope ? { scope } : {}),
        ...(opts.outdated ? { outdated: true } : {}),
      });
      if (opts.json) {
        console.log(JSON.stringify(apm, null, 2));
        return;
      }
      console.log(
        `APM: ${apm.totalManifests} manifest(s) | ${apm.totalDependencies} dep(s) | ${apm.outdatedCount} outdated`,
      );
      if (apm.manifests.length === 0) {
        console.log("No apm.yml / apm.yaml manifests discovered.");
      }
      for (const m of apm.manifests) {
        const deps = opts.outdated
          ? m.dependencies.filter((d) => d.updateAvailable || d.status === "outdated")
          : m.dependencies;
        if (opts.outdated && deps.length === 0) continue;
        console.log(
          `\n[${m.scope}] ${m.name}${m.version ? `@${m.version}` : ""} — ${m.manifestPath} (${m.hasLockfile ? "locked" : "no-lock"}, ${m.totalDependencies} deps, ${m.outdatedCount} outdated)`,
        );
        for (const dep of deps) {
          const cur = dep.currentVersion ?? dep.currentCommit ?? "-";
          const lat = dep.latestVersion ?? dep.latestCommit;
          const ver = lat && lat !== cur ? `${cur} -> ${lat}` : cur;
          console.log(`  - ${dep.name.padEnd(28)} [${dep.status}] ${ver} (${dep.source})`);
        }
        if (!opts.outdated && m.mcpDependencies.length > 0) {
          console.log(`  MCPs: ${m.mcpDependencies.map((d) => d.name).join(", ")}`);
        }
      }
      if (apm.warnings.length > 0) {
        console.log("\nWarnings:");
        for (const w of apm.warnings) console.log(`  ! ${w}`);
      }
    },
  );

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

program
  .command("outdated")
  .description("Inspect outdated skills, outdated APM packages, broken hooks, and broken symlinks")
  .option("--refresh", "Force a fresh scan")
  .option("--ack", "Acknowledge all current notifications")
  .option("--json", "Output JSON")
  .action(async (opts: { refresh?: boolean; ack?: boolean; json?: boolean }) => {
    const client = await connectOrStartDaemon();
    const res = await client.getOutdated(Boolean(opts.refresh));
    const notifications = opts.ack
      ? (await client.ackNotifications({ all: true })).notifications
      : res.notifications;

    if (opts.json) {
      console.log(JSON.stringify({ ...res, notifications }, null, 2));
      return;
    }

    console.log(
      `Outdated & Health: ${res.totalOutdated} issue(s) | skills=${res.skills.length} apm=${res.apm.length} brokenHooks=${res.brokenHooks.length} brokenSymlinks=${res.brokenSymlinks.length} | unreadNotifications=${notifications.unreadCount}`,
    );
    if (res.skills.length > 0) {
      console.log("\nOutdated Skills:");
      for (const s of res.skills) {
        const cur =
          s.provenance.updateStatus.currentVersion ??
          s.provenance.updateStatus.currentCommit ??
          "-";
        const lat =
          s.provenance.updateStatus.latestVersion ??
          s.provenance.updateStatus.latestCommit ??
          "latest";
        console.log(`  - ${s.name.padEnd(28)} [${s.provenance.owningManager}] ${cur} -> ${lat}`);
      }
    }
    if (res.apm.length > 0) {
      console.log("\nOutdated APM Dependencies:");
      for (const d of res.apm) {
        const cur = d.currentVersion ?? d.currentCommit ?? "-";
        const lat = d.latestVersion ?? d.latestCommit ?? "latest";
        console.log(`  - ${d.name.padEnd(28)} [${d.scope}] ${cur} -> ${lat} (${d.manifestPath})`);
      }
    }
    if (res.brokenHooks.length > 0) {
      console.log("\nBroken Hooks:");
      for (const h of res.brokenHooks) {
        console.log(
          `  - ${h.id} [${h.harnessId}:${h.profile ?? h.hook?.profile ?? "default"}] missing ${h.hook?.targetPath ?? h.path}`,
        );
      }
    }
    if (res.brokenSymlinks.length > 0) {
      console.log("\nBroken Skill Symlinks:");
      for (const s of res.brokenSymlinks) {
        console.log(`  - ${s.name} (${s.id})`);
      }
    }
  });

program
  .command("notifications")
  .description("List or acknowledge outdated skill, APM, and broken hook notifications")
  .option("--refresh", "Force a fresh scan")
  .option("--ack", "Acknowledge unread notifications")
  .option("--id <notificationId>", "Acknowledge a single notification ID (with --ack)")
  .option("--json", "Output JSON")
  .action(async (opts: { refresh?: boolean; ack?: boolean; id?: string; json?: boolean }) => {
    const client = await connectOrStartDaemon();
    const notif = opts.ack
      ? (await client.ackNotifications(opts.id ? { ids: [opts.id] } : { all: true })).notifications
      : await client.getNotifications(Boolean(opts.refresh));

    if (opts.json) {
      console.log(JSON.stringify(notif, null, 2));
      return;
    }

    console.log(
      `Notifications: ${notif.totalCount} total (${notif.unreadCount} unread) | skills=${notif.outdatedSkillsCount} apm=${notif.outdatedApmCount} hooks=${notif.brokenHooksCount} symlinks=${notif.brokenSymlinksCount}`,
    );
    if (notif.items.length === 0) {
      console.log("No active notifications.");
      return;
    }
    for (const item of notif.items) {
      const flag = item.acknowledged ? "ACK" : "NEW";
      console.log(
        `  [${flag}] [${item.severity.toUpperCase()}] (${item.kind}) ${item.title} — ${item.message} (${item.id})`,
      );
    }
  });

await program.parseAsync(process.argv);
