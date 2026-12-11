/** 排查 JSON 交接。只带走结论，不带走 Trace 原文和密钥；修复/验证不进排查记录，一并丢弃。 */

export const INVESTIGATION_SCHEMA_VERSION = 1;

const DROP_KEYS = /^(raw|rawinput|rawoutput|observations|semantictree|messages|promptoverride|apikey|secretkey|secret|token|password|authorization|fixaction|verificationresult|verification)$/i;

function sanitize(value, key = '') {
  if (DROP_KEYS.test(key)) return undefined;
  if (Array.isArray(value)) {
    return value.map((item) => sanitize(item)).filter((item) => item !== undefined);
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [name, item] of Object.entries(value)) {
      if (DROP_KEYS.test(name)) continue;
      const next = sanitize(item, name);
      if (next !== undefined) out[name] = next;
    }
    return out;
  }
  return value;
}

export function exportInvestigationBundle(investigations) {
  if (!Array.isArray(investigations)) throw new Error('排查记录必须是数组。');
  return {
    schemaVersion: INVESTIGATION_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    investigations: investigations.map((item) => sanitize(item)),
  };
}

/** 单条排查的净化副本：去掉原文与密钥字段（递归），供本地缓存复用。 */
export function sanitizeInvestigation(investigation) {
  if (!investigation || typeof investigation !== 'object' || Array.isArray(investigation)) {
    throw new Error('排查记录必须是对象。');
  }
  return sanitize(investigation);
}

export function parseInvestigationBundle(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('排查文件不是 JSON。');
  }
  if (!parsed || parsed.schemaVersion !== INVESTIGATION_SCHEMA_VERSION || !Array.isArray(parsed.investigations)) {
    throw new Error('排查文件需要 schemaVersion 1 和 investigations 数组。');
  }
  let droppedEmbeddedTrace = false;
  const investigations = parsed.investigations.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`第 ${index + 1} 条排查不是对象。`);
    }
    if (typeof item.id !== 'string' || !item.id || typeof item.traceId !== 'string' || !item.traceId) {
      throw new Error(`第 ${index + 1} 条排查缺少 id 或 traceId。`);
    }
    if (item.observations || item.rawInput || item.rawOutput || item.raw) droppedEmbeddedTrace = true;
    return sanitize(item);
  });
  return { schemaVersion: INVESTIGATION_SCHEMA_VERSION, investigations, droppedEmbeddedTrace };
}
