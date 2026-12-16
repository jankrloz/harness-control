import type { Command } from "commander";
import { connectOrStartDaemon } from "../../../shared/daemon-bridge.js";

export function registerApmCommands(program: Command): void {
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
}
