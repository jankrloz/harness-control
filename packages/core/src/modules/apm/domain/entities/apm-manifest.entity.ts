import type { ApmMcpDependency, ApmOutdatedEntry } from "../../../../shared/domain/index.js";

export interface ParsedDeclaredDep {
  readonly name: string;
  readonly source: string;
  readonly virtualPath?: string;
  readonly ref?: string;
  readonly host?: string;
}

export interface ParsedLockDep {
  readonly name: string;
  readonly repoUrl: string;
  readonly host?: string;
  readonly virtualPath?: string;
  readonly resolvedCommit?: string;
  readonly resolvedRef?: string;
  readonly version?: string;
  readonly deployedFiles: readonly string[];
}

export function normalizeGitUrl(raw: string): { host?: string; repoPath: string } {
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

export function parseDeclaredApmDeps(rawList: unknown): ParsedDeclaredDep[] {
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

export function parseMcpDeps(rawList: unknown): ApmMcpDependency[] {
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

export function parseLockDeps(rawDoc: unknown): ParsedLockDep[] {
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

export function lockMatchesDeclared(lock: ParsedLockDep, declared: ParsedDeclaredDep): boolean {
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

export function matchOutdatedEntry(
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
