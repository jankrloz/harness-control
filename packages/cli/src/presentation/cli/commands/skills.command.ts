import type { Command } from "commander";
import { connectOrStartDaemon } from "../../../shared/daemon-bridge.js";
import { confirmAndExecuteAction, printPreview } from "../../../shared/output.helper.js";

export function registerSkillsCommands(program: Command): void {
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
      await confirmAndExecuteAction(opts.yes, () => client.executeRemove(req), "Removed.");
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
        await confirmAndExecuteAction(opts.yes, () => client.executeUpgrade(req), "Upgraded.");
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
      await confirmAndExecuteAction(opts.yes, () => client.executeMigrateToApm(req), "Migrated.");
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
      await confirmAndExecuteAction(opts.yes, () => client.executeRepairLink(req), "Repaired.");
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

      await confirmAndExecuteAction(
        opts.yes,
        () => client.executeCleanup(queue),
        "Cleanup executed.",
      );
    });
}
