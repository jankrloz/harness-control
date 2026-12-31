import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { load as loadYaml } from "js-yaml";
import type {
  ApmDependency,
  ApmDependencyStatus,
  ApmManifestRecord,
  ApmOutdatedEntry,
  ApmScope,
  ApmSnapshot,
} from "../../../../shared/domain/index.js";
import { parseApmOutdatedOutput } from "../../../../shared/infrastructure/index.js";
import {
  lockMatchesDeclared,
  matchOutdatedEntry,
  parseDeclaredApmDeps,
  parseLockDeps,
  parseMcpDeps,
  type ApmScanOptions,
  type ApmScannerPort,
  type ParsedLockDep,
} from "../../domain/index.js";

const execFileAsync = promisify(execFile);

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "apm_modules",
  "dist",
  "build",
  "target",
  ".venv",
  "venv",
]);

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function findFirstExisting(paths: readonly string[]): Promise<string | undefined> {
  for (const p of paths) {
    if (await pathExists(p)) return p;
  }
  return undefined;
}

async function runApmOutdated(
  scope: ApmScope,
  rootDir: string,
  timeoutMs = 12_000,
): Promise<{ entries: readonly ApmOutdatedEntry[]; warning?: string }> {
  const args = scope === "user" ? ["outdated", "-g"] : ["outdated"];
  try {
    const { stdout } = await execFileAsync("apm", args, {
      ...(scope === "project" ? { cwd: rootDir } : {}),
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
    });
    return { entries: parseApmOutdatedOutput(stdout, scope, rootDir) };
  } catch (err) {
    const execErr = err as { stdout?: string; stderr?: string; message?: string };
    if (typeof execErr.stdout === "string" && execErr.stdout.includes("|")) {
      return { entries: parseApmOutdatedOutput(execErr.stdout, scope, rootDir) };
    }
    return {
      entries: [],
      warning: `apm outdated (${scope}:${rootDir}) failed: ${execErr.stderr || execErr.message || "unavailable"}`,
    };
  }
}

async function parseManifestAtDir(
  rootDir: string,
  scope: ApmScope,
  checkOutdated: boolean,
  warnings: string[],
): Promise<ApmManifestRecord | null> {
  const manifestPath = await findFirstExisting([
    path.join(rootDir, "apm.yml"),
    path.join(rootDir, "apm.yaml"),
  ]);
  if (!manifestPath) return null;

  const lockfilePath = await findFirstExisting([
    path.join(rootDir, "apm.lock.yaml"),
    path.join(rootDir, "apm.lock.yml"),
  ]);

  let parsedManifest: Record<string, unknown> = {};
  try {
    const raw = await fs.readFile(manifestPath, "utf8");
    const doc = loadYaml(raw);
    if (doc && typeof doc === "object" && !Array.isArray(doc)) {
      parsedManifest = doc as Record<string, unknown>;
    }
  } catch (err) {
    warnings.push(
      `Failed to parse ${manifestPath}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }

  let lockDeps: ParsedLockDep[] = [];
  if (lockfilePath) {
    try {
      const rawLock = await fs.readFile(lockfilePath, "utf8");
      lockDeps = parseLockDeps(loadYaml(rawLock));
    } catch (err) {
      warnings.push(
        `Failed to parse ${lockfilePath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  let outdatedEntries: readonly ApmOutdatedEntry[] = [];
  if (checkOutdated) {
    const res = await runApmOutdated(scope, rootDir);
    outdatedEntries = res.entries;
    if (res.warning) warnings.push(res.warning);
  }

  const depsObj =
    parsedManifest["dependencies"] &&
    typeof parsedManifest["dependencies"] === "object" &&
    !Array.isArray(parsedManifest["dependencies"])
      ? (parsedManifest["dependencies"] as Record<string, unknown>)
      : {};

  const declaredApm = parseDeclaredApmDeps(depsObj["apm"]);
  const mcpDeps = parseMcpDeps(depsObj["mcp"]);

  const matchedLockIndices = new Set<number>();
  const dependencies: ApmDependency[] = [];

  for (const dec of declaredApm) {
    const lockIdx = lockDeps.findIndex(
      (l, idx) => !matchedLockIndices.has(idx) && lockMatchesDeclared(l, dec),
    );
    const lock = lockIdx >= 0 ? lockDeps[lockIdx] : undefined;
    if (lockIdx >= 0) matchedLockIndices.add(lockIdx);

    const source = lock
      ? `${lock.host ? `${lock.host}/` : ""}${lock.repoUrl}${lock.virtualPath ? `/${lock.virtualPath}` : ""}`
      : dec.source;

    const outdated =
      matchOutdatedEntry(source, outdatedEntries) ??
      matchOutdatedEntry(dec.source, outdatedEntries);
    const updateAvailable = outdated?.status === "outdated";
    const status: ApmDependencyStatus = updateAvailable
      ? "outdated"
      : lock || !lockfilePath
        ? "installed"
        : "missing";

    dependencies.push({
      name: dec.name,
      source,
      ...((lock?.virtualPath ?? dec.virtualPath)
        ? { virtualPath: lock?.virtualPath ?? dec.virtualPath }
        : {}),
      ...((lock?.host ?? dec.host) ? { host: lock?.host ?? dec.host } : {}),
      scope,
      ...(lock?.version ? { currentVersion: lock.version } : {}),
      ...((lock?.resolvedCommit ?? dec.ref)
        ? { currentCommit: lock?.resolvedCommit ?? dec.ref }
        : {}),
      ...(updateAvailable && outdated?.latest ? { latestVersion: outdated.latest } : {}),
      updateAvailable,
      status,
      manifestPath,
      ...(lockfilePath ? { lockfilePath } : {}),
      deployedPaths: lock?.deployedFiles ?? [],
    });
  }

  for (let i = 0; i < lockDeps.length; i += 1) {
    if (matchedLockIndices.has(i)) continue;
    const lock = lockDeps[i]!;
    const source = `${lock.host ? `${lock.host}/` : ""}${lock.repoUrl}${lock.virtualPath ? `/${lock.virtualPath}` : ""}`;
    const outdated = matchOutdatedEntry(source, outdatedEntries);
    const updateAvailable = outdated?.status === "outdated";
    const status: ApmDependencyStatus = updateAvailable ? "outdated" : "installed";

    dependencies.push({
      name: lock.name,
      source,
      ...(lock.virtualPath ? { virtualPath: lock.virtualPath } : {}),
      ...(lock.host ? { host: lock.host } : {}),
      scope,
      ...(lock.version ? { currentVersion: lock.version } : {}),
      ...(lock.resolvedCommit ? { currentCommit: lock.resolvedCommit } : {}),
      ...(updateAvailable && outdated?.latest ? { latestVersion: outdated.latest } : {}),
      updateAvailable,
      status,
      manifestPath,
      ...(lockfilePath ? { lockfilePath } : {}),
      deployedPaths: lock.deployedFiles,
    });
  }

  const name =
    typeof parsedManifest["name"] === "string" && parsedManifest["name"].trim()
      ? parsedManifest["name"].trim()
      : path.basename(rootDir);
  const version =
    typeof parsedManifest["version"] === "string" ? parsedManifest["version"].trim() : undefined;
  const description =
    typeof parsedManifest["description"] === "string"
      ? parsedManifest["description"].trim()
      : undefined;

  return {
    id: `${scope}:${manifestPath}`,
    name,
    ...(version ? { version } : {}),
    ...(description ? { description } : {}),
    scope,
    rootDir,
    manifestPath,
    ...(lockfilePath ? { lockfilePath } : {}),
    hasLockfile: Boolean(lockfilePath),
    dependencies,
    mcpDependencies: mcpDeps,
    outdatedCount: dependencies.filter((d) => d.updateAvailable).length,
    totalDependencies: dependencies.length,
  };
}

async function discoverProjectApmDirs(
  workspaceRoots: readonly string[],
  maxDepth: number,
): Promise<string[]> {
  const dirs = new Set<string>();

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const hasManifest = entries.some(
      (e) => e.isFile() && (e.name === "apm.yml" || e.name === "apm.yaml"),
    );
    if (hasManifest) {
      dirs.add(path.resolve(dir));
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

  return Array.from(dirs).sort();
}

export class ApmScanner implements ApmScannerPort {
  async scan(options: ApmScanOptions = {}): Promise<ApmSnapshot> {
    const home = options.homeOverride ?? os.homedir();
    const userApmDir = path.join(home, ".apm");
    const maxDepth = options.maxDepth ?? 4;
    const checkOutdated = Boolean(options.checkOutdated);
    const warnings: string[] = [];

    const projectDirs =
      options.workspaceRoots && options.workspaceRoots.length > 0
        ? await discoverProjectApmDirs(options.workspaceRoots, maxDepth)
        : [];

    const manifests: ApmManifestRecord[] = [];
    const userManifest = await parseManifestAtDir(userApmDir, "user", checkOutdated, warnings);
    if (userManifest) manifests.push(userManifest);

    const filteredProjectDirs = projectDirs.filter(
      (projDir) => path.resolve(projDir) !== path.resolve(userApmDir),
    );
    const projectResults: Array<ApmManifestRecord | null> = Array.from(
      { length: filteredProjectDirs.length },
      () => null,
    );
    const concurrency = 3;
    let nextIdx = 0;

    const worker = async (): Promise<void> => {
      while (true) {
        const idx = nextIdx;
        nextIdx += 1;
        if (idx >= filteredProjectDirs.length) break;
        projectResults[idx] = await parseManifestAtDir(
          filteredProjectDirs[idx]!,
          "project",
          checkOutdated,
          warnings,
        );
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, filteredProjectDirs.length) }, () =>
      worker(),
    );
    await Promise.all(workers);

    for (const rec of projectResults) {
      if (rec) manifests.push(rec);
    }

    const totalDependencies = manifests.reduce((sum, m) => sum + m.totalDependencies, 0);
    const outdatedCount = manifests.reduce((sum, m) => sum + m.outdatedCount, 0);

    return {
      scannedAt: new Date().toISOString(),
      manifests,
      totalManifests: manifests.length,
      totalDependencies,
      outdatedCount,
      warnings,
    };
  }
}
