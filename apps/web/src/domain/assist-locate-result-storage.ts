import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import { sourceQuery } from "../api/realData";
import type { AssistPromptSnapshot } from "./assist-result-storage";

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

function readAll(
  storage: StorageLike,
): Record<string, PersistedAssistLocateResult> {
  try {
    const raw = storage.getItem(ASSIST_LOCATE_RESULT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, PersistedAssistLocateResult>;
  } catch {
    return {};
  }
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
    scopeKey: string;
    allowStale?:boolean;
    dataScope?: string;
  },
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): PersistedAssistLocateResult | null {
  if (!storage || !input.ownerId) return null;
  const dataScope =
    input.dataScope ?? (typeof window !== "undefined" ? sourceQuery() : "");
  const key = assistLocateStorageKey(input.kind, input.ownerId, dataScope);
  const saved = normalizeEntry(readAll(storage)[key]);
  if (!saved) return null;
  if (!input.allowStale && saved.scopeKey !== input.scopeKey) return null;
  return saved;
}

export function writeAssistLocateResult(
  input: {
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
  },
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): PersistedAssistLocateResult | null {
  if (!storage || !input.ownerId) return null;
  const dataScope =
    input.dataScope ?? (typeof window !== "undefined" ? sourceQuery() : "");
  const entry: PersistedAssistLocateResult = {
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
