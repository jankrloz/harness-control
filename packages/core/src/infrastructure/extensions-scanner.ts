import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  HarnessId,
  McpServerEntry,
  PackageManager,
  PrimitiveEntry,
  PrimitiveExposure,
  PrimitivesSnapshot,
  SessionDetail,
  SessionMessage,
  SessionSummary,
  UsageDailyBucket,
  UsageDashboardSnapshot,
  UsageHarnessBreakdown,
  UsageHourlyBucket,
  UsageModelBreakdown,
  UsageRequestLog,
} from "../domain/index.js";
import { discoverClaudeConfigDirs } from "./harness-registry.js";

export interface HarnessProfileRef {
  readonly harnessId: HarnessId;
  readonly name: string;
  readonly path: string;
}

export interface ScanPrimitivesOptions {
  readonly homeOverride?: string;
  readonly workspaceRoots?: readonly string[];
  readonly maxScanDepth?: number;
  readonly profiles?: readonly HarnessProfileRef[];
}

export interface ScanSessionsOptions {
  readonly homeOverride?: string;
  readonly limit?: number;
  readonly profiles?: readonly HarnessProfileRef[];
}

export interface ScanUsageMetricsOptions {
  readonly homeOverride?: string;
  readonly profiles?: readonly HarnessProfileRef[];
  readonly maxFilesPerHarness?: number;
}

export interface ScannedHookDetails {
  readonly event: string;
  readonly matcher?: string;
  readonly command: string;
  readonly targetPath?: string;
  readonly targetExists?: boolean;
  readonly toolGroup?: string;
  readonly profile?: string;
  readonly profilePath?: string;
  readonly configPath?: string;
  readonly broken?: boolean;
}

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

const HOOK_META_KEYS = new Set(["version", "$schema", "description", "name", "_apm_source"]);

const SHELL_ONLY_TOKENS = new Set([
  "bash",
  "sh",
  "zsh",
  "dash",
  "ksh",
  "fish",
  "env",
  "node",
  "python",
  "python3",
  "ruby",
  "perl",
  "cat",
  "printf",
  "echo",
  "true",
  "false",
  "exit",
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "case",
  "esac",
  "trap",
  "exec",
  "command",
  "/bin/sh",
  "/bin/bash",
  "/bin/zsh",
  "/bin/cat",
  "/usr/bin/env",
  "/usr/bin/printf",
]);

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

function inferPrimitiveManager(
  filePath: string,
  apmManagedNames?: Set<string>,
  name?: string,
  command?: string,
  apmSource?: string,
): PackageManager {
  if (apmSource) return "apm";
  if (filePath.endsWith("apm-hooks.json")) return "apm";
  if (name && apmManagedNames?.has(name.toLowerCase())) return "apm";
  const combined = `${filePath}\n${command ?? ""}`;
  if (
    combined.includes("/.apm/") ||
    combined.includes("/apm_modules/") ||
    /\/hooks\/(?:engineering|kanon|core)\/hooks\//.test(combined)
  ) {
    return "apm";
  }
  if (
    filePath.includes("/.claude/plugins") ||
    /\/\.claude-[^/]+\/plugins/.test(filePath) ||
    filePath.includes("/plugins/marketplaces")
  ) {
    return "claude-plugin";
  }
  if (filePath.includes("/.gemini/extensions")) return "gemini-extension";
  return "manual";
}

function estimateTokensFromText(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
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

function extractNormalizedPromptOrCommandContent(filePath: string, rawContent: string): string {
  let body = rawContent;
  if (filePath.toLowerCase().endsWith(".toml")) {
    const tripleDouble = rawContent.match(/prompt\s*=\s*"""([\s\S]*?)"""/);
    const tripleSingle = rawContent.match(/prompt\s*=\s*'''([\s\S]*?)'''/);
    const basicString = rawContent.match(/prompt\s*=\s*("(?:[^"\\]|\\.)*")/);
    const literalString = rawContent.match(/prompt\s*=\s*'([^']*)'/);

    if (tripleDouble?.[1] !== undefined) {
      body = tripleDouble[1];
    } else if (tripleSingle?.[1] !== undefined) {
      body = tripleSingle[1];
    } else if (basicString?.[1] !== undefined) {
      try {
        body = JSON.parse(basicString[1]) as string;
      } catch {
        body = basicString[1].slice(1, -1);
      }
    } else if (literalString?.[1] !== undefined) {
      body = literalString[1];
    }
  } else {
    body = rawContent.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  }

  return body
    .replace(/\r\n/g, "\n")
    .replace(/\$ARGUMENTS/g, "{{args}}")
    .trim();
}

function inferPluginRoots(configPath: string): string[] {
  const normalized = configPath.replace(/\\/g, "/");
  if (!normalized.includes("/plugins/")) return [];
  const dir = path.dirname(configPath);
  const roots: string[] = [];
  if (path.basename(dir) === "hooks") {
    const parent = path.dirname(dir);
    roots.push(parent);
    if (path.basename(parent) === "com.anthropic.claude-code") {
      roots.push(path.dirname(parent));
    }
  } else {
    roots.push(dir);
  }
  return roots;
}

function inferHookToolGroup(
  command: string,
  configPath: string,
  targetPath?: string,
  apmSource?: string,
): string {
  const haystack = `${command}\n${targetPath ?? ""}\n${configPath}\n${apmSource ?? ""}`;
  if (/orca-agent-hook|\.orca\/|ORCA_PANE_KEY|ORCA_AGENT_HOOK/i.test(haystack)) return "orca";
  if (/vibe-island/i.test(haystack)) return "vibe-island";
  if (/OpenIsland|open-island/i.test(haystack)) return "open-island";
  if (/keepresso/i.test(haystack)) return "keepresso";
  if (/superset|SUPERSET_HOME_DIR/i.test(haystack)) return "superset";
  if (/tokenade/i.test(haystack)) return "tokenade";
  if (/PASEO_HOOK_CLI|PASEO_TERMINAL_ID|\bpaseo\b/i.test(haystack)) return "paseo";
  if (/codebase-memory-mcp/i.test(haystack)) return "codebase-memory";

  const hookPkgMatch = haystack.match(/\/hooks\/([a-zA-Z0-9._-]+)\/hooks\//);
  if (hookPkgMatch?.[1]) return hookPkgMatch[1].toLowerCase();

  if (apmSource) {
    const apmPart = apmSource.split("/").pop()?.trim();
    if (apmPart) return apmPart.toLowerCase();
    return "apm";
  }
  if (configPath.endsWith("apm-hooks.json")) return "apm";

  const kiroHookBase = path.basename(configPath, ".json");
  if (configPath.includes("/.kiro/hooks/")) {
    const prefix = kiroHookBase.match(/^([a-zA-Z0-9_-]+?)-hooks-/);
    if (prefix?.[1]) return prefix[1].toLowerCase();
  }

  if (configPath.includes("/plugins/")) {
    const cacheMatch = configPath.match(/\/plugins\/cache\/[^/]+\/([^/]+)\//);
    if (cacheMatch?.[1]) return cacheMatch[1];
    const mktMatch = configPath.match(
      /\/plugins\/marketplaces\/[^/]+\/(?:plugins|skills)\/([^/]+)\//,
    );
    if (mktMatch?.[1]) return mktMatch[1];
    return "claude-plugin";
  }

  if (targetPath) {
    const base = path.basename(targetPath).replace(/\.(sh|js|mjs|cjs|py|ts)$/i, "");
    if (base && !SHELL_ONLY_TOKENS.has(base)) return base;
  }

  return "custom";
}

function expandHookVars(
  raw: string,
  home: string,
  pluginRoot?: string,
  projectRoot?: string,
): string {
  let out = raw
    .replace(/\$\{HOME-\}/g, home)
    .replace(/\$\{HOME\}/g, home)
    .replace(/\$HOME\b/g, home);

  if (pluginRoot) {
    out = out
      .replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, pluginRoot)
      .replace(/\$CLAUDE_PLUGIN_ROOT\b/g, pluginRoot);
  }

  const supersetHome = process.env["SUPERSET_HOME_DIR"] || path.join(home, ".superset");
  out = out
    .replace(/\$\{SUPERSET_HOME_DIR-\}/g, supersetHome)
    .replace(/\$\{SUPERSET_HOME_DIR\}/g, supersetHome)
    .replace(/\$SUPERSET_HOME_DIR\b/g, supersetHome);

  if (projectRoot) {
    out = out.replace(/^\.(?=\/|\.(?:claude|cursor|gemini|kiro|codex)\b)/, projectRoot);
  }

  return out;
}

function isValidHookPathToken(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (/[|*<>;&`\n]/.test(trimmed)) return false;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return false;
  return (
    trimmed.startsWith("/") ||
    trimmed.startsWith("~/") ||
    trimmed.startsWith("./") ||
    /^\.(?:claude|cursor|gemini|kiro|codex)\//.test(trimmed)
  );
}

function extractPathCandidates(
  command: string,
  home: string,
  pluginRoots: readonly string[],
  projectRoot?: string,
): string[] {
  // Collapse bash single-quote escapes '"'"' used inside `/bin/sh -c '...'` wrappers
  const unescaped = command.replace(/'"'"'/g, "'");
  const variants =
    pluginRoots.length > 0
      ? pluginRoots.map((pr) => expandHookVars(unescaped, home, pr, projectRoot))
      : [expandHookVars(unescaped, home, undefined, projectRoot)];
  const candidates: string[] = [];

  const addCandidate = (raw: string) => {
    let clean = raw.trim().replace(/^['"]|['"]$/g, "");
    if (!isValidHookPathToken(clean)) return;
    if (clean.startsWith("~/")) {
      clean = path.join(home, clean.slice(2));
    }
    if (clean.endsWith(".cmd")) return; // Ignore Windows fallback branch on macOS/POSIX
    if (clean.includes("msys") || clean.includes("cygwin") || clean.includes("win32")) return;
    if (clean.startsWith("/dev/")) return;
    if (clean.includes("${") || /\$[A-Za-z_]/.test(clean)) return; // Skip unexpanded env var templates
    const base = path.basename(clean);
    if (
      SHELL_ONLY_TOKENS.has(clean) ||
      (clean.startsWith("/bin/") && SHELL_ONLY_TOKENS.has(clean))
    ) {
      return;
    }
    if (
      SHELL_ONLY_TOKENS.has(base) &&
      (clean.startsWith("/bin/") || clean.startsWith("/usr/bin/"))
    ) {
      return;
    }
    // Resolve relative project-local script paths like `.cursor/skills/...`
    if (!path.isAbsolute(clean) && projectRoot) {
      clean = path.resolve(projectRoot, clean);
    }
    if (path.isAbsolute(clean) && !candidates.includes(clean)) {
      candidates.push(clean);
    }
  };

  for (const expanded of variants) {
    // Match double-quoted and single-quoted path-like strings (including nested shell -c bodies)
    for (const m of expanded.matchAll(/"([^"\n]+)"|'([^'\n]+)'/g)) {
      const val = m[1] ?? m[2];
      if (!val) continue;
      if (val.includes("&&") || val.includes("||") || val.includes(";")) {
        for (const inner of val.matchAll(/"([^"\n]+)"|(\/[A-Za-z0-9._/@+-]+)/g)) {
          const iv = inner[1] ?? inner[2];
          if (iv) addCandidate(iv);
        }
        continue;
      }
      // Quoted value may contain `/path --arg`
      const firstPart =
        val.startsWith("/") || val.startsWith(".") ? (val.split(/\s+(?=--|-)/)[0] ?? val) : val;
      if (!firstPart.includes("=")) {
        addCandidate(firstPart);
      }
    }

    // Match unquoted or inner-quoted absolute or dot-relative paths
    for (const m of expanded.matchAll(
      /(?:^|[\s="'])((?:\/|\.(?:claude|cursor|gemini|kiro|codex)\/)[A-Za-z0-9._/@+-]+)/g,
    )) {
      if (m[1]) addCandidate(m[1]);
    }
  }

  // Also check `${PASEO_HOOK_CLI:-paseo}` or bare CLI commands if no path was found
  if (candidates.length === 0) {
    const defaultCliMatch = unescaped.match(/\$\{([A-Z0-9_]+):-([a-zA-Z0-9._-]+)\}/);
    if (defaultCliMatch?.[1] && defaultCliMatch[2]) {
      const envOverride = process.env[defaultCliMatch[1]];
      candidates.push(envOverride || defaultCliMatch[2]);
    }
  }

  return candidates;
}

async function resolveBinaryOnPath(binName: string, home: string): Promise<boolean> {
  if (path.isAbsolute(binName)) return pathExists(binName);
  const pathDirs = (process.env["PATH"] ?? "").split(path.delimiter).filter(Boolean);
  const extraDirs = [path.join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  for (const dir of new Set([...pathDirs, ...extraDirs])) {
    if (await pathExists(path.join(dir, binName))) return true;
  }
  return false;
}

async function resolveHookTarget(
  command: string,
  home: string,
  pluginRoots: readonly string[],
  projectRoot?: string,
): Promise<{ targetPath?: string; targetExists?: boolean }> {
  const candidates = extractPathCandidates(command, home, pluginRoots, projectRoot);
  if (candidates.length === 0) {
    // Check if command is a direct bare executable like `npx ...` or `my-hook-bin --flag`
    const trimmed = command.trim();
    const firstToken = trimmed.split(/\s+/)[0];
    if (
      firstToken &&
      !SHELL_ONLY_TOKENS.has(firstToken) &&
      !/^[A-Z_]+=/i.test(firstToken) &&
      !firstToken.startsWith("[") &&
      !firstToken.startsWith(":") &&
      /^[a-zA-Z0-9._-]+$/.test(firstToken)
    ) {
      const exists = await resolveBinaryOnPath(firstToken, home);
      return { targetPath: firstToken, targetExists: exists };
    }
    return {};
  }

  // Prefer the first existing candidate; otherwise return the first concrete candidate
  for (const candidate of candidates) {
    if (await resolveBinaryOnPath(candidate, home)) {
      return { targetPath: candidate, targetExists: true };
    }
  }

  const firstCandidate = candidates[0];
  return firstCandidate ? { targetPath: firstCandidate, targetExists: false } : {};
}

interface RawParsedHook {
  readonly event: string;
  readonly matcher?: string;
  readonly command: string;
  readonly apmSource?: string;
}

function extractHooksFromJsonObject(
  data: Record<string, unknown>,
  requireHooksKey = false,
): RawParsedHook[] {
  const out: RawParsedHook[] = [];
  const hasHooksObj =
    data["hooks"] && typeof data["hooks"] === "object" && !Array.isArray(data["hooks"]);
  if (requireHooksKey && !hasHooksObj) return out;
  const rootHooks = hasHooksObj ? (data["hooks"] as Record<string, unknown>) : data;

  for (const [event, value] of Object.entries(rootHooks)) {
    if (HOOK_META_KEYS.has(event)) continue;
    if (!Array.isArray(value)) continue;

    for (const item of value) {
      if (typeof item === "string") {
        if (item.trim()) out.push({ event, command: item.trim() });
        continue;
      }
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const groupMatcher = typeof obj["matcher"] === "string" ? obj["matcher"] : undefined;
      const apmSource = typeof obj["_apm_source"] === "string" ? obj["_apm_source"] : undefined;

      if (Array.isArray(obj["hooks"])) {
        for (const sub of obj["hooks"]) {
          if (typeof sub === "string" && sub.trim()) {
            out.push({
              event,
              ...(groupMatcher ? { matcher: groupMatcher } : {}),
              command: sub.trim(),
              ...(apmSource ? { apmSource } : {}),
            });
            continue;
          }
          if (!sub || typeof sub !== "object") continue;
          const subObj = sub as Record<string, unknown>;
          const cmd = typeof subObj["command"] === "string" ? subObj["command"].trim() : "";
          if (!cmd) continue;
          const args = Array.isArray(subObj["args"])
            ? subObj["args"].filter((a): a is string => typeof a === "string").join(" ")
            : "";
          const fullCmd = args ? `${cmd} ${args}` : cmd;
          const matcher = typeof subObj["matcher"] === "string" ? subObj["matcher"] : groupMatcher;
          const subApm =
            typeof subObj["_apm_source"] === "string" ? subObj["_apm_source"] : apmSource;
          out.push({
            event,
            ...(matcher ? { matcher } : {}),
            command: fullCmd,
            ...(subApm ? { apmSource: subApm } : {}),
          });
        }
      } else if (typeof obj["command"] === "string" && obj["command"].trim()) {
        const args = Array.isArray(obj["args"])
          ? obj["args"].filter((a): a is string => typeof a === "string").join(" ")
          : "";
        const fullCmd = args ? `${obj["command"].trim()} ${args}` : obj["command"].trim();
        out.push({
          event,
          ...(groupMatcher ? { matcher: groupMatcher } : {}),
          command: fullCmd,
          ...(apmSource ? { apmSource } : {}),
        });
      }
    }
  }

  return out;
}

function extractHooksFromKiroUnknown(parsed: unknown, fallbackName: string): RawParsedHook[] {
  const items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object"
      ? [parsed]
      : [];
  const out: RawParsedHook[] = [];

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const event =
      (typeof obj["trigger"] === "string" ? obj["trigger"] : undefined) ??
      (typeof obj["event"] === "string" ? obj["event"] : undefined) ??
      fallbackName;
    const matcher = typeof obj["matcher"] === "string" ? obj["matcher"] : undefined;
    const action = obj["action"] as Record<string, unknown> | undefined;
    const cmd =
      (action && typeof action["command"] === "string" ? action["command"] : undefined) ??
      (typeof obj["command"] === "string" ? obj["command"] : undefined);
    if (cmd && cmd.trim()) {
      out.push({
        event,
        ...(matcher ? { matcher } : {}),
        command: cmd.trim(),
      });
    }
  }

  return out;
}

function inferProjectApmHarness(command: string): HarnessId {
  if (/\.codex\b|--source\s+codex/i.test(command)) return "codex";
  if (/\.gemini\b|--source\s+gemini/i.test(command)) return "gemini";
  if (/\.cursor\b|--source\s+cursor/i.test(command)) return "cursor";
  if (/\.kiro\b|--source\s+kiro/i.test(command)) return "kiro";
  return "claude";
}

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

  // Parse Codex TOML [mcp_servers.<name>]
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

  // Commands & Prompts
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

  // Comprehensive Cross-Harness Hook Audit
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

  // LSPs from opencode.json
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

  // Cross-harness duplicate / drift annotation using normalized content hash (never flattening sibling exposures)
  const annotateDuplicates = (entries: PrimitiveEntry[]): PrimitiveEntry[] => {
    const byName = new Map<string, PrimitiveEntry[]>();
    for (const e of entries) {
      const key = e.name.toLowerCase();
      const arr = byName.get(key) ?? [];
      arr.push(e);
      byName.set(key, arr);
    }
    return entries.map((e) => {
      const siblings = byName.get(e.name.toLowerCase()) ?? [e];
      if (siblings.length <= 1) return e;
      const fingerprints = new Set(
        siblings.map((s) => normalizedContentHashes.get(s.id) ?? s.detail ?? s.id),
      );
      const hasDiff = fingerprints.size > 1;
      if (!hasDiff) return e;
      return {
        ...e,
        hasDrift: true,
        driftSummary: `${siblings.length} copies with differing definitions`,
      };
    });
  };

  const finalCommands = annotateDuplicates(commands).sort((a, b) => a.name.localeCompare(b.name));
  const finalPrompts = annotateDuplicates(prompts).sort((a, b) => a.name.localeCompare(b.name));
  const finalHooks = hooks.sort((a, b) => a.name.localeCompare(b.name));
  const finalLsps = annotateDuplicates(lsps).sort((a, b) => a.name.localeCompare(b.name));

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

async function readHead(filePath: string, maxBytes = 262144): Promise<string> {
  try {
    const fh = await fs.open(filePath, "r");
    try {
      const buf = Buffer.alloc(maxBytes);
      const { bytesRead } = await fh.read(buf, 0, maxBytes, 0);
      return buf.subarray(0, bytesRead).toString("utf8");
    } finally {
      await fh.close();
    }
  } catch {
    return "";
  }
}

function stripPromptTags(raw: string): string {
  return raw
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, " ")
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, " ")
    .replace(/<\/?USER_REQUEST>/gi, " ")
    .replace(/^#+\s*/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTextSnippet(rawContent: unknown): string | undefined {
  if (typeof rawContent === "string") {
    const cleaned = stripPromptTags(rawContent);
    return cleaned ? cleaned.slice(0, 96) : undefined;
  }
  if (Array.isArray(rawContent)) {
    for (const block of rawContent) {
      if (block && typeof block === "object") {
        const text = (block as Record<string, unknown>)["text"];
        if (typeof text === "string" && text.trim()) {
          const cleaned = stripPromptTags(text);
          if (cleaned) return cleaned.slice(0, 96);
        }
      }
    }
  }
  return undefined;
}

function normalizeModelName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "<synthetic>") return undefined;
  return trimmed;
}

function isAntigravityDuplicatePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  return (
    path.basename(normalized) === "transcript_full.jsonl" ||
    normalized.includes("/logs/chunks/") ||
    normalized.includes("/chunks/")
  );
}

/**
 * Reconstruct the real filesystem path from Claude's hyphen-encoded project dir name
 * (e.g. `-Users-jc-dev-efex-efex-platform-ifpe`) without splitting hyphenated folder names.
 */
function resolveEncodedClaudeProjectPath(encodedName: string): string | undefined {
  if (!encodedName.startsWith("-")) return undefined;
  const tokens = encodedName.slice(1).split("-");
  if (tokens.length === 0) return undefined;

  const dirCache = new Map<string, string[]>();
  const readDirNames = (dir: string): string[] => {
    const cached = dirCache.get(dir);
    if (cached) return cached;
    try {
      const names = fsSync
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => {
          if (e.isDirectory()) return true;
          if (!e.isSymbolicLink()) return false;
          try {
            return fsSync.statSync(path.join(dir, e.name)).isDirectory();
          } catch {
            return false;
          }
        })
        .map((e) => e.name);
      dirCache.set(dir, names);
      return names;
    } catch {
      dirCache.set(dir, []);
      return [];
    }
  };

  let bestPartialPath: string | undefined;
  let bestPartialIndex = 0;

  const dfs = (currentPath: string, index: number): string | undefined => {
    if (index === tokens.length) return currentPath;
    if (index > bestPartialIndex) {
      bestPartialIndex = index;
      bestPartialPath = currentPath;
    }

    // Handle `--` encoded leading `-` or `.` (e.g. `-private-tmp-claude-501--Users-jc-...` -> `-Users-jc-...`)
    const entries = readDirNames(currentPath);
    if (entries.length === 0) return undefined;

    // Try longest matching directory name first so hyphenated folders take precedence over split folders
    const entryMatches: Array<{ name: string; consumed: number }> = [];
    for (const entry of entries) {
      const encodedEntry = entry.replace(/[/. _]/g, "-");
      const entryTokens = encodedEntry.split("-");
      if (index + entryTokens.length > tokens.length) continue;
      let matched = true;
      for (let j = 0; j < entryTokens.length; j++) {
        if (tokens[index + j] !== entryTokens[j]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        entryMatches.push({ name: entry, consumed: entryTokens.length });
      }
    }

    entryMatches.sort((a, b) => b.consumed - a.consumed);
    for (const m of entryMatches) {
      const nextPath = currentPath === "/" ? `/${m.name}` : path.join(currentPath, m.name);
      const found = dfs(nextPath, index + m.consumed);
      if (found) return found;
    }
    return undefined;
  };

  const exact = dfs("/", 0);
  if (exact) return exact;

  // If the leaf directory was deleted/moved, keep the resolved existing ancestor and join remaining tokens as a leaf name
  if (bestPartialPath && bestPartialPath !== "/" && bestPartialIndex < tokens.length) {
    const rest = tokens.slice(bestPartialIndex).filter(Boolean).join("-");
    return rest ? path.join(bestPartialPath, rest) : bestPartialPath;
  }

  return undefined;
}

interface SessionSourceRoot {
  readonly dir: string;
  readonly harness: HarnessId;
  readonly depth: number;
  readonly ext: ".jsonl" | ".json";
  readonly predicate?: (fullPath: string, name: string) => boolean;
}

export async function scanSessions(
  homeOrOptions?: string | ScanSessionsOptions,
  limitArg = 250,
): Promise<SessionSummary[]> {
  const opts: ScanSessionsOptions =
    typeof homeOrOptions === "string"
      ? { homeOverride: homeOrOptions, limit: limitArg }
      : { ...homeOrOptions };

  const home = opts.homeOverride ?? os.homedir();
  const limit = opts.limit ?? limitArg;
  const codexHome =
    !opts.homeOverride && process.env["CODEX_HOME"]
      ? process.env["CODEX_HOME"]
      : path.join(home, ".codex");
  const claudeDirs = buildProfileDirList(discoverClaudeConfigDirs(home), opts.profiles, "claude");
  const codexDirs = buildProfileDirList([codexHome], opts.profiles, "codex");

  const roots: SessionSourceRoot[] = [
    ...claudeDirs.map((d) => ({
      dir: path.join(d, "projects"),
      harness: "claude" as HarnessId,
      depth: 2,
      ext: ".jsonl" as const,
    })),
    ...codexDirs.map((d) => ({
      dir: path.join(d, "sessions"),
      harness: "codex" as HarnessId,
      depth: 4,
      ext: ".jsonl" as const,
    })),
    {
      dir: path.join(home, ".gemini", "antigravity", "brain"),
      harness: "antigravity",
      depth: 4,
      ext: ".jsonl",
      predicate: (full) => !isAntigravityDuplicatePath(full),
    },
    {
      dir: path.join(home, ".gemini", "antigravity-cli", "brain"),
      harness: "antigravity",
      depth: 4,
      ext: ".jsonl",
      predicate: (full) => !isAntigravityDuplicatePath(full),
    },
    {
      dir: path.join(home, ".gemini", "tmp"),
      harness: "gemini",
      depth: 4,
      ext: ".jsonl",
      predicate: (_full, name) => name.startsWith("session-"),
    },
    {
      dir: path.join(home, ".cursor", "acp-sessions"),
      harness: "cursor",
      depth: 2,
      ext: ".json",
      predicate: (_full, name) => name === "meta.json",
    },
    {
      dir: path.join(home, ".pi", "agent", "sessions"),
      harness: "pi",
      depth: 3,
      ext: ".jsonl",
    },
    {
      dir: path.join(home, ".kiro", "sessions"),
      harness: "kiro",
      depth: 3,
      ext: ".jsonl",
    },
    {
      dir: path.join(home, ".kiro", "sessions"),
      harness: "kiro",
      depth: 3,
      ext: ".json",
    },
  ];

  const filesByHarness = new Map<
    HarnessId,
    Array<{ file: string; mtimeMs: number; harness: HarnessId }>
  >();
  for (const r of roots) {
    const found = await collectFilesRecursive(r.dir, r.depth, r.ext, r.predicate);
    if (found.length === 0) continue;
    const bucket = filesByHarness.get(r.harness) ?? [];
    for (const item of found) {
      bucket.push({ ...item, harness: r.harness });
    }
    filesByHarness.set(r.harness, bucket);
  }

  // Balanced per-harness allocation so high-volume harnesses (Claude/AG) don't starve others
  const activeHarnesses = Array.from(filesByHarness.keys());
  const selected: Array<{ file: string; mtimeMs: number; harness: HarnessId }> = [];
  const selectedPaths = new Set<string>();
  const overflow: Array<{ file: string; mtimeMs: number; harness: HarnessId }> = [];

  if (activeHarnesses.length > 0) {
    const perHarnessQuota = Math.max(10, Math.floor(limit / activeHarnesses.length));
    for (const h of activeHarnesses) {
      const bucket = filesByHarness.get(h)!;
      bucket.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (let i = 0; i < bucket.length; i++) {
        const item = bucket[i]!;
        if (i < perHarnessQuota && selected.length < limit) {
          selected.push(item);
          selectedPaths.add(item.file);
        } else {
          overflow.push(item);
        }
      }
    }
  }

  if (selected.length < limit && overflow.length > 0) {
    overflow.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const item of overflow) {
      if (selected.length >= limit) break;
      if (!selectedPaths.has(item.file)) {
        selected.push(item);
        selectedPaths.add(item.file);
      }
    }
  }

  selected.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const sessionsByKey = new Map<string, { summary: SessionSummary; mtimeMs: number }>();

  for (const item of selected) {
    if (item.file.endsWith(".json")) {
      const data = await readJsonSafe(item.file);
      if (!data) continue;
      const sessionId =
        typeof data["session_id"] === "string"
          ? data["session_id"]
          : path.basename(item.file) === "meta.json"
            ? path.basename(path.dirname(item.file))
            : path.basename(item.file, ".json");
      const projectFolder = typeof data["cwd"] === "string" ? data["cwd"] : undefined;
      const title =
        typeof data["title"] === "string" && data["title"].trim()
          ? data["title"].trim()
          : projectFolder
            ? path.basename(projectFolder)
            : sessionId;
      const updatedAtRaw = typeof data["updated_at"] === "string" ? data["updated_at"] : undefined;
      const updatedAt = updatedAtRaw || new Date(item.mtimeMs).toISOString();
      const dedupKey = `${item.harness}:${sessionId}`;
      const existing = sessionsByKey.get(dedupKey);
      if (!existing || item.mtimeMs > existing.mtimeMs) {
        sessionsByKey.set(dedupKey, {
          mtimeMs: item.mtimeMs,
          summary: {
            id: sessionId,
            harnessId: item.harness,
            title,
            ...(projectFolder ? { projectFolder } : {}),
            updatedAt,
            messageCount: 1,
            transcriptPath: item.file,
          },
        });
      }
      continue;
    }

    const head = await readHead(item.file, 1048576);
    const lines = head.split(/\r?\n/).filter((l) => l.trim().length > 0);
    let title: string | undefined;
    let projectFolder: string | undefined;
    let model: string | undefined;
    let sessionId: string | undefined;

    for (const line of lines.slice(0, 200)) {
      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (!sessionId && typeof obj["sessionId"] === "string") {
        sessionId = obj["sessionId"];
      } else if (!sessionId && obj["type"] === "session" && typeof obj["id"] === "string") {
        sessionId = obj["id"];
      }
      if (!projectFolder && typeof obj["cwd"] === "string") {
        projectFolder = obj["cwd"];
      }
      if (!model) {
        model = normalizeModelName(obj["model"]) ?? normalizeModelName(obj["modelId"]);
      }

      const payload = obj["payload"] as Record<string, unknown> | undefined;
      if (payload && typeof payload === "object") {
        if (!sessionId && typeof payload["id"] === "string") sessionId = payload["id"];
        if (!sessionId && typeof payload["session_id"] === "string")
          sessionId = payload["session_id"];
        if (!projectFolder && typeof payload["cwd"] === "string") projectFolder = payload["cwd"];
        if (!model) {
          const threadSettings = payload["thread_settings"] as Record<string, unknown> | undefined;
          model =
            normalizeModelName(payload["model"]) ?? normalizeModelName(threadSettings?.["model"]);
        }
        if (!title) {
          if (payload["type"] === "user_message" && typeof payload["message"] === "string") {
            title = extractTextSnippet(payload["message"]);
          } else if (payload["role"] === "user") {
            const snippet = extractTextSnippet(payload["content"]);
            if (snippet && !snippet.startsWith("# AGENTS.md instructions")) {
              title = snippet;
            }
          }
        }
      }

      const msg = obj["message"] as Record<string, unknown> | undefined;
      if (!model && msg) {
        model = normalizeModelName(msg["model"]);
      }
      if (!title) {
        const role = obj["role"] ?? obj["type"] ?? msg?.["role"];
        if (role === "user" || role === "USER_INPUT") {
          title = extractTextSnippet(obj["content"]) ?? extractTextSnippet(msg?.["content"]);
        }
      }

      // Gemini CLI `$set.messages`
      const setObj = obj["$set"] as Record<string, unknown> | undefined;
      if (!title && setObj && Array.isArray(setObj["messages"])) {
        for (const gm of setObj["messages"]) {
          if (!gm || typeof gm !== "object") continue;
          const gmObj = gm as Record<string, unknown>;
          if (gmObj["type"] === "user") {
            const candidate = extractTextSnippet(gmObj["content"]);
            if (
              candidate &&
              !candidate.startsWith("<session_context>") &&
              !candidate.startsWith("<hook_context>")
            ) {
              title = candidate;
              break;
            }
          }
        }
      }

      if (title && projectFolder && model && sessionId) break;
    }

    const baseId = path.basename(item.file, ".jsonl");
    if (!sessionId) {
      if (item.harness === "antigravity" && baseId === "transcript") {
        // .../<uuid>/.system_generated/logs/transcript.jsonl
        sessionId = path.basename(path.dirname(path.dirname(path.dirname(item.file))));
      } else {
        sessionId = baseId;
      }
    }

    const parentName = path.basename(path.dirname(item.file));
    if (!projectFolder && item.harness === "claude" && parentName.startsWith("-")) {
      projectFolder = resolveEncodedClaudeProjectPath(parentName);
    }

    const dedupKey = `${item.harness}:${sessionId}`;
    const existing = sessionsByKey.get(dedupKey);
    const isBetterFile =
      !existing ||
      (path.basename(item.file) === "transcript.jsonl" &&
        path.basename(existing.summary.transcriptPath) !== "transcript.jsonl") ||
      item.mtimeMs > existing.mtimeMs;

    if (isBetterFile) {
      sessionsByKey.set(dedupKey, {
        mtimeMs: item.mtimeMs,
        summary: {
          id: sessionId,
          harnessId: item.harness,
          title: title ?? (projectFolder ? path.basename(projectFolder) : sessionId),
          ...(projectFolder ? { projectFolder } : {}),
          updatedAt: new Date(item.mtimeMs).toISOString(),
          messageCount: lines.length,
          ...(model ? { model } : {}),
          transcriptPath: item.file,
        },
      });
    }
  }

  return Array.from(sessionsByKey.values())
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, limit)
    .map((entry) => entry.summary);
}

function extractFullText(rawContent: unknown): string {
  if (typeof rawContent === "string") return rawContent.trim();
  if (Array.isArray(rawContent)) {
    return rawContent
      .map((b) =>
        b && typeof b === "object" && typeof (b as Record<string, unknown>)["text"] === "string"
          ? String((b as Record<string, unknown>)["text"])
          : "",
      )
      .filter(Boolean)
      .join("\n\n")
      .trim();
  }
  return "";
}

interface ParsedUsageLine {
  readonly dedupKey?: string;
  readonly model?: string;
  readonly timestamp?: string;
  readonly rawInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly effectiveInputTokens: number;
  readonly totalTokens: number;
  readonly costUsd: number;
}

function extractUsageFromRecord(
  obj: Record<string, unknown>,
  fallbackModel: string,
  defaultHarness: HarnessId,
): ParsedUsageLine | null {
  const msg = obj["message"] as Record<string, unknown> | undefined;
  const payload = obj["payload"] as Record<string, unknown> | undefined;

  // Codex `token_usage_record` carries `payload.usage` (where `input_tokens` includes `cached_input_tokens`)
  const isCodexTokenUsageRecord =
    obj["type"] === "token_usage_record" && payload && typeof payload["usage"] === "object";
  if (isCodexTokenUsageRecord) {
    const usage = payload["usage"] as Record<string, unknown>;
    const rawTotalIn = Number(usage["input_tokens"] ?? 0);
    const cacheReadTokens = Number(usage["cached_input_tokens"] ?? 0);
    const cacheCreationTokens = Number(usage["cache_write_input_tokens"] ?? 0);
    const outputTokens = Number(usage["output_tokens"] ?? 0);
    const uncachedInput = Math.max(0, rawTotalIn - cacheReadTokens);
    const effectiveInputTokens = uncachedInput + cacheCreationTokens;
    const totalTokens = uncachedInput + cacheCreationTokens + outputTokens + cacheReadTokens;
    if (totalTokens === 0) return null;

    const model =
      normalizeModelName(payload["model"]) ?? normalizeModelName(obj["model"]) ?? fallbackModel;
    const responseId =
      typeof payload["response_id"] === "string" ? payload["response_id"] : undefined;
    const timestamp = typeof obj["timestamp"] === "string" ? obj["timestamp"] : undefined;

    return {
      ...(responseId ? { dedupKey: `codex:${responseId}` } : {}),
      model,
      ...(timestamp ? { timestamp } : {}),
      rawInputTokens: uncachedInput,
      cacheCreationTokens,
      outputTokens,
      cacheReadTokens,
      effectiveInputTokens,
      totalTokens,
      costUsd: estimateCostUsd(
        model,
        uncachedInput,
        outputTokens,
        cacheReadTokens,
        cacheCreationTokens,
      ),
    };
  }

  // Standard / Claude (`message.usage`), Pi (`message.usage` with `input`/`output`/`cacheRead`/`cacheWrite`), or Antigravity (top-level tokens)
  const usage = (msg?.["usage"] ?? obj["usage"]) as Record<string, unknown> | undefined;
  if (
    !usage &&
    obj["input_tokens"] === undefined &&
    obj["output_tokens"] === undefined &&
    obj["cache_read_tokens"] === undefined
  ) {
    return null;
  }

  const rawInputTokens = Number(
    usage?.["input_tokens"] ?? usage?.["input"] ?? obj["input_tokens"] ?? 0,
  );
  const cacheCreationTokens = Number(
    usage?.["cache_creation_input_tokens"] ??
      usage?.["cache_write_input_tokens"] ??
      usage?.["cacheWrite"] ??
      obj["cache_creation_input_tokens"] ??
      0,
  );
  const outputTokens = Number(
    usage?.["output_tokens"] ?? usage?.["output"] ?? obj["output_tokens"] ?? 0,
  );
  const cacheReadTokens = Number(
    usage?.["cache_read_input_tokens"] ??
      usage?.["cached_input_tokens"] ??
      usage?.["cacheRead"] ??
      obj["cache_read_tokens"] ??
      0,
  );

  const effectiveInputTokens = rawInputTokens + cacheCreationTokens;
  const totalTokens = effectiveInputTokens + outputTokens + cacheReadTokens;
  if (totalTokens === 0) return null;

  const model =
    normalizeModelName(msg?.["model"]) ??
    normalizeModelName(obj["model"]) ??
    fallbackModel ??
    `${defaultHarness}-default`;

  const msgId =
    (typeof msg?.["id"] === "string" ? msg["id"] : undefined) ??
    (typeof msg?.["responseId"] === "string" ? msg["responseId"] : undefined);

  const timestamp =
    (typeof obj["timestamp"] === "string" ? obj["timestamp"] : undefined) ??
    (typeof obj["created_at"] === "string" ? obj["created_at"] : undefined);

  return {
    ...(msgId ? { dedupKey: `${defaultHarness}:${msgId}` } : {}),
    model,
    ...(timestamp ? { timestamp } : {}),
    rawInputTokens,
    cacheCreationTokens,
    outputTokens,
    cacheReadTokens,
    effectiveInputTokens,
    totalTokens,
    costUsd: estimateCostUsd(
      model,
      rawInputTokens,
      outputTokens,
      cacheReadTokens,
      cacheCreationTokens,
    ),
  };
}

export async function getSessionDetail(
  transcriptPath: string,
  harnessId: HarnessId,
): Promise<SessionDetail> {
  const st = await fs.stat(transcriptPath).catch(() => null);

  if (transcriptPath.endsWith(".json")) {
    const data = await readJsonSafe(transcriptPath);
    const sessionId =
      (typeof data?.["session_id"] === "string" ? data["session_id"] : undefined) ??
      (path.basename(transcriptPath) === "meta.json"
        ? path.basename(path.dirname(transcriptPath))
        : path.basename(transcriptPath, ".json"));
    const projectFolder = typeof data?.["cwd"] === "string" ? data["cwd"] : undefined;
    const title =
      typeof data?.["title"] === "string" && data["title"].trim()
        ? data["title"].trim()
        : projectFolder
          ? path.basename(projectFolder)
          : sessionId;
    const updatedAt =
      (typeof data?.["updated_at"] === "string" ? data["updated_at"] : undefined) ??
      (st ? new Date(st.mtimeMs).toISOString() : new Date().toISOString());
    return {
      id: sessionId,
      harnessId,
      title,
      ...(projectFolder ? { projectFolder } : {}),
      transcriptPath,
      updatedAt,
      promptCount: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      messages: [],
    };
  }

  const raw = await fs.readFile(transcriptPath, "utf8").catch(() => "");
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);

  let sessionId: string | undefined;
  let projectFolder: string | undefined;
  let model: string | undefined;
  let title: string | undefined;
  let promptCount = 0;
  let anonTokens = 0;
  let anonCost = 0;
  const dedupedUsage = new Map<string, ParsedUsageLine>();
  const messages: SessionMessage[] = [];

  for (const line of lines) {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (!sessionId && typeof obj["sessionId"] === "string") sessionId = obj["sessionId"];
    else if (!sessionId && obj["type"] === "session" && typeof obj["id"] === "string")
      sessionId = obj["id"];
    if (!projectFolder && typeof obj["cwd"] === "string") projectFolder = obj["cwd"];

    const payload = obj["payload"] as Record<string, unknown> | undefined;
    if (payload && typeof payload === "object") {
      if (!sessionId && typeof payload["id"] === "string") sessionId = payload["id"];
      if (!sessionId && typeof payload["session_id"] === "string")
        sessionId = payload["session_id"];
      if (!projectFolder && typeof payload["cwd"] === "string") projectFolder = payload["cwd"];
      const threadSettings = payload["thread_settings"] as Record<string, unknown> | undefined;
      const payloadModel =
        normalizeModelName(payload["model"]) ?? normalizeModelName(threadSettings?.["model"]);
      if (payloadModel) model = payloadModel;
    }

    const msg = obj["message"] as Record<string, unknown> | undefined;
    const msgModel =
      normalizeModelName(msg?.["model"]) ??
      normalizeModelName(obj["model"]) ??
      normalizeModelName(obj["modelId"]);
    if (msgModel) model = msgModel;

    const parsedUsage = extractUsageFromRecord(obj, model ?? `${harnessId}-default`, harnessId);
    let stepTokensForMsg = 0;
    if (parsedUsage) {
      if (parsedUsage.dedupKey) {
        const prev = dedupedUsage.get(parsedUsage.dedupKey);
        if (!prev || parsedUsage.totalTokens >= prev.totalTokens) {
          dedupedUsage.set(parsedUsage.dedupKey, parsedUsage);
        }
        if (!prev) stepTokensForMsg = parsedUsage.totalTokens;
      } else {
        anonTokens += parsedUsage.totalTokens;
        anonCost += parsedUsage.costUsd;
        stepTokensForMsg = parsedUsage.totalTokens;
      }
    }

    const timestamp =
      (typeof obj["timestamp"] === "string" ? obj["timestamp"] : undefined) ??
      (typeof obj["created_at"] === "string" ? obj["created_at"] : undefined);

    const roleRaw = obj["role"] ?? obj["type"] ?? msg?.["role"] ?? payload?.["role"];
    let role: "user" | "assistant" | "system" | null = null;
    let text = "";

    if (roleRaw === "user" || roleRaw === "USER_INPUT") {
      role = "user";
      text = stripPromptTags(
        extractFullText(obj["content"]) ||
          extractFullText(msg?.["content"]) ||
          extractFullText(payload?.["content"]),
      );
    } else if (payload?.["type"] === "user_message" && typeof payload["message"] === "string") {
      role = "user";
      text = stripPromptTags(payload["message"]);
    } else if (roleRaw === "assistant" || roleRaw === "PLANNER_RESPONSE") {
      role = "assistant";
      text =
        extractFullText(obj["content"]) ||
        extractFullText(msg?.["content"]) ||
        extractFullText(payload?.["content"]);
    }

    if (role && text) {
      if (role === "user") {
        promptCount += 1;
        if (!title) title = text.slice(0, 96);
      }
      messages.push({
        role,
        ...(timestamp ? { timestamp } : {}),
        ...(msgModel ? { model: msgModel } : {}),
        ...(stepTokensForMsg > 0 ? { tokens: stepTokensForMsg } : {}),
        content: text.slice(0, 4000),
      });
    }
  }

  let totalTokens = anonTokens;
  let totalCost = anonCost;
  for (const rec of dedupedUsage.values()) {
    totalTokens += rec.totalTokens;
    totalCost += rec.costUsd;
  }

  const baseId = path.basename(transcriptPath, ".jsonl");
  if (!sessionId) {
    sessionId =
      harnessId === "antigravity" && baseId === "transcript"
        ? path.basename(path.dirname(path.dirname(path.dirname(transcriptPath))))
        : baseId;
  }

  return {
    id: sessionId,
    harnessId,
    title: title ?? (projectFolder ? path.basename(projectFolder) : sessionId),
    ...(projectFolder ? { projectFolder } : {}),
    transcriptPath,
    updatedAt: st ? new Date(st.mtimeMs).toISOString() : new Date().toISOString(),
    ...(model ? { model } : {}),
    promptCount,
    totalTokens,
    estimatedCostUsd: Math.round(totalCost * 10000) / 10000,
    messages: messages.slice(-120),
  };
}

interface ModelPricing {
  readonly inPerM: number;
  readonly outPerM: number;
  readonly cacheReadMultiplier: number;
  readonly cacheWriteMultiplier: number;
}

function getModelPricing(model: string): ModelPricing {
  const m = model.toLowerCase();

  // Claude models
  if (m.includes("claude") || m.includes("opus") || m.includes("sonnet") || m.includes("haiku")) {
    if (m.includes("opus")) {
      // Opus 4.5 / 4.6 / 5.x vs Opus 3 / 4.0 / 4.1
      const isModernOpus = /opus[-_.]?(4[-_.]?[5-9]|[5-9])/.test(m);
      return isModernOpus
        ? { inPerM: 5, outPerM: 25, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 }
        : { inPerM: 15, outPerM: 75, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 };
    }
    if (m.includes("haiku")) {
      const isModernHaiku = /haiku[-_.]?(4[-_.]?[5-9]|[5-9])/.test(m);
      return isModernHaiku
        ? { inPerM: 1, outPerM: 5, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 }
        : { inPerM: 0.8, outPerM: 4, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 };
    }
    return { inPerM: 3, outPerM: 15, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 };
  }

  // OpenAI / Codex models
  if (m.includes("gpt") || m.includes("codex") || /^o[134](?:-|$)/.test(m)) {
    if (m.includes("nano")) {
      return { inPerM: 0.1, outPerM: 0.4, cacheReadMultiplier: 0.25, cacheWriteMultiplier: 1 };
    }
    if (m.includes("mini")) {
      return { inPerM: 0.25, outPerM: 2, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1 };
    }
    if (m.startsWith("o1")) {
      return { inPerM: 15, outPerM: 60, cacheReadMultiplier: 0.5, cacheWriteMultiplier: 1 };
    }
    if (m.startsWith("o3") || m.includes("gpt-4.1")) {
      return { inPerM: 2, outPerM: 8, cacheReadMultiplier: 0.25, cacheWriteMultiplier: 1 };
    }
    if (m.includes("gpt-4o")) {
      return { inPerM: 2.5, outPerM: 10, cacheReadMultiplier: 0.5, cacheWriteMultiplier: 1 };
    }
    if (m.includes("gpt-5.4") || m.includes("gpt-6")) {
      return { inPerM: 2.5, outPerM: 15, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1 };
    }
    return { inPerM: 1.75, outPerM: 14, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1 };
  }

  // Gemini models (including Antigravity internal codenames)
  if (
    m.includes("gemini") ||
    m.includes("hydrogen") ||
    m.includes("neon") ||
    m.includes("carbon")
  ) {
    if (m.includes("flash-lite")) {
      return { inPerM: 0.1, outPerM: 0.4, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1 };
    }
    if (m.includes("flash")) {
      return { inPerM: 0.3, outPerM: 2.5, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1 };
    }
    return { inPerM: 1.25, outPerM: 10, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1 };
  }

  // Default fallback
  return { inPerM: 3, outPerM: 15, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 };
}

function estimateCostUsd(
  model: string,
  input: number,
  output: number,
  cacheRead: number,
  cacheCreation = 0,
): number {
  const pricing = getModelPricing(model);
  const inRate = pricing.inPerM / 1e6;
  const outRate = pricing.outPerM / 1e6;
  const cacheReadRate = inRate * pricing.cacheReadMultiplier;
  const cacheWriteRate = inRate * pricing.cacheWriteMultiplier;
  return (
    input * inRate + cacheCreation * cacheWriteRate + output * outRate + cacheRead * cacheReadRate
  );
}

export async function scanUsageMetrics(
  homeOrOptions?: string | ScanUsageMetricsOptions,
): Promise<UsageDashboardSnapshot> {
  const opts: ScanUsageMetricsOptions =
    typeof homeOrOptions === "string" ? { homeOverride: homeOrOptions } : { ...homeOrOptions };

  const home = opts.homeOverride ?? os.homedir();
  const maxFilesPerHarness = opts.maxFilesPerHarness ?? 60;
  const codexHome =
    !opts.homeOverride && process.env["CODEX_HOME"]
      ? process.env["CODEX_HOME"]
      : path.join(home, ".codex");
  const claudeDirs = buildProfileDirList(discoverClaudeConfigDirs(home), opts.profiles, "claude");
  const codexDirs = buildProfileDirList([codexHome], opts.profiles, "codex");

  const roots: SessionSourceRoot[] = [
    ...claudeDirs.map((d) => ({
      dir: path.join(d, "projects"),
      harness: "claude" as HarnessId,
      depth: 2,
      ext: ".jsonl" as const,
    })),
    ...codexDirs.map((d) => ({
      dir: path.join(d, "sessions"),
      harness: "codex" as HarnessId,
      depth: 4,
      ext: ".jsonl" as const,
    })),
    {
      dir: path.join(home, ".gemini", "antigravity", "brain"),
      harness: "antigravity",
      depth: 4,
      ext: ".jsonl",
      predicate: (full) => !isAntigravityDuplicatePath(full),
    },
    {
      dir: path.join(home, ".gemini", "antigravity-cli", "brain"),
      harness: "antigravity",
      depth: 4,
      ext: ".jsonl",
      predicate: (full) => !isAntigravityDuplicatePath(full),
    },
    {
      dir: path.join(home, ".pi", "agent", "sessions"),
      harness: "pi",
      depth: 3,
      ext: ".jsonl",
    },
  ];

  const filesByHarness = new Map<
    HarnessId,
    Array<{ file: string; mtimeMs: number; harness: HarnessId }>
  >();
  for (const r of roots) {
    const found = await collectFilesRecursive(r.dir, r.depth, r.ext, r.predicate);
    if (found.length === 0) continue;
    const bucket = filesByHarness.get(r.harness) ?? [];
    for (const item of found) {
      bucket.push({ ...item, harness: r.harness });
    }
    filesByHarness.set(r.harness, bucket);
  }

  const recentFiles: Array<{ file: string; mtimeMs: number; harness: HarnessId }> = [];
  for (const bucket of filesByHarness.values()) {
    bucket.sort((a, b) => b.mtimeMs - a.mtimeMs);
    recentFiles.push(...bucket.slice(0, maxFilesPerHarness));
  }
  recentFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const byModelMap = new Map<
    string,
    {
      model: string;
      requests: number;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      estimatedCostUsd: number;
    }
  >();
  const hourlyMap = new Map<string, { tokens: number; costUsd: number; requests: number }>();
  for (let h = 0; h < 24; h++) {
    hourlyMap.set(`${String(h).padStart(2, "0")}:00`, { tokens: 0, costUsd: 0, requests: 0 });
  }
  const dailyMap = new Map<string, { tokens: number; costUsd: number; requests: number }>();
  const byHarnessMap = new Map<
    HarnessId,
    {
      harnessId: HarnessId;
      requests: number;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      estimatedCostUsd: number;
      modelCounts: Map<string, number>;
    }
  >();

  const recentRequests: UsageRequestLog[] = [];
  let totalRequests = 0;
  let totalInput = 0;
  let totalOutput = 0;
  let totalCacheRead = 0;
  let totalCost = 0;

  const recordUsage = (harness: HarnessId, mtimeMs: number, rec: ParsedUsageLine) => {
    const model = rec.model ?? `${harness}-default`;
    const timestamp = rec.timestamp ?? new Date(mtimeMs).toISOString();
    const inputTokens = rec.effectiveInputTokens;
    const outputTokens = rec.outputTokens;
    const cacheReadTokens = rec.cacheReadTokens;
    const cost = rec.costUsd;

    totalRequests += 1;
    totalInput += inputTokens;
    totalOutput += outputTokens;
    totalCacheRead += cacheReadTokens;
    totalCost += cost;

    const m = byModelMap.get(model) ?? {
      model,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      estimatedCostUsd: 0,
    };
    m.requests += 1;
    m.inputTokens += inputTokens;
    m.outputTokens += outputTokens;
    m.cacheReadTokens += cacheReadTokens;
    m.estimatedCostUsd += cost;
    byModelMap.set(model, m);

    const dt = new Date(timestamp);
    if (!Number.isNaN(dt.getTime())) {
      const hourKey = `${String(dt.getHours()).padStart(2, "0")}:00`;
      const hb = hourlyMap.get(hourKey);
      if (hb) {
        hb.tokens += inputTokens + outputTokens + cacheReadTokens;
        hb.costUsd += cost;
        hb.requests += 1;
      }
      const dayKey = dt.toISOString().slice(0, 10);
      const db = dailyMap.get(dayKey) ?? { tokens: 0, costUsd: 0, requests: 0 };
      db.tokens += inputTokens + outputTokens + cacheReadTokens;
      db.costUsd += cost;
      db.requests += 1;
      dailyMap.set(dayKey, db);
    }

    const hbEntry = byHarnessMap.get(harness) ?? {
      harnessId: harness,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      estimatedCostUsd: 0,
      modelCounts: new Map<string, number>(),
    };
    hbEntry.requests += 1;
    hbEntry.inputTokens += inputTokens;
    hbEntry.outputTokens += outputTokens;
    hbEntry.cacheReadTokens += cacheReadTokens;
    hbEntry.estimatedCostUsd += cost;
    hbEntry.modelCounts.set(model, (hbEntry.modelCounts.get(model) ?? 0) + 1);
    byHarnessMap.set(harness, hbEntry);

    recentRequests.push({
      timestamp,
      harnessId: harness,
      model,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      estimatedCostUsd: cost,
    });
  };

  for (const item of recentFiles) {
    let raw: string;
    try {
      raw = await fs.readFile(item.file, "utf8");
    } catch {
      continue;
    }

    let activeModel = `${item.harness}-default`;
    const fileDeduped = new Map<string, ParsedUsageLine>();
    const fileAnon: ParsedUsageLine[] = [];

    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const mightHaveModel = line.includes("model");
      const mightHaveUsage =
        line.includes("usage") || line.includes("input_tokens") || line.includes("output_tokens");
      if (!mightHaveModel && !mightHaveUsage) continue;

      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }

      const payload = obj["payload"] as Record<string, unknown> | undefined;
      const msg = obj["message"] as Record<string, unknown> | undefined;
      const threadSettings = payload?.["thread_settings"] as Record<string, unknown> | undefined;
      const lineModel =
        normalizeModelName(msg?.["model"]) ??
        normalizeModelName(payload?.["model"]) ??
        normalizeModelName(threadSettings?.["model"]) ??
        normalizeModelName(obj["model"]) ??
        normalizeModelName(obj["modelId"]);
      if (lineModel) activeModel = lineModel;

      if (!mightHaveUsage) continue;

      const parsed = extractUsageFromRecord(obj, activeModel, item.harness);
      if (!parsed) continue;

      if (parsed.dedupKey) {
        const prev = fileDeduped.get(parsed.dedupKey);
        if (!prev || parsed.totalTokens >= prev.totalTokens) {
          fileDeduped.set(parsed.dedupKey, parsed);
        }
      } else {
        fileAnon.push(parsed);
      }
    }

    for (const rec of fileDeduped.values()) {
      recordUsage(item.harness, item.mtimeMs, rec);
    }
    for (const rec of fileAnon) {
      recordUsage(item.harness, item.mtimeMs, rec);
    }
  }

  const totalTokensProcessed = totalInput + totalOutput + totalCacheRead;
  const cacheHitRatePct =
    totalInput + totalCacheRead > 0
      ? Math.round((totalCacheRead / (totalInput + totalCacheRead)) * 1000) / 10
      : 0;

  const hourly: UsageHourlyBucket[] = Array.from(hourlyMap.entries()).map(([hour, v]) => ({
    hour,
    tokens: v.tokens,
    costUsd: Math.round(v.costUsd * 10000) / 10000,
    requests: v.requests,
  }));

  const daily: UsageDailyBucket[] = Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-30)
    .map(([date, v]) => ({
      date,
      tokens: v.tokens,
      costUsd: Math.round(v.costUsd * 10000) / 10000,
      requests: v.requests,
    }));

  const byModel: UsageModelBreakdown[] = Array.from(byModelMap.values()).sort(
    (a, b) => b.estimatedCostUsd - a.estimatedCostUsd,
  );

  const byHarness: UsageHarnessBreakdown[] = Array.from(byHarnessMap.values())
    .map((h) => {
      const topModel = Array.from(h.modelCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
      return {
        harnessId: h.harnessId,
        requests: h.requests,
        inputTokens: h.inputTokens,
        outputTokens: h.outputTokens,
        cacheReadTokens: h.cacheReadTokens,
        estimatedCostUsd: Math.round(h.estimatedCostUsd * 10000) / 10000,
        ...(topModel ? { topModel } : {}),
      };
    })
    .sort((a, b) => b.estimatedCostUsd - a.estimatedCostUsd);

  recentRequests.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  return {
    scannedAt: new Date().toISOString(),
    totalRequests,
    totalTokensProcessed,
    totalInputTokens: totalInput,
    totalOutputTokens: totalOutput,
    totalCacheReadTokens: totalCacheRead,
    activeDays: dailyMap.size,
    cacheHitRatePct,
    estimatedCostUsd: Math.round(totalCost * 100) / 100,
    hourly,
    daily,
    byModel,
    byHarness,
    recentRequests: recentRequests.slice(0, 150),
  };
}
