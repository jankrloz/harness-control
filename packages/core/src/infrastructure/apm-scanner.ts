import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { load as loadYaml } from "js-yaml";
import type { ApmScanOptions, ApmScannerPort } from "../application/index.js";
import type {
  ApmDependency,
  ApmDependencyStatus,
  ApmManifestRecord,
  ApmMcpDependency,
  ApmOutdatedEntry,
  ApmScope,
  ApmSnapshot,
} from "../domain/index.js";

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

/**
 * Parses `apm outdated` Rich ASCII table output, reconstructing wrapped multi-line package specs.
 */
export function parseApmOutdatedOutput(
  stdout: string,
  scope: ApmScope,
  rootDir: string,
): readonly ApmOutdatedEntry[] {
  const rows: Array<{
    packageSpec: string;
    current: string;
    latest: string;
    status: string;
    source: string;
  }> = [];

  for (const rawLine of stdout.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) continue;
    if (/^\|[-+=]+\|$/.test(trimmed)) continue;

    const cells = trimmed.slice(1, -1).split("|");
    if (cells.length < 5) continue;

    const pkg = (cells[0] ?? "").trim();
    const cur = (cells[1] ?? "").trim();
    const lat = (cells[2] ?? "").trim();
    const sta = (cells[3] ?? "").trim();
    const src = (cells[4] ?? "").trim();

    if (pkg === "Package" && sta === "Status") continue;

    if (sta.length > 0 || cur.length > 0) {
      rows.push({
        packageSpec: pkg,
        current: cur,
        latest: lat,
        status: sta,
        source: src,
      });
    } else if (rows.length > 0) {
      const prev = rows[rows.length - 1]!;
      if (pkg) prev.packageSpec += pkg;
      if (lat) prev.latest = prev.latest ? `${prev.latest} ${lat}` : lat;
      if (src) prev.source = prev.source ? `${prev.source} ${src}` : src;
    }
  }

  return rows
    .filter((r) => r.packageSpec.length > 0)
    .map((r) => {
      const lowerStatus = r.status.toLowerCase();
      const status: ApmOutdatedEntry["status"] =
        lowerStatus === "outdated"
          ? "outdated"
          : lowerStatus === "up-to-date" || lowerStatus === "ok"
            ? "up-to-date"
            : "unknown";
      return {
        packageSpec: r.packageSpec,
        current: r.current,
        latest: r.latest,
        status,
        source: r.source,
        scope,
        rootDir,
      };
    });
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
    // `apm outdated` may exit non-zero when outdated deps are found or offline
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

interface ParsedDeclaredDep {
  readonly name: string;
  readonly source: string;
  readonly virtualPath?: string;
  readonly ref?: string;
  readonly host?: string;
}

interface ParsedLockDep {
  readonly name: string;
  readonly repoUrl: string;
  readonly host?: string;
  readonly virtualPath?: string;
  readonly resolvedCommit?: string;
  readonly resolvedRef?: string;
  readonly version?: string;
  readonly deployedFiles: readonly string[];
}

function normalizeGitUrl(raw: string): { host?: string; repoPath: string } {
  const ssh = raw.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (ssh?.[1] && ssh[2]) {
    return { host: ssh[1], repoPath: ssh[2] };
  }
  const http = raw.match(/^https?:\/\/([^/]+)\/(.+?)(?:\.git)?$/);
  if (http?.[1] && http[2]) {
    return { host: http[1], repoPath: http[2] };
  }
  return { repoPath: raw.replace(/\.git$/, "") };
}

function parseDeclaredApmDeps(rawList: unknown): ParsedDeclaredDep[] {
  if (!Array.isArray(rawList)) return [];
  const out: ParsedDeclaredDep[] = [];

  for (const item of rawList) {
    if (typeof item === "string") {
      const [specWithoutRef, ref] = item.split("#");
      const cleanSpec = (specWithoutRef ?? item).trim();
      if (!cleanSpec) continue;
      const segments = cleanSpec.split("/").filter(Boolean);
      const name = segments[segments.length - 1] ?? cleanSpec;
      const virtualPath = segments.length > 2 ? segments.slice(2).join("/") : undefined;
      out.push({
        name,
        source: cleanSpec,
        ...(virtualPath ? { virtualPath } : {}),
        ...(ref?.trim() ? { ref: ref.trim() } : {}),
      });
      continue;
    }

    if (item && typeof item === "object" && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      const git = typeof obj["git"] === "string" ? obj["git"].trim() : "";
      const virtualPath = typeof obj["path"] === "string" ? obj["path"].trim() : undefined;
      const ref = typeof obj["ref"] === "string" ? obj["ref"].trim() : undefined;
      const explicitName = typeof obj["name"] === "string" ? obj["name"].trim() : "";

      if (git) {
        const { host, repoPath } = normalizeGitUrl(git);
        const fullSource = virtualPath ? `${repoPath}/${virtualPath}` : repoPath;
        const name =
          explicitName ||
          (virtualPath ? virtualPath.split("/").pop() : repoPath.split("/").pop()) ||
          repoPath;
        out.push({
          name,
          source: host ? `${host}/${fullSource}` : fullSource,
          ...(virtualPath ? { virtualPath } : {}),
          ...(ref ? { ref } : {}),
          ...(host ? { host } : {}),
        });
      }
    }
  }

  return out;
}

function parseMcpDeps(rawList: unknown): ApmMcpDependency[] {
  if (!Array.isArray(rawList)) return [];
  const out: ApmMcpDependency[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj["name"] === "string" ? obj["name"].trim() : "";
    if (!name) continue;
    out.push({
      name,
      ...(typeof obj["transport"] === "string" ? { transport: obj["transport"] } : {}),
      ...(typeof obj["command"] === "string" ? { command: obj["command"] } : {}),
      ...(Array.isArray(obj["args"])
        ? { args: obj["args"].filter((a): a is string => typeof a === "string") }
        : {}),
      ...(typeof obj["registry"] === "boolean" ? { registry: obj["registry"] } : {}),
    });
  }
  return out;
}

function parseLockDeps(rawDoc: unknown): ParsedLockDep[] {
  if (!rawDoc || typeof rawDoc !== "object" || Array.isArray(rawDoc)) return [];
  const deps = (rawDoc as Record<string, unknown>)["dependencies"];
  if (!Array.isArray(deps)) return [];

  const out: ParsedLockDep[] = [];
  for (const item of deps) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const repoUrl = typeof obj["repo_url"] === "string" ? obj["repo_url"].trim() : "";
    const name =
      typeof obj["name"] === "string" ? obj["name"].trim() : (repoUrl.split("/").pop() ?? "");
    if (!name && !repoUrl) continue;
    const version =
      typeof obj["version"] === "string" && obj["version"] !== "unknown"
        ? obj["version"]
        : undefined;
    out.push({
      name: name || repoUrl,
      repoUrl,
      ...(typeof obj["host"] === "string" ? { host: obj["host"] } : {}),
      ...(typeof obj["virtual_path"] === "string" ? { virtualPath: obj["virtual_path"] } : {}),
      ...(typeof obj["resolved_commit"] === "string"
        ? { resolvedCommit: obj["resolved_commit"] }
        : {}),
      ...(typeof obj["resolved_ref"] === "string" ? { resolvedRef: obj["resolved_ref"] } : {}),
      ...(version ? { version } : {}),
      deployedFiles: Array.isArray(obj["deployed_files"])
        ? obj["deployed_files"].filter((f): f is string => typeof f === "string")
        : [],
    });
  }
  return out;
}

function lockMatchesDeclared(lock: ParsedLockDep, declared: ParsedDeclaredDep): boolean {
  const lockFull = lock.virtualPath ? `${lock.repoUrl}/${lock.virtualPath}` : lock.repoUrl;
  const lockWithHost = lock.host ? `${lock.host}/${lockFull}` : lockFull;
  if (declared.source === lockFull || declared.source === lockWithHost) return true;
  if (declared.virtualPath && lock.virtualPath === declared.virtualPath) {
    return declared.source.includes(lock.repoUrl);
  }
  return (
    lock.name.toLowerCase() === declared.name.toLowerCase() &&
    declared.source.includes(lock.repoUrl)
  );
}

function matchOutdatedEntry(
  source: string,
  outdatedEntries: readonly ApmOutdatedEntry[],
): ApmOutdatedEntry | undefined {
  const normalizedSource = source.toLowerCase();
  return outdatedEntries.find((e) => {
    const spec = e.packageSpec.toLowerCase();
    return (
      spec === normalizedSource ||
      spec.endsWith(`/${normalizedSource}`) ||
      normalizedSource.endsWith(`/${spec}`)
    );
  });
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

  // Include remaining locked/transitive dependencies from apm.lock.yaml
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

    for (const projDir of projectDirs) {
      if (path.resolve(projDir) === path.resolve(userApmDir)) continue;
      const rec = await parseManifestAtDir(projDir, "project", checkOutdated, warnings);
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
