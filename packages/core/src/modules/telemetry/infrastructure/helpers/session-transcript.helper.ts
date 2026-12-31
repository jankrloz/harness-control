import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { HarnessId, HarnessProfileRef } from "../../../../shared/domain/index.js";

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

export interface SessionSourceRoot {
  readonly dir: string;
  readonly harness: HarnessId;
  readonly depth: number;
  readonly ext: ".jsonl" | ".json";
  readonly predicate?: (fullPath: string, name: string) => boolean;
}

export async function readJsonSafe(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function readHead(filePath: string, maxBytes = 262144): Promise<string> {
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

export async function collectFilesRecursive(
  dir: string,
  maxDepth: number,
  ext: string,
  predicate?: (fullPath: string, name: string) => boolean,
): Promise<Array<{ file: string; mtimeMs: number; size: number }>> {
  const out: Array<{ file: string; mtimeMs: number; size: number }> = [];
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
          out.push({ file: full, mtimeMs: st.mtimeMs, size: st.size });
        } catch {
          // Ignore unreadable or broken symlink
        }
      }
    }
  };
  await walk(dir, 0);
  return out;
}

export function buildProfileDirList(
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

/**
 * Reconstruct the real filesystem path from Claude's hyphen-encoded project dir name
 * (e.g. `-Users-jc-dev-efex-efex-platform-ifpe`) without splitting hyphenated folder names.
 */
export function resolveEncodedClaudeProjectPath(encodedName: string): string | undefined {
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

    const entries = readDirNames(currentPath);
    if (entries.length === 0) return undefined;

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

  if (bestPartialPath && bestPartialPath !== "/" && bestPartialIndex < tokens.length) {
    const rest = tokens.slice(bestPartialIndex).filter(Boolean).join("-");
    return rest ? path.join(bestPartialPath, rest) : bestPartialPath;
  }

  return undefined;
}
