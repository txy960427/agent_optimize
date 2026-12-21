import type { Investigation } from './data';

type Replace = (next: Investigation[]) => void;
let replace: Replace | null = null;

export function bindInvestigationStore(fn: Replace) {
  replace = fn;
  return () => {
    if (replace === fn) replace = null;
  };
}

/** 同一 Trace 再次进入排查时复用已有排查：优先阶段更深的，其次最近更新的。 */
export function pickExistingInvestigation(
  investigations: Investigation[],
  traceId: string,
): Investigation | null {
  const same = investigations.filter((item) => item.traceId === traceId);
  if (!same.length) return null;
  return [...same].sort(
    (a, b) =>
      (b.stage ?? 0) - (a.stage ?? 0) ||
      String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')),
  )[0];
}
