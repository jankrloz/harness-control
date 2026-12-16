import type { NotificationItem, OutdatedNotification } from "@harness-control/core";
import type {
  DesktopNotificationPayload,
  DesktopNotifier,
  NotificationTrackerPort,
} from "../../../shared/infrastructure/server-runtime.js";
import { sendMacOsNotification } from "./macos-notifier.adapter.js";

function itemSignature(item: NotificationItem): string {
  return `${item.kind}:${item.latestVersion ?? ""}:${item.message}`;
}

export function formatSummaryNotification(
  items: readonly NotificationItem[],
): DesktopNotificationPayload {
  let outdatedSkills = 0;
  let outdatedApm = 0;
  let brokenHooks = 0;
  let brokenSymlinks = 0;

  for (const item of items) {
    switch (item.kind) {
      case "outdated-skill":
        outdatedSkills += 1;
        break;
      case "outdated-apm":
        outdatedApm += 1;
        break;
      case "broken-hook":
        brokenHooks += 1;
        break;
      case "broken-symlink":
        brokenSymlinks += 1;
        break;
    }
  }

  const parts: string[] = [];
  if (outdatedSkills > 0) parts.push(`${outdatedSkills} outdated skill(s)`);
  if (outdatedApm > 0) parts.push(`${outdatedApm} outdated APM dep(s)`);
  if (brokenHooks > 0) parts.push(`${brokenHooks} broken hook(s)`);
  if (brokenSymlinks > 0) parts.push(`${brokenSymlinks} broken symlink(s)`);

  return {
    title: "Harness Control",
    subtitle: `${items.length} new issue(s) detected`,
    message: parts.join(", ") || `${items.length} new item(s) need attention`,
  };
}

export class NotificationEngine implements NotificationTrackerPort {
  private readonly acknowledgedMap = new Map<string, string>();
  private readonly notifiedSignatures = new Map<string, string>();

  getAcknowledgedMap(): ReadonlyMap<string, string> {
    return this.acknowledgedMap;
  }

  acknowledge(
    ids?: readonly string[],
    all = false,
    currentItems: readonly NotificationItem[] = [],
  ): readonly string[] {
    const now = new Date().toISOString();
    const acked: string[] = [];
    if (all) {
      for (const item of currentItems) {
        if (!this.acknowledgedMap.has(item.id)) {
          this.acknowledgedMap.set(item.id, now);
        }
        acked.push(item.id);
      }
      return acked;
    }

    for (const id of ids ?? []) {
      if (!this.acknowledgedMap.has(id)) {
        this.acknowledgedMap.set(id, now);
      }
      acked.push(id);
    }
    return acked;
  }

  detectNewItems(snapshot: OutdatedNotification): readonly NotificationItem[] {
    const currentIds = new Set(snapshot.items.map((item) => item.id));
    for (const existingId of this.notifiedSignatures.keys()) {
      if (!currentIds.has(existingId)) {
        this.notifiedSignatures.delete(existingId);
      }
    }

    const newItems: NotificationItem[] = [];
    for (const item of snapshot.items) {
      if (item.acknowledged) continue;
      const sig = itemSignature(item);
      if (this.notifiedSignatures.get(item.id) !== sig) {
        this.notifiedSignatures.set(item.id, sig);
        newItems.push(item);
      }
    }
    return newItems;
  }

  async notifyIfNeeded(
    snapshot: OutdatedNotification,
    emitDesktop: boolean,
    notifier: DesktopNotifier = sendMacOsNotification,
  ): Promise<number> {
    const newItems = this.detectNewItems(snapshot);
    if (emitDesktop && newItems.length > 0) {
      try {
        await notifier(formatSummaryNotification(newItems));
      } catch {
        // Desktop notification failure must never crash background scans
      }
    }
    return newItems.length;
  }
}
