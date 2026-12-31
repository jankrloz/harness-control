import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { HarnessId } from "../../../../shared/domain/index.js";
import { discoverClaudeConfigDirs } from "../../../../shared/infrastructure/index.js";
import {
  extractUsageFromRecord,
  isAntigravityDuplicatePath,
  normalizeModelName,
  type ParsedUsageLine,
  type ScanUsageMetricsOptions,
  type UsageDailyBucket,
  type UsageDashboardSnapshot,
  type UsageHarnessBreakdown,
  type UsageHourlyBucket,
  type UsageMetricsScannerPort,
  type UsageModelBreakdown,
  type UsageRequestLog,
} from "../../domain/index.js";
import {
  buildProfileDirList,
  collectFilesRecursive,
  type SessionSourceRoot,
} from "../helpers/session-transcript.helper.js";

interface CachedUsageRecords {
  readonly mtimeMs: number;
  readonly size: number;
  readonly records: readonly ParsedUsageLine[];
}

const MAX_USAGE_FILE_CACHE = 512;
const usageFileCache = new Map<string, CachedUsageRecords>();

export async function scanUsageMetrics(
  homeOrOptions?: string | ScanUsageMetricsOptions,
): Promise<UsageDashboardSnapshot> {
  const opts: ScanUsageMetricsOptions =
    typeof homeOrOptions === "string" ? { homeOverride: homeOrOptions } : { ...homeOrOptions };

  const home = opts.homeOverride ?? os.homedir();
  const maxFilesPerHarness = opts.maxFilesPerHarness ?? 60;
  const codexHome =
    !opts.homeOverride && process.env["CODEX_HOME"]
      ? process.env["CODEX_HOME"]
      : path.join(home, ".codex");
  const claudeDirs = buildProfileDirList(discoverClaudeConfigDirs(home), opts.profiles, "claude");
  const codexDirs = buildProfileDirList([codexHome], opts.profiles, "codex");

  const roots: SessionSourceRoot[] = [
    ...claudeDirs.map((d) => ({
      dir: path.join(d, "projects"),
      harness: "claude" as HarnessId,
      depth: 2,
      ext: ".jsonl" as const,
    })),
    ...codexDirs.map((d) => ({
      dir: path.join(d, "sessions"),
      harness: "codex" as HarnessId,
      depth: 4,
      ext: ".jsonl" as const,
    })),
    {
      dir: path.join(home, ".gemini", "antigravity", "brain"),
      harness: "antigravity",
      depth: 4,
      ext: ".jsonl",
      predicate: (full) => !isAntigravityDuplicatePath(full),
    },
    {
      dir: path.join(home, ".gemini", "antigravity-cli", "brain"),
      harness: "antigravity",
      depth: 4,
      ext: ".jsonl",
      predicate: (full) => !isAntigravityDuplicatePath(full),
    },
    {
      dir: path.join(home, ".pi", "agent", "sessions"),
      harness: "pi",
      depth: 3,
      ext: ".jsonl",
    },
  ];

  const filesByHarness = new Map<
    HarnessId,
    Array<{ file: string; mtimeMs: number; size: number; harness: HarnessId }>
  >();
  for (const r of roots) {
    const found = await collectFilesRecursive(r.dir, r.depth, r.ext, r.predicate);
    if (found.length === 0) continue;
    const bucket = filesByHarness.get(r.harness) ?? [];
    for (const item of found) {
      bucket.push({ ...item, harness: r.harness });
    }
    filesByHarness.set(r.harness, bucket);
  }

  const recentFiles: Array<{ file: string; mtimeMs: number; size: number; harness: HarnessId }> =
    [];
  for (const bucket of filesByHarness.values()) {
    bucket.sort((a, b) => b.mtimeMs - a.mtimeMs);
    recentFiles.push(...bucket.slice(0, maxFilesPerHarness));
  }
  recentFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const byModelMap = new Map<
    string,
    {
      model: string;
      requests: number;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      estimatedCostUsd: number;
    }
  >();
  const hourlyMap = new Map<string, { tokens: number; costUsd: number; requests: number }>();
  for (let h = 0; h < 24; h++) {
    hourlyMap.set(`${String(h).padStart(2, "0")}:00`, { tokens: 0, costUsd: 0, requests: 0 });
  }
  const dailyMap = new Map<string, { tokens: number; costUsd: number; requests: number }>();
  const byHarnessMap = new Map<
    HarnessId,
    {
      harnessId: HarnessId;
      requests: number;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      estimatedCostUsd: number;
      modelCounts: Map<string, number>;
    }
  >();

  const recentRequests: UsageRequestLog[] = [];
  let totalRequests = 0;
  let totalInput = 0;
  let totalOutput = 0;
  let totalCacheRead = 0;
  let totalCost = 0;

  const recordUsage = (harness: HarnessId, mtimeMs: number, rec: ParsedUsageLine) => {
    const model = rec.model ?? `${harness}-default`;
    const timestamp = rec.timestamp ?? new Date(mtimeMs).toISOString();
    const inputTokens = rec.effectiveInputTokens;
    const outputTokens = rec.outputTokens;
    const cacheReadTokens = rec.cacheReadTokens;
    const cost = rec.costUsd;

    totalRequests += 1;
    totalInput += inputTokens;
    totalOutput += outputTokens;
    totalCacheRead += cacheReadTokens;
    totalCost += cost;

    const m = byModelMap.get(model) ?? {
      model,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      estimatedCostUsd: 0,
    };
    m.requests += 1;
    m.inputTokens += inputTokens;
    m.outputTokens += outputTokens;
    m.cacheReadTokens += cacheReadTokens;
    m.estimatedCostUsd += cost;
    byModelMap.set(model, m);

    const dt = new Date(timestamp);
    if (!Number.isNaN(dt.getTime())) {
      const hourKey = `${String(dt.getHours()).padStart(2, "0")}:00`;
      const hb = hourlyMap.get(hourKey);
      if (hb) {
        hb.tokens += inputTokens + outputTokens + cacheReadTokens;
        hb.costUsd += cost;
        hb.requests += 1;
      }
      const dayKey = dt.toISOString().slice(0, 10);
      const db = dailyMap.get(dayKey) ?? { tokens: 0, costUsd: 0, requests: 0 };
      db.tokens += inputTokens + outputTokens + cacheReadTokens;
      db.costUsd += cost;
      db.requests += 1;
      dailyMap.set(dayKey, db);
    }

    const hbEntry = byHarnessMap.get(harness) ?? {
      harnessId: harness,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      estimatedCostUsd: 0,
      modelCounts: new Map<string, number>(),
    };
    hbEntry.requests += 1;
    hbEntry.inputTokens += inputTokens;
    hbEntry.outputTokens += outputTokens;
    hbEntry.cacheReadTokens += cacheReadTokens;
    hbEntry.estimatedCostUsd += cost;
    hbEntry.modelCounts.set(model, (hbEntry.modelCounts.get(model) ?? 0) + 1);
    byHarnessMap.set(harness, hbEntry);

    recentRequests.push({
      timestamp,
      harnessId: harness,
      model,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      estimatedCostUsd: cost,
    });
  };

  const activeFiles = new Set<string>();
  for (const item of recentFiles) {
    const cacheKey = `${item.harness}:${item.file}`;
    activeFiles.add(cacheKey);
    const cached = usageFileCache.get(cacheKey);
    if (cached && cached.mtimeMs === item.mtimeMs && cached.size === item.size) {
      for (const rec of cached.records) {
        recordUsage(item.harness, item.mtimeMs, rec);
      }
      continue;
    }

    let raw: string;
    try {
      raw = await fs.readFile(item.file, "utf8");
    } catch {
      continue;
    }

    let activeModel = `${item.harness}-default`;
    const fileDeduped = new Map<string, ParsedUsageLine>();
    const fileAnon: ParsedUsageLine[] = [];

    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const mightHaveModel = line.includes("model");
      const mightHaveUsage =
        line.includes("usage") || line.includes("input_tokens") || line.includes("output_tokens");
      if (!mightHaveModel && !mightHaveUsage) continue;

      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }

      const payload = obj["payload"] as Record<string, unknown> | undefined;
      const msg = obj["message"] as Record<string, unknown> | undefined;
      const threadSettings = payload?.["thread_settings"] as Record<string, unknown> | undefined;
      const lineModel =
        normalizeModelName(msg?.["model"]) ??
        normalizeModelName(payload?.["model"]) ??
        normalizeModelName(threadSettings?.["model"]) ??
        normalizeModelName(obj["model"]) ??
        normalizeModelName(obj["modelId"]);
      if (lineModel) activeModel = lineModel;

      if (!mightHaveUsage) continue;

      const parsed = extractUsageFromRecord(obj, activeModel, item.harness);
      if (!parsed) continue;

      if (parsed.dedupKey) {
        const prev = fileDeduped.get(parsed.dedupKey);
        if (!prev || parsed.totalTokens >= prev.totalTokens) {
          fileDeduped.set(parsed.dedupKey, parsed);
        }
      } else {
        fileAnon.push(parsed);
      }
    }

    const fileRecords: ParsedUsageLine[] = [...fileDeduped.values(), ...fileAnon];
    if (usageFileCache.size >= MAX_USAGE_FILE_CACHE) {
      const oldestKey = usageFileCache.keys().next().value;
      if (oldestKey !== undefined) usageFileCache.delete(oldestKey);
    }
    usageFileCache.set(cacheKey, { mtimeMs: item.mtimeMs, size: item.size, records: fileRecords });

    for (const rec of fileRecords) {
      recordUsage(item.harness, item.mtimeMs, rec);
    }
  }

  for (const key of usageFileCache.keys()) {
    if (!activeFiles.has(key)) {
      usageFileCache.delete(key);
    }
  }

  const totalTokensProcessed = totalInput + totalOutput + totalCacheRead;
  const cacheHitRatePct =
    totalInput + totalCacheRead > 0
      ? Math.round((totalCacheRead / (totalInput + totalCacheRead)) * 1000) / 10
      : 0;

  const hourly: UsageHourlyBucket[] = Array.from(hourlyMap.entries()).map(([hour, v]) => ({
    hour,
    tokens: v.tokens,
    costUsd: Math.round(v.costUsd * 10000) / 10000,
    requests: v.requests,
  }));

  const daily: UsageDailyBucket[] = Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-30)
    .map(([date, v]) => ({
      date,
      tokens: v.tokens,
      costUsd: Math.round(v.costUsd * 10000) / 10000,
      requests: v.requests,
    }));

  const byModel: UsageModelBreakdown[] = Array.from(byModelMap.values()).sort(
    (a, b) => b.estimatedCostUsd - a.estimatedCostUsd,
  );

  const byHarness: UsageHarnessBreakdown[] = Array.from(byHarnessMap.values())
    .map((h) => {
      const topModel = Array.from(h.modelCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
      return {
        harnessId: h.harnessId,
        requests: h.requests,
        inputTokens: h.inputTokens,
        outputTokens: h.outputTokens,
        cacheReadTokens: h.cacheReadTokens,
        estimatedCostUsd: Math.round(h.estimatedCostUsd * 10000) / 10000,
        ...(topModel ? { topModel } : {}),
      };
    })
    .sort((a, b) => b.estimatedCostUsd - a.estimatedCostUsd);

  recentRequests.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  return {
    scannedAt: new Date().toISOString(),
    totalRequests,
    totalTokensProcessed,
    totalInputTokens: totalInput,
    totalOutputTokens: totalOutput,
    totalCacheReadTokens: totalCacheRead,
    activeDays: dailyMap.size,
    cacheHitRatePct,
    estimatedCostUsd: Math.round(totalCost * 100) / 100,
    hourly,
    daily,
    byModel,
    byHarness,
    recentRequests: recentRequests.slice(0, 150),
  };
}

export class UsageMetricsScannerAdapter implements UsageMetricsScannerPort {
  scanUsageMetrics(options?: ScanUsageMetricsOptions): Promise<UsageDashboardSnapshot> {
    return scanUsageMetrics(options);
  }
}
