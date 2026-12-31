import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionService } from "../../src/modules/actions/application/services/action.service.js";
import type { CommandExecutorPort, SkillRecord } from "../../src/shared/domain/index.js";
import { ShellExecutor } from "../../src/shared/infrastructure/adapters/shell-executor.adapter.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hc-action-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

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

const apmSkill: SkillRecord = {
  id: "acme/apm-skill",
  primitive: "skill",
  name: "apm-skill",
  description: "APM managed",
  provenance: {
    author: "acme",
    owningManager: "apm",
    managedId: "acme/apm-skill",
    updateStatus: { updateAvailable: true },
  },
  tokens: { descriptionTokens: 10, frontmatterTokens: 15, bodyTokens: 85, fullTokens: 100 },
  exposures: [
    {
      harnessId: "claude",
      scope: "global",
      path: "/home/user/.claude/skills/apm-skill",
      skillFilePath: "/home/user/.claude/skills/apm-skill/SKILL.md",
      linkType: "symlink-healthy",
    },
  ],
  projectPaths: [],
  projectCount: 0,
  hasDrift: false,
  hasBrokenLinks: false,
  metadata: { name: "apm-skill", description: "APM managed", rawFrontmatter: {} },
};

const manualSkill: SkillRecord = {
  ...apmSkill,
  id: "manual-skill",
  name: "manual-skill",
  provenance: {
    author: "local",
    owningManager: "manual",
    updateStatus: { updateAvailable: false },
  },
};

describe("ActionService", () => {
  it("delegates remove to owning manager CLI in preview and execution", async () => {
    const executor = makeExecutor();
    const service = new ActionService(executor);

    const preview = service.previewRemove([apmSkill], { skillId: "acme/apm-skill" });
    expect(preview.commands).toHaveLength(1);
    expect(preview.commands[0]?.command).toBe("apm");
    expect(preview.commands[0]?.args).toEqual(["uninstall", "acme/apm-skill", "-g"]);

    const result = await service.executeRemove([apmSkill], { skillId: "acme/apm-skill" });
    expect(result.success).toBe(true);
    expect(executor.executeCommand).toHaveBeenCalledTimes(1);
  });

  it("blocks unmanaged remove because direct file deletion (rm) is disabled", async () => {
    const executor = makeExecutor();
    const service = new ActionService(executor);

    const blocked = await service.executeRemove([manualSkill], { skillId: "manual-skill" });
    expect(blocked.success).toBe(false);
    expect(blocked.preview.pathChanges).toHaveLength(0);
    expect(executor.applyPathChange).not.toHaveBeenCalled();

    const evenWithFlag = await service.executeRemove([manualSkill], {
      skillId: "manual-skill",
      confirmUnmanaged: true,
    });
    expect(evenWithFlag.success).toBe(false);
    expect(executor.applyPathChange).not.toHaveBeenCalled();
  });

  it("skips git-clone upgrade instead of running direct git pull", () => {
    const executor = makeExecutor();
    const service = new ActionService(executor);
    const gitSkill: SkillRecord = {
      ...manualSkill,
      id: "git-skill",
      name: "git-skill",
      provenance: {
        author: "acme",
        owningManager: "git-clone",
        updateStatus: { updateAvailable: true },
      },
    };

    const preview = service.previewUpgrade([gitSkill], { scope: "skill", skillId: "git-skill" });
    expect(preview.commands).toHaveLength(0);
    expect(preview.warnings[0]).toContain("direct git pull is disabled");
  });

  it("builds migrate-to-apm preview with global + project install and legacy removal", () => {
    const executor = makeExecutor();
    const service = new ActionService(executor);

    const npxSkill: SkillRecord = {
      ...apmSkill,
      id: "acme/npx-one",
      name: "npx-one",
      exposures: [
        ...apmSkill.exposures,
        {
          harnessId: "claude",
          scope: "project",
          path: "/proj/a/.claude/skills/npx-one",
          skillFilePath: "/proj/a/.claude/skills/npx-one/SKILL.md",
          linkType: "symlink-healthy",
        },
      ],
      projectPaths: ["/proj/a"],
      projectCount: 1,
      provenance: {
        author: "acme",
        sourceRepo: "https://github.com/acme/npx-one",
        owningManager: "npx-skills",
        managedId: "npx-one",
        updateStatus: { updateAvailable: false },
      },
    };

    const preview = service.previewMigrateToApm([npxSkill], {
      skillIds: ["acme/npx-one"],
      cleanupLegacyLockfiles: true,
    });

    expect(
      preview.commands.map((c) => `${c.command} ${c.args.join(" ")}${c.cwd ? ` @${c.cwd}` : ""}`),
    ).toEqual([
      "apm install https://github.com/acme/npx-one -g",
      "apm install https://github.com/acme/npx-one @/proj/a",
      "npx skills remove npx-one -g -y",
      "npx skills remove npx-one -y @/proj/a",
    ]);
  });

  it("previews primitive actions (migrate MCP to APM and remove)", () => {
    const executor = makeExecutor();
    const service = new ActionService(executor);

    const migratePreview = service.previewPrimitiveAction({
      action: "migrate-to-apm",
      kind: "mcp",
      name: "context7",
      harnessId: "claude",
      owningManager: "manual",
      scope: "global",
    });

    expect(migratePreview.commands.map((c) => `${c.command} ${c.args.join(" ")}`)).toEqual([
      "apm mcp install context7 -g",
      "claude mcp remove context7",
    ]);

    const removeManual = service.previewPrimitiveAction({
      action: "remove",
      kind: "hook",
      name: "PreToolUse",
      harnessId: "claude",
      owningManager: "manual",
      path: "/Users/me/.claude/settings.json",
    });
    expect(removeManual.commands).toHaveLength(0);
    expect(removeManual.warnings[0]).toContain("Direct file deletion (rm) is disabled");
  });

  it("removes all skills by source via manager commands", () => {
    const executor = makeExecutor();
    const service = new ActionService(executor);
    const npxSkill: SkillRecord = {
      ...apmSkill,
      id: "acme/npx-two",
      name: "npx-two",
      provenance: {
        author: "acme",
        owningManager: "npx-skills",
        managedId: "npx-two",
        updateStatus: { updateAvailable: false },
      },
    };

    const preview = service.previewRemove([apmSkill, npxSkill, manualSkill], {
      scope: "author",
      author: "acme",
    });

    expect(preview.targetSkillIds).toEqual(["acme/apm-skill", "acme/npx-two"]);
    expect(preview.commands.map((c) => `${c.command} ${c.args.join(" ")}`)).toEqual([
      "apm uninstall acme/apm-skill -g",
      "npx skills remove npx-two -g -y",
    ]);
  });

  it("supports targetScope (global, project, selected-projects, all) when removing", () => {
    const executor = makeExecutor();
    const service = new ActionService(executor);
    const hybridSkill: SkillRecord = {
      ...apmSkill,
      id: "acme/hybrid",
      name: "hybrid",
      provenance: {
        author: "acme",
        owningManager: "npx-skills",
        managedId: "hybrid",
        updateStatus: { updateAvailable: false },
      },
      projectPaths: ["/proj/a", "/proj/b"],
      projectCount: 2,
    };

    const globalOnly = service.previewRemove([hybridSkill], {
      skillId: "acme/hybrid",
      targetScope: "global",
    });
    expect(
      globalOnly.commands.map((c) => `${c.command} ${c.args.join(" ")}@${c.cwd ?? "global"}`),
    ).toEqual(["npx skills remove hybrid -g -y@global"]);

    const selectedProj = service.previewRemove([hybridSkill], {
      skillId: "acme/hybrid",
      targetScope: "selected-projects",
      projectPaths: ["/proj/b"],
    });
    expect(
      selectedProj.commands.map((c) => `${c.command} ${c.args.join(" ")}@${c.cwd ?? "global"}`),
    ).toEqual(["npx skills remove hybrid -y@/proj/b"]);

    const both = service.previewRemove([hybridSkill], {
      skillId: "acme/hybrid",
      targetScope: "all",
    });
    expect(both.commands).toHaveLength(3);
  });

  it("propagates CLAUDE_CONFIG_DIR and CODEX_HOME profile env vars on remove and upgrade", () => {
    const executor = makeExecutor();
    const service = new ActionService(executor);

    const multiProfilePlugin: SkillRecord = {
      ...apmSkill,
      id: "acme/plugin-skill",
      name: "plugin-skill",
      provenance: {
        author: "acme",
        owningManager: "claude-plugin",
        managedId: "plugin-skill@mkt",
        updateStatus: { updateAvailable: true },
      },
      exposures: [
        {
          harnessId: "claude",
          scope: "global",
          profile: "default",
          profilePath: "/home/user/.claude",
          path: "/home/user/.claude/skills/plugin-skill",
          skillFilePath: "/home/user/.claude/skills/plugin-skill/SKILL.md",
          linkType: "physical-copy",
        },
        {
          harnessId: "claude",
          scope: "global",
          profile: "konfio",
          profilePath: "/home/user/.claude-konfio",
          path: "/home/user/.claude-konfio/skills/plugin-skill",
          skillFilePath: "/home/user/.claude-konfio/skills/plugin-skill/SKILL.md",
          linkType: "physical-copy",
        },
      ],
    };

    const removeKonfio = service.previewRemove([multiProfilePlugin], {
      skillId: "acme/plugin-skill",
      exposurePath: "/home/user/.claude-konfio/skills/plugin-skill",
    });
    expect(removeKonfio.commands).toHaveLength(1);
    expect(removeKonfio.commands[0]?.env).toEqual({
      CLAUDE_CONFIG_DIR: "/home/user/.claude-konfio",
    });

    const codexSkill: SkillRecord = {
      ...apmSkill,
      id: "acme/codex-skill",
      name: "codex-skill",
      exposures: [
        {
          harnessId: "codex",
          scope: "global",
          profile: "work",
          profilePath: "/home/user/.codex-work",
          path: "/home/user/.codex-work/skills/codex-skill",
          skillFilePath: "/home/user/.codex-work/skills/codex-skill/SKILL.md",
          linkType: "physical-copy",
        },
      ],
    };
    const upgradeCodex = service.previewUpgrade([codexSkill], {
      scope: "skill",
      skillId: "acme/codex-skill",
      profile: "work",
    });
    expect(upgradeCodex.commands[0]?.env).toEqual({
      CODEX_HOME: "/home/user/.codex-work",
    });
  });

  it("previews and executes hook cleanup via manager CLI or backup-first JSON edit", async () => {
    const executor = makeExecutor();
    const service = new ActionService(executor);

    const mgrPreview = service.previewHookCleanup({
      targets: [
        {
          hookId: "hook:claude:konfio:PreToolUse",
          name: "kanon-guard",
          harnessId: "claude",
          profile: "konfio",
          profilePath: "/Users/jc/.claude-konfio",
          path: "/Users/jc/.claude-konfio/plugins/kanon/hooks.json",
          owningManager: "claude-plugin",
          managedId: "kanon@konfio",
          scope: "global",
        },
        {
          hookId: "hook:claude:default:Stop",
          name: "dead-manual",
          harnessId: "claude",
          profile: "default",
          path: "/Users/jc/.claude/settings.json",
          owningManager: "manual",
          event: "Stop",
          matcher: "*",
          command: "/missing/bin/dead-hook",
          scope: "global",
        },
      ],
      mode: "remove",
    });

    expect(mgrPreview.requiresConfirmation).toBe(true);
    expect(mgrPreview.commands).toHaveLength(1);
    expect(mgrPreview.commands[0]).toMatchObject({
      command: "claude",
      args: ["plugin", "uninstall", "kanon@konfio"],
      env: { CLAUDE_CONFIG_DIR: "/Users/jc/.claude-konfio" },
    });
    expect(mgrPreview.pathChanges.map((c) => c.operation)).toEqual([
      "backup-file",
      "edit-json-hook",
    ]);

    const blocked = await service.executeHookCleanup({
      targets: [
        {
          hookId: "hook:claude:default:Stop",
          name: "dead-manual",
          harnessId: "claude",
          path: "/Users/jc/.claude/settings.json",
          owningManager: "manual",
          event: "Stop",
          command: "/missing/bin/dead-hook",
        },
      ],
    });
    expect(blocked.success).toBe(false);
    expect(blocked.errors[0]).toContain("confirmManual: true");
    expect(executor.applyPathChange).not.toHaveBeenCalled();

    // Real filesystem backup-first JSON edit verification with ShellExecutor
    const dir = await makeTempDir();
    const settingsPath = path.join(dir, "settings.json");
    await fs.writeFile(
      settingsPath,
      JSON.stringify(
        {
          env: { KEEP_ME: "1" },
          hooks: {
            PreToolUse: [
              {
                matcher: "Bash",
                hooks: [
                  { type: "command", command: "/usr/local/bin/orca hook" },
                  { type: "command", command: "/missing/bin/dead-hook" },
                ],
              },
            ],
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    const realService = new ActionService(new ShellExecutor());
    const disableRes = await realService.executeHookCleanup({
      targets: [
        {
          hookId: "hook:claude:default:PreToolUse:dead",
          name: "dead-hook",
          harnessId: "claude",
          path: settingsPath,
          owningManager: "manual",
          event: "PreToolUse",
          matcher: "Bash",
          command: "/missing/bin/dead-hook",
        },
      ],
      mode: "disable",
      confirmManual: true,
    });

    expect(disableRes.success).toBe(true);
    const backupContent = await fs.readFile(`${settingsPath}.bak`, "utf8");
    expect(backupContent).toContain("/missing/bin/dead-hook");

    const updatedJson = JSON.parse(await fs.readFile(settingsPath, "utf8")) as {
      env: Record<string, string>;
      hooks: { PreToolUse: Array<{ hooks: Array<{ command: string }> }> };
      _disabledHooks: { PreToolUse: Array<{ command: string }> };
    };
    expect(updatedJson.env).toEqual({ KEEP_ME: "1" });
    expect(updatedJson.hooks.PreToolUse[0]?.hooks).toEqual([
      { type: "command", command: "/usr/local/bin/orca hook" },
    ]);
    expect(updatedJson._disabledHooks.PreToolUse[0]?.command).toBe("/missing/bin/dead-hook");
  });

  it("passes -y (and -g/cwd) on APM upgrades for skills and primitives", () => {
    const executor = makeExecutor();
    const service = new ActionService(executor);

    const hybridApmSkill: SkillRecord = {
      ...apmSkill,
      exposures: [
        ...apmSkill.exposures,
        {
          harnessId: "claude",
          scope: "project",
          path: "/proj/a/.claude/skills/apm-skill",
          skillFilePath: "/proj/a/.claude/skills/apm-skill/SKILL.md",
          linkType: "symlink-healthy",
        },
      ],
      projectPaths: ["/proj/a", "/proj/a"],
      projectCount: 1,
    };

    const singleUpgrade = service.previewUpgrade([hybridApmSkill], {
      scope: "skill",
      skillId: "acme/apm-skill",
    });
    expect(
      singleUpgrade.commands.map(
        (c) => `${c.command} ${c.args.join(" ")}${c.cwd ? ` @${c.cwd}` : ""}`,
      ),
    ).toEqual(["apm update acme/apm-skill -g -y", "apm update acme/apm-skill -y @/proj/a"]);

    const allUpgrade = service.previewUpgrade([hybridApmSkill], {
      scope: "all",
    });
    expect(
      allUpgrade.commands.map(
        (c) => `${c.command} ${c.args.join(" ")}${c.cwd ? ` @${c.cwd}` : ""}`,
      ),
    ).toEqual(["apm update -g -y", "apm update -y @/proj/a"]);

    const globalPrimitiveUpgrade = service.previewPrimitiveAction({
      action: "upgrade",
      kind: "mcp",
      name: "context7",
      harnessId: "claude",
      owningManager: "apm",
      scope: "global",
    });
    expect(globalPrimitiveUpgrade.commands.map((c) => `${c.command} ${c.args.join(" ")}`)).toEqual([
      "apm update -g -y",
    ]);

    const projectPrimitiveUpgrade = service.previewPrimitiveAction({
      action: "upgrade",
      kind: "mcp",
      name: "context7",
      harnessId: "claude",
      owningManager: "apm",
      scope: "project",
    });
    expect(projectPrimitiveUpgrade.commands.map((c) => `${c.command} ${c.args.join(" ")}`)).toEqual(
      ["apm update -y"],
    );
  });

  it("removes JSON hook matching command + args and fails when no hook matches", async () => {
    const dir = await makeTempDir();
    const settingsPath = path.join(dir, "settings.json");
    const initial = {
      hooks: {
        PreToolUse: [
          {
            matcher: "Grep|Glob|Bash",
            hooks: [
              {
                type: "command",
                command: "/missing/bin/codebase-memory-mcp",
                args: ["hook-augment"],
                timeout: 5,
              },
            ],
          },
          {
            matcher: "Bash",
            hooks: [{ type: "command", command: "bash keep-me.sh" }],
          },
        ],
      },
    };
    await fs.writeFile(settingsPath, `${JSON.stringify(initial, null, 2)}\n`, "utf8");

    const realService = new ActionService(new ShellExecutor());
    const removeRes = await realService.executeHookCleanup({
      targets: [
        {
          hookId: "claude:hook:PreToolUse:codebase-memory:test",
          name: "codebase-memory",
          harnessId: "claude",
          path: settingsPath,
          owningManager: "manual",
          event: "PreToolUse",
          matcher: "Grep|Glob|Bash",
          command: "/missing/bin/codebase-memory-mcp hook-augment",
        },
      ],
      mode: "remove",
      confirmManual: true,
    });

    expect(removeRes.success).toBe(true);
    const updatedJson = JSON.parse(await fs.readFile(settingsPath, "utf8")) as {
      hooks: { PreToolUse: Array<{ matcher: string; hooks: Array<{ command: string }> }> };
    };
    expect(updatedJson.hooks.PreToolUse).toEqual([
      {
        matcher: "Bash",
        hooks: [{ type: "command", command: "bash keep-me.sh" }],
      },
    ]);

    const missingRes = await realService.executeHookCleanup({
      targets: [
        {
          hookId: "claude:hook:PreToolUse:missing:test",
          name: "missing",
          harnessId: "claude",
          path: settingsPath,
          owningManager: "manual",
          event: "PreToolUse",
          command: "/does/not/exist hook-augment",
        },
      ],
      mode: "remove",
      confirmManual: true,
    });

    expect(missingRes.success).toBe(false);
    expect(missingRes.errors[0]).toContain("No matching hook entry found");
  });
});
