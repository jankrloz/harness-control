import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { GitInspectorPort, GitRepoInfo } from "../../domain/index.js";

const execFileAsync = promisify(execFile);
const CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 512;

interface CacheEntry {
  readonly expiresAt: number;
  readonly value: GitRepoInfo | null;
}

async function gitExec(cwd: string, args: readonly string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", [...args], {
      cwd,
      timeout: 4000,
    });
    return stdout.trim();
  } catch {
    return null;
  }
}

async function findNearestGitRoot(startPath: string): Promise<string | null> {
  const home = path.resolve(os.homedir());
  let current = path.resolve(startPath);
  while (true) {
    try {
      await fs.access(path.join(current, ".git"));
      return current;
    } catch {
      // keep walking upward
    }
    if (current === home) return null;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function parseCanonicalAuthor(remoteUrl: string): string | undefined {
  const match = remoteUrl.match(/[:/]([^/]+)\/[^/]+?(?:\.git)?$/);
  return match?.[1];
}

export class GitInspector implements GitInspectorPort {
  private readonly cache = new Map<string, CacheEntry>();

  private getCached(key: string): { hit: boolean; value: GitRepoInfo | null } {
    const entry = this.cache.get(key);
    if (!entry) return { hit: false, value: null };
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return { hit: false, value: null };
    }
    return { hit: true, value: entry.value };
  }

  private setCached(key: string, value: GitRepoInfo | null): void {
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value });
  }

  async inspectPath(targetPath: string, checkRemote: boolean): Promise<GitRepoInfo | null> {
    const gitRoot = await findNearestGitRoot(targetPath);
    if (!gitRoot) return null;

    const cacheKey = `${gitRoot}:${checkRemote ? "1" : "0"}`;
    const cached = this.getCached(cacheKey);
    if (cached.hit) return cached.value;

    const topLevel = await gitExec(gitRoot, ["rev-parse", "--show-toplevel"]);
    if (!topLevel) {
      this.setCached(cacheKey, null);
      return null;
    }

    const [remoteUrl, currentCommit] = await Promise.all([
      gitExec(topLevel, ["config", "--get", "remote.origin.url"]),
      gitExec(topLevel, ["rev-parse", "--short", "HEAD"]),
    ]);

    let latestCommit: string | undefined;
    let updateAvailable = false;

    if (checkRemote && remoteUrl && currentCommit) {
      const lsRemote = await gitExec(topLevel, ["ls-remote", "origin", "HEAD"]);
      const remoteHead = lsRemote?.split(/\s+/)[0]?.slice(0, currentCommit.length);
      if (remoteHead) {
        latestCommit = remoteHead;
        updateAvailable = remoteHead !== currentCommit;
      }
    }

    const canonicalAuthor = remoteUrl ? parseCanonicalAuthor(remoteUrl) : undefined;

    const info: GitRepoInfo = {
      ...(remoteUrl ? { remoteUrl, sourceRepo: remoteUrl } : {}),
      ...(canonicalAuthor ? { canonicalAuthor } : {}),
      ...(currentCommit ? { currentCommit } : {}),
      updateStatus: {
        ...(currentCommit ? { currentCommit } : {}),
        ...(latestCommit ? { latestCommit } : {}),
        updateAvailable,
        checkedAt: new Date().toISOString(),
      },
    };
    this.setCached(cacheKey, info);
    return info;
  }
}
