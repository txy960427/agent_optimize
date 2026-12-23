import { sanitizeInvestigation } from "@agent-optimize/shared/investigation-transfer.mjs";
import type { Investigation } from "./data";
import {
  enqueueCacheWrite,
  mergeRecordMaps,
  readFallbackRaw,
  writeLocalOrFallback,
  type CachePersistence,
} from "./local-cache-storage";

export const SETTLE_RECORD_STORAGE_KEY = "agent-tuning-settle-records-v1";
/** 带证据范围（来源/单条或整轮/材料指纹）的新记录使用独立版本化键，旧 v1 记录仅读取不迁移。 */
export const SETTLE_RECORD_STORAGE_KEY_V2 = "agent-tuning-settle-records-v2";

/**
 * 每条 Trace 只保留最新一次已生成的排查记录（stage≥3）。
 * 草稿不落盘；stage 回退（如回看定位步骤）不清缓存，下次生成时覆盖。
 * 带证据范围的记录按 [来源, 单条/整轮, Trace ID, 指纹] 分槽保存，
 * 与旧版按 Trace ID 的槽位互不覆盖；旧单条记录仍可从 v1 读取。
 */
type StoredSettleRecords = {
  version: 1 | 2;
  records: Record<string, Investigation>;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function parseRecords(
  raw: string | null,
  version: 1 | 2,
): Record<string, Investigation> {
  try {
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    if (
      parsed.version !== version ||
      !parsed.records ||
      typeof parsed.records !== "object" ||
      Array.isArray(parsed.records)
    ) {
      return {};
    }
    return parsed.records as Record<string, Investigation>;
  } catch {
    return {};
  }
}

function readAll(
  storage: StorageLike,
  storageKey: string,
  version: 1 | 2,
): Record<string, Investigation> {
  try {
    return parseRecords(storage.getItem(storageKey), version);
  } catch {
    return {};
  }
}

async function readAllAsync(
  storage: StorageLike | null,
  storageKey: string,
  version: 1 | 2,
): Promise<Record<string, Investigation>> {
  const local = storage ? readAll(storage, storageKey, version) : {};
  const fallback = parseRecords(await readFallbackRaw(storageKey), version);
  return mergeRecordMaps(local, fallback);
}

function writeAll(
  storage: StorageLike,
  storageKey: string,
  version: 1 | 2,
  records: Record<string, Investigation>,
): boolean {
  try {
    const payload: StoredSettleRecords = { version, records };
    storage.setItem(storageKey, JSON.stringify(payload));
    return true;
  } catch {
    /* 配额或隐私模式失败：返回 false，由调用方决定是否提示或回退。 */
    return false;
  }
}

/** 记录带完整证据范围时返回独立槽键，否则返回 null（沿用旧 v1 按 Trace ID 的槽位）。 */
function scopedRecordKey(inv: Investigation): string | null {
  if (typeof inv.sourceScope !== "string" || !inv.sourceScope) return null;
  if (inv.evidenceKind !== "single" && inv.evidenceKind !== "round") return null;
  if (typeof inv.sourceFingerprint !== "string" || !inv.sourceFingerprint) {
    return null;
  }
  return JSON.stringify([
    inv.sourceScope,
    inv.evidenceKind,
    inv.traceId,
    inv.sourceFingerprint,
  ]);
}

export function readTraceRecords(storage = defaultStorage()): Investigation[] {
  if (!storage) return [];
  const scoped = readAll(storage, SETTLE_RECORD_STORAGE_KEY_V2, 2);
  const legacy = readAll(storage, SETTLE_RECORD_STORAGE_KEY, 1);
  return [...Object.values(scoped), ...Object.values(legacy)];
}

/** 异步读取：合并 localStorage 与配额回退 IndexedDB 中的排查记录。 */
export async function readTraceRecordsAsync(
  storage = defaultStorage(),
): Promise<Investigation[]> {
  const scoped = await readAllAsync(storage, SETTLE_RECORD_STORAGE_KEY_V2, 2);
  const legacy = await readAllAsync(storage, SETTLE_RECORD_STORAGE_KEY, 1);
  return [...Object.values(scoped), ...Object.values(legacy)];
}

/** stage≥3（已生成排查记录）才写；同范围同指纹覆盖，只留最新一次。返回是否写入。 */
export function saveTraceRecord(
  inv: Investigation,
  storage = defaultStorage(),
): boolean {
  if (!storage) return false;
  if (!inv || typeof inv !== "object") return false;
  if (typeof inv.traceId !== "string" || !inv.traceId) return false;
  if ((inv.stage ?? 0) < 3) return false;
  const clean = sanitizeInvestigation(inv);
  const scopedKey = scopedRecordKey(clean);
  if (scopedKey) {
    const records = readAll(storage, SETTLE_RECORD_STORAGE_KEY_V2, 2);
    records[scopedKey] = clean;
    return writeAll(storage, SETTLE_RECORD_STORAGE_KEY_V2, 2, records);
  }
  const records = readAll(storage, SETTLE_RECORD_STORAGE_KEY, 1);
  records[clean.traceId] = clean;
  return writeAll(storage, SETTLE_RECORD_STORAGE_KEY, 1, records);
}

/**
 * 异步保存排查记录：localStorage 配额不足时回退 IndexedDB，
 * 返回实际落点状态（local / idb / failed）。
 */
export async function saveTraceRecordAsync(
  inv: Investigation,
  storage = defaultStorage(),
): Promise<CachePersistence> {
  if (!inv || typeof inv !== "object") return "failed";
  if (typeof inv.traceId !== "string" || !inv.traceId) return "failed";
  if ((inv.stage ?? 0) < 3) return "failed";
  const clean = sanitizeInvestigation(inv);
  const scopedKey = scopedRecordKey(clean);
  return enqueueCacheWrite(async () => {
    if (scopedKey) {
      const records = await readAllAsync(storage, SETTLE_RECORD_STORAGE_KEY_V2, 2);
      records[scopedKey] = clean;
      return writeLocalOrFallback(
        SETTLE_RECORD_STORAGE_KEY_V2,
        JSON.stringify({ version: 2, records } satisfies StoredSettleRecords),
        storage,
      );
    }
    const records = await readAllAsync(storage, SETTLE_RECORD_STORAGE_KEY, 1);
    records[clean.traceId] = clean;
    return writeLocalOrFallback(
      SETTLE_RECORD_STORAGE_KEY,
      JSON.stringify({ version: 1, records } satisfies StoredSettleRecords),
      storage,
    );
  });
}
