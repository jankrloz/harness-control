import type {
  ActionResult,
  CommandExecutionRecord,
  DryRunPreview,
  HookCleanupItemPlan,
  HookCleanupPreview,
  HookCleanupRequest,
  InstallSkillRequest,
  MigrateToApmRequest,
  PlannedCommand,
  PlannedPathChange,
  PrimitiveActionRequest,
  RemoveSkillRequest,
  RepairLinkRequest,
  SkillExposure,
  SkillRecord,
  UpgradeRequest,
} from "../domain/index.js";
import type { CommandExecutorPort } from "./ports.js";

function buildProfileEnv(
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

function resolveProfileEnvsForExposures(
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

export class ActionService {
  constructor(private readonly executor: CommandExecutorPort) {}

  previewInstall(req: InstallSkillRequest): DryRunPreview {
    const commands: PlannedCommand[] = [];
    const warnings: string[] = [];

    if (req.scope === "project" && !req.projectPath) {
      warnings.push("Project path is required for project-level installation.");
    }

    if (req.manager === "npx-skills") {
      const args = ["skills", "add", req.source, "-s", req.skillName];
      if (req.scope === "global") args.push("-g");
      args.push("-y");
      commands.push({
        command: "npx",
        args,
        ...(req.scope === "project" && req.projectPath ? { cwd: req.projectPath } : {}),
        description: `Install '${req.skillName}' (${req.scope}) via npx skills`,
      });
    } else {
      const args = ["install", req.source];
      if (req.scope === "global") args.push("-g");
      commands.push({
        command: "apm",
        args,
        ...(req.scope === "project" && req.projectPath ? { cwd: req.projectPath } : {}),
        description: `Install '${req.source}' (${req.scope}) via APM`,
      });
    }

    return {
      action: "install",
      summary: `Install '${req.skillName}' via ${req.manager} (${req.scope})`,
      targetSkillIds: [],
      commands,
      pathChanges: [],
      warnings,
    };
  }

  async executeInstall(req: InstallSkillRequest): Promise<ActionResult> {
    const preview = this.previewInstall(req);
    if (req.scope === "project" && !req.projectPath) {
      return {
        action: "install",
        success: false,
        preview,
        executedCommands: [],
        errors: ["Project path is required for project-level installation."],
      };
    }
    return this.executePreview(preview);
  }

  private appendRemoveCommandsForSkill(
    skill: SkillRecord,
    req: RemoveSkillRequest,
    commands: PlannedCommand[],
    warnings: string[],
    seenCommands: Set<string>,
  ): void {
    const pushUnique = (cmd: PlannedCommand) => {
      const envKey = cmd.env ? JSON.stringify(cmd.env) : "";
      const key = `${cmd.command}:${cmd.args.join(" ")}:${cmd.cwd ?? ""}:${envKey}`;
      if (seenCommands.has(key)) return;
      seenCommands.add(key);
      commands.push(cmd);
    };

    const targetExposure = req.exposurePath
      ? skill.exposures.find((e) => e.path === req.exposurePath)
      : undefined;

    let removeGlobal = false;
    let removeProjects: readonly string[] = [];

    if (targetExposure) {
      if (targetExposure.scope === "global") {
        removeGlobal = true;
      } else if (targetExposure.projectRoot) {
        removeProjects = [targetExposure.projectRoot];
      }
    } else {
      const targetScope = req.targetScope ?? "all";
      const hasGlobal =
        skill.exposures.some(
          (e) => e.scope === "global" && (!req.profile || (e.profile ?? "default") === req.profile),
        ) ||
        (skill.projectPaths.length === 0 && !req.profile);
      removeGlobal = (targetScope === "all" || targetScope === "global") && hasGlobal;
      if (targetScope === "all" || targetScope === "project") {
        removeProjects = skill.projectPaths;
      } else if (targetScope === "selected-projects") {
        const selected = new Set(req.projectPaths ?? []);
        removeProjects = skill.projectPaths.filter((p) => selected.has(p));
      }
    }

    if (!removeGlobal && removeProjects.length === 0) {
      return;
    }

    const globalEnvs = targetExposure
      ? [
          buildProfileEnv(
            targetExposure.harnessId,
            req.profilePath ?? targetExposure.profilePath,
            req.profile ?? targetExposure.profile,
            Boolean(req.profilePath),
          ),
        ]
      : resolveProfileEnvsForExposures(
          skill.exposures,
          skill.provenance.owningManager === "claude-plugin"
            ? "claude"
            : skill.provenance.owningManager === "gemini-extension"
              ? "gemini"
              : undefined,
          req.profile,
          req.profilePath,
        );

    const targetId = skill.provenance.managedId ?? skill.name;
    switch (skill.provenance.owningManager) {
      case "apm": {
        if (removeGlobal) {
          for (const env of globalEnvs) {
            pushUnique({
              command: "apm",
              args: ["uninstall", targetId, "-g"],
              ...(env ? { env } : {}),
              description: `Uninstall '${targetId}' (global) via APM`,
            });
          }
        }
        for (const projectRoot of removeProjects) {
          pushUnique({
            command: "apm",
            args: ["uninstall", targetId],
            cwd: projectRoot,
            description: `Uninstall '${targetId}' in ${projectRoot} via APM`,
          });
        }
        break;
      }
      case "npx-skills": {
        if (removeGlobal) {
          for (const env of globalEnvs) {
            pushUnique({
              command: "npx",
              args: ["skills", "remove", targetId, "-g", "-y"],
              ...(env ? { env } : {}),
              description: `Remove '${targetId}' (global) via npx skills`,
            });
          }
        }
        for (const projectRoot of removeProjects) {
          pushUnique({
            command: "npx",
            args: ["skills", "remove", targetId, "-y"],
            cwd: projectRoot,
            description: `Remove '${targetId}' in ${projectRoot} via npx skills`,
          });
        }
        break;
      }
      case "claude-plugin":
        for (const env of globalEnvs) {
          pushUnique({
            command: "claude",
            args: ["plugin", "uninstall", targetId],
            ...(env ? { env } : {}),
            description: `Uninstall '${targetId}' via Claude CLI`,
          });
        }
        break;
      case "gemini-extension":
        for (const env of globalEnvs) {
          pushUnique({
            command: "gemini",
            args: ["extensions", "uninstall", targetId],
            ...(env ? { env } : {}),
            description: `Uninstall '${targetId}' via Gemini CLI`,
          });
        }
        break;
      case "antigravity-plugin":
        warnings.push(
          `Antigravity plugin '${targetId}' must be uninstalled via Antigravity Plugins Manager. Direct file deletion (rm) is disabled.`,
        );
        break;
      case "git-clone":
      case "manual":
        warnings.push(
          `'${skill.name}' is ${skill.provenance.owningManager} with no CLI manager command. Direct file deletion (rm) is disabled; migrate to APM or remove manually.`,
        );
        break;
    }
  }

  previewRemove(skills: readonly SkillRecord[], req: RemoveSkillRequest): DryRunPreview {
    const targets =
      req.scope === "author" && req.author
        ? skills.filter((s) => s.provenance.author.toLowerCase() === req.author!.toLowerCase())
        : skills.filter((s) => s.id === req.skillId);

    if (targets.length === 0) {
      const label = req.scope === "author" ? `source '${req.author}'` : `'${req.skillId}'`;
      return {
        action: "remove",
        summary: `No skills found for ${label}`,
        targetSkillIds: [],
        commands: [],
        pathChanges: [],
        warnings: [`No matching skills found for ${label} in inventory.`],
      };
    }

    const commands: PlannedCommand[] = [];
    const warnings: string[] = [];
    const seenCommands = new Set<string>();

    for (const skill of targets) {
      this.appendRemoveCommandsForSkill(skill, req, commands, warnings, seenCommands);
    }

    return {
      action: "remove",
      summary:
        req.scope === "author"
          ? `Remove ${targets.length} skill(s) from source '${req.author}'`
          : `Remove skill '${targets[0]!.name}' (${targets[0]!.provenance.owningManager})`,
      targetSkillIds: targets.map((t) => t.id),
      commands,
      pathChanges: [],
      warnings,
    };
  }

  async executeRemove(
    skills: readonly SkillRecord[],
    req: RemoveSkillRequest,
  ): Promise<ActionResult> {
    const preview = this.previewRemove(skills, req);
    if (preview.targetSkillIds.length > 0 && preview.commands.length === 0) {
      return {
        action: "remove",
        success: false,
        preview,
        executedCommands: [],
        errors: [
          "No CLI manager command available for the selected skill(s). Direct file deletion ('rm') is disabled.",
        ],
      };
    }
    return this.executePreview(preview);
  }

  previewUpgrade(skills: readonly SkillRecord[], req: UpgradeRequest): DryRunPreview {
    const targets = skills.filter((s) => {
      if (req.scope === "all") return true;
      if (req.scope === "author")
        return s.provenance.author.toLowerCase() === (req.author ?? "").toLowerCase();
      return s.id === req.skillId;
    });

    const commands: PlannedCommand[] = [];
    const warnings: string[] = [];
    const seenManagerBatches = new Set<string>();

    for (const skill of targets) {
      const targetId = skill.provenance.managedId ?? skill.name;
      const envs = resolveProfileEnvsForExposures(
        skill.exposures,
        skill.provenance.owningManager === "claude-plugin"
          ? "claude"
          : skill.provenance.owningManager === "gemini-extension"
            ? "gemini"
            : undefined,
        req.profile,
        req.profilePath,
      );
      switch (skill.provenance.owningManager) {
        case "apm": {
          for (const env of envs) {
            const envKey = env ? JSON.stringify(env) : "";
            const key = `${req.scope === "all" ? "apm:all" : `apm:${targetId}`}:${envKey}`;
            if (!seenManagerBatches.has(key)) {
              seenManagerBatches.add(key);
              commands.push({
                command: "apm",
                args: req.scope === "all" ? ["update"] : ["update", targetId],
                ...(env ? { env } : {}),
                description: `Upgrade ${req.scope === "all" ? "all APM packages" : targetId} via APM`,
              });
            }
          }
          break;
        }
        case "npx-skills": {
          for (const env of envs) {
            const envKey = env ? JSON.stringify(env) : "";
            const key = `${req.scope === "all" ? "npx-skills:all" : `npx-skills:${targetId}`}:${envKey}`;
            if (!seenManagerBatches.has(key)) {
              seenManagerBatches.add(key);
              commands.push({
                command: "npx",
                args:
                  req.scope === "all"
                    ? ["skills", "update", "-y"]
                    : ["skills", "update", targetId, "-y"],
                ...(env ? { env } : {}),
                description: `Upgrade ${req.scope === "all" ? "all npx skills" : targetId}`,
              });
            }
          }
          break;
        }
        case "claude-plugin":
          for (const env of envs) {
            const envKey = env ? JSON.stringify(env) : "";
            const key = `claude-plugin:${targetId}:${envKey}`;
            if (!seenManagerBatches.has(key)) {
              seenManagerBatches.add(key);
              commands.push({
                command: "claude",
                args: ["plugin", "update", targetId],
                ...(env ? { env } : {}),
                description: `Update Claude plugin '${targetId}'`,
              });
            }
          }
          break;
        case "gemini-extension":
          for (const env of envs) {
            const envKey = env ? JSON.stringify(env) : "";
            const key = `gemini-extension:${targetId}:${envKey}`;
            if (!seenManagerBatches.has(key)) {
              seenManagerBatches.add(key);
              commands.push({
                command: "gemini",
                args: ["extensions", "update", targetId],
                ...(env ? { env } : {}),
                description: `Update Gemini extension '${targetId}'`,
              });
            }
          }
          break;
        case "git-clone":
        case "antigravity-plugin":
        case "manual":
          warnings.push(
            `Skipping '${skill.name}' (${skill.provenance.owningManager}): no CLI manager upgrade command (direct git pull is disabled).`,
          );
          break;
      }
    }

    return {
      action: "upgrade",
      summary: `Upgrade ${targets.length} skill(s) (scope=${req.scope})`,
      targetSkillIds: targets.map((t) => t.id),
      commands,
      pathChanges: [],
      warnings,
    };
  }

  async executeUpgrade(skills: readonly SkillRecord[], req: UpgradeRequest): Promise<ActionResult> {
    const preview = this.previewUpgrade(skills, req);
    return this.executePreview(preview);
  }

  previewMigrateToApm(skills: readonly SkillRecord[], req: MigrateToApmRequest): DryRunPreview {
    const targets = skills.filter((s) => req.skillIds.includes(s.id));
    const commands: PlannedCommand[] = [];
    const pathChanges: PlannedPathChange[] = [];
    const warnings: string[] = [];
    const seenCommands = new Set<string>();

    for (const skill of targets) {
      if (skill.provenance.owningManager === "apm") {
        warnings.push(`'${skill.name}' is already managed by APM.`);
        continue;
      }
      const source = skill.provenance.sourceRepo ?? skill.provenance.managedId ?? skill.name;
      const hasGlobal = skill.exposures.some((e) => e.scope === "global");
      const projectRoots = Array.from(new Set(skill.projectPaths));

      if (hasGlobal || projectRoots.length === 0) {
        commands.push({
          command: "apm",
          args: ["install", source, "-g"],
          description: `Install '${source}' globally via APM`,
        });
      }
      for (const projectRoot of projectRoots) {
        commands.push({
          command: "apm",
          args: ["install", source],
          cwd: projectRoot,
          description: `Install '${source}' in ${projectRoot} via APM`,
        });
      }

      if (req.cleanupLegacyLockfiles) {
        if (
          skill.provenance.owningManager === "git-clone" ||
          skill.provenance.owningManager === "manual"
        ) {
          warnings.push(
            `'${skill.name}' has legacy ${skill.provenance.owningManager} exposure(s); direct file deletion (rm) is disabled, clean up manually if desired.`,
          );
        } else {
          this.appendRemoveCommandsForSkill(
            skill,
            { skillId: skill.id, targetScope: "all" },
            commands,
            warnings,
            seenCommands,
          );
        }
      }
    }

    return {
      action: "migrate-to-apm",
      summary: `Migrate ${targets.length} skill(s) to APM`,
      targetSkillIds: targets.map((t) => t.id),
      commands,
      pathChanges,
      warnings,
    };
  }

  async executeMigrateToApm(
    skills: readonly SkillRecord[],
    req: MigrateToApmRequest,
  ): Promise<ActionResult> {
    const preview = this.previewMigrateToApm(skills, req);
    return this.executePreview(preview);
  }

  previewRepairLink(req: RepairLinkRequest): DryRunPreview {
    return {
      action: "repair-link",
      summary: `Repair broken symlink ${req.brokenPath} -> ${req.newTargetPath}`,
      targetSkillIds: [],
      commands: [],
      pathChanges: [
        {
          operation: "update-symlink",
          path: req.brokenPath,
          target: req.newTargetPath,
          reason: "Re-point dangling symlink to valid skill directory",
        },
      ],
      warnings: [],
    };
  }

  async executeRepairLink(req: RepairLinkRequest): Promise<ActionResult> {
    const preview = this.previewRepairLink(req);
    return this.executePreview(preview);
  }

  previewPrimitiveAction(req: PrimitiveActionRequest): DryRunPreview {
    const commands: PlannedCommand[] = [];
    const warnings: string[] = [];
    const isGlobal = req.scope !== "project";
    const mgr = req.owningManager ?? "manual";
    const profileEnv = buildProfileEnv(
      req.harnessId ?? "",
      req.profilePath,
      req.profile,
      Boolean(req.profilePath),
    );

    if (req.action === "upgrade") {
      if (mgr === "apm") {
        commands.push({
          command: "apm",
          args: isGlobal ? ["update", "-g"] : ["update"],
          ...(profileEnv ? { env: profileEnv } : {}),
          description: `Upgrade '${req.name}' (${req.kind}) via APM`,
        });
      } else if (mgr === "claude-plugin") {
        commands.push({
          command: "claude",
          args: ["plugin", "update", req.name],
          ...(profileEnv ? { env: profileEnv } : {}),
          description: `Update Claude plugin '${req.name}'`,
        });
      } else if (mgr === "gemini-extension") {
        commands.push({
          command: "gemini",
          args: ["extensions", "update", req.name],
          ...(profileEnv ? { env: profileEnv } : {}),
          description: `Update Gemini extension '${req.name}'`,
        });
      } else {
        warnings.push(
          `'${req.name}' (${req.kind}) is manually configured; no package manager owns it. Migrate to APM or edit ${req.path ?? "its config"} directly.`,
        );
      }
    } else if (req.action === "migrate-to-apm") {
      if (mgr === "apm") {
        warnings.push(`'${req.name}' (${req.kind}) is already managed by APM.`);
      } else if (req.kind === "mcp") {
        const target = req.source ?? req.name;
        commands.push({
          command: "apm",
          args: isGlobal ? ["mcp", "install", target, "-g"] : ["mcp", "install", target],
          description: `Install MCP server '${target}' via APM`,
        });
        if (req.harnessId === "claude" || mgr === "claude-plugin") {
          commands.push({
            command: "claude",
            args: [
              mgr === "claude-plugin" ? "plugin" : "mcp",
              mgr === "claude-plugin" ? "uninstall" : "remove",
              req.name,
            ],
            ...(profileEnv ? { env: profileEnv } : {}),
            description: `Remove legacy Claude ${mgr === "claude-plugin" ? "plugin" : "MCP"} '${req.name}'`,
          });
        } else if (req.harnessId === "gemini" || mgr === "gemini-extension") {
          commands.push({
            command: "gemini",
            args: [
              mgr === "gemini-extension" ? "extensions" : "mcp",
              mgr === "gemini-extension" ? "uninstall" : "remove",
              req.name,
            ],
            ...(profileEnv ? { env: profileEnv } : {}),
            description: `Remove legacy Gemini entry '${req.name}'`,
          });
        } else {
          warnings.push(
            `After APM installs '${req.name}', remove any manual JSON/TOML entry in ${req.path ?? "harness config"} if needed.`,
          );
        }
      } else {
        const source = req.source ?? req.name;
        commands.push({
          command: "apm",
          args: isGlobal ? ["install", source, "-g"] : ["install", source],
          description: `Install '${source}' (${req.kind}) via APM`,
        });
        if (mgr === "claude-plugin") {
          commands.push({
            command: "claude",
            args: ["plugin", "uninstall", req.name],
            ...(profileEnv ? { env: profileEnv } : {}),
            description: `Uninstall legacy Claude plugin '${req.name}'`,
          });
        } else if (mgr === "gemini-extension") {
          commands.push({
            command: "gemini",
            args: ["extensions", "uninstall", req.name],
            ...(profileEnv ? { env: profileEnv } : {}),
            description: `Uninstall legacy Gemini extension '${req.name}'`,
          });
        } else {
          warnings.push(
            `Legacy ${req.kind} file at ${req.path ?? "config"} will remain untouched (direct rm is disabled).`,
          );
        }
      }
    } else if (req.action === "remove") {
      if (mgr === "apm") {
        commands.push({
          command: "apm",
          args: isGlobal ? ["uninstall", req.name, "-g"] : ["uninstall", req.name],
          ...(profileEnv ? { env: profileEnv } : {}),
          description: `Uninstall '${req.name}' (${req.kind}) via APM`,
        });
      } else if (mgr === "claude-plugin") {
        commands.push({
          command: "claude",
          args: ["plugin", "uninstall", req.name],
          ...(profileEnv ? { env: profileEnv } : {}),
          description: `Uninstall Claude plugin '${req.name}'`,
        });
      } else if (mgr === "gemini-extension") {
        commands.push({
          command: "gemini",
          args: ["extensions", "uninstall", req.name],
          ...(profileEnv ? { env: profileEnv } : {}),
          description: `Uninstall Gemini extension '${req.name}'`,
        });
      } else if (req.kind === "mcp" && req.harnessId === "claude") {
        commands.push({
          command: "claude",
          args: ["mcp", "remove", req.name],
          ...(profileEnv ? { env: profileEnv } : {}),
          description: `Remove MCP server '${req.name}' via Claude CLI`,
        });
      } else if (req.kind === "mcp" && req.harnessId === "gemini") {
        commands.push({
          command: "gemini",
          args: ["mcp", "remove", req.name],
          ...(profileEnv ? { env: profileEnv } : {}),
          description: `Remove MCP server '${req.name}' via Gemini CLI`,
        });
      } else {
        warnings.push(
          `'${req.name}' (${req.kind}) has no CLI uninstall command. Direct file deletion (rm) is disabled; remove from ${req.path ?? "its config"} manually.`,
        );
      }
    }

    return {
      action: req.action,
      summary: `${req.action} ${req.kind} '${req.name}'`,
      targetSkillIds: [],
      commands,
      pathChanges: [],
      warnings,
    };
  }

  async executePrimitiveAction(req: PrimitiveActionRequest): Promise<ActionResult> {
    const preview = this.previewPrimitiveAction(req);
    return this.executePreview(preview);
  }

  previewHookCleanup(req: HookCleanupRequest): HookCleanupPreview {
    const mode = req.mode ?? "remove";
    const commands: PlannedCommand[] = [];
    const pathChanges: PlannedPathChange[] = [];
    const warnings: string[] = [];
    const items: HookCleanupItemPlan[] = [];
    const seenCommands = new Set<string>();
    const seenBackups = new Set<string>();
    let requiresConfirmation = false;

    const pushCommand = (cmd: PlannedCommand) => {
      const envKey = cmd.env ? JSON.stringify(cmd.env) : "";
      const key = `${cmd.command}:${cmd.args.join(" ")}:${cmd.cwd ?? ""}:${envKey}`;
      if (seenCommands.has(key)) return;
      seenCommands.add(key);
      commands.push(cmd);
    };

    for (const target of req.targets) {
      const isGlobal = target.scope !== "project";
      const managedId = target.managedId ?? target.name;
      const profileEnv = buildProfileEnv(
        target.harnessId,
        target.profilePath,
        target.profile,
        Boolean(target.profilePath),
      );

      if (target.owningManager === "apm") {
        const desc = `Uninstall APM package '${managedId}' (${target.scope ?? "global"}) owning hook '${target.name}'`;
        pushCommand({
          command: "apm",
          args: isGlobal ? ["uninstall", managedId, "-g"] : ["uninstall", managedId],
          ...(profileEnv ? { env: profileEnv } : {}),
          description: desc,
        });
        items.push({
          hookId: target.hookId,
          strategy: "manager-cli",
          requiresConfirmation: false,
          description: desc,
        });
        if (mode === "disable") {
          warnings.push(
            `APM hook '${target.name}' is managed by '${managedId}'; APM does not support disabling individual hooks without uninstalling the package.`,
          );
        }
        continue;
      }

      if (target.owningManager === "claude-plugin") {
        const verb = mode === "disable" ? "disable" : "uninstall";
        const desc = `${mode === "disable" ? "Disable" : "Uninstall"} Claude plugin '${managedId}' owning hook '${target.name}'`;
        pushCommand({
          command: "claude",
          args: ["plugin", verb, managedId],
          ...(profileEnv ? { env: profileEnv } : {}),
          description: desc,
        });
        items.push({
          hookId: target.hookId,
          strategy: "manager-cli",
          requiresConfirmation: false,
          description: desc,
        });
        continue;
      }

      if (target.owningManager === "gemini-extension") {
        const verb = mode === "disable" ? "disable" : "uninstall";
        const desc = `${mode === "disable" ? "Disable" : "Uninstall"} Gemini extension '${managedId}' owning hook '${target.name}'`;
        pushCommand({
          command: "gemini",
          args: ["extensions", verb, managedId],
          ...(profileEnv ? { env: profileEnv } : {}),
          description: desc,
        });
        items.push({
          hookId: target.hookId,
          strategy: "manager-cli",
          requiresConfirmation: false,
          description: desc,
        });
        continue;
      }

      // Manual / unmanaged hook: backup-first JSON/file edit with explicit confirmation
      requiresConfirmation = true;
      if (target.path.toLowerCase().endsWith(".json")) {
        const backupPath = `${target.path}.bak`;
        const isStandaloneKiro =
          target.harnessId === "kiro" && mode === "remove" && target.path.includes("hooks");

        if (!seenBackups.has(target.path)) {
          seenBackups.add(target.path);
          pathChanges.push({
            operation: "backup-file",
            path: target.path,
            target: backupPath,
            reason: `Backup '${target.path}' before modifying hook(s)`,
          });
        }

        const desc = isStandaloneKiro
          ? `Backup '${target.path}' to '${backupPath}' and remove standalone Kiro hook '${target.name}'`
          : `Backup '${target.path}' to '${backupPath}' and ${mode} hook '${target.name}' in JSON config`;

        pathChanges.push({
          operation: "edit-json-hook",
          path: target.path,
          backupPath,
          hookEdit: {
            mode,
            ...(target.event ? { event: target.event } : {}),
            ...(target.matcher ? { matcher: target.matcher } : {}),
            ...(target.command ? { command: target.command } : {}),
            ...(isStandaloneKiro ? { removeStandaloneFile: true } : {}),
          },
          reason: desc,
        });

        items.push({
          hookId: target.hookId,
          strategy: isStandaloneKiro ? "file-backup-remove" : "json-edit",
          backupPath,
          requiresConfirmation: true,
          description: desc,
        });
      } else {
        const desc = `Manual hook '${target.name}' at '${target.path}' is not a JSON file; review and edit manually.`;
        warnings.push(desc);
        items.push({
          hookId: target.hookId,
          strategy: "blocked",
          requiresConfirmation: true,
          description: desc,
        });
      }
    }

    return {
      action: "hook-cleanup",
      summary: `${mode === "disable" ? "Disable" : "Remove"} ${req.targets.length} hook(s)`,
      targetSkillIds: [],
      commands,
      pathChanges,
      warnings,
      items,
      requiresConfirmation,
    };
  }

  async executeHookCleanup(req: HookCleanupRequest): Promise<ActionResult> {
    const preview = this.previewHookCleanup(req);
    if (preview.requiresConfirmation && !req.confirmManual) {
      return {
        action: "hook-cleanup",
        success: false,
        preview,
        executedCommands: [],
        errors: [
          "Manual hook cleanup requires explicit confirmation (confirmManual: true) after reviewing backup and JSON edits.",
        ],
      };
    }
    if (
      preview.items.some((i) => i.strategy === "blocked") &&
      preview.commands.length === 0 &&
      preview.pathChanges.length === 0
    ) {
      return {
        action: "hook-cleanup",
        success: false,
        preview,
        executedCommands: [],
        errors: ["No automated cleanup strategy available for blocked manual hook(s)."],
      };
    }
    return this.executePreview(preview);
  }

  private async executePreview(preview: DryRunPreview): Promise<ActionResult> {
    const executedCommands: CommandExecutionRecord[] = [];
    const errors: string[] = [];

    for (const cmd of preview.commands) {
      const result = await this.executor.executeCommand(cmd);
      executedCommands.push(result);
      if (result.exitCode !== 0) {
        errors.push(
          `Command '${cmd.command} ${cmd.args.join(" ")}' failed (exit ${result.exitCode}): ${result.stderr || result.stdout}`,
        );
      }
    }

    if (errors.length === 0) {
      for (const change of preview.pathChanges) {
        try {
          await this.executor.applyPathChange(change);
        } catch (err) {
          errors.push(
            `Path operation '${change.operation}' on '${change.path}' failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }

    return {
      action: preview.action,
      success: errors.length === 0,
      preview,
      executedCommands,
      errors,
    };
  }
}
