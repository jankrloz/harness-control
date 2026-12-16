import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { HarnessId } from "../../../../shared/domain/index.js";
import { discoverClaudeConfigDirs } from "../../../../shared/infrastructure/index.js";
import {
  extractFullText,
  extractTextSnippet,
  extractUsageFromRecord,
  isAntigravityDuplicatePath,
  normalizeModelName,
  stripPromptTags,
  type ParsedUsageLine,
  type ScanSessionsOptions,
  type SessionDetail,
  type SessionMessage,
  type SessionScannerPort,
  type SessionSummary,
} from "../../domain/index.js";
import {
  buildProfileDirList,
  collectFilesRecursive,
  readHead,
  readJsonSafe,
  resolveEncodedClaudeProjectPath,
  type SessionSourceRoot,
} from "../helpers/session-transcript.helper.js";

export async function scanSessions(
  homeOrOptions?: string | ScanSessionsOptions,
  limitArg = 250,
): Promise<SessionSummary[]> {
  const opts: ScanSessionsOptions =
    typeof homeOrOptions === "string"
      ? { homeOverride: homeOrOptions, limit: limitArg }
      : { ...homeOrOptions };

  const home = opts.homeOverride ?? os.homedir();
  const limit = opts.limit ?? limitArg;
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
      dir: path.join(home, ".gemini", "tmp"),
      harness: "gemini",
      depth: 4,
      ext: ".jsonl",
      predicate: (_full, name) => name.startsWith("session-"),
    },
    {
      dir: path.join(home, ".cursor", "acp-sessions"),
      harness: "cursor",
      depth: 2,
      ext: ".json",
      predicate: (_full, name) => name === "meta.json",
    },
    {
      dir: path.join(home, ".pi", "agent", "sessions"),
      harness: "pi",
      depth: 3,
      ext: ".jsonl",
    },
    {
      dir: path.join(home, ".kiro", "sessions"),
      harness: "kiro",
      depth: 3,
      ext: ".jsonl",
    },
    {
      dir: path.join(home, ".kiro", "sessions"),
      harness: "kiro",
      depth: 3,
      ext: ".json",
    },
  ];

  const filesByHarness = new Map<
    HarnessId,
    Array<{ file: string; mtimeMs: number; harness: HarnessId }>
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

  const activeHarnesses = Array.from(filesByHarness.keys());
  const selected: Array<{ file: string; mtimeMs: number; harness: HarnessId }> = [];
  const selectedPaths = new Set<string>();
  const overflow: Array<{ file: string; mtimeMs: number; harness: HarnessId }> = [];

  if (activeHarnesses.length > 0) {
    const perHarnessQuota = Math.max(10, Math.floor(limit / activeHarnesses.length));
    for (const h of activeHarnesses) {
      const bucket = filesByHarness.get(h)!;
      bucket.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (let i = 0; i < bucket.length; i++) {
        const item = bucket[i]!;
        if (i < perHarnessQuota && selected.length < limit) {
          selected.push(item);
          selectedPaths.add(item.file);
        } else {
          overflow.push(item);
        }
      }
    }
  }

  if (selected.length < limit && overflow.length > 0) {
    overflow.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const item of overflow) {
      if (selected.length >= limit) break;
      if (!selectedPaths.has(item.file)) {
        selected.push(item);
        selectedPaths.add(item.file);
      }
    }
  }

  selected.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const sessionsByKey = new Map<string, { summary: SessionSummary; mtimeMs: number }>();

  for (const item of selected) {
    if (item.file.endsWith(".json")) {
      const data = await readJsonSafe(item.file);
      if (!data) continue;
      const sessionId =
        typeof data["session_id"] === "string"
          ? data["session_id"]
          : path.basename(item.file) === "meta.json"
            ? path.basename(path.dirname(item.file))
            : path.basename(item.file, ".json");
      const projectFolder = typeof data["cwd"] === "string" ? data["cwd"] : undefined;
      const title =
        typeof data["title"] === "string" && data["title"].trim()
          ? data["title"].trim()
          : projectFolder
            ? path.basename(projectFolder)
            : sessionId;
      const updatedAtRaw = typeof data["updated_at"] === "string" ? data["updated_at"] : undefined;
      const updatedAt = updatedAtRaw || new Date(item.mtimeMs).toISOString();
      const dedupKey = `${item.harness}:${sessionId}`;
      const existing = sessionsByKey.get(dedupKey);
      if (!existing || item.mtimeMs > existing.mtimeMs) {
        sessionsByKey.set(dedupKey, {
          mtimeMs: item.mtimeMs,
          summary: {
            id: sessionId,
            harnessId: item.harness,
            title,
            ...(projectFolder ? { projectFolder } : {}),
            updatedAt,
            messageCount: 1,
            transcriptPath: item.file,
          },
        });
      }
      continue;
    }

    const head = await readHead(item.file, 1048576);
    const lines = head.split(/\r?\n/).filter((l) => l.trim().length > 0);
    let title: string | undefined;
    let projectFolder: string | undefined;
    let model: string | undefined;
    let sessionId: string | undefined;

    for (const line of lines.slice(0, 200)) {
      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (!sessionId && typeof obj["sessionId"] === "string") {
        sessionId = obj["sessionId"];
      } else if (!sessionId && obj["type"] === "session" && typeof obj["id"] === "string") {
        sessionId = obj["id"];
      }
      if (!projectFolder && typeof obj["cwd"] === "string") {
        projectFolder = obj["cwd"];
      }
      if (!model) {
        model = normalizeModelName(obj["model"]) ?? normalizeModelName(obj["modelId"]);
      }

      const payload = obj["payload"] as Record<string, unknown> | undefined;
      if (payload && typeof payload === "object") {
        if (!sessionId && typeof payload["id"] === "string") sessionId = payload["id"];
        if (!sessionId && typeof payload["session_id"] === "string")
          sessionId = payload["session_id"];
        if (!projectFolder && typeof payload["cwd"] === "string") projectFolder = payload["cwd"];
        if (!model) {
          const threadSettings = payload["thread_settings"] as Record<string, unknown> | undefined;
          model =
            normalizeModelName(payload["model"]) ?? normalizeModelName(threadSettings?.["model"]);
        }
        if (!title) {
          if (payload["type"] === "user_message" && typeof payload["message"] === "string") {
            title = extractTextSnippet(payload["message"]);
          } else if (payload["role"] === "user") {
            const snippet = extractTextSnippet(payload["content"]);
            if (snippet && !snippet.startsWith("# AGENTS.md instructions")) {
              title = snippet;
            }
          }
        }
      }

      const msg = obj["message"] as Record<string, unknown> | undefined;
      if (!model && msg) {
        model = normalizeModelName(msg["model"]);
      }
      if (!title) {
        const role = obj["role"] ?? obj["type"] ?? msg?.["role"];
        if (role === "user" || role === "USER_INPUT") {
          title = extractTextSnippet(obj["content"]) ?? extractTextSnippet(msg?.["content"]);
        }
      }

      const setObj = obj["$set"] as Record<string, unknown> | undefined;
      if (!title && setObj && Array.isArray(setObj["messages"])) {
        for (const gm of setObj["messages"]) {
          if (!gm || typeof gm !== "object") continue;
          const gmObj = gm as Record<string, unknown>;
          if (gmObj["type"] === "user") {
            const candidate = extractTextSnippet(gmObj["content"]);
            if (
              candidate &&
              !candidate.startsWith("<session_context>") &&
              !candidate.startsWith("<hook_context>")
            ) {
              title = candidate;
              break;
            }
          }
        }
      }

      if (title && projectFolder && model && sessionId) break;
    }

    const baseId = path.basename(item.file, ".jsonl");
    if (!sessionId) {
      if (item.harness === "antigravity" && baseId === "transcript") {
        sessionId = path.basename(path.dirname(path.dirname(path.dirname(item.file))));
      } else {
        sessionId = baseId;
      }
    }

    const parentName = path.basename(path.dirname(item.file));
    if (!projectFolder && item.harness === "claude" && parentName.startsWith("-")) {
      projectFolder = resolveEncodedClaudeProjectPath(parentName);
    }

    const dedupKey = `${item.harness}:${sessionId}`;
    const existing = sessionsByKey.get(dedupKey);
    const isBetterFile =
      !existing ||
      (path.basename(item.file) === "transcript.jsonl" &&
        path.basename(existing.summary.transcriptPath) !== "transcript.jsonl") ||
      item.mtimeMs > existing.mtimeMs;

    if (isBetterFile) {
      sessionsByKey.set(dedupKey, {
        mtimeMs: item.mtimeMs,
        summary: {
          id: sessionId,
          harnessId: item.harness,
          title: title ?? (projectFolder ? path.basename(projectFolder) : sessionId),
          ...(projectFolder ? { projectFolder } : {}),
          updatedAt: new Date(item.mtimeMs).toISOString(),
          messageCount: lines.length,
          ...(model ? { model } : {}),
          transcriptPath: item.file,
        },
      });
    }
  }

  return Array.from(sessionsByKey.values())
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, limit)
    .map((entry) => entry.summary);
}

export async function getSessionDetail(
  transcriptPath: string,
  harnessId: HarnessId,
): Promise<SessionDetail> {
  const st = await fs.stat(transcriptPath).catch(() => null);

  if (transcriptPath.endsWith(".json")) {
    const data = await readJsonSafe(transcriptPath);
    const sessionId =
      (typeof data?.["session_id"] === "string" ? data["session_id"] : undefined) ??
      (path.basename(transcriptPath) === "meta.json"
        ? path.basename(path.dirname(transcriptPath))
        : path.basename(transcriptPath, ".json"));
    const projectFolder = typeof data?.["cwd"] === "string" ? data["cwd"] : undefined;
    const title =
      typeof data?.["title"] === "string" && data["title"].trim()
        ? data["title"].trim()
        : projectFolder
          ? path.basename(projectFolder)
          : sessionId;
    const updatedAt =
      (typeof data?.["updated_at"] === "string" ? data["updated_at"] : undefined) ??
      (st ? new Date(st.mtimeMs).toISOString() : new Date().toISOString());
    return {
      id: sessionId,
      harnessId,
      title,
      ...(projectFolder ? { projectFolder } : {}),
      transcriptPath,
      updatedAt,
      promptCount: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      messages: [],
    };
  }

  const raw = await fs.readFile(transcriptPath, "utf8").catch(() => "");
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);

  let sessionId: string | undefined;
  let projectFolder: string | undefined;
  let model: string | undefined;
  let title: string | undefined;
  let promptCount = 0;
  let anonTokens = 0;
  let anonCost = 0;
  const dedupedUsage = new Map<string, ParsedUsageLine>();
  const messages: SessionMessage[] = [];

  for (const line of lines) {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (!sessionId && typeof obj["sessionId"] === "string") sessionId = obj["sessionId"];
    else if (!sessionId && obj["type"] === "session" && typeof obj["id"] === "string")
      sessionId = obj["id"];
    if (!projectFolder && typeof obj["cwd"] === "string") projectFolder = obj["cwd"];

    const payload = obj["payload"] as Record<string, unknown> | undefined;
    if (payload && typeof payload === "object") {
      if (!sessionId && typeof payload["id"] === "string") sessionId = payload["id"];
      if (!sessionId && typeof payload["session_id"] === "string")
        sessionId = payload["session_id"];
      if (!projectFolder && typeof payload["cwd"] === "string") projectFolder = payload["cwd"];
      const threadSettings = payload["thread_settings"] as Record<string, unknown> | undefined;
      const payloadModel =
        normalizeModelName(payload["model"]) ?? normalizeModelName(threadSettings?.["model"]);
      if (payloadModel) model = payloadModel;
    }

    const msg = obj["message"] as Record<string, unknown> | undefined;
    const msgModel =
      normalizeModelName(msg?.["model"]) ??
      normalizeModelName(obj["model"]) ??
      normalizeModelName(obj["modelId"]);
    if (msgModel) model = msgModel;

    const parsedUsage = extractUsageFromRecord(obj, model ?? `${harnessId}-default`, harnessId);
    let stepTokensForMsg = 0;
    if (parsedUsage) {
      if (parsedUsage.dedupKey) {
        const prev = dedupedUsage.get(parsedUsage.dedupKey);
        if (!prev || parsedUsage.totalTokens >= prev.totalTokens) {
          dedupedUsage.set(parsedUsage.dedupKey, parsedUsage);
        }
        if (!prev) stepTokensForMsg = parsedUsage.totalTokens;
      } else {
        anonTokens += parsedUsage.totalTokens;
        anonCost += parsedUsage.costUsd;
        stepTokensForMsg = parsedUsage.totalTokens;
      }
    }

    const timestamp =
      (typeof obj["timestamp"] === "string" ? obj["timestamp"] : undefined) ??
      (typeof obj["created_at"] === "string" ? obj["created_at"] : undefined);

    const roleRaw = obj["role"] ?? obj["type"] ?? msg?.["role"] ?? payload?.["role"];
    let role: "user" | "assistant" | "system" | null = null;
    let text = "";

    if (roleRaw === "user" || roleRaw === "USER_INPUT") {
      role = "user";
      text = stripPromptTags(
        extractFullText(obj["content"]) ||
          extractFullText(msg?.["content"]) ||
          extractFullText(payload?.["content"]),
      );
    } else if (payload?.["type"] === "user_message" && typeof payload["message"] === "string") {
      role = "user";
      text = stripPromptTags(payload["message"]);
    } else if (roleRaw === "assistant" || roleRaw === "PLANNER_RESPONSE") {
      role = "assistant";
      text =
        extractFullText(obj["content"]) ||
        extractFullText(msg?.["content"]) ||
        extractFullText(payload?.["content"]);
    }

    if (role && text) {
      if (role === "user") {
        promptCount += 1;
        if (!title) title = text.slice(0, 96);
      }
      messages.push({
        role,
        ...(timestamp ? { timestamp } : {}),
        ...(msgModel ? { model: msgModel } : {}),
        ...(stepTokensForMsg > 0 ? { tokens: stepTokensForMsg } : {}),
        content: text.slice(0, 4000),
      });
    }
  }

  let totalTokens = anonTokens;
  let totalCost = anonCost;
  for (const rec of dedupedUsage.values()) {
    totalTokens += rec.totalTokens;
    totalCost += rec.costUsd;
  }

  const baseId = path.basename(transcriptPath, ".jsonl");
  if (!sessionId) {
    sessionId =
      harnessId === "antigravity" && baseId === "transcript"
        ? path.basename(path.dirname(path.dirname(path.dirname(transcriptPath))))
        : baseId;
  }

  return {
    id: sessionId,
    harnessId,
    title: title ?? (projectFolder ? path.basename(projectFolder) : sessionId),
    ...(projectFolder ? { projectFolder } : {}),
    transcriptPath,
    updatedAt: st ? new Date(st.mtimeMs).toISOString() : new Date().toISOString(),
    ...(model ? { model } : {}),
    promptCount,
    totalTokens,
    estimatedCostUsd: Math.round(totalCost * 10000) / 10000,
    messages: messages.slice(-120),
  };
}

export class SessionScannerAdapter implements SessionScannerPort {
  scanSessions(options?: ScanSessionsOptions): Promise<SessionSummary[]> {
    return scanSessions(options);
  }

  getSessionDetail(transcriptPath: string, harnessId: HarnessId): Promise<SessionDetail> {
    return getSessionDetail(transcriptPath, harnessId);
  }
}
