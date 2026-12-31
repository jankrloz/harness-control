import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  CommandExecutionRecord,
  CommandExecutorPort,
  HookEditSpec,
  PlannedCommand,
  PlannedPathChange,
} from "../../domain/index.js";

const execFileAsync = promisify(execFile);

function matchesHookItem(item: Record<string, unknown>, edit: HookEditSpec): boolean {
  if (!edit.command) return false;
  const cmd = typeof item["command"] === "string" ? item["command"].trim() : "";
  if (!cmd) return false;
  if (cmd === edit.command) return true;
  const args = Array.isArray(item["args"])
    ? item["args"].filter((a): a is string => typeof a === "string").join(" ")
    : "";
  const fullCmd = args ? `${cmd} ${args}` : cmd;
  return fullCmd === edit.command;
}

function mutateHookArray(
  arr: unknown[],
  edit: HookEditSpec,
  disabledCollector: unknown[],
): { next: unknown[]; changed: boolean } {
  let changed = false;
  const next: unknown[] = [];

  for (const rawEntry of arr) {
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
      next.push(rawEntry);
      continue;
    }
    const entry = rawEntry as Record<string, unknown>;

    if (Array.isArray(entry["hooks"])) {
      const entryMatcher = typeof entry["matcher"] === "string" ? entry["matcher"] : undefined;
      if (edit.matcher && entryMatcher !== undefined && entryMatcher !== edit.matcher) {
        next.push(rawEntry);
        continue;
      }
      const subHooks = entry["hooks"] as unknown[];
      const keptSub: unknown[] = [];
      for (const sub of subHooks) {
        if (
          sub &&
          typeof sub === "object" &&
          !Array.isArray(sub) &&
          matchesHookItem(sub as Record<string, unknown>, edit)
        ) {
          changed = true;
          if (edit.mode === "disable") {
            disabledCollector.push({
              ...(entryMatcher ? { matcher: entryMatcher } : {}),
              ...(sub as Record<string, unknown>),
              disabledAt: new Date().toISOString(),
            });
          }
          continue;
        }
        keptSub.push(sub);
      }
      if (keptSub.length > 0) {
        next.push({ ...entry, hooks: keptSub });
      } else if (subHooks.length === 0) {
        next.push(rawEntry);
      }
      continue;
    }

    if (matchesHookItem(entry, edit)) {
      changed = true;
      if (edit.mode === "disable") {
        disabledCollector.push({ ...entry, disabledAt: new Date().toISOString() });
      }
      continue;
    }

    next.push(rawEntry);
  }

  return { next, changed };
}

function applyJsonHookEdit(
  root: Record<string, unknown>,
  edit: HookEditSpec,
): { updated: Record<string, unknown>; changed: boolean } {
  if ("enabled" in root && !("hooks" in root)) {
    return {
      updated: {
        ...root,
        enabled: edit.mode !== "disable" && edit.mode !== "remove",
      },
      changed: true,
    };
  }

  const hooksObj =
    root["hooks"] && typeof root["hooks"] === "object" && !Array.isArray(root["hooks"])
      ? { ...(root["hooks"] as Record<string, unknown>) }
      : null;

  if (!hooksObj) {
    return { updated: root, changed: false };
  }

  const existingDisabled =
    root["_disabledHooks"] &&
    typeof root["_disabledHooks"] === "object" &&
    !Array.isArray(root["_disabledHooks"])
      ? { ...(root["_disabledHooks"] as Record<string, unknown>) }
      : {};

  let anyChanged = false;
  const targetEvents = edit.event ? [edit.event] : Object.keys(hooksObj);

  for (const eventName of targetEvents) {
    const rawList = hooksObj[eventName];
    if (!Array.isArray(rawList)) continue;
    const disabledForEvent = Array.isArray(existingDisabled[eventName])
      ? [...(existingDisabled[eventName] as unknown[])]
      : [];

    const { next, changed } = mutateHookArray(rawList, edit, disabledForEvent);
    if (!changed) continue;
    anyChanged = true;

    if (next.length > 0) {
      hooksObj[eventName] = next;
    } else {
      delete hooksObj[eventName];
    }

    if (edit.mode === "disable" && disabledForEvent.length > 0) {
      existingDisabled[eventName] = disabledForEvent;
    }
  }

  if (!anyChanged) return { updated: root, changed: false };

  const updated: Record<string, unknown> = { ...root, hooks: hooksObj };
  if (Object.keys(existingDisabled).length > 0) {
    updated["_disabledHooks"] = existingDisabled;
  }
  return { updated, changed: true };
}

export class ShellExecutor implements CommandExecutorPort {
  async executeCommand(cmd: PlannedCommand): Promise<CommandExecutionRecord> {
    try {
      const env =
        cmd.command === "apm" || cmd.env
          ? {
              ...process.env,
              ...(cmd.command === "apm" ? { CI: "1" } : {}),
              ...cmd.env,
            }
          : undefined;
      const { stdout, stderr } = await execFileAsync(cmd.command, [...cmd.args], {
        ...(cmd.cwd ? { cwd: cmd.cwd } : {}),
        ...(env ? { env } : {}),
        timeout: 60_000,
      });
      return {
        command: cmd.command,
        args: cmd.args,
        exitCode: 0,
        stdout,
        stderr,
      };
    } catch (err) {
      const execErr = err as { code?: number; stdout?: string; stderr?: string; message?: string };
      return {
        command: cmd.command,
        args: cmd.args,
        exitCode: typeof execErr.code === "number" ? execErr.code : 1,
        stdout: execErr.stdout ?? "",
        stderr: execErr.stderr ?? execErr.message ?? "Command execution failed",
      };
    }
  }

  async applyPathChange(change: PlannedPathChange): Promise<void> {
    switch (change.operation) {
      case "delete":
        await fs.rm(change.path, { recursive: true, force: true });
        break;
      case "update-symlink":
        if (!change.target) {
          throw new Error(`Missing target for update-symlink on '${change.path}'`);
        }
        await fs.mkdir(path.dirname(change.path), { recursive: true });
        await fs.rm(change.path, { recursive: true, force: true });
        await fs.symlink(change.target, change.path);
        break;
      case "backup-file": {
        if (!change.target) {
          throw new Error(`Missing backup target for '${change.path}'`);
        }
        await fs.mkdir(path.dirname(change.target), { recursive: true });
        await fs.copyFile(change.path, change.target);
        break;
      }
      case "edit-json-hook": {
        if (!change.hookEdit) {
          throw new Error(`Missing hookEdit spec for '${change.path}'`);
        }
        if (change.backupPath) {
          await fs.mkdir(path.dirname(change.backupPath), { recursive: true });
          await fs.copyFile(change.path, change.backupPath);
        }
        if (change.hookEdit.removeStandaloneFile) {
          await fs.rm(change.path, { force: true });
          break;
        }
        const raw = await fs.readFile(change.path, "utf8");
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error(`Expected JSON object in '${change.path}'`);
        }
        const { updated, changed } = applyJsonHookEdit(
          parsed as Record<string, unknown>,
          change.hookEdit,
        );
        if (!changed) {
          throw new Error(
            `No matching hook entry found in '${change.path}' for event '${change.hookEdit.event ?? "*"}' and command '${change.hookEdit.command ?? ""}'`,
          );
        }
        await fs.writeFile(change.path, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
        break;
      }
      case "create-manifest":
      case "modify-manifest":
        throw new Error(`Manifest operation '${change.operation}' must be handled by owning CLI.`);
    }
  }
}
