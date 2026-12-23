import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import { sourceQuery } from "../api/realData";
import type { CascadeRun } from "./cascade-run";
import {
  enqueueCacheWrite,
  mergeRecordMaps,
  readFallbackRaw,
  writeLocalOrFallback,
  type CachePersistence,
} from "./local-cache-storage";

export type AssistNodeId = "D1" | "H1" | "H1A" | "H2" | "H3" | "H4" | "H4E" | "D2" | "D2S" | "E1";

export type AssistPromptSnapshot = {
  system: string;
  user: string;
  configRevision?: string | null;
  model?: string | null;
  materialFingerprint?: string;
  contextFingerprint?: string;
  variables?: Record<string, unknown>;
};

export type PersistedAssistNodeResult = {
  scopeFingerprint?: string;
  result: unknown;
  askUser?: string;
  applied: boolean;
  citation?: CitationContext;
  prompt?: AssistPromptSnapshot;
  raw?: string;
  source: "assist" | "cascade";
  savedAt: string;
};

type PersistedStepAssistBundle = {
  version: 1;
  updatedAt: string;
  dataScope: string;
  traceId: string;
  stepKey: string;
  nodes: Partial<Record<AssistNodeId, PersistedAssistNodeResult>>;
  cascade?: CascadeRun;
};

export const ASSIST_RESULT_STORAGE_KEY = "agent-tuning-assist-results-v1";

const NODE_IDS = new Set<string>(["D1", "H1", "H1A", "H2", "H3", "H4", "H4E", "D2", "D2S", "E1"]);

function isAssistNodeId(value: string): value is AssistNodeId {
  return NODE_IDS.has(value);
}

export function assistStepStorageKey(
  traceId: string,
  stepKey: string,
  dataScope = typeof window !== "undefined" ? sourceQuery() : "",
): string {
  return JSON.stringify([dataScope, traceId, stepKey]);
}

export function resolveAssistStepKey(input: {
  locationKey?: string | null;
  stepIndex?: string | number | null;
}): string {
  const locationKey = String(input.locationKey ?? "").trim();
  if (locationKey) return locationKey;
  const stepIndex = input.stepIndex;
  if (stepIndex === 0 || stepIndex) return `step:${stepIndex}`;
  return "step:unknown";
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function parseAll(raw: string | null): Record<string, PersistedStepAssistBundle> {
  try {
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, PersistedStepAssistBundle>;
  } catch {
    return {};
  }
}

function readAll(storage: StorageLike): Record<string, PersistedStepAssistBundle> {
  try {
    return parseAll(storage.getItem(ASSIST_RESULT_STORAGE_KEY));
  } catch {
    return {};
  }
}

async function readAllAsync(
  storage: StorageLike | null | undefined,
): Promise<Record<string, PersistedStepAssistBundle>> {
  const local = storage ? readAll(storage) : {};
  const fallback = parseAll(await readFallbackRaw(ASSIST_RESULT_STORAGE_KEY));
  return mergeRecordMaps(local, fallback);
}

function writeAll(storage: StorageLike, all: Record<string, PersistedStepAssistBundle>) {
  storage.setItem(ASSIST_RESULT_STORAGE_KEY, JSON.stringify(all));
}

function normalizeBundle(
  value: unknown,
  fallback: { dataScope: string; traceId: string; stepKey: string },
): PersistedStepAssistBundle | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as PersistedStepAssistBundle;
  if (data.version !== 1) return null;
  if (typeof data.traceId !== "string" || typeof data.stepKey !== "string") return null;
  const nodes: PersistedStepAssistBundle["nodes"] = {};
  if (data.nodes && typeof data.nodes === "object" && !Array.isArray(data.nodes)) {
    for (const [nodeId, entry] of Object.entries(data.nodes)) {
      if (!isAssistNodeId(nodeId) || !entry || typeof entry !== "object") continue;
      nodes[nodeId] = {
        scopeFingerprint: typeof entry.scopeFingerprint === "string" ? entry.scopeFingerprint : undefined,
        result: entry.result,
        askUser: typeof entry.askUser === "string" ? entry.askUser : undefined,
        applied: entry.applied === true,
        citation: entry.citation,
        prompt:
          entry.prompt &&
          typeof entry.prompt.system === "string" &&
          typeof entry.prompt.user === "string"
            ? { ...entry.prompt, system: entry.prompt.system, user: entry.prompt.user }
            : undefined,
        raw: typeof entry.raw === "string" ? entry.raw : undefined,
        source: entry.source === "cascade" ? "cascade" : "assist",
        savedAt: typeof entry.savedAt === "string" ? entry.savedAt : new Date(0).toISOString(),
      };
    }
  }
  return {
    version: 1,
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : new Date(0).toISOString(),
    dataScope: typeof data.dataScope === "string" ? data.dataScope : fallback.dataScope,
    traceId: data.traceId || fallback.traceId,
    stepKey: data.stepKey || fallback.stepKey,
    nodes,
    cascade: data.cascade,
  };
}

export function readAssistStepBundle(
  traceId: string,
  stepKey: string,
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
  dataScope = typeof window !== "undefined" ? sourceQuery() : "",
): PersistedStepAssistBundle | null {
  if (!storage || !traceId || !stepKey) return null;
  const key = assistStepStorageKey(traceId, stepKey, dataScope);
  const all = readAll(storage);
  return normalizeBundle(all[key], { dataScope, traceId, stepKey });
}

export function readAssistNodeResult(
  input: {
    traceId: string;
    stepKey: string;
    nodeId: AssistNodeId;
    dataScope?: string;
  },
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): PersistedAssistNodeResult | null {
  const dataScope =
    input.dataScope ?? (typeof window !== "undefined" ? sourceQuery() : "");
  const bundle = readAssistStepBundle(input.traceId, input.stepKey, storage, dataScope);
  return bundle?.nodes[input.nodeId] ?? null;
}

function upsertBundle(
  storage: StorageLike,
  input: {
    traceId: string;
    stepKey: string;
    dataScope: string;
    mutate: (bundle: PersistedStepAssistBundle) => void;
  },
): PersistedStepAssistBundle | null {
  const key = assistStepStorageKey(input.traceId, input.stepKey, input.dataScope);
  const all = readAll(storage);
  const existing =
    normalizeBundle(all[key], {
      dataScope: input.dataScope,
      traceId: input.traceId,
      stepKey: input.stepKey,
    }) ?? {
      version: 1 as const,
      updatedAt: new Date().toISOString(),
      dataScope: input.dataScope,
      traceId: input.traceId,
      stepKey: input.stepKey,
      nodes: {},
    };
  input.mutate(existing);
  existing.updatedAt = new Date().toISOString();
  existing.dataScope = input.dataScope;
  existing.traceId = input.traceId;
  existing.stepKey = input.stepKey;
  all[key] = existing;
  try {
    writeAll(storage, all);
    return existing;
  } catch {
    return null;
  }
}

export function writeAssistNodeResult(
  input: {
    scopeFingerprint?: string;
    traceId: string;
    stepKey: string;
    nodeId: AssistNodeId;
    result: unknown;
    askUser?: string;
    applied?: boolean;
    citation?: CitationContext;
    prompt?: AssistPromptSnapshot;
    raw?: string;
    source?: "assist" | "cascade";
    dataScope?: string;
  },
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): PersistedAssistNodeResult | null {
  if (!storage || !input.traceId || !input.stepKey) return null;
  const dataScope =
    input.dataScope ?? (typeof window !== "undefined" ? sourceQuery() : "");
  const savedAt = new Date().toISOString();
  const entry: PersistedAssistNodeResult = {
    scopeFingerprint: input.scopeFingerprint,
    result: input.result,
    askUser: input.askUser,
    applied: input.applied === true,
    citation: input.citation,
    prompt: input.prompt,
    raw: input.raw,
    source: input.source === "cascade" ? "cascade" : "assist",
    savedAt,
  };
  const bundle = upsertBundle(storage, {
    traceId: input.traceId,
    stepKey: input.stepKey,
    dataScope,
    mutate: (next) => {
      next.nodes = { ...next.nodes, [input.nodeId]: entry };
    },
  });
  return bundle ? entry : null;
}

export function writeAssistCascadeResult(
  input: {
    traceId: string;
    stepKey: string;
    cascade: CascadeRun;
    /** 同步把级联已完成节点写入 nodes（覆盖同节点旧结果） */
    syncNodes?: boolean;
    dataScope?: string;
  },
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): PersistedStepAssistBundle | null {
  if (!storage || !input.traceId || !input.stepKey) return null;
  const dataScope =
    input.dataScope ?? (typeof window !== "undefined" ? sourceQuery() : "");
  const savedAt = new Date().toISOString();
  return upsertBundle(storage, {
    traceId: input.traceId,
    stepKey: input.stepKey,
    dataScope,
    mutate: (next) => {
      next.cascade = input.cascade;
      if (input.syncNodes === false) return;
      for (const step of input.cascade.steps) {
        if (!isAssistNodeId(step.nodeId)) continue;
        if (step.status !== "done" && step.status !== "error") continue;
        const parsed =
          step.detail?.parsed && typeof step.detail.parsed === "object"
            ? step.detail.parsed
            : {
                decision: step.decision,
                reason: step.reason || "",
                selectionFault: step.selectionFault || null,
                askUser: null,
              };
        next.nodes[step.nodeId] = {
          result: parsed,
          askUser: undefined,
          applied: false,
          citation: step.detail?.citationContext,
          prompt: step.detail?.prompt,
          raw: step.detail?.raw,
          source: "cascade",
          savedAt,
        };
      }
    },
  });
}

async function upsertBundleAsync(
  storage: StorageLike | null | undefined,
  input: {
    traceId: string;
    stepKey: string;
    dataScope: string;
    mutate: (bundle: PersistedStepAssistBundle) => void;
  },
): Promise<{ bundle: PersistedStepAssistBundle | null; persistence: CachePersistence }> {
  return enqueueCacheWrite(async () => {
    const key = assistStepStorageKey(input.traceId, input.stepKey, input.dataScope);
    const all = await readAllAsync(storage);
    const existing =
      normalizeBundle(all[key], {
        dataScope: input.dataScope,
        traceId: input.traceId,
        stepKey: input.stepKey,
      }) ?? {
        version: 1 as const,
        updatedAt: new Date().toISOString(),
        dataScope: input.dataScope,
        traceId: input.traceId,
        stepKey: input.stepKey,
        nodes: {},
      };
    input.mutate(existing);
    existing.updatedAt = new Date().toISOString();
    existing.dataScope = input.dataScope;
    existing.traceId = input.traceId;
    existing.stepKey = input.stepKey;
    all[key] = existing;
    const persistence = await writeLocalOrFallback(
      ASSIST_RESULT_STORAGE_KEY,
      JSON.stringify(all),
      storage,
    );
    return { bundle: persistence === "failed" ? null : existing, persistence };
  });
}

/** 异步读取：合并 localStorage 与配额回退 IndexedDB 中的步骤/判断结果。 */
export async function readAssistStepBundleAsync(
  traceId: string,
  stepKey: string,
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
  dataScope = typeof window !== "undefined" ? sourceQuery() : "",
): Promise<PersistedStepAssistBundle | null> {
  if (!traceId || !stepKey) return null;
  const key = assistStepStorageKey(traceId, stepKey, dataScope);
  const all = await readAllAsync(storage);
  return normalizeBundle(all[key], { dataScope, traceId, stepKey });
}

export async function readAssistNodeResultAsync(
  input: {
    traceId: string;
    stepKey: string;
    nodeId: AssistNodeId;
    dataScope?: string;
  },
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): Promise<PersistedAssistNodeResult | null> {
  const dataScope =
    input.dataScope ?? (typeof window !== "undefined" ? sourceQuery() : "");
  const bundle = await readAssistStepBundleAsync(
    input.traceId,
    input.stepKey,
    storage,
    dataScope,
  );
  return bundle?.nodes[input.nodeId] ?? null;
}

/** 异步写入单节点结果：localStorage 配额不足时回退 IndexedDB，并返回实际落点状态。 */
export async function writeAssistNodeResultAsync(
  input: {
    scopeFingerprint?: string;
    traceId: string;
    stepKey: string;
    nodeId: AssistNodeId;
    result: unknown;
    askUser?: string;
    applied?: boolean;
    citation?: CitationContext;
    prompt?: AssistPromptSnapshot;
    raw?: string;
    source?: "assist" | "cascade";
    dataScope?: string;
  },
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): Promise<{ entry: PersistedAssistNodeResult | null; persistence: CachePersistence }> {
  if (!input.traceId || !input.stepKey) return { entry: null, persistence: "failed" };
  const dataScope =
    input.dataScope ?? (typeof window !== "undefined" ? sourceQuery() : "");
  const savedAt = new Date().toISOString();
  const entry: PersistedAssistNodeResult = {
    scopeFingerprint: input.scopeFingerprint,
    result: input.result,
    askUser: input.askUser,
    applied: input.applied === true,
    citation: input.citation,
    prompt: input.prompt,
    raw: input.raw,
    source: input.source === "cascade" ? "cascade" : "assist",
    savedAt,
  };
  const { persistence } = await upsertBundleAsync(storage, {
    traceId: input.traceId,
    stepKey: input.stepKey,
    dataScope,
    mutate: (next) => {
      next.nodes = { ...next.nodes, [input.nodeId]: entry };
    },
  });
  return { entry: persistence === "failed" ? null : entry, persistence };
}

/** 异步写入级联结果：localStorage 配额不足时回退 IndexedDB，并返回实际落点状态。 */
export async function writeAssistCascadeResultAsync(
  input: {
    traceId: string;
    stepKey: string;
    cascade: CascadeRun;
    syncNodes?: boolean;
    dataScope?: string;
  },
  storage: StorageLike | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null,
): Promise<{ bundle: PersistedStepAssistBundle | null; persistence: CachePersistence }> {
  if (!input.traceId || !input.stepKey) return { bundle: null, persistence: "failed" };
  const dataScope =
    input.dataScope ?? (typeof window !== "undefined" ? sourceQuery() : "");
  const savedAt = new Date().toISOString();
  return upsertBundleAsync(storage, {
    traceId: input.traceId,
    stepKey: input.stepKey,
    dataScope,
    mutate: (next) => {
      next.cascade = input.cascade;
      if (input.syncNodes === false) return;
      for (const step of input.cascade.steps) {
        if (!isAssistNodeId(step.nodeId)) continue;
        if (step.status !== "done" && step.status !== "error") continue;
        const parsed =
          step.detail?.parsed && typeof step.detail.parsed === "object"
            ? step.detail.parsed
            : {
                decision: step.decision,
                reason: step.reason || "",
                selectionFault: step.selectionFault || null,
                askUser: null,
              };
        next.nodes[step.nodeId] = {
          result: parsed,
          askUser: undefined,
          applied: false,
          citation: step.detail?.citationContext,
          prompt: step.detail?.prompt,
          raw: step.detail?.raw,
          source: "cascade",
          savedAt,
        };
      }
    },
  });
}
