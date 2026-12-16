import type {
  DriftDetails,
  DriftReason,
  DuplicateInfo,
  DuplicateReason,
  SkillExposure,
  SkillRecord,
} from "../../../../shared/domain/index.js";

export function countEffectivePhysicalCopies(exposures: readonly SkillExposure[]): number {
  const logicalPaths = new Set<string>();
  const perHarnessProfileTargets = new Map<string, Set<string>>();

  for (const e of exposures) {
    if (e.linkType === "symlink-broken") continue;
    const physical = e.symlinkTarget ?? e.path;
    if (e.scope === "global") {
      const profileBucket = e.profile ?? "default";
      const key = `${e.harnessId}:${profileBucket}`;
      const seenInProfile = perHarnessProfileTargets.get(key) ?? new Set<string>();
      seenInProfile.add(physical);
      perHarnessProfileTargets.set(key, seenInProfile);

      if (seenInProfile.size > 1) {
        logicalPaths.add(`${key}:${physical}`);
      } else {
        const contentOrPathKey = e.contentHash ? `hash:${e.contentHash}` : `path:${physical}`;
        logicalPaths.add(
          e.symlinkTarget
            ? `target:${e.symlinkTarget}`
            : `global:${e.harnessId}:${contentOrPathKey}`,
        );
      }
    } else {
      logicalPaths.add(e.symlinkTarget ? `target:${e.symlinkTarget}` : `project:${physical}`);
    }
  }

  return logicalPaths.size;
}

export function annotateSkillDuplicates(skills: readonly SkillRecord[]): SkillRecord[] {
  const byHash = new Map<string, SkillRecord[]>();
  const byNormName = new Map<string, SkillRecord[]>();

  for (const s of skills) {
    const norm = s.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-");
    const nameList = byNormName.get(norm) ?? [];
    nameList.push(s);
    byNormName.set(norm, nameList);

    const hashes = new Set(
      s.exposures.map((e) => e.contentHash).filter((h): h is string => Boolean(h)),
    );
    for (const h of hashes) {
      const hashList = byHash.get(h) ?? [];
      hashList.push(s);
      byHash.set(h, hashList);
    }
  }

  return skills.map((s) => {
    const reasons: DuplicateReason[] = [];
    const siblingMap = new Map<string, string>();
    const physicalCopies =
      s.driftDetails?.physicalCopies ?? countEffectivePhysicalCopies(s.exposures);

    const hashes = new Set(
      s.exposures.map((e) => e.contentHash).filter((h): h is string => Boolean(h)),
    );
    for (const h of hashes) {
      for (const peer of byHash.get(h) ?? []) {
        if (peer.id !== s.id) {
          if (!reasons.includes("same-content-hash")) reasons.push("same-content-hash");
          siblingMap.set(peer.id, peer.name);
        }
      }
    }

    const norm = s.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-");
    for (const peer of byNormName.get(norm) ?? []) {
      if (peer.id !== s.id) {
        if (!reasons.includes("same-normalized-name")) reasons.push("same-normalized-name");
        siblingMap.set(peer.id, peer.name);
      }
    }

    if (physicalCopies > 1) {
      reasons.push("multiple-physical-copies");
    }

    if (reasons.length === 0) return s;

    const duplicates: DuplicateInfo = {
      reasons,
      siblingIds: Array.from(siblingMap.keys()),
      siblingNames: Array.from(siblingMap.values()),
      physicalCopies,
    };

    if (siblingMap.size > 0) {
      const existing = s.driftDetails;
      const nextReasons: DriftReason[] = existing
        ? existing.reasons.includes("duplicate-source")
          ? [...existing.reasons]
          : [...existing.reasons, "duplicate-source"]
        : ["duplicate-source"];
      const siblingSummary = `duplicated in ${siblingMap.size} other skill/source(s)`;
      const driftDetails: DriftDetails = existing
        ? {
            ...existing,
            reasons: nextReasons,
            summary: existing.summary.includes("duplicated")
              ? existing.summary
              : `${existing.summary} · ${siblingSummary}`,
          }
        : {
            reasons: nextReasons,
            summary: siblingSummary,
            hasGlobalAndProject: false,
            distinctHashes: hashes.size,
            physicalCopies,
            managers: [s.provenance.owningManager],
            unmanagedPaths: [],
            copies: s.exposures.map((e) => ({
              path: e.path,
              scope: e.scope,
              harnessId: e.harnessId,
              ...(e.profile ? { profile: e.profile } : {}),
              linkType: e.linkType,
              ...(e.contentHash ? { contentHash: e.contentHash } : {}),
              manager: s.provenance.owningManager,
              isUnmanaged:
                s.provenance.owningManager === "manual" ||
                s.provenance.owningManager === "git-clone",
              ...(e.modifiedAt ? { modifiedAt: e.modifiedAt } : {}),
              ...(e.version ? { version: e.version } : {}),
            })),
          };
      return { ...s, duplicates, hasDrift: true, driftDetails };
    }

    return { ...s, duplicates };
  });
}
