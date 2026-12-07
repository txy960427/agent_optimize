import type { Investigation } from './data';

type Replace = (next: Investigation[]) => void;
let replace: Replace | null = null;

export function bindInvestigationStore(fn: Replace) {
  replace = fn;
  return () => {
    if (replace === fn) replace = null;
  };
}

export function replaceInvestigations(next: Investigation[]) {
  if (!replace) throw new Error('当前页面还不能写入排查记录。');
  replace(next);
}
