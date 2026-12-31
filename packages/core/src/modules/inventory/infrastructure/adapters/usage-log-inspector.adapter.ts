import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { HarnessId, SkillUsageInfo } from "../../../../shared/domain/index.js";
import { discoverClaudeConfigDirs } from "../../../../shared/infrastructure/index.js";
import type { SkillUsagePort } from "../../domain/index.js";

export interface UsageInspectorProfileRef {
  readonly harnessId: HarnessId;
  readonly name: string;
  readonly path: string;
}

export interface UsageInspectorOptions {
  readonly homeOverride?: string;
  readonly profiles?: readonly UsageInspectorProfileRef[];
  readonly maxFilesPerSource?: number;
}

const SKILL_MD_PATH_RE = /skills\/([a-zA-Z0-9._-]+)\/SKILL\.md/gi;
const CLAUDE_SKILL_CALL_RE = /"name"\s*:\s*"Skill"[^}]*"skill"\s*:\s*"([^"]+)"/g;
const CODEX_SKILL_MENTION_RE = /(?:^|[\s"'`(>])\$([a-z][a-z0-9._:-]{1,63})(?=$|[\s"'`),.;:!?\\])/g;

const IGNORED_DOLLAR_TOKENS = new Set([
  "home",
  "path",
  "pwd",
  "user",
  "shell",
  "term",
  "tmp",
  "temp",
  "env",
  "null",
  "true",
  "false",
  "app-name",
  "skill-name",
  "skill",
  "name",
  "id",
  "args",
  "arg",
  "cmd",
  "var",
  "foo",
  "bar",
  "baz",
]);

function normalizeSkillKey(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  const afterColon = trimmed.includes(":") ? (trimmed.split(":").pop() ?? trimmed) : trimmed;
  return afterColon.replace(/^[^a-z0-9]+|[^a-z0-9._-]+$/g, "");
}

function addNormalizedSkillKeys(seen: Set<string>, raw: string): void {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return;
  const primary = normalizeSkillKey(trimmed);
  if (primary.length >= 2) {
    seen.add(primary);
    const hyphenated = primary.replace(/[^a-z0-9._-]+/g, "-");
    if (hyphenated.length >= 2) seen.add(hyphenated);
  }
}

function isIgnoredTranscriptPath(fullPath: string): boolean {
  const normalized = fullPath.replace(/\\/g, "/");
  return (
    path.basename(normalized) === "transcript_full.jsonl" ||
    normalized.includes("/logs/chunks/") ||
    normalized.includes("/chunks/")
  );
}

async function collectRecentJsonlFiles(
  rootDir: string,
  maxDepth: number,
  maxFiles: number,
): Promise<Array<{ path: string; mtimeMs: number; size: number }>> {
  const found: Array<{ path: string; mtimeMs: number; size: number }> = [];

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        if (isIgnoredTranscriptPath(full)) continue;
        try {
          const st = await fs.stat(full);
          found.push({ path: full, mtimeMs: st.mtimeMs, size: st.size });
        } catch {
          // ignore unreadable
        }
      }
    }
  };

  await walk(rootDir, 0);
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, maxFiles);
}

interface CachedTranscriptSkills {
  readonly mtimeMs: number;
  readonly size: number;
  readonly skills: readonly string[];
}

export class UsageLogInspector implements SkillUsagePort {
  private readonly homeOverride?: string;
  private readonly profiles?: readonly UsageInspectorProfileRef[];
  private readonly maxFilesPerSource: number;
  private readonly fileCache = new Map<string, CachedTranscriptSkills>();

  constructor(homeOrOptions?: string | UsageInspectorOptions) {
    if (typeof homeOrOptions === "string") {
      this.homeOverride = homeOrOptions;
      this.maxFilesPerSource = 200;
    } else {
      if (homeOrOptions?.homeOverride !== undefined) {
        this.homeOverride = homeOrOptions.homeOverride;
      }
      if (homeOrOptions?.profiles !== undefined) {
        this.profiles = homeOrOptions.profiles;
      }
      this.maxFilesPerSource = homeOrOptions?.maxFilesPerSource ?? 200;
    }
  }

  async collectUsage(): Promise<ReadonlyMap<string, SkillUsageInfo>> {
    const home = this.homeOverride ?? os.homedir();
    const codexHome =
      !this.homeOverride && process.env["CODEX_HOME"]
        ? process.env["CODEX_HOME"]
        : path.join(home, ".codex");

    const claudeDirs = new Set<string>(discoverClaudeConfigDirs(home).map((d) => path.resolve(d)));
    const codexDirs = new Set<string>([path.resolve(codexHome)]);
    for (const p of this.profiles ?? []) {
      if (!p.path) continue;
      if (p.harnessId === "claude") claudeDirs.add(path.resolve(p.path));
      else if (p.harnessId === "codex") codexDirs.add(path.resolve(p.path));
    }

    const sources: Array<{ dir: string; harness: string; depth: number }> = [
      ...Array.from(claudeDirs).map((d) => ({
        dir: path.join(d, "projects"),
        harness: "claude",
        depth: 2,
      })),
      ...Array.from(codexDirs).map((d) => ({
        dir: path.join(d, "sessions"),
        harness: "codex",
        depth: 4,
      })),
      { dir: path.join(home, ".gemini", "antigravity", "brain"), harness: "antigravity", depth: 4 },
      {
        dir: path.join(home, ".gemini", "antigravity-cli", "brain"),
        harness: "antigravity",
        depth: 4,
      },
      { dir: path.join(home, ".gemini", "tmp"), harness: "gemini", depth: 4 },
      { dir: path.join(home, ".pi", "agent", "sessions"), harness: "pi", depth: 3 },
      { dir: path.join(home, ".kiro", "sessions"), harness: "kiro", depth: 3 },
    ];

    const usage = new Map<
      string,
      { lastUsedMs: number; activationCount: number; lastHarness: string }
    >();
    const activeFiles = new Set<string>();

    for (const src of sources) {
      const files = await collectRecentJsonlFiles(src.dir, src.depth, this.maxFilesPerSource);
      for (const file of files) {
        activeFiles.add(file.path);
        const cacheKey = `${src.harness}:${file.path}`;
        const cached = this.fileCache.get(cacheKey);
        let skillsInFile: readonly string[];

        if (cached && cached.mtimeMs === file.mtimeMs && cached.size === file.size) {
          skillsInFile = cached.skills;
        } else {
          let content: string;
          try {
            content = await fs.readFile(file.path, "utf8");
          } catch {
            continue;
          }

          const seenInFile = new Set<string>();
          for (const match of content.matchAll(SKILL_MD_PATH_RE)) {
            if (match[1]) addNormalizedSkillKeys(seenInFile, match[1]);
          }
          for (const match of content.matchAll(CLAUDE_SKILL_CALL_RE)) {
            if (match[1]) addNormalizedSkillKeys(seenInFile, match[1]);
          }
          if (src.harness === "codex") {
            for (const match of content.matchAll(CODEX_SKILL_MENTION_RE)) {
              const rawToken = match[1];
              if (!rawToken) continue;
              const normalized = normalizeSkillKey(rawToken);
              if (!normalized || IGNORED_DOLLAR_TOKENS.has(normalized)) continue;
              addNormalizedSkillKeys(seenInFile, rawToken);
            }
          }

          skillsInFile = Array.from(seenInFile);
          this.fileCache.set(cacheKey, {
            mtimeMs: file.mtimeMs,
            size: file.size,
            skills: skillsInFile,
          });
        }

        for (const skillName of skillsInFile) {
          const cur = usage.get(skillName) ?? {
            lastUsedMs: 0,
            activationCount: 0,
            lastHarness: src.harness,
          };
          cur.activationCount += 1;
          if (file.mtimeMs >= cur.lastUsedMs) {
            cur.lastUsedMs = file.mtimeMs;
            cur.lastHarness = src.harness;
          }
          usage.set(skillName, cur);
        }
      }
    }

    for (const key of this.fileCache.keys()) {
      const sepIdx = key.indexOf(":");
      const filePath = sepIdx >= 0 ? key.slice(sepIdx + 1) : key;
      if (!activeFiles.has(filePath)) {
        this.fileCache.delete(key);
      }
    }

    const result = new Map<string, SkillUsageInfo>();
    for (const [key, val] of usage.entries()) {
      result.set(key, {
        activationCount: val.activationCount,
        ...(val.lastUsedMs > 0 ? { lastUsedAt: new Date(val.lastUsedMs).toISOString() } : {}),
        lastHarness: val.lastHarness,
      });
    }
    return result;
  }
}
