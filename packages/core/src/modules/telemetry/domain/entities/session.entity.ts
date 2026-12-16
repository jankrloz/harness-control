import type { HarnessId } from "../../../../shared/domain/index.js";

export interface SessionSummary {
  readonly id: string;
  readonly harnessId: HarnessId;
  readonly title: string;
  readonly projectFolder?: string;
  readonly updatedAt: string;
  readonly messageCount: number;
  readonly model?: string;
  readonly transcriptPath: string;
}

export interface SessionMessage {
  readonly role: "user" | "assistant" | "system";
  readonly timestamp?: string;
  readonly model?: string;
  readonly tokens?: number;
  readonly content: string;
}

export interface SessionDetail {
  readonly id: string;
  readonly harnessId: HarnessId;
  readonly title: string;
  readonly projectFolder?: string;
  readonly transcriptPath: string;
  readonly updatedAt: string;
  readonly model?: string;
  readonly promptCount: number;
  readonly totalTokens: number;
  readonly estimatedCostUsd: number;
  readonly messages: readonly SessionMessage[];
}

export function stripPromptTags(raw: string): string {
  return raw
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, " ")
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, " ")
    .replace(/<\/?USER_REQUEST>/gi, " ")
    .replace(/^#+\s*/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractTextSnippet(rawContent: unknown): string | undefined {
  if (typeof rawContent === "string") {
    const cleaned = stripPromptTags(rawContent);
    return cleaned ? cleaned.slice(0, 96) : undefined;
  }
  if (Array.isArray(rawContent)) {
    for (const block of rawContent) {
      if (block && typeof block === "object") {
        const text = (block as Record<string, unknown>)["text"];
        if (typeof text === "string" && text.trim()) {
          const cleaned = stripPromptTags(text);
          if (cleaned) return cleaned.slice(0, 96);
        }
      }
    }
  }
  return undefined;
}

export function extractFullText(rawContent: unknown): string {
  if (typeof rawContent === "string") return rawContent.trim();
  if (Array.isArray(rawContent)) {
    return rawContent
      .map((b) =>
        b && typeof b === "object" && typeof (b as Record<string, unknown>)["text"] === "string"
          ? String((b as Record<string, unknown>)["text"])
          : "",
      )
      .filter(Boolean)
      .join("\n\n")
      .trim();
  }
  return "";
}

export function normalizeModelName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "<synthetic>") return undefined;
  return trimmed;
}

export function isAntigravityDuplicatePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  const base = idx >= 0 ? normalized.slice(idx + 1) : normalized;
  return (
    base === "transcript_full.jsonl" ||
    normalized.includes("/logs/chunks/") ||
    normalized.includes("/chunks/")
  );
}
