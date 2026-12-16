import os from "node:os";
import path from "node:path";
import type { DryRunPreview, HookCleanupTarget, PrimitiveEntry } from "@harness-control/core";

export function printPreview(preview: DryRunPreview): void {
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

export async function confirmAndExecuteAction(
  yes: boolean | undefined,
  execute: () => Promise<{ success: boolean; errors: readonly string[] }>,
  successMessage: string,
): Promise<void> {
  if (!yes) {
    console.log("\nDry-run only. Re-run with --yes to execute.");
    return;
  }
  const result = await execute();
  console.log(result.success ? successMessage : `Errors: ${result.errors.join("; ")}`);
  process.exitCode = result.success ? 0 : 1;
}

export function expandUserPath(inputPath: string): string {
  if (inputPath === "~") return os.homedir();
  if (inputPath.startsWith("~/")) return path.join(os.homedir(), inputPath.slice(2));
  return path.resolve(inputPath);
}

export function toHookCleanupTarget(hook: PrimitiveEntry): HookCleanupTarget {
  const profile = hook.hook?.profile ?? hook.profile;
  const profilePath = hook.hook?.profilePath;
  const event = hook.hook?.event;
  const matcher = hook.hook?.matcher;
  const command = hook.hook?.command ?? hook.detail;
  return {
    hookId: hook.id,
    name: hook.name,
    harnessId: hook.harnessId,
    path: hook.hook?.configPath ?? hook.path,
    owningManager: hook.owningManager,
    scope: hook.scope,
    ...(profile ? { profile } : {}),
    ...(profilePath ? { profilePath } : {}),
    ...(event ? { event } : {}),
    ...(matcher ? { matcher } : {}),
    ...(command ? { command } : {}),
  };
}
