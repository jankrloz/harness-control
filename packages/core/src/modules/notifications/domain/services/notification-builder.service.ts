import type {
  ApmSnapshot,
  PrimitivesSnapshot,
  SkillRecord,
} from "../../../../shared/domain/index.js";
import type { NotificationItem, OutdatedNotification } from "../entities/notification.entity.js";

export interface BuildNotificationsInput {
  readonly skills?: readonly SkillRecord[];
  readonly apm?: ApmSnapshot;
  readonly primitives?: PrimitivesSnapshot;
  readonly acknowledgedMap?: ReadonlyMap<string, string>;
  readonly now?: string;
}

export function buildNotificationsSnapshot(input: BuildNotificationsInput): OutdatedNotification {
  const detectedAt = input.now ?? new Date().toISOString();
  const ackMap = input.acknowledgedMap ?? new Map<string, string>();
  const items: NotificationItem[] = [];
  const seenIds = new Set<string>();

  const pushItem = (raw: Omit<NotificationItem, "acknowledged" | "acknowledgedAt">) => {
    if (seenIds.has(raw.id)) return;
    seenIds.add(raw.id);
    const ackAt = ackMap.get(raw.id);
    items.push({
      ...raw,
      acknowledged: Boolean(ackAt),
      ...(ackAt ? { acknowledgedAt: ackAt } : {}),
    });
  };

  for (const skill of input.skills ?? []) {
    if (skill.provenance.updateStatus.updateAvailable) {
      const currentVersion =
        skill.provenance.updateStatus.currentVersion ?? skill.provenance.updateStatus.currentCommit;
      const latestVersion =
        skill.provenance.updateStatus.latestVersion ?? skill.provenance.updateStatus.latestCommit;
      const primaryExposure = skill.exposures[0];
      pushItem({
        id: `outdated-skill:${skill.id}`,
        kind: "outdated-skill",
        severity: "warning",
        title: `Skill '${skill.name}' has an update available`,
        message: `${skill.name} (${skill.provenance.owningManager}): ${currentVersion ?? "current"} -> ${latestVersion ?? "latest"}`,
        itemId: skill.id,
        itemName: skill.name,
        ...(primaryExposure ? { harnessId: primaryExposure.harnessId } : {}),
        ...(primaryExposure?.profile ? { profile: primaryExposure.profile } : {}),
        ...(currentVersion ? { currentVersion } : {}),
        ...(latestVersion ? { latestVersion } : {}),
        ...(primaryExposure?.path ? { path: primaryExposure.path } : {}),
        detectedAt,
      });
    }

    for (const exp of skill.exposures) {
      if (exp.linkType !== "symlink-broken") continue;
      pushItem({
        id: `broken-symlink:${exp.path}`,
        kind: "broken-symlink",
        severity: "error",
        title: `Broken symlink for skill '${skill.name}'`,
        message: `${exp.path} -> ${exp.symlinkTarget ?? "missing target"}`,
        itemId: skill.id,
        itemName: skill.name,
        harnessId: exp.harnessId,
        ...(exp.profile ? { profile: exp.profile } : {}),
        path: exp.path,
        detectedAt,
      });
    }
  }

  for (const manifest of input.apm?.manifests ?? []) {
    for (const dep of manifest.dependencies) {
      if (!dep.updateAvailable) continue;
      const currentVersion = dep.currentVersion ?? dep.currentCommit;
      const latestVersion = dep.latestVersion ?? dep.latestCommit;
      pushItem({
        id: `outdated-apm:${manifest.scope}:${dep.source}:${manifest.manifestPath}`,
        kind: "outdated-apm",
        severity: "warning",
        title: `APM dependency '${dep.name}' is outdated`,
        message: `${dep.source} (${manifest.scope}): ${currentVersion ?? "current"} -> ${latestVersion ?? "latest"}`,
        itemId: dep.source,
        itemName: dep.name,
        ...(currentVersion ? { currentVersion } : {}),
        ...(latestVersion ? { latestVersion } : {}),
        path: manifest.manifestPath,
        detectedAt,
      });
    }
  }

  for (const hook of input.primitives?.hooks ?? []) {
    const isBroken = Boolean(hook.hook?.broken || hook.hook?.targetExists === false);
    if (!isBroken) continue;
    const profile = hook.profile ?? hook.hook?.profile;
    const targetPath = hook.hook?.targetPath ?? hook.path;
    pushItem({
      id: `broken-hook:${hook.id}`,
      kind: "broken-hook",
      severity: "error",
      title: `Broken hook target for '${hook.name}'`,
      message: `${hook.harnessId}${profile ? ` (${profile})` : ""}: target missing at ${targetPath}`,
      itemId: hook.id,
      itemName: hook.name,
      harnessId: hook.harnessId,
      ...(profile ? { profile } : {}),
      path: targetPath,
      detectedAt,
    });
  }

  const unreadCount = items.filter((i) => !i.acknowledged).length;

  return {
    generatedAt: detectedAt,
    totalCount: items.length,
    unreadCount,
    outdatedSkillsCount: items.filter((i) => i.kind === "outdated-skill").length,
    outdatedApmCount: items.filter((i) => i.kind === "outdated-apm").length,
    brokenHooksCount: items.filter((i) => i.kind === "broken-hook").length,
    brokenSymlinksCount: items.filter((i) => i.kind === "broken-symlink").length,
    items,
  };
}
