// 本地缓存通用配额保护：localStorage 优先，配额/权限失败时回退 IndexedDB。
// 读取时由各业务模块合并本地与回退数据；这里只负责原始 JSON 字符串的存取与清理。
export type CachePersistence = "local" | "idb" | "failed";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type FallbackRow = { key: string; raw: string; savedAt: string };

const FALLBACK_DB = "agent-tuning-local-cache-fallback";
const FALLBACK_STORE = "entries";
const databases = new WeakMap<IDBFactory, Promise<IDBDatabase>>();

function defaultStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

const request = <T,>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const finished = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error || new Error("缓存写入失败。"));
  });

function openFallback(factory: IDBFactory | null | undefined): Promise<IDBDatabase> {
  if (!factory) return Promise.reject(new Error("浏览器 IndexedDB 存储不可用。"));
  const found = databases.get(factory);
  if (found) return found;
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(FALLBACK_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FALLBACK_STORE)) {
        db.createObjectStore(FALLBACK_STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => {
        req.result.close();
        databases.delete(factory);
      };
      resolve(req.result);
    };
    req.onerror = () => {
      databases.delete(factory);
      reject(req.error || new Error("无法打开缓存回退存储。"));
    };
    req.onblocked = () => {
      databases.delete(factory);
      reject(new Error("缓存回退存储被其他页面占用，请关闭旧页面后重试。"));
    };
  });
  databases.set(factory, promise);
  return promise;
}

export async function readFallbackRaw(
  key: string,
  factory: IDBFactory | null | undefined = globalThis.indexedDB,
): Promise<string | null> {
  try {
    const db = await openFallback(factory);
    const tx = db.transaction(FALLBACK_STORE, "readonly");
    const done = finished(tx);
    void done.catch(() => {});
    const row = await request(tx.objectStore(FALLBACK_STORE).get(key)) as FallbackRow | undefined;
    await done;
    return typeof row?.raw === "string" ? row.raw : null;
  } catch {
    return null;
  }
}

export async function removeFallbackRaw(
  key: string,
  factory: IDBFactory | null | undefined = globalThis.indexedDB,
): Promise<void> {
  try {
    const db = await openFallback(factory);
    const tx = db.transaction(FALLBACK_STORE, "readwrite");
    const done = finished(tx);
    void done.catch(() => {});
    tx.objectStore(FALLBACK_STORE).delete(key);
    await done;
  } catch {
    /* 回退清理失败不阻断主流程 */
  }
}

/**
 * 写入缓存：先试 localStorage；配额不足或不可用时写入 IndexedDB 回退库。
 * 本地写入成功时清理同键回退快照，避免后续读到过期数据。
 */
export async function writeLocalOrFallback(
  key: string,
  raw: string,
  storage: StorageLike | null = defaultStorage(),
  factory: IDBFactory | null | undefined = globalThis.indexedDB,
): Promise<CachePersistence> {
  if (storage) {
    try {
      storage.setItem(key, raw);
      await removeFallbackRaw(key, factory);
      return "local";
    } catch {
      /* 配额不足或隐私模式：继续尝试回退存储 */
    }
  }
  try {
    const db = await openFallback(factory);
    const tx = db.transaction(FALLBACK_STORE, "readwrite");
    const done = finished(tx);
    void done.catch(() => {});
    tx.objectStore(FALLBACK_STORE).put({
      key,
      raw,
      savedAt: new Date().toISOString(),
    } satisfies FallbackRow);
    await done;
    return "idb";
  } catch {
    return "failed";
  }
}

/** 清理指定缓存键：同时删除 localStorage 主记录与 IndexedDB 回退记录。 */
export async function clearCacheKeys(
  keys: string[],
  storage: StorageLike | null = defaultStorage(),
  factory: IDBFactory | null | undefined = globalThis.indexedDB,
): Promise<void> {
  for (const key of keys) {
    try {
      storage?.removeItem(key);
    } catch {
      /* ignore */
    }
    await removeFallbackRaw(key, factory);
  }
}

/** 读取本地与回退并合并两个记录映射：回退记录优先（失败写入时本地可能仍是旧值）。 */
export function mergeRecordMaps<T>(
  local: Record<string, T>,
  fallback: Record<string, T>,
): Record<string, T> {
  return { ...local, ...fallback };
}

let cacheWriteChain: Promise<unknown> = Promise.resolve();

/**
 * 串行化缓存异步写入：异步版本需要「读取合并 → 修改 → 写入」，
 * 连续触发时排队执行，避免较晚的读取覆盖较早的写入。
 */
export function enqueueCacheWrite<T>(task: () => Promise<T>): Promise<T> {
  const result = cacheWriteChain.then(task, task);
  cacheWriteChain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
