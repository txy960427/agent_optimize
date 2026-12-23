import { clearCacheKeys } from "./local-cache-storage";
import { ASSIST_LOCATE_RESULT_STORAGE_KEY } from "./assist-locate-result-storage";
import { ASSIST_RESULT_STORAGE_KEY } from "./assist-result-storage";
import {
  LOCATOR_CITATION_STORAGE_KEY,
  clearLocatorCitationFallback,
} from "./assist-source-storage";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** 可重算的 AI 辅助缓存键：定位结果、判断/级联结果、定位引用索引。 */
export const ASSIST_CACHE_KEYS = [
  ASSIST_LOCATE_RESULT_STORAGE_KEY,
  ASSIST_RESULT_STORAGE_KEY,
  LOCATOR_CITATION_STORAGE_KEY,
];

/**
 * 清理 AI 辅助缓存：删除 localStorage 主记录、通用 IndexedDB 回退以及
 * 定位引用索引的专用 IndexedDB 回退。已生成的排查记录（独立键）不受影响。
 */
export async function clearAssistCaches(
  storage: StorageLike | null | undefined = undefined,
  factory: IDBFactory | null | undefined = undefined,
): Promise<void> {
  await clearCacheKeys(ASSIST_CACHE_KEYS, storage, factory);
  await clearLocatorCitationFallback(factory);
}
