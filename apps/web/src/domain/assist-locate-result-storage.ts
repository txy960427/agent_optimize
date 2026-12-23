import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import { sourceQuery } from "../api/realData";
import type { AssistPromptSnapshot } from "./assist-result-storage";
import {
  enqueueCacheWrite,
  mergeRecordMaps,
  readFallbackRaw,
  writeLocalOrFallback,
  type CachePersistence,
} from "./local-cache-storage";

export type AssistLocateKind = "locate-trace" | "locate-step";

export type PersistedAssistLocateResult = {
  version: 1;
  kind: AssistLocateKind;
  ownerId: string;
  scopeKey: string;
  result: unknown;
  askUser?: string;
  citation?: CitationContext;
  prompt?: AssistPromptSnapshot;
  raw?: string;
  applied: boolean;
  candidateIndex?: number;
  savedAt: string;
};

export const ASSIST_LOCATE_RESULT_STORAGE_KEY =
  "agent-tuning-assist-locate-results-v1";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function parseAll(
  raw: string | null,
): Record<string, PersistedAssistLocateResult> {
  try {
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, PersistedAssistLocateResult>;
  } catch {
    return {};
  }
}

function readAll(
  storage: StorageLike,
): Record<string, PersistedAssistLocateResult> {
  try {
    return parseAll(storage.getItem(ASSIST_LOCATE_RESULT_STORAGE_KEY));
  } catch {
    return {};
  }
}

async function readAllAsync(
  storage: StorageLike | null | undefined,
): Promise<Record<string, PersistedAssistLocateResult>> {
  const local = storage ? readAll(storage) : {};
  const fallback = parseAll(await readFallbackRaw(ASSIST_LOCATE_RESULT_STORAGE_KEY));
  return mergeRecordMaps(local, fallback);
}

function writeAll(
  storage: StorageLike,
  all: Record<string, PersistedAssistLocateResult>,
) {
  storage.setItem(ASSIST_LOCATE_RESULT_STORAGE_KEY, JSON.stringify(all));
}

export function assistLocateStorageKey(
  kind: AssistLocateKind,
  ownerId: string,
  dataScope = typeof window !== "undefined" ? sourceQuery() : "",
): string {
  return JSON.stringify([dataScope, kind, ownerId]);
}

function normalizeEntry(
  value: unknown,
): PersistedAssistLocateResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as PersistedAssistLocateResult;
  if (data.version !== 1) return null;
  if (data.kind !== "locate-trace" && data.kind !== "locate-step") return null;
  if (typeof data.ownerId !== "string" || !data.ownerId) return null;
  if (typeof data.scopeKey !== "string") return null;
  return {
    version: 1,
    kind: data.kind,
    ownerId: data.ownerId,
    scopeKey: data.scopeKey,
    result: data.result,
    askUser: typeof data.askUser === "string" ? data.askUser : undefined,
    citation: data.citation,
    prompt:
      data.prompt &&
      typeof data.prompt.system === "string" &&
      typeof data.prompt.user === "string"
        ? { ...data.prompt, system: data.prompt.system, user: data.prompt.user }
        : undefined,
    raw: typeof data.raw === "string" ? data.raw : undefined,
    applied: data.applied === true,
    candidateIndex:
      typeof data.candidateIndex === "number" &&
      Number.isInteger(data.candidateIndex)
        ? data.candidateIndex
        : undefined,
    savedAt:
      typeof data.savedAt === "string" ? data.savedAt : new Date(0).toISOString(),
  };
}

export function readAssistLocateResult(
  input: {
    kind: AssistLocateKind;
    ownerId: string;
    dataScope?: string;
  },
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): PersistedAssistLocateResult | null {
  if (!storage || !input.ownerId) return null;
  const dataScope =
    input.dataScope ?? (typeof window !== "undefined" ? sourceQuery() : "");
  const key = assistLocateStorageKey(input.kind, input.ownerId, dataScope);
  return normalizeEntry(readAll(storage)[key]);
}

export type AssistLocateResultInput = {
  kind: AssistLocateKind;
  ownerId: string;
  scopeKey: string;
  result: unknown;
  askUser?: string;
  citation?: CitationContext;
  prompt?: AssistPromptSnapshot;
  raw?: string;
  applied?: boolean;
  candidateIndex?: number;
  dataScope?: string;
};

function buildEntry(input: AssistLocateResultInput): PersistedAssistLocateResult {
  return {
    version: 1,
    kind: input.kind,
    ownerId: input.ownerId,
    scopeKey: input.scopeKey,
    result: input.result,
    askUser: input.askUser,
    citation: input.citation,
    prompt: input.prompt,
    raw: input.raw,
    applied: input.applied === true,
    candidateIndex: input.candidateIndex,
    savedAt: new Date().toISOString(),
  };
}

export function writeAssistLocateResult(
  input: AssistLocateResultInput,
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): PersistedAssistLocateResult | null {
  if (!storage || !input.ownerId) return null;
  const dataScope =
    input.dataScope ?? (typeof window !== "undefined" ? sourceQuery() : "");
  const entry = buildEntry(input);
  const key = assistLocateStorageKey(input.kind, input.ownerId, dataScope);
  const all = readAll(storage);
  all[key] = entry;
  try {
    writeAll(storage, all);
    return entry;
  } catch {
    return null;
  }
}

/** 异步读取：合并 localStorage 与配额回退 IndexedDB 中的定位结果。 */
export async function readAssistLocateResultAsync(
  input: {
    kind: AssistLocateKind;
    ownerId: string;
    dataScope?: string;
  },
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): Promise<PersistedAssistLocateResult | null> {
  if (!input.ownerId) return null;
  const dataScope =
    input.dataScope ?? (typeof window !== "undefined" ? sourceQuery() : "");
  const key = assistLocateStorageKey(input.kind, input.ownerId, dataScope);
  const all = await readAllAsync(storage);
  return normalizeEntry(all[key]);
}

/** 异步写入：localStorage 配额不足时自动回退 IndexedDB，并返回实际落点状态。 */
export async function writeAssistLocateResultAsync(
  input: AssistLocateResultInput,
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): Promise<{ entry: PersistedAssistLocateResult | null; persistence: CachePersistence }> {
  if (!input.ownerId) return { entry: null, persistence: "failed" };
  const dataScope =
    input.dataScope ?? (typeof window !== "undefined" ? sourceQuery() : "");
  return enqueueCacheWrite(async () => {
    const entry = buildEntry(input);
    const key = assistLocateStorageKey(input.kind, input.ownerId, dataScope);
    const all = await readAllAsync(storage);
    all[key] = entry;
    const persistence = await writeLocalOrFallback(
      ASSIST_LOCATE_RESULT_STORAGE_KEY,
      JSON.stringify(all),
      storage,
    );
    return {
      entry: persistence === "failed" ? null : entry,
      persistence,
    };
  });
}
