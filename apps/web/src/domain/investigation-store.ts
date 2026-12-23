import type { Investigation } from './data';
import { scopeMatchesForReuse, type EvidenceScope } from './evidence-scope';

type Replace = (next: Investigation[]) => void;
let replace: Replace | null = null;

export function bindInvestigationStore(fn: Replace) {
  replace = fn;
  return () => {
    if (replace === fn) replace = null;
  };
}

/**
 * 同一 Trace 再次进入排查时复用已有排查：优先阶段更深的，其次最近更新的。
 * 传入当前证据范围时只复用范围（来源/模式/指纹）完全一致的记录；
 * 旧记录缺范围字段或模式不匹配时不自动复用。
 */
export function pickExistingInvestigation(
  investigations: Investigation[],
  traceId: string,
  scope?: EvidenceScope | null,
): Investigation | null {
  const same = investigations.filter(
    (item) =>
      item.traceId === traceId && (!scope || scopeMatchesForReuse(item, scope)),
  );
  if (!same.length) return null;
  return [...same].sort(
    (a, b) =>
      (b.stage ?? 0) - (a.stage ?? 0) ||
      String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')),
  )[0];
}
