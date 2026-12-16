import type { UpdateStatus } from "../../../../shared/domain/index.js";

export interface GitRepoInfo {
  readonly remoteUrl?: string;
  readonly canonicalAuthor?: string;
  readonly sourceRepo?: string;
  readonly currentCommit?: string;
  readonly updateStatus: UpdateStatus;
}

export interface GitInspectorPort {
  inspectPath(targetPath: string, checkRemote: boolean): Promise<GitRepoInfo | null>;
}
