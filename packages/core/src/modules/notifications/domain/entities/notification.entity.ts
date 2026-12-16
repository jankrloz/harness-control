import type { HarnessId } from "../../../../shared/domain/index.js";

export type NotificationKind = "outdated-skill" | "outdated-apm" | "broken-hook" | "broken-symlink";

export type NotificationSeverity = "info" | "warning" | "error";

export interface NotificationItem {
  readonly id: string;
  readonly kind: NotificationKind;
  readonly severity: NotificationSeverity;
  readonly title: string;
  readonly message: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly harnessId?: HarnessId;
  readonly profile?: string;
  readonly currentVersion?: string;
  readonly latestVersion?: string;
  readonly path?: string;
  readonly detectedAt: string;
  readonly acknowledged: boolean;
  readonly acknowledgedAt?: string;
}

export interface OutdatedNotification {
  readonly generatedAt: string;
  readonly totalCount: number;
  readonly unreadCount: number;
  readonly outdatedSkillsCount: number;
  readonly outdatedApmCount: number;
  readonly brokenHooksCount: number;
  readonly brokenSymlinksCount: number;
  readonly items: readonly NotificationItem[];
}
