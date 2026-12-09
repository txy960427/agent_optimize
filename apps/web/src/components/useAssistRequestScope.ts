import {useAssistRuntime} from "../api/assistSettings";
import { useEffect, useRef } from "react";
import { sourceQuery } from "../api/realData";

/** Ignore an old result after input/project changes, retries, or unmount. */
export function useAssistRequestScope(scope: string) {
  const runtime=useAssistRuntime();
  scope=JSON.stringify([scope,runtime.revision]);
  const active = useRef({ scope, revision: 0, controller: null as AbortController | null });
  if (active.current.scope !== scope) {
    active.current.controller?.abort();
    active.current = { scope, revision: active.current.revision + 1, controller: null };
  }
  useEffect(() => () => { active.current.controller?.abort(); active.current.revision++; }, []);
  return {
    begin() {
      active.current.controller?.abort();
      const controller = new AbortController();
      active.current.controller = controller;
      return { revision: ++active.current.revision, signal: controller.signal, dataScope: sourceQuery() };
    },
    isCurrent(ticket: {revision:number;signal:AbortSignal;dataScope:string}) {
      return !ticket.signal.aborted && active.current.revision === ticket.revision && sourceQuery() === ticket.dataScope;
    },
  };
}
