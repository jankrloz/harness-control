import type {
  DriftCopyInfo,
  DriftDetails,
  DriftReason,
  HarnessDefinition,
  HarnessManagerConfig,
  HarnessProfile,
  InventorySnapshot,
  PackageManager,
  Provenance,
  RelativeAge,
  SkillExposure,
  SkillMetadata,
  SkillRecord,
  TokenCounterPort,
  TokenFootprint,
  UpdateStatus,
} from "../../../../shared/domain/index.js";
import {
  annotateSkillDuplicates,
  countEffectivePhysicalCopies,
  inferAuthorFromRepo,
  normalizeSkillId,
  sanitizeAuthor,
  type DiscoveredSkillExposure,
  type GitInspectorPort,
  type NativeCliPort,
  type NativeCliSkillEntry,
  type SkillScannerPort,
  type SkillUsagePort,
} from "../../domain/index.js";

const ZERO_TOKENS: TokenFootprint = {
  descriptionTokens: 0,
  frontmatterTokens: 0,
  bodyTokens: 0,
  fullTokens: 0,
};

export class InventoryService {
  constructor(
    private readonly scanner: SkillScannerPort,
    private readonly nativeCli: NativeCliPort,
    private readonly tokenCounter: TokenCounterPort,
    private readonly gitInspector: GitInspectorPort,
    private readonly usageInspector?: SkillUsagePort,
  ) {}

  async scan(
    harnesses: readonly HarnessDefinition[],
    config: HarnessManagerConfig,
    profiles?: readonly HarnessProfile[],
  ): Promise<InventorySnapshot> {
    const [globalExposures, projectExposures, cliResult, usageMap] = await Promise.all([
      this.scanner.scanGlobalHarnesses(harnesses, profiles),
      config.workspaceRoots.length > 0
        ? this.scanner.scanWorkspaces(config.workspaceRoots, harnesses, config.maxScanDepth)
        : Promise.resolve([]),
      this.nativeCli.discoverAll(harnesses, {
        workspaceRoots: config.workspaceRoots,
        ...(profiles ? { profiles } : {}),
      }),
      this.usageInspector ? this.usageInspector.collectUsage() : Promise.resolve(new Map()),
    ]);

    const allExposures = [...globalExposures, ...projectExposures];
    const cliByName = new Map<string, NativeCliSkillEntry[]>();
    for (const entry of cliResult.entries) {
      const key = entry.name.toLowerCase();
      const list = cliByName.get(key) ?? [];
      list.push(entry);
      cliByName.set(key, list);
    }

    const grouped = new Map<string, DiscoveredSkillExposure[]>();
    for (const exp of allExposures) {
      const key = exp.skillName.toLowerCase();
      const list = grouped.get(key) ?? [];
      list.push(exp);
      grouped.set(key, list);
    }

    const groupedEntries = Array.from(grouped.entries());
    const builtSkills: Array<SkillRecord | undefined> = Array.from(
      { length: groupedEntries.length },
      () => undefined,
    );
    const concurrency = 8;
    let nextIndex = 0;

    const worker = async (): Promise<void> => {
      while (true) {
        const idx = nextIndex;
        nextIndex += 1;
        if (idx >= groupedEntries.length) break;
        const [key, rawExposures] = groupedEntries[idx]!;
        const cliMatches = cliByName.get(key) ?? [];
        const skill = await this.buildSkillRecord(
          rawExposures,
          cliMatches,
          config.checkRemoteUpdates,
        );
        const usage = usageMap.get(skill.name.toLowerCase()) ?? usageMap.get(key);
        builtSkills[idx] = usage ? { ...skill, usage } : skill;
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, groupedEntries.length) }, () =>
      worker(),
    );
    await Promise.all(workers);

    const skills: SkillRecord[] = builtSkills.filter((s): s is SkillRecord => s !== undefined);

    for (const [key, cliEntries] of cliByName.entries()) {
      if (grouped.has(key)) continue;
      const first = cliEntries[0];
      if (!first) continue;
      const author = sanitizeAuthor(first.author ?? inferAuthorFromRepo(first.sourceRepo));
      skills.push({
        id: normalizeSkillId(first.name, author),
        primitive: "skill",
        name: first.name,
        description: "",
        provenance: {
          author,
          ...(first.sourceRepo ? { sourceRepo: first.sourceRepo } : {}),
          owningManager: first.owningManager,
          ...(first.managedId ? { managedId: first.managedId } : {}),
          updateStatus: {
            ...(first.version ? { currentVersion: first.version } : {}),
            ...(first.latestVersion ? { latestVersion: first.latestVersion } : {}),
            updateAvailable: Boolean(first.updateAvailable),
          },
        },
        tokens: ZERO_TOKENS,
        exposures: [],
        projectPaths: [],
        projectCount: 0,
        hasDrift: false,
        hasBrokenLinks: false,
        metadata: {
          name: first.name,
          description: "",
          ...(first.author ? { author: first.author } : {}),
          ...(first.version ? { version: first.version } : {}),
          rawFrontmatter: {},
        },
      });
    }

    const annotatedSkills = annotateSkillDuplicates(skills);
    annotatedSkills.sort((a, b) => a.name.localeCompare(b.name));

    return {
      scannedAt: new Date().toISOString(),
      skills: annotatedSkills,
      harnessesScanned: harnesses.map((h) => h.id),
      warnings: cliResult.warnings,
    };
  }

  private async buildSkillRecord(
    rawExposures: readonly DiscoveredSkillExposure[],
    cliMatches: readonly NativeCliSkillEntry[],
    checkRemoteUpdates: boolean,
  ): Promise<SkillRecord> {
    const primary =
      rawExposures.find((e) => e.scope === "global" && e.rawContent) ??
      rawExposures.find((e) => e.rawContent) ??
      rawExposures[0]!;

    const metadata: SkillMetadata = primary.metadata ?? {
      name: primary.skillName,
      description: "",
      rawFrontmatter: {},
    };

    const tokens =
      primary.rawContent !== undefined
        ? this.tokenCounter.measureSkill(
            metadata.description,
            primary.frontmatterRaw ?? "",
            primary.bodyRaw ?? "",
            primary.rawContent,
          )
        : ZERO_TOKENS;

    const inspectTarget = primary.symlinkTarget ?? primary.path;
    const gitInfo = await this.gitInspector.inspectPath(inspectTarget, checkRemoteUpdates);

    const cliMatch = cliMatches[0];
    const hintedManager = rawExposures.find((e) => e.hintedManager)?.hintedManager;
    const owningManager: PackageManager =
      cliMatch?.owningManager ?? hintedManager ?? (gitInfo?.remoteUrl ? "git-clone" : "manual");

    const sourceRepo = cliMatch?.sourceRepo ?? primary.hintedSourceRepo ?? gitInfo?.sourceRepo;
    const author = sanitizeAuthor(
      metadata.author ??
        cliMatch?.author ??
        primary.hintedAuthor ??
        gitInfo?.canonicalAuthor ??
        inferAuthorFromRepo(sourceRepo),
    );

    const currentVersion = metadata.version ?? cliMatch?.version;
    const latestVersion = cliMatch?.latestVersion ?? gitInfo?.updateStatus.latestVersion;
    const updateStatus: UpdateStatus = {
      ...(currentVersion ? { currentVersion } : {}),
      ...(gitInfo?.currentCommit ? { currentCommit: gitInfo.currentCommit } : {}),
      ...(latestVersion ? { latestVersion } : {}),
      ...(gitInfo?.updateStatus.latestCommit
        ? { latestCommit: gitInfo.updateStatus.latestCommit }
        : {}),
      updateAvailable: Boolean(cliMatch?.updateAvailable ?? gitInfo?.updateStatus.updateAvailable),
      ...(gitInfo?.updateStatus.checkedAt ? { checkedAt: gitInfo.updateStatus.checkedAt } : {}),
    };

    const provenance: Provenance = {
      author,
      ...(sourceRepo ? { sourceRepo } : {}),
      owningManager,
      ...((cliMatch?.managedId ?? primary.hintedManagedId)
        ? { managedId: cliMatch?.managedId ?? primary.hintedManagedId }
        : {}),
      updateStatus,
    };

    const exposures: SkillExposure[] = rawExposures.map((e) => ({
      harnessId: e.harnessId,
      scope: e.scope,
      ...(e.profile ? { profile: e.profile } : {}),
      ...(e.profilePath ? { profilePath: e.profilePath } : {}),
      path: e.path,
      skillFilePath: e.skillFilePath,
      linkType: e.linkType,
      ...(e.symlinkTarget ? { symlinkTarget: e.symlinkTarget } : {}),
      ...(e.projectRoot ? { projectRoot: e.projectRoot } : {}),
      ...(e.contentHash ? { contentHash: e.contentHash } : {}),
      ...(e.modifiedAt ? { modifiedAt: e.modifiedAt } : {}),
      ...(e.version ? { version: e.version } : {}),
    }));

    const projectPaths = Array.from(
      new Set(
        exposures.filter((e) => e.scope === "project" && e.projectRoot).map((e) => e.projectRoot!),
      ),
    ).sort();

    const distinctHashSet = new Set(
      exposures.map((e) => e.contentHash).filter((h): h is string => Boolean(h)),
    );
    const physicalCopies = countEffectivePhysicalCopies(exposures);

    const managerSet = new Set<PackageManager>();
    managerSet.add(owningManager);
    for (const c of cliMatches) managerSet.add(c.owningManager);
    for (const e of rawExposures) {
      if (e.hintedManager) managerSet.add(e.hintedManager);
    }
    const managers = Array.from(managerSet);

    const globalRef =
      rawExposures.find((e) => e.scope === "global" && e.contentHash) ??
      rawExposures.find((e) => e.scope === "global");
    const globalRefManager = globalRef?.hintedManager ?? cliMatch?.owningManager;
    const hasGlobalAndProject =
      rawExposures.some((e) => e.scope === "global") &&
      rawExposures.some((e) => e.scope === "project");

    const copies: DriftCopyInfo[] = rawExposures.map((e) => {
      const copyManager = e.hintedManager ?? cliMatch?.owningManager;
      const isUnmanaged = !copyManager || copyManager === "manual" || copyManager === "git-clone";
      let relativeToGlobal: RelativeAge | undefined;
      if (e.scope === "project" && globalRef) {
        if (e.contentHash && globalRef.contentHash && e.contentHash === globalRef.contentHash) {
          relativeToGlobal = "same";
        } else if (e.modifiedAt && globalRef.modifiedAt) {
          const projMs = Date.parse(e.modifiedAt);
          const globMs = Date.parse(globalRef.modifiedAt);
          if (projMs > globMs + 1000) relativeToGlobal = "newer";
          else if (projMs + 1000 < globMs) relativeToGlobal = "older";
          else relativeToGlobal = "different";
        } else {
          relativeToGlobal = "different";
        }
      }
      const differsFromGlobalManager =
        e.scope === "project" &&
        Boolean(copyManager) &&
        Boolean(globalRefManager) &&
        copyManager !== globalRefManager;

      return {
        path: e.path,
        scope: e.scope,
        harnessId: e.harnessId,
        ...(e.profile ? { profile: e.profile } : {}),
        linkType: e.linkType,
        ...(e.contentHash ? { contentHash: e.contentHash } : {}),
        ...(copyManager ? { manager: copyManager } : {}),
        isUnmanaged,
        ...(e.modifiedAt ? { modifiedAt: e.modifiedAt } : {}),
        ...(e.version ? { version: e.version } : {}),
        ...(relativeToGlobal ? { relativeToGlobal } : {}),
        ...(differsFromGlobalManager ? { differsFromGlobalManager } : {}),
      };
    });

    const unmanagedPaths = Array.from(
      new Set(copies.filter((c) => c.isUnmanaged).map((c) => c.path)),
    );

    const reasons: DriftReason[] = [];
    if (hasGlobalAndProject) reasons.push("global-project-overlap");
    if (distinctHashSet.size > 1) reasons.push("content-divergence");
    if (physicalCopies > 1) reasons.push("multiple-copies");
    if (managers.length > 1) reasons.push("multiple-managers");
    if (reasons.length > 0 && unmanagedPaths.length > 0) reasons.push("unmanaged-copy");

    const hasDrift = reasons.length > 0;
    const driftDetails: DriftDetails | undefined = hasDrift
      ? {
          reasons,
          summary: [
            hasGlobalAndProject ? "installed at both global & project" : null,
            distinctHashSet.size > 1 ? `${distinctHashSet.size} content hashes` : null,
            physicalCopies > 1 ? `${physicalCopies} physical copies` : null,
            managers.length > 1 ? `${managers.length} managers (${managers.join(", ")})` : null,
            unmanagedPaths.length > 0 ? `${unmanagedPaths.length} unmanaged path(s)` : null,
          ]
            .filter(Boolean)
            .join(" · "),
          hasGlobalAndProject,
          distinctHashes: distinctHashSet.size,
          physicalCopies,
          managers,
          unmanagedPaths,
          copies,
        }
      : undefined;

    const hasBrokenLinks = exposures.some((e) => e.linkType === "symlink-broken");

    return {
      id: normalizeSkillId(metadata.name || primary.skillName, author),
      primitive: "skill",
      name: metadata.name || primary.skillName,
      description: metadata.description,
      provenance,
      tokens,
      exposures,
      projectPaths,
      projectCount: projectPaths.length,
      hasDrift,
      ...(driftDetails ? { driftDetails } : {}),
      hasBrokenLinks,
      metadata,
    };
  }
}
