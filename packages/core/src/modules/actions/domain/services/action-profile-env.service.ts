import type { SkillExposure } from "../../../../shared/domain/index.js";

export function buildProfileEnv(
  harnessId: string,
  profilePath?: string,
  profile?: string,
  forceExplicit = false,
): Readonly<Record<string, string>> | undefined {
  if (!profilePath) return undefined;
  if (!forceExplicit && (!profile || profile === "default")) return undefined;
  if (harnessId === "claude") return { CLAUDE_CONFIG_DIR: profilePath };
  if (harnessId === "codex") return { CODEX_HOME: profilePath };
  if (harnessId === "gemini") return { GEMINI_CLI_HOME: profilePath };
  return undefined;
}

export function resolveProfileEnvsForExposures(
  exposures: readonly SkillExposure[],
  harnessId?: string,
  requestedProfile?: string,
  requestedProfilePath?: string,
): Array<Readonly<Record<string, string>> | undefined> {
  if (requestedProfilePath) {
    const inferredHarness = harnessId ?? exposures[0]?.harnessId ?? "claude";
    return [buildProfileEnv(inferredHarness, requestedProfilePath, requestedProfile, true)];
  }
  const filtered = exposures.filter((e) => {
    if (e.scope !== "global") return false;
    if (harnessId && e.harnessId !== harnessId) return false;
    if (requestedProfile && (e.profile ?? "default") !== requestedProfile) return false;
    return true;
  });
  if (filtered.length === 0) return [undefined];

  const seen = new Set<string>();
  const envs: Array<Readonly<Record<string, string>> | undefined> = [];
  for (const exp of filtered) {
    const env = buildProfileEnv(exp.harnessId, exp.profilePath, exp.profile);
    const key = env ? JSON.stringify(env) : "default";
    if (!seen.has(key)) {
      seen.add(key);
      envs.push(env);
    }
  }
  return envs.length > 0 ? envs : [undefined];
}
