import { sanitizeInvestigation } from "@agent-optimize/shared/investigation-transfer.mjs";
import type { Investigation } from "./data";

export const SETTLE_RECORD_STORAGE_KEY = "agent-tuning-settle-records-v1";

/**
 * 每条 Trace 只保留最新一次已生成的排查记录（stage≥3）。
 * 草稿不落盘；stage 回退（如回看定位步骤）不清缓存，下次生成时覆盖。
 */
type StoredSettleRecords = {
  version: 1;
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

function readAll(storage: StorageLike): Record<string, Investigation> {
  try {
    const raw = storage.getItem(SETTLE_RECORD_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    if (
      parsed.version !== 1 ||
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

function writeAll(storage: StorageLike, records: Record<string, Investigation>) {
  try {
    const payload: StoredSettleRecords = { version: 1, records };
    storage.setItem(SETTLE_RECORD_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    /* 配额或隐私模式失败时静默：缓存尽力而为 */
  }
}

export function readTraceRecords(storage = defaultStorage()): Investigation[] {
  if (!storage) return [];
  return Object.values(readAll(storage));
}

export function readTraceRecord(
  traceId: string,
  storage = defaultStorage(),
): Investigation | null {
  if (!storage) return null;
  return readAll(storage)[traceId] ?? null;
}

/** stage≥3（已生成排查记录）才写；同 Trace 覆盖，只留最新一次。返回是否写入。 */
export function saveTraceRecord(
  inv: Investigation,
  storage = defaultStorage(),
): boolean {
  if (!storage) return false;
  if (!inv || typeof inv !== "object") return false;
  if (typeof inv.traceId !== "string" || !inv.traceId) return false;
  if ((inv.stage ?? 0) < 3) return false;
  const records = readAll(storage);
  records[inv.traceId] = sanitizeInvestigation(inv);
  writeAll(storage, records);
  return true;
}

export function removeTraceRecord(
  traceId: string,
  storage = defaultStorage(),
): void {
  if (!storage) return;
  const records = readAll(storage);
  if (!(traceId in records)) return;
  delete records[traceId];
  writeAll(storage, records);
}
