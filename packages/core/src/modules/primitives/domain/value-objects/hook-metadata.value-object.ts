import type { HarnessId, PackageManager, PrimitiveEntry } from "../../../../shared/domain/index.js";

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

export interface RawParsedHook {
  readonly event: string;
  readonly matcher?: string;
  readonly command: string;
  readonly apmSource?: string;
}

const HOOK_META_KEYS = new Set(["version", "$schema", "description", "name", "_apm_source"]);

export const SHELL_ONLY_TOKENS = new Set([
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

function pureBaseName(filePath: string, ext?: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  const base = idx >= 0 ? normalized.slice(idx + 1) : normalized;
  return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base;
}

export function inferPrimitiveManager(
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

export function estimateTokensFromText(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function extractNormalizedPromptOrCommandContent(
  filePath: string,
  rawContent: string,
): string {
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

export function inferHookToolGroup(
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

  const kiroHookBase = pureBaseName(configPath, ".json");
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
    const base = pureBaseName(targetPath).replace(/\.(sh|js|mjs|cjs|py|ts)$/i, "");
    if (base && !SHELL_ONLY_TOKENS.has(base)) return base;
  }

  return "custom";
}

export function isValidHookPathToken(raw: string): boolean {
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

export function extractHooksFromJsonObject(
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

export function extractHooksFromKiroUnknown(
  parsed: unknown,
  fallbackName: string,
): RawParsedHook[] {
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

export function inferProjectApmHarness(command: string): HarnessId {
  if (/\.codex\b|--source\s+codex/i.test(command)) return "codex";
  if (/\.gemini\b|--source\s+gemini/i.test(command)) return "gemini";
  if (/\.cursor\b|--source\s+cursor/i.test(command)) return "cursor";
  if (/\.kiro\b|--source\s+kiro/i.test(command)) return "kiro";
  return "claude";
}

export function annotatePrimitiveDuplicates(
  entries: PrimitiveEntry[],
  normalizedContentHashes: ReadonlyMap<string, string>,
): PrimitiveEntry[] {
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
}
