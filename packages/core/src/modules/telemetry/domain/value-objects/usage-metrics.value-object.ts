import type { HarnessId } from "../../../../shared/domain/index.js";
import { normalizeModelName } from "../entities/session.entity.js";

export interface UsageRequestLog {
  readonly timestamp: string;
  readonly harnessId: HarnessId;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly estimatedCostUsd: number;
}

export interface UsageModelBreakdown {
  readonly model: string;
  readonly requests: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly estimatedCostUsd: number;
}

export interface UsageHourlyBucket {
  readonly hour: string;
  readonly tokens: number;
  readonly costUsd: number;
  readonly requests: number;
}

export interface UsageDailyBucket {
  readonly date: string;
  readonly tokens: number;
  readonly costUsd: number;
  readonly requests: number;
}

export interface UsageHarnessBreakdown {
  readonly harnessId: HarnessId;
  readonly requests: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly estimatedCostUsd: number;
  readonly topModel?: string;
}

export interface UsageDashboardSnapshot {
  readonly scannedAt: string;
  readonly totalRequests: number;
  readonly totalTokensProcessed: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly totalCacheReadTokens: number;
  readonly activeDays: number;
  readonly cacheHitRatePct: number;
  readonly estimatedCostUsd: number;
  readonly hourly: readonly UsageHourlyBucket[];
  readonly daily: readonly UsageDailyBucket[];
  readonly byModel: readonly UsageModelBreakdown[];
  readonly byHarness: readonly UsageHarnessBreakdown[];
  readonly recentRequests: readonly UsageRequestLog[];
}

export interface ParsedUsageLine {
  readonly dedupKey?: string;
  readonly model?: string;
  readonly timestamp?: string;
  readonly rawInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly effectiveInputTokens: number;
  readonly totalTokens: number;
  readonly costUsd: number;
}

export interface ModelPricing {
  readonly inPerM: number;
  readonly outPerM: number;
  readonly cacheReadMultiplier: number;
  readonly cacheWriteMultiplier: number;
}

export function getModelPricing(model: string): ModelPricing {
  const m = model.toLowerCase();

  if (m.includes("claude") || m.includes("opus") || m.includes("sonnet") || m.includes("haiku")) {
    if (m.includes("opus")) {
      const isModernOpus = /opus[-_.]?(4[-_.]?[5-9]|[5-9])/.test(m);
      return isModernOpus
        ? { inPerM: 5, outPerM: 25, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 }
        : { inPerM: 15, outPerM: 75, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 };
    }
    if (m.includes("haiku")) {
      const isModernHaiku = /haiku[-_.]?(4[-_.]?[5-9]|[5-9])/.test(m);
      return isModernHaiku
        ? { inPerM: 1, outPerM: 5, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 }
        : { inPerM: 0.8, outPerM: 4, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 };
    }
    return { inPerM: 3, outPerM: 15, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 };
  }

  if (m.includes("gpt") || m.includes("codex") || /^o[134](?:-|$)/.test(m)) {
    if (m.includes("nano")) {
      return { inPerM: 0.1, outPerM: 0.4, cacheReadMultiplier: 0.25, cacheWriteMultiplier: 1 };
    }
    if (m.includes("mini")) {
      return { inPerM: 0.25, outPerM: 2, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1 };
    }
    if (m.startsWith("o1")) {
      return { inPerM: 15, outPerM: 60, cacheReadMultiplier: 0.5, cacheWriteMultiplier: 1 };
    }
    if (m.startsWith("o3") || m.includes("gpt-4.1")) {
      return { inPerM: 2, outPerM: 8, cacheReadMultiplier: 0.25, cacheWriteMultiplier: 1 };
    }
    if (m.includes("gpt-4o")) {
      return { inPerM: 2.5, outPerM: 10, cacheReadMultiplier: 0.5, cacheWriteMultiplier: 1 };
    }
    if (m.includes("gpt-5.4") || m.includes("gpt-6")) {
      return { inPerM: 2.5, outPerM: 15, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1 };
    }
    return { inPerM: 1.75, outPerM: 14, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1 };
  }

  if (
    m.includes("gemini") ||
    m.includes("hydrogen") ||
    m.includes("neon") ||
    m.includes("carbon")
  ) {
    if (m.includes("flash-lite")) {
      return { inPerM: 0.1, outPerM: 0.4, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1 };
    }
    if (m.includes("flash")) {
      return { inPerM: 0.3, outPerM: 2.5, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1 };
    }
    return { inPerM: 1.25, outPerM: 10, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1 };
  }

  return { inPerM: 3, outPerM: 15, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 };
}

export function estimateCostUsd(
  model: string,
  input: number,
  output: number,
  cacheRead: number,
  cacheCreation = 0,
): number {
  const pricing = getModelPricing(model);
  const inRate = pricing.inPerM / 1e6;
  const outRate = pricing.outPerM / 1e6;
  const cacheReadRate = inRate * pricing.cacheReadMultiplier;
  const cacheWriteRate = inRate * pricing.cacheWriteMultiplier;
  return (
    input * inRate + cacheCreation * cacheWriteRate + output * outRate + cacheRead * cacheReadRate
  );
}

export function extractUsageFromRecord(
  obj: Record<string, unknown>,
  fallbackModel: string,
  defaultHarness: HarnessId,
): ParsedUsageLine | null {
  const msg = obj["message"] as Record<string, unknown> | undefined;
  const payload = obj["payload"] as Record<string, unknown> | undefined;

  const isCodexTokenUsageRecord =
    obj["type"] === "token_usage_record" && payload && typeof payload["usage"] === "object";
  if (isCodexTokenUsageRecord) {
    const usage = payload["usage"] as Record<string, unknown>;
    const rawTotalIn = Number(usage["input_tokens"] ?? 0);
    const cacheReadTokens = Number(usage["cached_input_tokens"] ?? 0);
    const cacheCreationTokens = Number(usage["cache_write_input_tokens"] ?? 0);
    const outputTokens = Number(usage["output_tokens"] ?? 0);
    const uncachedInput = Math.max(0, rawTotalIn - cacheReadTokens);
    const effectiveInputTokens = uncachedInput + cacheCreationTokens;
    const totalTokens = uncachedInput + cacheCreationTokens + outputTokens + cacheReadTokens;
    if (totalTokens === 0) return null;

    const model =
      normalizeModelName(payload["model"]) ?? normalizeModelName(obj["model"]) ?? fallbackModel;
    const responseId =
      typeof payload["response_id"] === "string" ? payload["response_id"] : undefined;
    const timestamp = typeof obj["timestamp"] === "string" ? obj["timestamp"] : undefined;

    return {
      ...(responseId ? { dedupKey: `codex:${responseId}` } : {}),
      model,
      ...(timestamp ? { timestamp } : {}),
      rawInputTokens: uncachedInput,
      cacheCreationTokens,
      outputTokens,
      cacheReadTokens,
      effectiveInputTokens,
      totalTokens,
      costUsd: estimateCostUsd(
        model,
        uncachedInput,
        outputTokens,
        cacheReadTokens,
        cacheCreationTokens,
      ),
    };
  }

  const usage = (msg?.["usage"] ?? obj["usage"]) as Record<string, unknown> | undefined;
  if (
    !usage &&
    obj["input_tokens"] === undefined &&
    obj["output_tokens"] === undefined &&
    obj["cache_read_tokens"] === undefined
  ) {
    return null;
  }

  const rawInputTokens = Number(
    usage?.["input_tokens"] ?? usage?.["input"] ?? obj["input_tokens"] ?? 0,
  );
  const cacheCreationTokens = Number(
    usage?.["cache_creation_input_tokens"] ??
      usage?.["cache_write_input_tokens"] ??
      usage?.["cacheWrite"] ??
      obj["cache_creation_input_tokens"] ??
      0,
  );
  const outputTokens = Number(
    usage?.["output_tokens"] ?? usage?.["output"] ?? obj["output_tokens"] ?? 0,
  );
  const cacheReadTokens = Number(
    usage?.["cache_read_input_tokens"] ??
      usage?.["cached_input_tokens"] ??
      usage?.["cacheRead"] ??
      obj["cache_read_tokens"] ??
      0,
  );

  const effectiveInputTokens = rawInputTokens + cacheCreationTokens;
  const totalTokens = effectiveInputTokens + outputTokens + cacheReadTokens;
  if (totalTokens === 0) return null;

  const model =
    normalizeModelName(msg?.["model"]) ??
    normalizeModelName(obj["model"]) ??
    fallbackModel ??
    `${defaultHarness}-default`;

  const msgId =
    (typeof msg?.["id"] === "string" ? msg["id"] : undefined) ??
    (typeof msg?.["responseId"] === "string" ? msg["responseId"] : undefined);

  const timestamp =
    (typeof obj["timestamp"] === "string" ? obj["timestamp"] : undefined) ??
    (typeof obj["created_at"] === "string" ? obj["created_at"] : undefined);

  return {
    ...(msgId ? { dedupKey: `${defaultHarness}:${msgId}` } : {}),
    model,
    ...(timestamp ? { timestamp } : {}),
    rawInputTokens,
    cacheCreationTokens,
    outputTokens,
    cacheReadTokens,
    effectiveInputTokens,
    totalTokens,
    costUsd: estimateCostUsd(
      model,
      rawInputTokens,
      outputTokens,
      cacheReadTokens,
      cacheCreationTokens,
    ),
  };
}
