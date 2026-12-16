import { describe, expect, it, vi } from "vitest";
import { ActionService } from "../../src/modules/actions/application/services/action.service.js";
import { previewCleanupQueue } from "../../src/modules/actions/application/services/cleanup.service.js";
import { buildCleanupCandidates } from "../../src/modules/actions/domain/services/cleanup-planner.service.js";
import { buildNotificationsSnapshot } from "../../src/modules/notifications/domain/services/notification-builder.service.js";
import type {
  ApmSnapshot,
  CommandExecutorPort,
  PrimitivesSnapshot,
  SkillRecord,
} from "../../src/shared/domain/index.js";

function makeExecutor(): CommandExecutorPort {
  return {
    executeCommand: vi.fn(async (cmd) => ({
      command: cmd.command,
      args: cmd.args,
      exitCode: 0,
      stdout: "ok",
      stderr: "",
    })),
    applyPathChange: vi.fn(async () => undefined),
  };
}

const dupUnusedSkill: SkillRecord = {
  id: "acme/dup-skill",
  primitive: "skill",
  name: "dup-skill",
  description: "Duplicate unused",
  provenance: {
    author: "acme",
    owningManager: "npx-skills",
    managedId: "dup-skill",
    updateStatus: { updateAvailable: false },
  },
  tokens: { descriptionTokens: 50, frontmatterTokens: 60, bodyTokens: 140, fullTokens: 200 },
  exposures: [
    {
      harnessId: "claude",
      scope: "global",
      path: "/home/user/.claude/skills/dup-skill",
      skillFilePath: "/home/user/.claude/skills/dup-skill/SKILL.md",
      linkType: "symlink-healthy",
    },
  ],
  projectPaths: ["/proj/a"],
  projectCount: 1,
  hasDrift: false,
  duplicates: {
    reasons: ["multiple-physical-copies"],
    siblingIds: [],
    siblingNames: [],
    physicalCopies: 2,
  },
  hasBrokenLinks: false,
  metadata: { name: "dup-skill", description: "Duplicate unused", rawFrontmatter: {} },
};

const activeSkill: SkillRecord = {
  ...dupUnusedSkill,
  id: "acme/active",
  name: "active",
  tokens: { descriptionTokens: 150, frontmatterTokens: 180, bodyTokens: 620, fullTokens: 800 },
  projectPaths: [],
  projectCount: 0,
  usage: { activationCount: 3, lastUsedAt: "2026-11-18T00:00:00Z", lastHarness: "claude" },
};
delete (activeSkill as { duplicates?: unknown }).duplicates;

describe("CleanupService", () => {
  it("builds candidates across categories and computes expected token savings", () => {
    const candidates = buildCleanupCandidates([dupUnusedSkill, activeSkill]);
    expect(candidates.map((c) => c.category)).toEqual(["duplicates", "unused"]);

    const actionService = new ActionService(makeExecutor());
    const preview = previewCleanupQueue(
      actionService,
      [dupUnusedSkill, activeSkill],
      [
        {
          skillId: "acme/dup-skill",
          category: "duplicates",
          action: "remove",
          targetScope: "project",
        },
      ],
    );

    expect(preview.impact.removeCount).toBe(1);
    expect(preview.impact.byCategorySelected.duplicates).toBe(1);
    expect(preview.impact.tokensSavedDesc).toBe(50);
    expect(preview.impact.tokensSavedDescPct).toBe(25);
    expect(preview.impact.tokensSavedFull).toBe(200);
    expect(preview.impact.tokensSavedFullPct).toBe(20);
    expect(preview.commands).toHaveLength(1);
    expect(preview.commands[0]?.cwd).toBe("/proj/a");
  });

  it("builds OutdatedNotification across skills, APM dependencies, broken hooks, and broken symlinks", () => {
    const outdatedSkill: SkillRecord = {
      ...activeSkill,
      id: "acme/outdated-skill",
      name: "outdated-skill",
      provenance: {
        author: "acme",
        owningManager: "apm",
        updateStatus: {
          currentVersion: "1.0.0",
          latestVersion: "1.2.0",
          updateAvailable: true,
        },
      },
      exposures: [
        {
          harnessId: "claude",
          scope: "global",
          profile: "konfio",
          path: "/Users/jc/.claude-konfio/skills/broken-link",
          skillFilePath: "/Users/jc/.claude-konfio/skills/broken-link/SKILL.md",
          linkType: "symlink-broken",
          symlinkTarget: "/missing/target",
        },
      ],
    };

    const apm: ApmSnapshot = {
      scannedAt: "2026-12-16T00:00:00Z",
      manifests: [
        {
          id: "user:/Users/jc/.apm/apm.yml",
          name: "jc",
          scope: "user",
          rootDir: "/Users/jc/.apm",
          manifestPath: "/Users/jc/.apm/apm.yml",
          hasLockfile: true,
          dependencies: [
            {
              name: "apm-usage",
              source: "microsoft/apm/packages/apm-guide/.apm/skills/apm-usage",
              scope: "user",
              currentCommit: "f0509d75",
              latestVersion: "v0.42.0",
              updateAvailable: true,
              status: "outdated",
              manifestPath: "/Users/jc/.apm/apm.yml",
              deployedPaths: [],
            },
          ],
          mcpDependencies: [],
          outdatedCount: 1,
          totalDependencies: 1,
        },
      ],
      totalManifests: 1,
      totalDependencies: 1,
      outdatedCount: 1,
      warnings: [],
    };

    const primitives: PrimitivesSnapshot = {
      scannedAt: "2026-12-16T00:00:00Z",
      mcpServers: [],
      commands: [],
      prompts: [],
      lsps: [],
      hooks: [
        {
          id: "hook:claude:default:PreToolUse:cbm",
          kind: "hook",
          name: "codebase-memory-mcp",
          harnessId: "claude",
          profile: "default",
          path: "/Users/jc/.claude/settings.json",
          scope: "global",
          owningManager: "manual",
          exposures: [],
          hasDrift: false,
          estimatedTokens: 10,
          hook: {
            event: "PreToolUse",
            command: "/Users/jc/.local/bin/codebase-memory-mcp hook",
            targetPath: "/Users/jc/.local/bin/codebase-memory-mcp",
            targetExists: false,
            broken: true,
            toolGroup: "codebase-memory",
            profile: "default",
          },
        },
      ],
      summary: { totalPrimitives: 1, driftedCount: 0, totalEstimatedTokens: 10 },
    };

    const acked = new Map([["outdated-skill:acme/outdated-skill", "2026-12-16T01:00:00Z"]]);
    const notif = buildNotificationsSnapshot({
      skills: [outdatedSkill],
      apm,
      primitives,
      acknowledgedMap: acked,
      now: "2026-12-16T02:00:00Z",
    });

    expect(notif.totalCount).toBe(4);
    expect(notif.unreadCount).toBe(3);
    expect(notif.outdatedSkillsCount).toBe(1);
    expect(notif.outdatedApmCount).toBe(1);
    expect(notif.brokenHooksCount).toBe(1);
    expect(notif.brokenSymlinksCount).toBe(1);
    expect(notif.items.find((i) => i.kind === "outdated-skill")?.acknowledged).toBe(true);
    expect(notif.items.find((i) => i.kind === "broken-hook")?.path).toBe(
      "/Users/jc/.local/bin/codebase-memory-mcp",
    );
  });
});
