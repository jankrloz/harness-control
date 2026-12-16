export type HookCleanupMode = "remove" | "disable";

export interface HookEditSpec {
  readonly mode: HookCleanupMode;
  readonly event?: string;
  readonly matcher?: string;
  readonly command?: string;
  readonly removeStandaloneFile?: boolean;
}

export interface PlannedCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly description: string;
}

export interface PlannedPathChange {
  readonly operation:
    | "delete"
    | "update-symlink"
    | "create-manifest"
    | "modify-manifest"
    | "backup-file"
    | "edit-json-hook";
  readonly path: string;
  readonly target?: string;
  readonly backupPath?: string;
  readonly hookEdit?: HookEditSpec;
  readonly reason: string;
}

export interface CommandExecutionRecord {
  readonly command: string;
  readonly args: readonly string[];
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}
