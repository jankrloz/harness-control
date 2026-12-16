import type {
  CommandExecutionRecord,
  PlannedCommand,
  PlannedPathChange,
  SkillRecord,
} from "../../../../shared/domain/index.js";
import {
  buildCleanupCandidates,
  computeCleanupImpact,
  type ActionResult,
  type CleanupExecuteResponse,
  type CleanupPreviewResponse,
  type CleanupQueueItem,
  type DryRunPreview,
} from "../../domain/index.js";
import type { ActionService } from "./action.service.js";

export function previewCleanupQueue(
  actionService: ActionService,
  skills: readonly SkillRecord[],
  queue: readonly CleanupQueueItem[],
): CleanupPreviewResponse {
  const candidates = buildCleanupCandidates(skills);
  const impact = computeCleanupImpact(skills, candidates.length, queue);

  const commands: PlannedCommand[] = [];
  const pathChanges: PlannedPathChange[] = [];
  const warnings: string[] = [];
  const seenCmds = new Set<string>();
  const seenSkillActions = new Set<string>();

  const appendPreview = (p: DryRunPreview) => {
    for (const c of p.commands) {
      const key = `${c.command}:${c.args.join(" ")}:${c.cwd ?? ""}`;
      if (!seenCmds.has(key)) {
        seenCmds.add(key);
        commands.push(c);
      }
    }
    pathChanges.push(...p.pathChanges);
    for (const w of p.warnings) {
      if (!warnings.includes(w)) warnings.push(w);
    }
  };

  for (const item of queue) {
    if (item.action === "skip") continue;
    const dedupeKey = `${item.action}:${item.skillId}:${item.targetScope ?? "all"}`;
    if (seenSkillActions.has(dedupeKey)) continue;
    seenSkillActions.add(dedupeKey);

    if (item.action === "remove") {
      appendPreview(
        actionService.previewRemove(skills, {
          skillId: item.skillId,
          ...(item.targetScope ? { targetScope: item.targetScope } : {}),
          ...(item.projectPaths ? { projectPaths: item.projectPaths } : {}),
        }),
      );
    } else if (item.action === "migrate-to-apm") {
      appendPreview(
        actionService.previewMigrateToApm(skills, {
          skillIds: [item.skillId],
          cleanupLegacyLockfiles: true,
        }),
      );
    } else if (item.action === "upgrade") {
      appendPreview(
        actionService.previewUpgrade(skills, {
          scope: "skill",
          skillId: item.skillId,
        }),
      );
    }
  }

  return {
    summary: `Cleanup queue: ${impact.removeCount} remove, ${impact.migrateCount} migrate, ${impact.upgradeCount} upgrade (-${impact.tokensSavedDesc} desc tokens / -${impact.tokensSavedDescPct}%)`,
    impact,
    commands,
    pathChanges,
    warnings,
  };
}

export async function executeCleanupQueue(
  actionService: ActionService,
  skills: readonly SkillRecord[],
  queue: readonly CleanupQueueItem[],
): Promise<CleanupExecuteResponse> {
  const preview = previewCleanupQueue(actionService, skills, queue);
  const executedCommands: CommandExecutionRecord[] = [];
  const errors: string[] = [];
  const seenSkillActions = new Set<string>();

  const recordResult = (res: ActionResult) => {
    executedCommands.push(...res.executedCommands);
    if (!res.success) errors.push(...res.errors);
  };

  for (const item of queue) {
    if (item.action === "skip") continue;
    const dedupeKey = `${item.action}:${item.skillId}:${item.targetScope ?? "all"}`;
    if (seenSkillActions.has(dedupeKey)) continue;
    seenSkillActions.add(dedupeKey);

    if (item.action === "remove") {
      recordResult(
        await actionService.executeRemove(skills, {
          skillId: item.skillId,
          ...(item.targetScope ? { targetScope: item.targetScope } : {}),
          ...(item.projectPaths ? { projectPaths: item.projectPaths } : {}),
        }),
      );
    } else if (item.action === "migrate-to-apm") {
      recordResult(
        await actionService.executeMigrateToApm(skills, {
          skillIds: [item.skillId],
          cleanupLegacyLockfiles: true,
        }),
      );
    } else if (item.action === "upgrade") {
      recordResult(
        await actionService.executeUpgrade(skills, {
          scope: "skill",
          skillId: item.skillId,
        }),
      );
    }
  }

  return {
    success: errors.length === 0,
    preview,
    executedCommands,
    errors,
  };
}
