import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  HarnessDefinition,
  HarnessId,
  HarnessProfile,
  HarnessProfileConfig,
} from "../domain/index.js";

function homeDir(overrideHome?: string): string {
  return overrideHome ?? os.homedir();
}

export function expandHomePath(targetPath: string, overrideHome?: string): string {
  const home = homeDir(overrideHome);
  if (targetPath === "~") return home;
  if (targetPath.startsWith("~/") || targetPath.startsWith("~\\")) {
    return path.join(home, targetPath.slice(2));
  }
  return path.resolve(targetPath);
}

function pathExistsSync(targetPath: string): boolean {
  try {
    return fs.existsSync(targetPath);
  } catch {
    return false;
  }
}

function discoverPrefixedDirs(
  home: string,
  dotPrefix: string,
  defaultDir: string,
  envDir?: string,
): Array<{ path: string; name: string; source: HarnessProfile["source"] }> {
  const results: Array<{ path: string; name: string; source: HarnessProfile["source"] }> = [];
  const seen = new Set<string>();

  const addEntry = (rawPath: string, name: string, source: HarnessProfile["source"]) => {
    const resolved = path.resolve(rawPath);
    if (seen.has(resolved)) return;
    seen.add(resolved);
    results.push({ path: resolved, name, source });
  };

  if (envDir) {
    const base = path.basename(envDir);
    const suffix = base.startsWith(`${dotPrefix}-`) ? base.slice(dotPrefix.length + 1) : "env";
    addEntry(envDir, suffix === dotPrefix ? "default" : suffix, "env");
  }

  addEntry(defaultDir, "default", "default");

  try {
    for (const entry of fs.readdirSync(home, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith(`${dotPrefix}-`)) {
        const profileName = entry.name.slice(dotPrefix.length + 1) || entry.name;
        addEntry(path.join(home, entry.name), profileName, "auto");
      }
    }
  } catch {
    // Ignore unreadable home dir
  }

  return results;
}

export function discoverClaudeConfigDirs(
  overrideHome?: string,
  customProfiles: readonly HarnessProfileConfig[] = [],
): readonly string[] {
  const home = homeDir(overrideHome);
  const dirs = new Set<string>(
    discoverPrefixedDirs(
      home,
      ".claude",
      path.join(home, ".claude"),
      process.env["CLAUDE_CONFIG_DIR"],
    ).map((d) => d.path),
  );
  for (const cp of customProfiles) {
    if (cp.harnessId === "claude") {
      dirs.add(expandHomePath(cp.path, home));
    }
  }
  return Array.from(dirs);
}

export function discoverCodexConfigDirs(
  overrideHome?: string,
  customProfiles: readonly HarnessProfileConfig[] = [],
): readonly string[] {
  const home = homeDir(overrideHome);
  const dirs = new Set<string>(
    discoverPrefixedDirs(home, ".codex", path.join(home, ".codex"), process.env["CODEX_HOME"]).map(
      (d) => d.path,
    ),
  );
  for (const cp of customProfiles) {
    if (cp.harnessId === "codex") {
      dirs.add(expandHomePath(cp.path, home));
    }
  }
  return Array.from(dirs);
}

export function discoverGeminiConfigDirs(
  overrideHome?: string,
  customProfiles: readonly HarnessProfileConfig[] = [],
): readonly string[] {
  const home = homeDir(overrideHome);
  const dirs = new Set<string>(
    discoverPrefixedDirs(
      home,
      ".gemini",
      path.join(home, ".gemini"),
      process.env["GEMINI_CLI_HOME"],
    ).map((d) => d.path),
  );
  for (const cp of customProfiles) {
    if (cp.harnessId === "gemini") {
      dirs.add(expandHomePath(cp.path, home));
    }
  }
  return Array.from(dirs);
}

export function discoverHarnessProfiles(
  customProfiles: readonly HarnessProfileConfig[] = [],
  overrideHome?: string,
): readonly HarnessProfile[] {
  const home = homeDir(overrideHome);
  const byKey = new Map<string, HarnessProfile>();

  const register = (
    harnessId: HarnessId,
    name: string,
    rawPath: string,
    source: HarnessProfile["source"],
    envVar?: string,
  ) => {
    const resolved = expandHomePath(rawPath, home);
    const key = `${harnessId}:${resolved}`;
    const existing = byKey.get(key);
    if (existing && source !== "custom") return;
    byKey.set(key, {
      id: `${harnessId}:${name}`,
      harnessId,
      name,
      path: resolved,
      source,
      ...(envVar ? { envVar } : {}),
      exists: pathExistsSync(resolved),
    });
  };

  for (const entry of discoverPrefixedDirs(
    home,
    ".claude",
    path.join(home, ".claude"),
    process.env["CLAUDE_CONFIG_DIR"],
  )) {
    register("claude", entry.name, entry.path, entry.source, "CLAUDE_CONFIG_DIR");
  }

  for (const entry of discoverPrefixedDirs(
    home,
    ".codex",
    path.join(home, ".codex"),
    process.env["CODEX_HOME"],
  )) {
    register("codex", entry.name, entry.path, entry.source, "CODEX_HOME");
  }

  for (const entry of discoverPrefixedDirs(
    home,
    ".gemini",
    path.join(home, ".gemini"),
    process.env["GEMINI_CLI_HOME"],
  )) {
    register("gemini", entry.name, entry.path, entry.source, "GEMINI_CLI_HOME");
  }

  const extraDefaults: Array<{ harnessId: HarnessId; dir: string }> = [
    { harnessId: "cursor", dir: path.join(home, ".cursor") },
    { harnessId: "kiro", dir: path.join(home, ".kiro") },
    { harnessId: "pi", dir: path.join(home, ".pi", "agent") },
    { harnessId: "hermes", dir: path.join(home, ".hermes") },
    { harnessId: "openclaw", dir: path.join(home, ".openclaw") },
    {
      harnessId: "opencode",
      dir: path.join(process.env["XDG_CONFIG_HOME"] || path.join(home, ".config"), "opencode"),
    },
  ];
  for (const item of extraDefaults) {
    if (pathExistsSync(item.dir)) {
      register(item.harnessId, "default", item.dir, "default");
    }
  }

  for (const cp of customProfiles) {
    const envVar =
      cp.harnessId === "claude"
        ? "CLAUDE_CONFIG_DIR"
        : cp.harnessId === "codex"
          ? "CODEX_HOME"
          : cp.harnessId === "gemini"
            ? "GEMINI_CLI_HOME"
            : undefined;
    register(cp.harnessId, cp.name, cp.path, "custom", envVar);
  }

  return Array.from(byKey.values());
}

export function resolveProfileForPath(
  filePath: string,
  profiles: readonly HarnessProfile[],
): HarnessProfile | undefined {
  const resolved = path.resolve(filePath);
  let bestMatch: HarnessProfile | undefined;
  let bestLen = -1;

  for (const profile of profiles) {
    const base = path.resolve(profile.path);
    if (resolved === base || resolved.startsWith(`${base}${path.sep}`)) {
      if (base.length > bestLen) {
        bestLen = base.length;
        bestMatch = profile;
      }
    }
  }

  return bestMatch;
}

export function getBuiltinHarnesses(
  overrideHome?: string,
  customProfiles: readonly HarnessProfileConfig[] = [],
): readonly HarnessDefinition[] {
  const home = homeDir(overrideHome);
  const xdgConfig = process.env["XDG_CONFIG_HOME"] || path.join(home, ".config");
  const claudeGlobalDirs = discoverClaudeConfigDirs(home, customProfiles).map((d) =>
    path.join(d, "skills"),
  );
  const codexGlobalDirs = Array.from(
    new Set([
      ...discoverCodexConfigDirs(home, customProfiles).map((d) => path.join(d, "skills")),
      path.join(home, ".agents", "skills"),
    ]),
  );
  const geminiGlobalDirs = Array.from(
    new Set([
      ...discoverGeminiConfigDirs(home, customProfiles).map((d) => path.join(d, "skills")),
      path.join(home, ".gemini", "antigravity", "skills"),
    ]),
  );

  const customSkillDirsByHarness = new Map<string, string[]>();
  for (const cp of customProfiles) {
    if (cp.harnessId === "claude" || cp.harnessId === "codex" || cp.harnessId === "gemini") {
      continue;
    }
    const expanded = expandHomePath(cp.path, home);
    const list = customSkillDirsByHarness.get(cp.harnessId) ?? [];
    list.push(path.join(expanded, "skills"));
    customSkillDirsByHarness.set(cp.harnessId, list);
  }

  const withCustom = (id: string, baseDirs: readonly string[]): readonly string[] => {
    const extra = customSkillDirsByHarness.get(id);
    if (!extra || extra.length === 0) return baseDirs;
    return Array.from(new Set([...baseDirs, ...extra]));
  };

  return [
    // Full harness coverage
    {
      id: "claude",
      displayName: "Claude Code",
      supportLevel: "full",
      globalSkillDirs: claudeGlobalDirs,
      projectSkillDirs: [".claude/skills", ".agents/skills"],
      cliBinary: "claude",
      listCommand: ["plugin", "list", "--json"],
      supportedPrimitives: ["skill", "mcp", "hook", "command", "lsp", "prompt"],
    },
    {
      id: "copilot-app",
      displayName: "Copilot App",
      supportLevel: "full",
      globalSkillDirs: withCustom("copilot-app", [path.join(home, ".copilot", "skills")]),
      projectSkillDirs: [".github/skills", ".agents/skills"],
      supportedPrimitives: ["skill", "mcp", "prompt"],
    },
    {
      id: "copilot-cowork",
      displayName: "Copilot Cowork",
      supportLevel: "full",
      globalSkillDirs: withCustom("copilot-cowork", [path.join(home, ".copilot-cowork", "skills")]),
      projectSkillDirs: [".copilot-cowork/skills", ".agents/skills"],
      supportedPrimitives: ["skill", "mcp"],
    },
    {
      id: "gemini",
      displayName: "Gemini CLI",
      supportLevel: "full",
      globalSkillDirs: geminiGlobalDirs,
      projectSkillDirs: [".gemini/skills", ".agents/skills"],
      cliBinary: "gemini",
      listCommand: ["extensions", "list", "-o", "json"],
      supportedPrimitives: ["skill", "mcp", "command"],
    },
    {
      id: "grok-bot",
      displayName: "Grok Bot",
      supportLevel: "full",
      globalSkillDirs: withCustom("grok-bot", [path.join(home, ".grok-bot", "skills")]),
      projectSkillDirs: [".grok-bot/skills", ".agents/skills"],
      supportedPrimitives: ["skill"],
    },
    {
      id: "grok-build",
      displayName: "Grok Build",
      supportLevel: "full",
      globalSkillDirs: withCustom("grok-build", [path.join(home, ".grok-build", "skills")]),
      projectSkillDirs: [".grok-build/skills", ".agents/skills"],
      supportedPrimitives: ["skill"],
    },
    {
      id: "grok-cloud",
      displayName: "Grok Cloud",
      supportLevel: "full",
      globalSkillDirs: withCustom("grok-cloud", [path.join(home, ".grok-cloud", "skills")]),
      projectSkillDirs: [".grok-cloud/skills", ".agents/skills"],
      supportedPrimitives: ["skill"],
    },
    {
      id: "hermes",
      displayName: "Hermes",
      supportLevel: "full",
      globalSkillDirs: withCustom("hermes", [path.join(home, ".hermes", "skills")]),
      projectSkillDirs: [".hermes/skills", ".agents/skills"],
      supportedPrimitives: ["skill", "mcp", "command"],
    },
    {
      id: "kiro",
      displayName: "Kiro",
      supportLevel: "full",
      globalSkillDirs: withCustom("kiro", [path.join(home, ".kiro", "skills")]),
      projectSkillDirs: [".kiro/skills", ".agents/skills"],
      supportedPrimitives: ["skill", "mcp", "hook"],
    },
    {
      id: "openclaw",
      displayName: "OpenClaw",
      supportLevel: "full",
      globalSkillDirs: withCustom("openclaw", [path.join(home, ".openclaw", "skills")]),
      projectSkillDirs: [".openclaw/skills", ".agents/skills"],
      supportedPrimitives: ["skill", "mcp"],
    },
    {
      id: "pi",
      displayName: "Pi",
      supportLevel: "full",
      globalSkillDirs: withCustom("pi", [path.join(home, ".pi", "agent", "skills")]),
      projectSkillDirs: [".pi/skills", ".agents/skills"],
      supportedPrimitives: ["skill", "command"],
    },
    {
      id: "deepseek",
      displayName: "DeepSeek",
      supportLevel: "full",
      globalSkillDirs: withCustom("deepseek", [path.join(home, ".deepseek", "skills")]),
      projectSkillDirs: [".deepseek/skills", ".agents/skills"],
      supportedPrimitives: ["skill"],
    },

    // Partially supported / emerging harnesses
    {
      id: "antigravity",
      displayName: "Antigravity",
      supportLevel: "partial",
      globalSkillDirs: withCustom("antigravity", [
        path.join(home, ".gemini", "config", "skills"),
        path.join(home, ".gemini", "antigravity", "builtin", "skills"),
      ]),
      projectSkillDirs: [".gemini/skills", ".agents/skills"],
      supportedPrimitives: ["skill", "mcp", "command", "hook"],
    },
    {
      id: "codex",
      displayName: "Codex",
      supportLevel: "partial",
      globalSkillDirs: codexGlobalDirs,
      projectSkillDirs: [".codex/skills", ".agents/skills"],
      supportedPrimitives: ["skill", "mcp"],
    },
    {
      id: "copilot",
      displayName: "GitHub Copilot",
      supportLevel: "partial",
      globalSkillDirs: withCustom("copilot", [path.join(xdgConfig, "github-copilot", "skills")]),
      projectSkillDirs: [".github/skills", ".agents/skills"],
      supportedPrimitives: ["skill", "prompt"],
    },
    {
      id: "cursor",
      displayName: "Cursor",
      supportLevel: "partial",
      globalSkillDirs: withCustom("cursor", [path.join(home, ".cursor", "skills")]),
      projectSkillDirs: [".cursor/skills", ".agents/skills"],
      supportedPrimitives: ["skill", "mcp", "command"],
    },
    {
      id: "opencode",
      displayName: "OpenCode",
      supportLevel: "partial",
      globalSkillDirs: withCustom("opencode", [path.join(xdgConfig, "opencode", "skills")]),
      projectSkillDirs: [".opencode/skills", ".agents/skills"],
      supportedPrimitives: ["skill", "mcp", "lsp"],
    },
    {
      id: "windsurf",
      displayName: "Windsurf",
      supportLevel: "partial",
      globalSkillDirs: withCustom("windsurf", [path.join(home, ".codeium", "windsurf", "skills")]),
      projectSkillDirs: [".windsurf/skills", ".agents/skills"],
      supportedPrimitives: ["skill", "mcp"],
    },
  ];
}

export function resolveHarnesses(
  customHarnesses: readonly HarnessDefinition[],
  overrideHome?: string,
  customProfiles: readonly HarnessProfileConfig[] = [],
): readonly HarnessDefinition[] {
  const map = new Map<string, HarnessDefinition>();
  for (const h of getBuiltinHarnesses(overrideHome, customProfiles)) {
    map.set(h.id, h);
  }
  for (const custom of customHarnesses) {
    map.set(custom.id, custom);
  }
  return Array.from(map.values());
}
