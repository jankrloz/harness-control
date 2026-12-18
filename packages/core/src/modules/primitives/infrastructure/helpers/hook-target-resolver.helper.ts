import fs from "node:fs/promises";
import path from "node:path";
import { isValidHookPathToken, SHELL_ONLY_TOKENS } from "../../domain/index.js";

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export function inferPluginRoots(configPath: string): string[] {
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

export function expandHookVars(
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

  const orcaHookRoot = process.env["ORCA_AGENT_HOOK_ROOT"] || path.join(home, ".orca");
  out = out
    .replace(/\$\{ORCA_AGENT_HOOK_ROOT-\}/g, orcaHookRoot)
    .replace(/\$\{ORCA_AGENT_HOOK_ROOT\}/g, orcaHookRoot)
    .replace(/\$ORCA_AGENT_HOOK_ROOT\b/g, orcaHookRoot);

  if (projectRoot) {
    out = out
      .replace(/\$\{CLAUDE_PROJECT_DIR-\}/g, projectRoot)
      .replace(/\$\{CLAUDE_PROJECT_DIR\}/g, projectRoot)
      .replace(/\$CLAUDE_PROJECT_DIR\b/g, projectRoot)
      .replace(/^\.(?=\/|\.(?:claude|cursor|gemini|kiro|codex)\b)/, projectRoot);
  }

  return out;
}

export function extractPathCandidates(
  command: string,
  home: string,
  pluginRoots: readonly string[],
  projectRoot?: string,
): string[] {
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
    if (clean.endsWith(".cmd")) return;
    if (clean.includes("msys") || clean.includes("cygwin") || clean.includes("win32")) return;
    if (clean.startsWith("/dev/")) return;
    if (clean.includes("${") || /\$[A-Za-z_]/.test(clean)) return;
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
    if (!path.isAbsolute(clean) && projectRoot) {
      clean = path.resolve(projectRoot, clean);
    }
    if (path.isAbsolute(clean) && !candidates.includes(clean)) {
      candidates.push(clean);
    }
  };

  for (const expanded of variants) {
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
      const firstPart =
        val.startsWith("/") || val.startsWith(".") ? (val.split(/\s+(?=--|-)/)[0] ?? val) : val;
      if (!firstPart.includes("=")) {
        addCandidate(firstPart);
      }
    }

    for (const m of expanded.matchAll(
      /(?:^|[\s="'])((?:\/|\.(?:claude|cursor|gemini|kiro|codex)\/)[A-Za-z0-9._/@+-]+)/g,
    )) {
      if (m[1]) addCandidate(m[1]);
    }
  }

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

export async function resolveHookTarget(
  command: string,
  home: string,
  pluginRoots: readonly string[],
  projectRoot?: string,
): Promise<{ targetPath?: string; targetExists?: boolean }> {
  const candidates = extractPathCandidates(command, home, pluginRoots, projectRoot);
  if (candidates.length === 0) {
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

  for (const candidate of candidates) {
    if (await resolveBinaryOnPath(candidate, home)) {
      return { targetPath: candidate, targetExists: true };
    }
  }

  const firstCandidate = candidates[0];
  return firstCandidate ? { targetPath: firstCandidate, targetExists: false } : {};
}
