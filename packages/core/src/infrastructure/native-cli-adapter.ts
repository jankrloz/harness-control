import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  NativeCliDiscoverOptions,
  NativeCliPort,
  NativeCliScanResult,
  NativeCliSkillEntry,
} from "../application/index.js";
import type {
  ApmOutdatedEntry,
  ApmScope,
  HarnessDefinition,
  HarnessProfile,
  PackageManager,
} from "../domain/index.js";
import { parseApmOutdatedOutput } from "./apm-scanner.js";
import { discoverHarnessProfiles } from "./harness-registry.js";

const execFileAsync = promisify(execFile);

interface CliExecOptions {
  readonly timeoutMs?: number;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly maxBuffer?: number;
}

async function runCliSafe(
  command: string,
  args: readonly string[],
  options: CliExecOptions = {},
): Promise<{ ok: boolean; stdout: string }> {
  try {
    const { stdout } = await execFileAsync(command, [...args], {
      timeout: options.timeoutMs ?? 8000,
      maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024,
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(options.env ? { env: { ...process.env, ...options.env } } : {}),
    });
    return { ok: true, stdout };
  } catch (err) {
    const execErr = err as { stdout?: string };
    return { ok: false, stdout: typeof execErr.stdout === "string" ? execErr.stdout : "" };
  }
}

async function existsAny(paths: readonly string[]): Promise<boolean> {
  for (const p of paths) {
    try {
      await fs.access(p);
      return true;
    } catch {
      // continue
    }
  }
  return false;
}

export function parseApmListJson(
  stdout: string,
  scope: "global" | "project",
  outdatedBySpec: Map<string, ApmOutdatedEntry>,
): NativeCliSkillEntry[] {
  if (!stdout.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }

  // Legacy array fallback (used in unit mocks or older APM builds)
  if (Array.isArray(parsed)) {
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        name: String(item["name"] ?? ""),
        owningManager: "apm" as PackageManager,
        scope,
        ...(item["id"] ? { managedId: String(item["id"]) } : {}),
        ...(item["version"] ? { version: String(item["version"]) } : {}),
        ...(item["repo"] ? { sourceRepo: String(item["repo"]) } : {}),
        updateAvailable: Boolean(item["updateAvailable"]),
      }))
      .filter((e) => e.name.length > 0);
  }

  // Real APM v0.40+ schema: { schema_version: 1, items: [...] }
  if (!parsed || typeof parsed !== "object") return [];
  const items = (parsed as Record<string, unknown>)["items"];
  if (!Array.isArray(items)) return [];

  const entries: NativeCliSkillEntry[] = [];
  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) continue;
    const item = rawItem as Record<string, unknown>;
    const name = typeof item["name"] === "string" ? item["name"] : "";
    if (!name) continue;

    const source =
      item["source"] && typeof item["source"] === "object" && !Array.isArray(item["source"])
        ? (item["source"] as Record<string, unknown>)
        : undefined;
    const layer = typeof source?.["layer"] === "string" ? source["layer"] : "";
    const locations = Array.isArray(item["locations"])
      ? (item["locations"] as Array<Record<string, unknown>>)
      : [];

    const isApmManaged =
      layer.startsWith("apm") ||
      locations.some(
        (loc) =>
          loc &&
          typeof loc === "object" &&
          (loc["origin"] === "apm-lock-record" || Boolean(loc["package"])),
      );
    if (!isApmManaged) continue;

    const pkgSpec = typeof source?.["package"] === "string" ? source["package"] : undefined;
    const locked =
      source?.["locked"] && typeof source["locked"] === "object" && !Array.isArray(source["locked"])
        ? (source["locked"] as Record<string, unknown>)
        : undefined;
    const rawVersion = typeof locked?.["version"] === "string" ? locked["version"] : undefined;
    const version = rawVersion && rawVersion !== "unknown" ? rawVersion : undefined;
    const firstLocation = locations[0];
    const installPath =
      firstLocation && typeof firstLocation["path"] === "string"
        ? firstLocation["path"]
        : undefined;

    const outdatedMatch = pkgSpec
      ? Array.from(outdatedBySpec.values()).find((o) => {
          const spec = o.packageSpec.toLowerCase();
          const target = pkgSpec.toLowerCase();
          return spec === target || spec.endsWith(`/${target}`) || target.endsWith(`/${spec}`);
        })
      : undefined;

    entries.push({
      name,
      owningManager: "apm",
      managedId: pkgSpec ?? name,
      scope: item["scope"] === "project" ? "project" : scope,
      ...(pkgSpec ? { sourceRepo: pkgSpec } : {}),
      ...(version ? { version } : {}),
      ...(installPath ? { installPath } : {}),
      ...(outdatedMatch?.status === "outdated"
        ? { updateAvailable: true, latestVersion: outdatedMatch.latest }
        : { updateAvailable: false }),
    });
  }

  return entries;
}

export function parseNpxSkillsJson(
  stdout: string,
  scope: "global" | "project",
): NativeCliSkillEntry[] {
  if (!stdout.trim()) return [];
  try {
    const parsed = JSON.parse(stdout) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === "object" &&
          Array.isArray((parsed as Record<string, unknown>)["skills"])
        ? ((parsed as Record<string, unknown>)["skills"] as unknown[])
        : null;
    if (!arr) return [];
    return arr
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        name: String(item["name"] ?? ""),
        owningManager: "npx-skills" as PackageManager,
        scope,
        ...(item["source"] ? { sourceRepo: String(item["source"]) } : {}),
        ...(item["id"] ? { managedId: String(item["id"]) } : {}),
      }))
      .filter((e) => e.name.length > 0);
  } catch {
    return [];
  }
}

export function parseGeminiExtensionsOutput(stdout: string): NativeCliSkillEntry[] {
  if (!stdout.trim()) return [];
  try {
    const parsed = JSON.parse(stdout) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === "object" &&
          Array.isArray((parsed as Record<string, unknown>)["extensions"])
        ? ((parsed as Record<string, unknown>)["extensions"] as unknown[])
        : null;
    if (arr) {
      return arr
        .filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === "object"),
        )
        .map((item) => {
          const name = String(item["name"] ?? item["id"] ?? "");
          return {
            name,
            owningManager: "gemini-extension" as PackageManager,
            managedId: String(item["id"] ?? name),
            harnessId: "gemini",
            scope: "global" as const,
            ...(item["version"] ? { version: String(item["version"]) } : {}),
            ...(item["path"] ? { installPath: String(item["path"]) } : {}),
            ...(item["source"] ? { sourceRepo: String(item["source"]) } : {}),
          };
        })
        .filter((e) => e.name.length > 0);
    }
  } catch {
    // Fallback to text lines
  }

  const out: NativeCliSkillEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:[-*]|\d+\.)\s+([a-zA-Z0-9._-]+)(?:\s+\(([^)]+)\))?/);
    if (m?.[1]) {
      out.push({
        name: m[1],
        owningManager: "gemini-extension",
        managedId: m[1],
        harnessId: "gemini",
        scope: "global",
        ...(m[2] ? { version: m[2] } : {}),
      });
    }
  }
  return out;
}

export class NativeCliAdapter implements NativeCliPort {
  constructor(private readonly homeOverride?: string) {}

  async discoverAll(
    harnesses: readonly HarnessDefinition[],
    options: NativeCliDiscoverOptions = {},
  ): Promise<NativeCliScanResult> {
    const entries: NativeCliSkillEntry[] = [];
    const warnings: string[] = [];

    const profiles = options.profiles ?? discoverHarnessProfiles([], this.homeOverride);
    const workspaceRoots = options.workspaceRoots ?? [];

    const [apmEntries, npxEntries, lockfileEntries, harnessCliEntries] = await Promise.all([
      this.discoverApm(workspaceRoots),
      this.discoverNpxSkills(workspaceRoots),
      this.discoverGlobalLockfiles(),
      this.discoverHarnessClis(harnesses, profiles),
    ]);

    entries.push(...apmEntries, ...npxEntries, ...lockfileEntries, ...harnessCliEntries);

    return { entries, warnings };
  }

  async discoverApmOutdated(cwd?: string, global = true): Promise<readonly ApmOutdatedEntry[]> {
    const args = global ? ["outdated", "-g"] : ["outdated"];
    const scope: ApmScope = global ? "user" : "project";
    const rootDir = cwd ?? path.join(this.homeOverride ?? os.homedir(), ".apm");
    const res = await runCliSafe("apm", args, {
      ...(cwd && !global ? { cwd } : {}),
      timeoutMs: 10_000,
    });
    if (!res.stdout.includes("|")) return [];
    return parseApmOutdatedOutput(res.stdout, scope, rootDir);
  }

  private async discoverApm(workspaceRoots: readonly string[]): Promise<NativeCliSkillEntry[]> {
    const outdatedBySpec = new Map<string, ApmOutdatedEntry>();
    const [globalRes, globalOutdated] = await Promise.all([
      runCliSafe("apm", ["list", "-g", "-f", "json"], { timeoutMs: 12_000 }),
      this.discoverApmOutdated(undefined, true),
    ]);
    for (const o of globalOutdated) {
      outdatedBySpec.set(o.packageSpec.toLowerCase(), o);
    }

    const entries: NativeCliSkillEntry[] = parseApmListJson(
      globalRes.stdout,
      "global",
      outdatedBySpec,
    );

    // Discover project-level APM manifests in workspaceRoots (top-level roots with apm.yml/yaml)
    for (const root of workspaceRoots) {
      const hasManifest = await existsAny([
        path.join(root, "apm.yml"),
        path.join(root, "apm.yaml"),
      ]);
      if (!hasManifest) continue;
      const projRes = await runCliSafe("apm", ["list", "-f", "json"], {
        cwd: root,
        timeoutMs: 10_000,
      });
      if (projRes.ok && projRes.stdout.trim()) {
        entries.push(...parseApmListJson(projRes.stdout, "project", outdatedBySpec));
      }
    }

    return entries;
  }

  private async discoverNpxSkills(
    workspaceRoots: readonly string[],
  ): Promise<NativeCliSkillEntry[]> {
    const [globalRes, localRes] = await Promise.all([
      runCliSafe("npx", ["--no-install", "skills", "ls", "-g", "--json"]),
      workspaceRoots[0]
        ? runCliSafe("npx", ["--no-install", "skills", "ls", "--json"], { cwd: workspaceRoots[0] })
        : runCliSafe("npx", ["--no-install", "skills", "ls", "--json"]),
    ]);

    const merged = [
      ...parseNpxSkillsJson(globalRes.stdout, "global"),
      ...parseNpxSkillsJson(localRes.stdout, "project"),
    ];
    const dedup = new Map<string, NativeCliSkillEntry>();
    for (const e of merged) {
      const key = `${e.scope}:${e.name.toLowerCase()}`;
      if (!dedup.has(key)) dedup.set(key, e);
    }
    return Array.from(dedup.values());
  }

  private async discoverGlobalLockfiles(): Promise<NativeCliSkillEntry[]> {
    const home = this.homeOverride ?? os.homedir();
    const lockPath = path.join(home, ".agents", ".skill-lock.json");
    try {
      const raw = await fs.readFile(lockPath, "utf8");
      const parsed = JSON.parse(raw) as { skills?: Record<string, Record<string, unknown>> };
      if (!parsed.skills || typeof parsed.skills !== "object") return [];
      return Object.entries(parsed.skills).map(([name, info]) => ({
        name,
        owningManager: "npx-skills",
        managedId: name,
        scope: "global" as const,
        ...(typeof info["source"] === "string" ? { sourceRepo: info["source"] } : {}),
        ...(typeof info["version"] === "string" ? { version: info["version"] } : {}),
      }));
    } catch {
      return [];
    }
  }

  private async discoverHarnessClis(
    harnesses: readonly HarnessDefinition[],
    profiles: readonly HarnessProfile[],
  ): Promise<NativeCliSkillEntry[]> {
    const entries: NativeCliSkillEntry[] = [];
    for (const h of harnesses) {
      if (!h.cliBinary || !h.listCommand) continue;

      if (h.id === "claude") {
        const claudeProfiles = profiles.filter((p) => p.harnessId === "claude" && p.exists);
        const targetProfiles: Array<HarnessProfile | undefined> =
          claudeProfiles.length > 0 ? claudeProfiles : [undefined];

        for (const prof of targetProfiles) {
          const env =
            prof && prof.name !== "default" ? { CLAUDE_CONFIG_DIR: prof.path } : undefined;
          const res = await runCliSafe(h.cliBinary, h.listCommand, env ? { env } : {});
          if (!res.ok || !res.stdout.trim()) continue;
          try {
            const parsed = JSON.parse(res.stdout) as unknown;
            if (!Array.isArray(parsed)) continue;
            for (const item of parsed) {
              if (!item || typeof item !== "object") continue;
              const obj = item as Record<string, unknown>;
              const rawId = String(obj["id"] ?? obj["name"] ?? "");
              const name = String(obj["name"] ?? rawId.split("@")[0] ?? rawId);
              if (!name) continue;
              entries.push({
                name,
                owningManager: "claude-plugin",
                managedId: rawId || name,
                harnessId: "claude",
                ...(prof ? { profile: prof.name, profilePath: prof.path } : {}),
                scope: obj["scope"] === "project" ? "project" : "global",
                ...(typeof obj["installPath"] === "string"
                  ? { installPath: obj["installPath"] }
                  : {}),
                ...(obj["version"] ? { version: String(obj["version"]) } : {}),
              });
            }
          } catch {
            // Non-JSON output ignored safely
          }
        }
        continue;
      }

      if (h.id === "gemini") {
        const jsonRes = await runCliSafe(h.cliBinary, ["extensions", "list", "-o", "json"]);
        if (jsonRes.ok && jsonRes.stdout.trim()) {
          entries.push(...parseGeminiExtensionsOutput(jsonRes.stdout));
          continue;
        }
        const textRes = await runCliSafe(h.cliBinary, ["extensions", "list"]);
        if (textRes.ok && textRes.stdout.trim()) {
          entries.push(...parseGeminiExtensionsOutput(textRes.stdout));
        }
      }
    }
    return entries;
  }
}
