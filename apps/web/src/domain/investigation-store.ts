import type { Investigation } from './data';

type Replace = (next: Investigation[]) => void;
let replace: Replace | null = null;

export function bindInvestigationStore(fn: Replace) {
  replace = fn;
  return () => {
    if (replace === fn) replace = null;
  };
}
