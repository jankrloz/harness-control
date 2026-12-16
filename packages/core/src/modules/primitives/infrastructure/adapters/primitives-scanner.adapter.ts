import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  HarnessId,
  HarnessProfileRef,
  McpServerEntry,
  PrimitiveEntry,
  PrimitiveExposure,
  PrimitivesSnapshot,
} from "../../../../shared/domain/index.js";
import { discoverClaudeConfigDirs } from "../../../../shared/infrastructure/index.js";
import {
  annotatePrimitiveDuplicates,
  estimateTokensFromText,
  extractHooksFromJsonObject,
  extractHooksFromKiroUnknown,
  extractNormalizedPromptOrCommandContent,
  inferHookToolGroup,
  inferPrimitiveManager,
  inferProjectApmHarness,
  type PrimitivesScannerPort,
  type ScannedHookDetails,
  type ScanPrimitivesOptions,
} from "../../domain/index.js";
import { inferPluginRoots, resolveHookTarget } from "../helpers/hook-target-resolver.helper.js";

type ProfiledPrimitiveExposure = PrimitiveExposure & {
  readonly profile?: string;
  readonly profilePath?: string;
};

type ScannedHookEntry = PrimitiveEntry & {
  readonly profile?: string;
  readonly hook: ScannedHookDetails;
};

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "target",
  ".venv",
  "venv",
  ".next",
  ".turbo",
]);

interface HookConfigSource {
  readonly filePath: string;
  readonly harnessId: HarnessId;
  readonly scope: "global" | "project";
  readonly profile?: string;
  readonly profilePath?: string;
  readonly projectRoot?: string;
  readonly isKiroFormat?: boolean;
  readonly isPlugin?: boolean;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readJsonUnknownSafe(filePath: string): Promise<unknown> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

async function readJsonSafe(filePath: string): Promise<Record<string, unknown> | null> {
  const parsed = await readJsonUnknownSafe(filePath);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

async function listFilesSafe(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() || e.isSymbolicLink())
      .map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
}

async function collectFilesRecursive(
  dir: string,
  maxDepth: number,
  ext: string,
  predicate?: (fullPath: string, name: string) => boolean,
): Promise<Array<{ file: string; mtimeMs: number }>> {
  const out: Array<{ file: string; mtimeMs: number }> = [];
  const walk = async (cur: string, depth: number): Promise<void> => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.readdir(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (IGNORED_DIRS.has(e.name)) continue;
      const full = path.join(cur, e.name);
      if (e.isDirectory()) {
        await walk(full, depth + 1);
      } else if ((e.isFile() || e.isSymbolicLink()) && e.name.endsWith(ext)) {
        if (predicate && !predicate(full, e.name)) continue;
        try {
          const st = await fs.stat(full);
          out.push({ file: full, mtimeMs: st.mtimeMs });
        } catch {
          // Ignore unreadable or broken symlink
        }
      }
    }
  };
  await walk(dir, 0);
  return out;
}

async function estimateFileTokens(filePath: string, fallbackText: string): Promise<number> {
  try {
    const st = await fs.stat(filePath);
    return Math.max(1, Math.ceil(st.size / 4));
  } catch {
    return estimateTokensFromText(fallbackText);
  }
}

async function detectLinkType(
  filePath: string,
  fallback: "copy" | "config",
): Promise<"symlink" | "copy" | "config"> {
  try {
    const st = await fs.lstat(filePath);
    return st.isSymbolicLink() ? "symlink" : fallback;
  } catch {
    return fallback;
  }
}

function inferClaudeProfileName(
  dir: string,
  configuredProfiles?: readonly HarnessProfileRef[],
): string {
  const resolved = path.resolve(dir);
  const match = configuredProfiles?.find((p) => path.resolve(p.path) === resolved);
  if (match) return match.name;
  const base = path.basename(resolved);
  if (base === ".claude") return "default";
  if (base.startsWith(".claude-")) return base.slice(".claude-".length) || "default";
  return base;
}

function inferHarnessProfileName(
  dir: string,
  harnessId: HarnessId,
  defaultDirName: string,
  configuredProfiles?: readonly HarnessProfileRef[],
): string {
  const resolved = path.resolve(dir);
  const match = configuredProfiles?.find(
    (p) => p.harnessId === harnessId && path.resolve(p.path) === resolved,
  );
  if (match) return match.name;
  const base = path.basename(resolved);
  if (base === defaultDirName) return "default";
  return base;
}

function addMcpMap(
  map: Map<
    string,
    {
      name: string;
      commandOrUrl: string;
      transport: "stdio" | "http" | "sse";
      harnesses: Set<HarnessId>;
      configPaths: Set<string>;
      exposures: ProfiledPrimitiveExposure[];
      variants: Set<string>;
      rawChars: number;
    }
  >,
  serversObj: unknown,
  harnessId: HarnessId,
  configPath: string,
  linkType: "symlink" | "copy" | "config" = "config",
  profile?: string,
  profilePath?: string,
) {
  if (!serversObj || typeof serversObj !== "object" || Array.isArray(serversObj)) return;
  for (const [name, rawCfg] of Object.entries(serversObj as Record<string, unknown>)) {
    if (!rawCfg || typeof rawCfg !== "object") continue;
    const cfg = rawCfg as Record<string, unknown>;
    const url =
      typeof cfg["url"] === "string"
        ? cfg["url"]
        : typeof cfg["serverUrl"] === "string"
          ? cfg["serverUrl"]
          : undefined;
    const cmd = typeof cfg["command"] === "string" ? cfg["command"] : undefined;
    const args = Array.isArray(cfg["args"])
      ? cfg["args"].filter((a): a is string => typeof a === "string").join(" ")
      : "";
    const commandOrUrl = url ?? (cmd ? `${cmd}${args ? ` ${args}` : ""}` : "configured");
    const transport: "stdio" | "http" | "sse" = url
      ? url.includes("sse")
        ? "sse"
        : "http"
      : "stdio";
    const exposure: ProfiledPrimitiveExposure = {
      harnessId,
      scope: "global",
      path: configPath,
      detail: commandOrUrl,
      linkType,
      ...(profile ? { profile } : {}),
      ...(profilePath ? { profilePath } : {}),
    };
    const cfgSize = JSON.stringify(rawCfg).length;

    const existing = map.get(name);
    if (existing) {
      existing.harnesses.add(harnessId);
      existing.configPaths.add(configPath);
      existing.exposures.push(exposure);
      existing.variants.add(commandOrUrl);
      existing.rawChars = Math.max(existing.rawChars, cfgSize);
    } else {
      map.set(name, {
        name,
        commandOrUrl,
        transport,
        harnesses: new Set([harnessId]),
        configPaths: new Set([configPath]),
        exposures: [exposure],
        variants: new Set([commandOrUrl]),
        rawChars: cfgSize,
      });
    }
  }
}

async function discoverProjectDirectories(
  workspaceRoots: readonly string[],
  maxDepth: number,
): Promise<string[]> {
  const projectDirs: string[] = [];
  const seen = new Set<string>();
  const markers = [
    ".claude/settings.json",
    ".claude/settings.local.json",
    ".claude/apm-hooks.json",
    ".cursor/hooks.json",
    ".gemini/settings.json",
    ".codex/hooks.json",
    ".codex/apm-hooks.json",
    ".kiro/hooks",
    "apm-hooks.json",
  ];

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const hasMarker = await Promise.all(markers.map((m) => pathExists(path.join(dir, m))));
    if (hasMarker.some(Boolean)) {
      const resolved = path.resolve(dir);
      if (!seen.has(resolved)) {
        seen.add(resolved);
        projectDirs.push(resolved);
      }
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith(".") || IGNORED_DIRS.has(entry.name)) continue;
      await walk(path.join(dir, entry.name), depth + 1);
    }
  };

  for (const root of workspaceRoots) {
    if (await pathExists(root)) {
      await walk(root, 0);
    }
  }
  return projectDirs;
}

function buildProfileDirList(
  defaultDirs: readonly string[],
  configuredProfiles: readonly HarnessProfileRef[] | undefined,
  harnessId: HarnessId,
): string[] {
  const dirs = new Set<string>(defaultDirs.map((d) => path.resolve(d)));
  for (const p of configuredProfiles ?? []) {
    if (p.harnessId === harnessId && p.path) {
      dirs.add(path.resolve(p.path));
    }
  }
  return Array.from(dirs);
}

export async function scanPrimitives(
  homeOrOptions?: string | ScanPrimitivesOptions,
  extraOptions?: Omit<ScanPrimitivesOptions, "homeOverride">,
): Promise<PrimitivesSnapshot> {
  const opts: ScanPrimitivesOptions =
    typeof homeOrOptions === "string"
      ? { homeOverride: homeOrOptions, ...extraOptions }
      : { ...homeOrOptions, ...extraOptions };

  const home = opts.homeOverride ?? os.homedir();
  const codexHome =
    !opts.homeOverride && process.env["CODEX_HOME"]
      ? process.env["CODEX_HOME"]
      : path.join(home, ".codex");
  const configuredProfiles = opts.profiles;

  const apmManagedNames = new Set<string>();
  try {
    const rawApm = await fs.readFile(path.join(home, ".apm", "apm.yml"), "utf8");
    for (const line of rawApm.split(/\r?\n/)) {
      const m = line.match(/^\s*-\s+([^\s#]+)/);
      if (m?.[1]) {
        const last = m[1].split("/").pop()?.replace(/#.*$/, "");
        if (last) apmManagedNames.add(last.toLowerCase());
      }
    }
  } catch {
    // No global apm.yml
  }

  const mcpMap = new Map<
    string,
    {
      name: string;
      commandOrUrl: string;
      transport: "stdio" | "http" | "sse";
      harnesses: Set<HarnessId>;
      configPaths: Set<string>;
      exposures: ProfiledPrimitiveExposure[];
      variants: Set<string>;
      rawChars: number;
    }
  >();

  const claudeDirs = buildProfileDirList(
    discoverClaudeConfigDirs(home),
    configuredProfiles,
    "claude",
  );
  const codexDirs = buildProfileDirList([codexHome], configuredProfiles, "codex");
  const cursorDirs = buildProfileDirList(
    [path.join(home, ".cursor")],
    configuredProfiles,
    "cursor",
  );
  const geminiDirs = buildProfileDirList(
    [path.join(home, ".gemini")],
    configuredProfiles,
    "gemini",
  );
  const kiroDirs = buildProfileDirList([path.join(home, ".kiro")], configuredProfiles, "kiro");

  const jsonMcpSources: Array<{
    file: string;
    harness: HarnessId;
    keys: string[];
    profile?: string;
    profilePath?: string;
  }> = [
    {
      file: path.join(home, ".claude.json"),
      harness: "claude",
      keys: ["mcpServers"],
      profile: "default",
    },
    ...claudeDirs.map((d) => ({
      file: path.join(d, "settings.json"),
      harness: "claude" as HarnessId,
      keys: ["mcpServers"],
      profile: inferClaudeProfileName(d, configuredProfiles),
      profilePath: d,
    })),
    ...geminiDirs.map((d) => ({
      file: path.join(d, "settings.json"),
      harness: "gemini" as HarnessId,
      keys: ["mcpServers"],
      profile: inferHarnessProfileName(d, "gemini", ".gemini", configuredProfiles),
      profilePath: d,
    })),
    {
      file: path.join(home, ".gemini", "antigravity", "mcp_config.json"),
      harness: "antigravity",
      keys: ["mcpServers"],
    },
    {
      file: path.join(home, ".config", "opencode", "opencode.json"),
      harness: "opencode",
      keys: ["mcp", "mcpServers"],
    },
    ...cursorDirs.map((d) => ({
      file: path.join(d, "mcp.json"),
      harness: "cursor" as HarnessId,
      keys: ["mcpServers"],
      profile: inferHarnessProfileName(d, "cursor", ".cursor", configuredProfiles),
      profilePath: d,
    })),
  ];

  await Promise.all(
    jsonMcpSources.map(async (src) => {
      const data = await readJsonSafe(src.file);
      if (!data) return;
      const linkType = await detectLinkType(src.file, "config");
      for (const key of src.keys) {
        addMcpMap(mcpMap, data[key], src.harness, src.file, linkType, src.profile, src.profilePath);
      }
    }),
  );

  for (const codexDir of codexDirs) {
    const codexTomlPath = path.join(codexDir, "config.toml");
    try {
      const rawToml = await fs.readFile(codexTomlPath, "utf8");
      const matches = rawToml.matchAll(/^\[mcp_servers\.([^\]]+)\]/gm);
      const profile = inferHarnessProfileName(codexDir, "codex", ".codex", configuredProfiles);
      for (const m of matches) {
        const name = m[1]?.trim();
        if (!name) continue;
        addMcpMap(
          mcpMap,
          { [name]: { command: "codex-toml" } },
          "codex",
          codexTomlPath,
          "config",
          profile,
          codexDir,
        );
      }
    } catch {
      // No codex config.toml
    }
  }

  const mcpServers: McpServerEntry[] = Array.from(mcpMap.values())
    .map((m) => {
      const hasDrift = m.variants.size > 1;
      const firstPath = Array.from(m.configPaths)[0] ?? "";
      return {
        id: `mcp:${m.name}`,
        name: m.name,
        commandOrUrl: m.commandOrUrl,
        transport: m.transport,
        harnesses: Array.from(m.harnesses).sort(),
        configPaths: Array.from(m.configPaths),
        scope: "global" as const,
        owningManager: inferPrimitiveManager(firstPath, apmManagedNames, m.name),
        exposures: m.exposures,
        hasDrift,
        ...(hasDrift
          ? { driftSummary: `${m.variants.size} differing configs across harnesses` }
          : {}),
        estimatedTokens: Math.max(12, Math.ceil(m.rawChars / 4)),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const commands: PrimitiveEntry[] = [];
  const prompts: PrimitiveEntry[] = [];
  const hooks: PrimitiveEntry[] = [];
  const lsps: PrimitiveEntry[] = [];
  const normalizedContentHashes = new Map<string, string>();

  const cmdDirs: Array<{
    dir: string;
    harness: HarnessId;
    kind: "command" | "prompt";
    profile?: string;
    profilePath?: string;
  }> = [
    ...claudeDirs.map((d) => ({
      dir: path.join(d, "commands"),
      harness: "claude" as HarnessId,
      kind: "command" as const,
      profile: inferClaudeProfileName(d, configuredProfiles),
      profilePath: d,
    })),
    ...geminiDirs.map((d) => ({
      dir: path.join(d, "commands"),
      harness: "gemini" as HarnessId,
      kind: "command" as const,
      profile: inferHarnessProfileName(d, "gemini", ".gemini", configuredProfiles),
      profilePath: d,
    })),
    ...claudeDirs.map((d) => ({
      dir: path.join(d, "prompts"),
      harness: "claude" as HarnessId,
      kind: "prompt" as const,
      profile: inferClaudeProfileName(d, configuredProfiles),
      profilePath: d,
    })),
    ...codexDirs.map((d) => ({
      dir: path.join(d, "prompts"),
      harness: "codex" as HarnessId,
      kind: "prompt" as const,
      profile: inferHarnessProfileName(d, "codex", ".codex", configuredProfiles),
      profilePath: d,
    })),
    ...kiroDirs.map((d) => ({
      dir: path.join(d, "prompts"),
      harness: "kiro" as HarnessId,
      kind: "prompt" as const,
      profile: inferHarnessProfileName(d, "kiro", ".kiro", configuredProfiles),
      profilePath: d,
    })),
    {
      dir: path.join(home, ".pi", "agent", "prompts"),
      harness: "pi",
      kind: "prompt",
    },
  ];

  for (const cd of cmdDirs) {
    const files = await listFilesSafe(cd.dir);
    for (const file of files) {
      const baseName = path.basename(file);
      const name = baseName.replace(/\.(md|toml)$/i, "");
      const rawContent = await fs.readFile(file, "utf8").catch(() => "");
      const normalizedBody = extractNormalizedPromptOrCommandContent(file, rawContent);
      const contentHash = crypto.createHash("sha256").update(normalizedBody).digest("hex");
      const estimatedTokens = rawContent
        ? estimateTokensFromText(rawContent)
        : await estimateFileTokens(file, name);
      const linkType = await detectLinkType(file, "copy");
      const profileSuffix = cd.profile && cd.profile !== "default" ? `:${cd.profile}` : "";
      const id = `${cd.harness}${profileSuffix}:${cd.kind}:${baseName}`;
      normalizedContentHashes.set(id, contentHash);

      const exposure: ProfiledPrimitiveExposure = {
        harnessId: cd.harness,
        scope: "global",
        path: file,
        linkType,
        ...(cd.profile ? { profile: cd.profile } : {}),
        ...(cd.profilePath ? { profilePath: cd.profilePath } : {}),
      };
      const entry: PrimitiveEntry & { readonly profile?: string } = {
        id,
        kind: cd.kind,
        name,
        harnessId: cd.harness,
        path: file,
        scope: "global",
        owningManager: inferPrimitiveManager(file, apmManagedNames, name),
        exposures: [exposure],
        hasDrift: false,
        estimatedTokens,
        ...(cd.profile ? { profile: cd.profile } : {}),
      };
      if (cd.kind === "command") commands.push(entry);
      else prompts.push(entry);
    }
  }

  const hookSources: HookConfigSource[] = [];
  const seenHookFiles = new Set<string>();
  const addHookSource = (src: HookConfigSource) => {
    const resolved = path.resolve(src.filePath);
    if (seenHookFiles.has(resolved)) return;
    seenHookFiles.add(resolved);
    hookSources.push({ ...src, filePath: resolved });
  };

  for (const d of claudeDirs) {
    const profile = inferClaudeProfileName(d, configuredProfiles);
    addHookSource({
      filePath: path.join(d, "settings.json"),
      harnessId: "claude",
      scope: "global",
      profile,
      profilePath: d,
    });
    addHookSource({
      filePath: path.join(d, "settings.local.json"),
      harnessId: "claude",
      scope: "global",
      profile,
      profilePath: d,
    });
    addHookSource({
      filePath: path.join(d, "apm-hooks.json"),
      harnessId: "claude",
      scope: "global",
      profile,
      profilePath: d,
    });

    const pluginHookFiles = await collectFilesRecursive(
      path.join(d, "plugins"),
      6,
      ".json",
      (_full, name) => /^hooks.*\.json$/i.test(name),
    );
    for (const pf of pluginHookFiles) {
      addHookSource({
        filePath: pf.file,
        harnessId: "claude",
        scope: "global",
        profile,
        profilePath: d,
        isPlugin: true,
      });
    }
  }

  for (const d of codexDirs) {
    const profile = inferHarnessProfileName(d, "codex", ".codex", configuredProfiles);
    addHookSource({
      filePath: path.join(d, "hooks.json"),
      harnessId: "codex",
      scope: "global",
      profile,
      profilePath: d,
    });
    addHookSource({
      filePath: path.join(d, "apm-hooks.json"),
      harnessId: "codex",
      scope: "global",
      profile,
      profilePath: d,
    });
  }

  for (const d of cursorDirs) {
    const profile = inferHarnessProfileName(d, "cursor", ".cursor", configuredProfiles);
    addHookSource({
      filePath: path.join(d, "hooks.json"),
      harnessId: "cursor",
      scope: "global",
      profile,
      profilePath: d,
    });
  }

  for (const d of geminiDirs) {
    const profile = inferHarnessProfileName(d, "gemini", ".gemini", configuredProfiles);
    addHookSource({
      filePath: path.join(d, "settings.json"),
      harnessId: "gemini",
      scope: "global",
      profile,
      profilePath: d,
    });
    addHookSource({
      filePath: path.join(d, "apm-hooks.json"),
      harnessId: "gemini",
      scope: "global",
      profile,
      profilePath: d,
    });
  }

  for (const d of kiroDirs) {
    const profile = inferHarnessProfileName(d, "kiro", ".kiro", configuredProfiles);
    const kiroFiles = await listFilesSafe(path.join(d, "hooks"));
    for (const kf of kiroFiles) {
      if (!kf.endsWith(".json")) continue;
      addHookSource({
        filePath: kf,
        harnessId: "kiro",
        scope: "global",
        profile,
        profilePath: d,
        isKiroFormat: true,
      });
    }
  }

  if (opts.workspaceRoots && opts.workspaceRoots.length > 0) {
    const projectDirs = await discoverProjectDirectories(
      opts.workspaceRoots,
      opts.maxScanDepth ?? 3,
    );
    for (const projectRoot of projectDirs) {
      addHookSource({
        filePath: path.join(projectRoot, ".claude", "settings.json"),
        harnessId: "claude",
        scope: "project",
        projectRoot,
      });
      addHookSource({
        filePath: path.join(projectRoot, ".claude", "settings.local.json"),
        harnessId: "claude",
        scope: "project",
        projectRoot,
      });
      addHookSource({
        filePath: path.join(projectRoot, ".claude", "apm-hooks.json"),
        harnessId: "claude",
        scope: "project",
        projectRoot,
      });
      addHookSource({
        filePath: path.join(projectRoot, ".cursor", "hooks.json"),
        harnessId: "cursor",
        scope: "project",
        projectRoot,
      });
      addHookSource({
        filePath: path.join(projectRoot, ".gemini", "settings.json"),
        harnessId: "gemini",
        scope: "project",
        projectRoot,
      });
      addHookSource({
        filePath: path.join(projectRoot, ".codex", "hooks.json"),
        harnessId: "codex",
        scope: "project",
        projectRoot,
      });
      addHookSource({
        filePath: path.join(projectRoot, ".codex", "apm-hooks.json"),
        harnessId: "codex",
        scope: "project",
        projectRoot,
      });
      addHookSource({
        filePath: path.join(projectRoot, "apm-hooks.json"),
        harnessId: "claude",
        scope: "project",
        projectRoot,
      });
      const projKiroHooks = await listFilesSafe(path.join(projectRoot, ".kiro", "hooks"));
      for (const kf of projKiroHooks) {
        if (!kf.endsWith(".json")) continue;
        addHookSource({
          filePath: kf,
          harnessId: "kiro",
          scope: "project",
          projectRoot,
          isKiroFormat: true,
        });
      }
    }
  }

  for (const src of hookSources) {
    const parsed = await readJsonUnknownSafe(src.filePath);
    if (!parsed) continue;

    const isSettingsFile =
      path.basename(src.filePath) === "settings.json" ||
      path.basename(src.filePath) === "settings.local.json";
    const rawHooks = src.isKiroFormat
      ? extractHooksFromKiroUnknown(parsed, path.basename(src.filePath, ".json"))
      : !Array.isArray(parsed) && typeof parsed === "object"
        ? extractHooksFromJsonObject(parsed as Record<string, unknown>, isSettingsFile)
        : [];

    if (rawHooks.length === 0) continue;

    const pluginRoots = src.isPlugin ? inferPluginRoots(src.filePath) : [];
    const linkType = await detectLinkType(src.filePath, "config");

    for (let idx = 0; idx < rawHooks.length; idx++) {
      const rh = rawHooks[idx]!;
      const effectiveHarness =
        src.scope === "project" &&
        path.basename(src.filePath) === "apm-hooks.json" &&
        src.filePath === path.join(src.projectRoot ?? "", "apm-hooks.json")
          ? inferProjectApmHarness(rh.command)
          : src.harnessId;
      const { targetPath, targetExists } = await resolveHookTarget(
        rh.command,
        home,
        pluginRoots,
        src.projectRoot,
      );
      const toolGroup = inferHookToolGroup(rh.command, src.filePath, targetPath, rh.apmSource);
      const owningManager = src.isPlugin
        ? "claude-plugin"
        : inferPrimitiveManager(src.filePath, apmManagedNames, toolGroup, rh.command, rh.apmSource);
      const broken = targetExists === false;
      const hash = crypto
        .createHash("sha1")
        .update(`${src.filePath}:${rh.event}:${rh.matcher ?? ""}:${rh.command}:${idx}`)
        .digest("hex")
        .slice(0, 12);

      const hookDetails: ScannedHookDetails = {
        event: rh.event,
        ...(rh.matcher ? { matcher: rh.matcher } : {}),
        command: rh.command,
        ...(targetPath ? { targetPath } : {}),
        ...(targetExists !== undefined ? { targetExists } : {}),
        toolGroup,
        ...(src.profile ? { profile: src.profile } : {}),
        ...(src.profilePath ? { profilePath: src.profilePath } : {}),
        configPath: src.filePath,
        broken,
      };

      const exposure: ProfiledPrimitiveExposure = {
        harnessId: effectiveHarness,
        scope: src.scope,
        path: src.filePath,
        detail: `${toolGroup} · ${rh.event}${rh.matcher ? ` [${rh.matcher}]` : ""}`,
        linkType,
        ...(src.profile ? { profile: src.profile } : {}),
        ...(src.profilePath ? { profilePath: src.profilePath } : {}),
      };

      const detailParts = [
        toolGroup,
        rh.matcher ? `matcher=${rh.matcher}` : undefined,
        broken ? "BROKEN TARGET" : undefined,
      ].filter(Boolean);

      const hookEntry: ScannedHookEntry = {
        id: `${effectiveHarness}:hook:${rh.event}:${toolGroup}:${hash}`,
        kind: "hook",
        name: `${rh.event} (${toolGroup})`,
        harnessId: effectiveHarness,
        path: src.filePath,
        detail: detailParts.join(" · "),
        scope: src.scope,
        owningManager,
        exposures: [exposure],
        hasDrift: false,
        estimatedTokens: estimateTokensFromText(rh.command),
        ...(src.profile ? { profile: src.profile } : {}),
        hook: hookDetails,
      };
      hooks.push(hookEntry);
    }
  }

  const openCodePath = path.join(home, ".config", "opencode", "opencode.json");
  const openCodeData = await readJsonSafe(openCodePath);
  const rawLsp = openCodeData?.["lsp"];
  if (rawLsp && typeof rawLsp === "object" && !Array.isArray(rawLsp)) {
    for (const [lang, cfg] of Object.entries(rawLsp as Record<string, unknown>)) {
      const detail = cfg && typeof cfg === "object" ? "configured" : String(cfg);
      lsps.push({
        id: `opencode:lsp:${lang}`,
        kind: "lsp",
        name: lang,
        harnessId: "opencode",
        path: openCodePath,
        detail,
        scope: "global",
        owningManager: inferPrimitiveManager(openCodePath, apmManagedNames, lang),
        exposures: [{ harnessId: "opencode", scope: "global", path: openCodePath, detail }],
        hasDrift: false,
        estimatedTokens: estimateTokensFromText(JSON.stringify(cfg ?? detail)),
      });
    }
  }

  const finalCommands = annotatePrimitiveDuplicates(commands, normalizedContentHashes).sort(
    (a, b) => a.name.localeCompare(b.name),
  );
  const finalPrompts = annotatePrimitiveDuplicates(prompts, normalizedContentHashes).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const finalHooks = hooks.sort((a, b) => a.name.localeCompare(b.name));
  const finalLsps = annotatePrimitiveDuplicates(lsps, normalizedContentHashes).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  const allEntries = [
    ...mcpServers,
    ...finalCommands,
    ...finalPrompts,
    ...finalHooks,
    ...finalLsps,
  ];
  const summary = {
    totalPrimitives: allEntries.length,
    driftedCount: allEntries.filter((e) => e.hasDrift).length,
    totalEstimatedTokens: allEntries.reduce((sum, e) => sum + e.estimatedTokens, 0),
  };

  return {
    scannedAt: new Date().toISOString(),
    mcpServers,
    commands: finalCommands,
    prompts: finalPrompts,
    hooks: finalHooks,
    lsps: finalLsps,
    summary,
  };
}

export class PrimitivesScannerAdapter implements PrimitivesScannerPort {
  scan(options?: ScanPrimitivesOptions): Promise<PrimitivesSnapshot> {
    return scanPrimitives(options);
  }
}
