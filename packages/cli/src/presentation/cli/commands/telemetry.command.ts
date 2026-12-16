import type { Command } from "commander";
import { connectOrStartDaemon } from "../../../shared/daemon-bridge.js";

export function registerTelemetryCommands(program: Command): void {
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
}
