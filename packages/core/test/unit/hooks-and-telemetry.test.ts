import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { UsageLogInspector } from "../../src/modules/inventory/infrastructure/adapters/usage-log-inspector.adapter.js";
import type { ScannedHookDetails } from "../../src/modules/primitives/domain/index.js";
import { scanPrimitives } from "../../src/modules/primitives/infrastructure/adapters/primitives-scanner.adapter.js";
import {
  getSessionDetail,
  scanSessions,
} from "../../src/modules/telemetry/infrastructure/adapters/session-scanner.adapter.js";
import { scanUsageMetrics } from "../../src/modules/telemetry/infrastructure/adapters/usage-metrics-scanner.adapter.js";
import type { PrimitiveEntry } from "../../src/shared/domain/index.js";

type HookRow = PrimitiveEntry & {
  readonly profile?: string;
  readonly hook?: ScannedHookDetails;
};

const tempDirs: string[] = [];

async function makeTempDir(prefix = "hc-hooks-test-"): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function writeFileEnsured(filePath: string, content: string, mode?: number): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, "utf8");
  if (mode !== undefined) {
    await fs.chmod(filePath, mode);
  }
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe("Cross-harness hook audit and primitives", () => {
  it("parses individual hooks across profiles, harnesses, plugins, and workspace project roots with targetExists and toolGroup", async () => {
    const home = await makeTempDir("hc-home-");
    const workspace = await makeTempDir("hc-ws-");
    const repo = path.join(workspace, "my-app");

    // Existing hook binaries/scripts
    const existingVibe = path.join(home, ".vibe-island", "bin", "vibe-island-bridge");
    const existingOrcaClaude = path.join(home, ".orca", "agent-hooks", "claude-hook.sh");
    const existingGitGuard = path.join(
      home,
      ".claude-konfio",
      "hooks",
      "engineering",
      "hooks",
      "git-guard",
    );
    const existingPluginScript = path.join(
      home,
      ".claude",
      "plugins",
      "cache",
      "impeccable",
      "impeccable",
      "1.0.0",
      "skills",
      "impeccable",
      "scripts",
      "impeccable",
    );
    const existingProjectScript = path.join(
      repo,
      ".cursor",
      "skills",
      "impeccable",
      "scripts",
      "impeccable",
    );
    const missingBinary = path.join(home, ".local", "bin", "codebase-memory-mcp");

    await writeFileEnsured(existingVibe, "#!/bin/sh\nexit 0\n", 0o755);
    await writeFileEnsured(existingOrcaClaude, "#!/bin/sh\nexit 0\n", 0o755);
    await writeFileEnsured(existingGitGuard, "#!/bin/sh\nexit 0\n", 0o755);
    await writeFileEnsured(existingPluginScript, "#!/bin/sh\nexit 0\n", 0o755);
    await writeFileEnsured(existingProjectScript, "#!/bin/sh\nexit 0\n", 0o755);

    // Claude default settings.json (orca + vibe-island)
    await writeFileEnsured(
      path.join(home, ".claude", "settings.json"),
      JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: "*",
              hooks: [
                {
                  type: "command",
                  command: `/bin/sh -c '[ -x "$HOME/.vibe-island/bin/vibe-island-bridge" ] && "$HOME/.vibe-island/bin/vibe-island-bridge" --source claude; exit 0'`,
                },
                {
                  type: "command",
                  command: `if [ -n "\${ORCA_PANE_KEY-}" ] && [ -f "\${HOME-}/.orca/agent-hooks/claude-hook.sh" ]; then /bin/sh "\${HOME-}/.orca/agent-hooks/claude-hook.sh"; fi`,
                },
              ],
            },
          ],
        },
      }),
    );

    // Claude konfio profile settings.json (missing binary + apm git-guard) & apm-hooks.json
    await writeFileEnsured(
      path.join(home, ".claude-konfio", "settings.json"),
      JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: "Grep|Glob|Bash",
              hooks: [
                {
                  type: "command",
                  command: missingBinary,
                  args: ["hook-augment"],
                },
              ],
            },
            {
              matcher: "Bash",
              hooks: [
                {
                  type: "command",
                  command: `bash "$HOME/.claude-konfio/hooks/engineering/hooks/git-guard"`,
                },
              ],
            },
          ],
        },
      }),
    );
    await writeFileEnsured(
      path.join(home, ".claude-konfio", "apm-hooks.json"),
      JSON.stringify({
        PostToolUse: [
          {
            matcher: "Edit|Write",
            hooks: [
              {
                type: "command",
                command: `bash "$HOME/.claude-konfio/hooks/kanon/hooks/no-console"`,
              },
            ],
            _apm_source: "konfio/organization/shared/ai/kanon/plugins/engineering",
          },
        ],
      }),
    );

    // Claude plugin hooks.json
    await writeFileEnsured(
      path.join(
        home,
        ".claude",
        "plugins",
        "cache",
        "impeccable",
        "impeccable",
        "1.0.0",
        "hooks",
        "hooks.json",
      ),
      JSON.stringify({
        SessionStart: [
          {
            hooks: [
              {
                type: "command",
                command: `[ ! -f "\${CLAUDE_PLUGIN_ROOT}/skills/impeccable/scripts/impeccable" ] || sh "\${CLAUDE_PLUGIN_ROOT}/skills/impeccable/scripts/impeccable" hook`,
              },
            ],
          },
        ],
      }),
    );

    // Codex hooks.json + apm-hooks.json
    await writeFileEnsured(
      path.join(home, ".codex", "hooks.json"),
      JSON.stringify({
        Interrupt: [
          {
            hooks: [
              {
                type: "command",
                command: `[ -n "$SUPERSET_HOME_DIR" ] && [ -x "$SUPERSET_HOME_DIR/hooks/notify.sh" ] && "$SUPERSET_HOME_DIR/hooks/notify.sh" || true`,
              },
            ],
          },
        ],
      }),
    );
    await writeFileEnsured(
      path.join(home, ".codex", "apm-hooks.json"),
      JSON.stringify({
        PreCompact: [
          {
            hooks: [
              {
                type: "command",
                command: `bash "${home}/.codex/hooks/core/hooks/pre-compact"`,
              },
            ],
            _apm_source: "konfio/core",
          },
        ],
      }),
    );

    // Cursor hooks.json (keepresso + open-island)
    await writeFileEnsured(
      path.join(home, ".cursor", "hooks.json"),
      JSON.stringify({
        version: 1,
        hooks: {
          afterAgentResponse: [
            {
              command: `printf '{}'; c='/Applications/Keepresso.app/Contents/Helpers/keepresso'; "$c" cursor-hook afterAgentResponse # __keepresso_cursor_hook`,
            },
            {
              command: `'/Users/jc/Library/Application Support/OpenIsland/bin/OpenIslandHooks' --source cursor`,
            },
          ],
        },
      }),
    );

    // Gemini settings.json (tokenade)
    await writeFileEnsured(
      path.join(home, ".gemini", "settings.json"),
      JSON.stringify({
        hooks: {
          BeforeTool: [
            {
              matcher: "*",
              hooks: [
                {
                  type: "command",
                  command: `${home}/.local/bin/tokenade hook before-tool`,
                },
              ],
            },
          ],
        },
      }),
    );

    // Kiro hooks/*.json (array format)
    await writeFileEnsured(
      path.join(home, ".kiro", "hooks", "engineering-hooks-pretooluse-1.json"),
      JSON.stringify([
        {
          name: "engineering PreToolUse 1",
          trigger: "PreToolUse",
          matcher: "Bash",
          action: {
            type: "command",
            command: `bash "$HOME/.kiro/hooks/engineering/hooks/git-guard"`,
          },
        },
      ]),
    );

    // Project-level hooks under workspaceRoots
    await writeFileEnsured(
      path.join(repo, ".claude", "settings.local.json"),
      JSON.stringify({
        enabledMcpjsonServers: ["aws-mcp", "gitlab"],
        hooks: {
          Stop: [
            {
              hooks: [{ type: "command", command: existingVibe }],
            },
          ],
          PreToolUse: [
            {
              matcher: "Bash",
              hooks: [
                {
                  type: "command",
                  command: `if echo "$cmd" | grep -qE 'rm -rf apps/|DROP TABLE'; then exit 2; fi`,
                },
              ],
            },
          ],
        },
      }),
    );
    await writeFileEnsured(
      path.join(repo, ".cursor", "hooks.json"),
      JSON.stringify({
        version: 1,
        hooks: {
          preToolUse: [
            {
              command: `[ ! -f ".cursor/skills/impeccable/scripts/impeccable" ] || ".cursor/skills/impeccable/scripts/impeccable" hook-before-edit`,
            },
          ],
        },
      }),
    );

    const snap = await scanPrimitives({ homeOverride: home, workspaceRoots: [workspace] });
    const hooks = snap.hooks as readonly HookRow[];

    expect(hooks.length).toBe(15);
    expect(hooks.some((h) => h.hook?.command === "aws-mcp" || h.hook?.command === "gitlab")).toBe(
      false,
    );
    const inlineGuard = hooks.find(
      (h) => h.harnessId === "claude" && h.scope === "project" && h.hook?.event === "PreToolUse",
    );
    expect(inlineGuard?.hook?.broken).toBe(false);
    expect(inlineGuard?.hook?.targetPath).toBeUndefined();

    const vibeHook = hooks.find(
      (h) =>
        h.harnessId === "claude" && h.scope === "global" && h.hook?.toolGroup === "vibe-island",
    );
    expect(vibeHook?.hook?.targetPath).toBe(existingVibe);
    expect(vibeHook?.hook?.targetExists).toBe(true);
    expect(vibeHook?.hook?.broken).toBe(false);
    expect(vibeHook?.profile).toBe("default");
    expect(vibeHook?.owningManager).toBe("manual");

    const orcaHook = hooks.find((h) => h.harnessId === "claude" && h.hook?.toolGroup === "orca");
    expect(orcaHook?.hook?.targetPath).toBe(existingOrcaClaude);
    expect(orcaHook?.hook?.targetExists).toBe(true);

    const missingHook = hooks.find((h) => h.hook?.toolGroup === "codebase-memory");
    expect(missingHook?.profile).toBe("konfio");
    expect(missingHook?.hook?.targetPath).toBe(missingBinary);
    expect(missingHook?.hook?.targetExists).toBe(false);
    expect(missingHook?.hook?.broken).toBe(true);
    expect(missingHook?.hook?.command).toBe(`${missingBinary} hook-augment`);

    const konfioGitGuard = hooks.find(
      (h) => h.profile === "konfio" && h.hook?.toolGroup === "engineering",
    );
    expect(konfioGitGuard?.owningManager).toBe("apm");
    expect(konfioGitGuard?.hook?.targetExists).toBe(true);

    const apmKanonHook = hooks.find((h) => h.profile === "konfio" && h.hook?.toolGroup === "kanon");
    expect(apmKanonHook?.owningManager).toBe("apm");
    expect(apmKanonHook?.hook?.event).toBe("PostToolUse");

    const pluginHook = hooks.find((h) => h.owningManager === "claude-plugin");
    expect(pluginHook?.hook?.targetPath).toBe(existingPluginScript);
    expect(pluginHook?.hook?.targetExists).toBe(true);
    expect(pluginHook?.hook?.toolGroup).toBe("impeccable");

    const codexSuperset = hooks.find(
      (h) => h.harnessId === "codex" && h.hook?.toolGroup === "superset",
    );
    expect(codexSuperset?.hook?.event).toBe("Interrupt");

    const codexApm = hooks.find((h) => h.harnessId === "codex" && h.owningManager === "apm");
    expect(codexApm?.hook?.toolGroup).toBe("core");

    const cursorKeepresso = hooks.find(
      (h) => h.harnessId === "cursor" && h.hook?.toolGroup === "keepresso",
    );
    expect(cursorKeepresso?.hook?.event).toBe("afterAgentResponse");

    const geminiTokenade = hooks.find(
      (h) => h.harnessId === "gemini" && h.hook?.toolGroup === "tokenade",
    );
    expect(geminiTokenade?.hook?.targetExists).toBe(false);

    const kiroHook = hooks.find((h) => h.harnessId === "kiro");
    expect(kiroHook?.hook?.event).toBe("PreToolUse");
    expect(kiroHook?.hook?.matcher).toBe("Bash");
    expect(kiroHook?.owningManager).toBe("apm");

    const projectCursor = hooks.find((h) => h.harnessId === "cursor" && h.scope === "project");
    expect(projectCursor?.hook?.targetPath).toBe(existingProjectScript);
    expect(projectCursor?.hook?.targetExists).toBe(true);

    const projectClaude = hooks.find(
      (h) => h.harnessId === "claude" && h.scope === "project" && h.hook?.event === "Stop",
    );
    expect(projectClaude?.hook?.event).toBe("Stop");
    expect(projectClaude?.hook?.targetExists).toBe(true);
  });

  it("scans kiro/pi prompts and does not mark identical .md/.toml commands as drifted or flatten exposures", async () => {
    const home = await makeTempDir("hc-prompts-");

    await writeFileEnsured(
      path.join(home, ".claude", "commands", "kanon-review.md"),
      `---\ndescription: Review a change\nargument-hint: <diff>\n---\n\nLoad kanon and review: $ARGUMENTS\n`,
    );
    await writeFileEnsured(
      path.join(home, ".claude-konfio", "commands", "kanon-review.md"),
      `---\ndescription: Review a change\n---\n\nLoad kanon and review: $ARGUMENTS\n`,
    );
    await writeFileEnsured(
      path.join(home, ".gemini", "commands", "kanon-review.toml"),
      `description = "Review a change"\nprompt = "Load kanon and review: {{args}}"\n`,
    );

    // Truly drifted command
    await writeFileEnsured(
      path.join(home, ".claude", "commands", "custom-cmd.md"),
      `---\ndescription: V1\n---\n\nRun version 1\n`,
    );
    await writeFileEnsured(
      path.join(home, ".gemini", "commands", "custom-cmd.toml"),
      `description = "V2"\nprompt = "Run version 2"\n`,
    );

    // Prompts in kiro and pi
    await writeFileEnsured(path.join(home, ".kiro", "prompts", "plan.md"), "Kiro plan prompt");
    await writeFileEnsured(
      path.join(home, ".pi", "agent", "prompts", "review.md"),
      "Pi review prompt",
    );

    const snap = await scanPrimitives(home);

    const sharedCmds = snap.commands.filter((c) => c.name === "kanon-review");
    expect(sharedCmds).toHaveLength(3);
    for (const c of sharedCmds) {
      expect(c.hasDrift).toBe(false);
      // Exposures must NOT be flattened across siblings
      expect(c.exposures).toHaveLength(1);
      expect(c.exposures[0]?.path).toBe(c.path);
    }

    const driftedCmds = snap.commands.filter((c) => c.name === "custom-cmd");
    expect(driftedCmds).toHaveLength(2);
    for (const c of driftedCmds) {
      expect(c.hasDrift).toBe(true);
      expect(c.exposures).toHaveLength(1);
    }

    expect(snap.prompts.some((p) => p.harnessId === "kiro" && p.name === "plan")).toBe(true);
    expect(snap.prompts.some((p) => p.harnessId === "pi" && p.name === "review")).toBe(true);
  });
});

describe("Usage and session telemetry", () => {
  it("deduplicates Claude streaming chunks by message.id, includes cache_creation_input_tokens, and parses Codex token_usage_record", async () => {
    const home = await makeTempDir("hc-usage-");
    const claudeProject = path.join(home, ".claude", "projects", "-Users-test-repo");
    const claudeFile = path.join(claudeProject, "session-claude.jsonl");

    const claudeLines = [
      JSON.stringify({
        type: "user",
        sessionId: "sess-claude-1",
        cwd: "/Users/test/repo",
        message: { role: "user", content: "Inspect usage" },
      }),
      // 3 streaming chunks for the same message.id
      JSON.stringify({
        timestamp: "2026-12-15T10:00:00.000Z",
        message: {
          id: "msg_dup_1",
          model: "claude-opus-5-5",
          role: "assistant",
          content: [{ type: "thinking", thinking: "thinking..." }],
          usage: {
            input_tokens: 100,
            cache_creation_input_tokens: 1000,
            cache_read_input_tokens: 2000,
            output_tokens: 50,
          },
        },
      }),
      JSON.stringify({
        timestamp: "2026-12-15T10:00:01.000Z",
        message: {
          id: "msg_dup_1",
          model: "claude-opus-5-5",
          role: "assistant",
          content: [{ type: "text", text: "Done." }],
          usage: {
            input_tokens: 100,
            cache_creation_input_tokens: 1000,
            cache_read_input_tokens: 2000,
            output_tokens: 50,
          },
        },
      }),
      JSON.stringify({
        timestamp: "2026-12-15T10:00:02.000Z",
        message: {
          id: "msg_dup_1",
          model: "claude-opus-5-5",
          role: "assistant",
          content: [{ type: "tool_use", name: "read_file" }],
          usage: {
            input_tokens: 100,
            cache_creation_input_tokens: 1000,
            cache_read_input_tokens: 2000,
            output_tokens: 50,
          },
        },
      }),
    ];
    await writeFileEnsured(claudeFile, `${claudeLines.join("\n")}\n`);

    const codexFile = path.join(
      home,
      ".codex",
      "sessions",
      "2026",
      "12",
      "15",
      "rollout-codex-1.jsonl",
    );
    const codexLines = [
      JSON.stringify({
        timestamp: "2026-12-15T11:00:00.000Z",
        type: "session_meta",
        payload: { id: "sess-codex-1", cwd: "/Users/test/codex-app" },
      }),
      JSON.stringify({
        timestamp: "2026-12-15T11:00:01.000Z",
        type: "turn_context",
        payload: { model: "gpt-6-luna", cwd: "/Users/test/codex-app" },
      }),
      JSON.stringify({
        timestamp: "2026-12-15T11:00:02.000Z",
        type: "response_item",
        payload: { type: "user_message", message: "Check codex tokens" },
      }),
      JSON.stringify({
        timestamp: "2026-12-15T11:00:05.000Z",
        type: "token_usage_record",
        payload: {
          response_id: "resp_codex_1",
          usage: {
            input_tokens: 10000,
            cached_input_tokens: 8000,
            cache_write_input_tokens: 0,
            output_tokens: 500,
            total_tokens: 10500,
          },
        },
      }),
    ];
    await writeFileEnsured(codexFile, `${codexLines.join("\n")}\n`);

    const metrics = await scanUsageMetrics(home);

    // 1 deduped Claude request + 1 Codex token_usage_record = 2 total requests
    expect(metrics.totalRequests).toBe(2);

    // Claude: input(100) + cacheCreation(1000) + cacheRead(2000) + output(50) = 3150
    // Codex: uncachedInput(10000 - 8000 = 2000) + cacheRead(8000) + output(500) = 10500
    expect(metrics.totalInputTokens).toBe(1100 + 2000);
    expect(metrics.totalOutputTokens).toBe(50 + 500);
    expect(metrics.totalCacheReadTokens).toBe(2000 + 8000);
    expect(metrics.totalTokensProcessed).toBe(3150 + 10500);

    const claudeDetail = await getSessionDetail(claudeFile, "claude");
    expect(claudeDetail.totalTokens).toBe(3150);
    // Opus 5.5 pricing: $5/M in, $6.25/M cache write, $0.50/M cache read, $25/M out
    // = 100*5e-6 + 1000*6.25e-6 + 2000*0.5e-6 + 50*25e-6 = 0.0005 + 0.00625 + 0.001 + 0.00125 = 0.009
    expect(claudeDetail.estimatedCostUsd).toBeCloseTo(0.009, 4);

    const codexDetail = await getSessionDetail(codexFile, "codex");
    expect(codexDetail.model).toBe("gpt-6-luna");
    expect(codexDetail.totalTokens).toBe(10500);
    // gpt-6-luna pricing: $2.50/M in, $0.25/M cached, $15/M out
    // = 2000*2.5e-6 + 8000*0.25e-6 + 500*15e-6 = 0.005 + 0.002 + 0.0075 = 0.0145
    expect(codexDetail.estimatedCostUsd).toBeCloseTo(0.0145, 4);
  });

  it("balances scanSessions across harnesses, deduplicates AG/includes antigravity-cli, looks past line 40, and avoids hyphen folder corruption", async () => {
    const home = await makeTempDir("hc-sess-");

    // Real hyphenated repo path inside tmp home so filesystem resolver can verify it
    const hyphenRepo = path.join(home, "work", "my-hyphenated-repo");
    await fs.mkdir(hyphenRepo, { recursive: true });
    const encodedParent = `-${hyphenRepo.slice(1).replace(/\//g, "-")}`;
    const claudeProjDir = path.join(home, ".claude", "projects", encodedParent);

    // Create 60 Claude files with newer mtimes so a naive global slice(0, 40) would starve Codex/Pi/Gemini/Cursor/Kiro
    const now = Date.now();
    for (let i = 0; i < 60; i++) {
      const f = path.join(claudeProjDir, `claude-${i}.jsonl`);
      const padLines = Array.from({ length: 45 }, (_, k) =>
        JSON.stringify({ type: "attachment", seq: k }),
      );
      padLines.push(
        JSON.stringify({
          type: "assistant",
          message: {
            id: `m-${i}`,
            model: "claude-sonnet-5-5",
            role: "assistant",
            content: [{ type: "text", text: "ok" }],
          },
        }),
      );
      await writeFileEnsured(f, `${padLines.join("\n")}\n`);
      const t = new Date(now - i * 1000);
      await fs.utimes(f, t, t);
    }

    // Older Codex, Gemini, Cursor, Pi, Kiro, and antigravity-cli sessions
    const oldTime = new Date(now - 3600_000);
    const codexSess = path.join(
      home,
      ".codex",
      "sessions",
      "2026",
      "12",
      "01",
      "rollout-old.jsonl",
    );
    await writeFileEnsured(
      codexSess,
      [
        JSON.stringify({ type: "session_meta", payload: { id: "codex-old-1", cwd: "/tmp/codex" } }),
        JSON.stringify({ type: "turn_context", payload: { model: "gpt-5.4" } }),
        JSON.stringify({
          type: "response_item",
          payload: { type: "user_message", message: "Old codex task" },
        }),
      ].join("\n"),
    );
    await fs.utimes(codexSess, oldTime, oldTime);

    const piSess = path.join(home, ".pi", "agent", "sessions", "proj", "2026-12-01_pi-1.jsonl");
    await writeFileEnsured(
      piSess,
      [
        JSON.stringify({ type: "session", id: "pi-old-1", cwd: "/tmp/pi" }),
        JSON.stringify({ type: "model_change", modelId: "gemini-3.6-flash" }),
      ].join("\n"),
    );
    await fs.utimes(piSess, oldTime, oldTime);

    const kiroSess = path.join(home, ".kiro", "sessions", "cli", "kiro-1.json");
    await writeFileEnsured(
      kiroSess,
      JSON.stringify({ session_id: "kiro-old-1", cwd: "/tmp/kiro", title: "Kiro task" }),
    );
    await fs.utimes(kiroSess, oldTime, oldTime);

    const cursorSess = path.join(home, ".cursor", "acp-sessions", "cursor-old-1", "meta.json");
    await writeFileEnsured(
      cursorSess,
      JSON.stringify({ cwd: "/tmp/cursor", title: "Cursor task" }),
    );
    await fs.utimes(cursorSess, oldTime, oldTime);

    const geminiSess = path.join(home, ".gemini", "tmp", "jc", "chats", "session-2026-12-01.jsonl");
    await writeFileEnsured(
      geminiSess,
      [
        JSON.stringify({ sessionId: "gemini-old-1" }),
        JSON.stringify({
          $set: { messages: [{ type: "user", content: [{ text: "Gemini prompt" }] }] },
        }),
      ].join("\n"),
    );
    await fs.utimes(geminiSess, oldTime, oldTime);

    // Antigravity-cli brain session with duplicate chunks and transcript_full
    const agId = "ag-cli-uuid-1";
    const agMain = path.join(
      home,
      ".gemini",
      "antigravity-cli",
      "brain",
      agId,
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );
    const agFull = path.join(
      home,
      ".gemini",
      "antigravity-cli",
      "brain",
      agId,
      ".system_generated",
      "logs",
      "transcript_full.jsonl",
    );
    const agChunk = path.join(
      home,
      ".gemini",
      "antigravity-cli",
      "brain",
      agId,
      ".system_generated",
      "logs",
      "chunks",
      "transcript",
      "00000000.jsonl",
    );
    await writeFileEnsured(
      agMain,
      JSON.stringify({ type: "PLANNER_RESPONSE", model: "gemini-4-hydrogen-high", content: "hi" }),
    );
    await writeFileEnsured(agFull, JSON.stringify({ type: "PLANNER_RESPONSE", content: "dup" }));
    await writeFileEnsured(
      agChunk,
      JSON.stringify({ type: "PLANNER_RESPONSE", content: "dup chunk" }),
    );

    const sessions = await scanSessions(home, 40);

    // Every harness must be represented despite 60 newer Claude sessions and limit=40
    const harnesses = new Set(sessions.map((s) => s.harnessId));
    expect(harnesses.has("claude")).toBe(true);
    expect(harnesses.has("codex")).toBe(true);
    expect(harnesses.has("pi")).toBe(true);
    expect(harnesses.has("kiro")).toBe(true);
    expect(harnesses.has("cursor")).toBe(true);
    expect(harnesses.has("gemini")).toBe(true);
    expect(harnesses.has("antigravity")).toBe(true);

    // Antigravity session appears exactly once and uses transcript.jsonl
    const agSessions = sessions.filter((s) => s.harnessId === "antigravity");
    expect(agSessions).toHaveLength(1);
    expect(agSessions[0]?.id).toBe(agId);
    expect(agSessions[0]?.transcriptPath).toBe(agMain);

    // Claude session looked past line 40 for model and preserved hyphenated repo path
    const claudeSample = sessions.find((s) => s.harnessId === "claude");
    expect(claudeSample?.model).toBe("claude-sonnet-5-5");
    expect(claudeSample?.projectFolder).toBe(hyphenRepo);
  });

  it("UsageLogInspector scans >30 files, includes antigravity-cli/brain, parses Codex $skill mentions, and normalizes names", async () => {
    const home = await makeTempDir("hc-inspector-");
    const claudeDir = path.join(home, ".claude", "projects", "-Users-test-proj");
    const now = Date.now();

    // Create 45 Claude files; put the target skill in the oldest file (#44) so a 30-file cap would miss it
    for (let i = 0; i < 45; i++) {
      const f = path.join(claudeDir, `s-${i}.jsonl`);
      const body =
        i === 44
          ? JSON.stringify({
              type: "assistant",
              message: {
                role: "assistant",
                content: [
                  { type: "tool_use", name: "Skill", input: { skill: "superpowers:Deep-Skill" } },
                ],
              },
            })
          : JSON.stringify({ type: "user", message: { role: "user", content: "plain chat" } });
      await writeFileEnsured(f, `${body}\n`);
      const t = new Date(now - i * 1000);
      await fs.utimes(f, t, t);
    }

    // Codex $skill mention + env var noise ($HOME)
    await writeFileEnsured(
      path.join(home, ".codex", "sessions", "2026", "12", "15", "codex-skill.jsonl"),
      JSON.stringify({
        type: "response_item",
        payload: {
          type: "user_message",
          message: "Use $konfio-auth and check $HOME/config",
        },
      }),
    );

    // Antigravity-cli brain SKILL.md activation + ignored transcript_full duplicate
    const agSkillLine = JSON.stringify({
      type: "GENERIC",
      content: "Reading /Users/jc/.agents/skills/kanon-review/SKILL.md",
    });
    await writeFileEnsured(
      path.join(
        home,
        ".gemini",
        "antigravity-cli",
        "brain",
        "ag-1",
        ".system_generated",
        "logs",
        "transcript.jsonl",
      ),
      `${agSkillLine}\n`,
    );
    await writeFileEnsured(
      path.join(
        home,
        ".gemini",
        "antigravity-cli",
        "brain",
        "ag-1",
        ".system_generated",
        "logs",
        "transcript_full.jsonl",
      ),
      `${agSkillLine}\n`,
    );

    const inspector = new UsageLogInspector(home);
    const usage = await inspector.collectUsage();

    expect(usage.get("deep-skill")?.activationCount).toBe(1);
    expect(usage.get("deep-skill")?.lastHarness).toBe("claude");

    expect(usage.get("konfio-auth")?.activationCount).toBe(1);
    expect(usage.get("konfio-auth")?.lastHarness).toBe("codex");
    expect(usage.has("home")).toBe(false);

    // Should count once (not twice from transcript_full.jsonl)
    expect(usage.get("kanon-review")?.activationCount).toBe(1);
    expect(usage.get("kanon-review")?.lastHarness).toBe("antigravity");
  });

  it("scanPrimitives resolves $ORCA_AGENT_HOOK_ROOT and $CLAUDE_PROJECT_DIR hook targets", async () => {
    const home = await makeTempDir("hc-hook-vars-home-");
    const workspaceRoot = await makeTempDir("hc-hook-vars-ws-");
    const projectDir = path.join(workspaceRoot, "demo-proj");

    const orcaHook = path.join(home, ".orca", "agent-hooks", "codex-hook.sh");
    const projectHook = path.join(projectDir, ".claude", "hooks", "check.sh");
    await writeFileEnsured(orcaHook, "#!/bin/sh\n");
    await writeFileEnsured(projectHook, "#!/bin/sh\n");

    await writeFileEnsured(
      path.join(home, ".codex", "hooks.json"),
      JSON.stringify({
        hooks: {
          Stop: [
            {
              hooks: [
                {
                  type: "command",
                  command:
                    'if [ -f "${ORCA_AGENT_HOOK_ROOT-}/agent-hooks/codex-hook.sh" ]; then /bin/sh "${ORCA_AGENT_HOOK_ROOT-}/agent-hooks/codex-hook.sh"; fi',
                },
              ],
            },
          ],
        },
      }),
    );

    await writeFileEnsured(
      path.join(projectDir, ".claude", "settings.json"),
      JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: "Bash",
              hooks: [
                { type: "command", command: 'bash "$CLAUDE_PROJECT_DIR/.claude/hooks/check.sh"' },
              ],
            },
          ],
        },
      }),
    );

    const snapshot = await scanPrimitives({
      homeOverride: home,
      workspaceRoots: [workspaceRoot],
      maxScanDepth: 2,
    });

    const orcaEntry = snapshot.hooks.find((h) => h.harnessId === "codex");
    expect(orcaEntry?.hook?.targetPath).toBe(orcaHook);
    expect(orcaEntry?.hook?.targetExists).toBe(true);
    expect(orcaEntry?.hook?.broken).toBe(false);

    const projEntry = snapshot.hooks.find((h) => h.harnessId === "claude" && h.scope === "project");
    expect(projEntry?.hook?.targetPath).toBe(projectHook);
    expect(projEntry?.hook?.targetExists).toBe(true);
    expect(projEntry?.hook?.broken).toBe(false);
  });
});
