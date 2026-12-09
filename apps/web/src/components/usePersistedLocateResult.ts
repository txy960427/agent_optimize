import {useAssistRuntime} from "../api/assistSettings";
import { useEffect, useRef, useState } from "react";
import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import {
  readAssistLocateResult,
  writeAssistLocateResult,
  type AssistLocateKind,
  type PersistedAssistLocateResult,
} from "../domain/assist-locate-result-storage";
import type { AssistPromptSnapshot } from "../domain/assist-result-storage";

type HydrateState =
  | { status: "pending" }
  | { status: "empty" }
  | { status: "stale"; value: PersistedAssistLocateResult }
  | { status: "ready"; value: PersistedAssistLocateResult };

/**
 * 按 session/trace + 当前问题范围读写定位结果：打开回填，再跑覆盖。
 * scope 变化且与缓存指纹不一致时视为无缓存。
 */
export function usePersistedLocateResult(input: {
  kind: AssistLocateKind;
  ownerId: string;
  /** 问题与材料指纹；须与写入时一致才会回填 */
  scope: string;
}) {
  const [hydrate, setHydrate] = useState<HydrateState>({ status: "pending" });
  const runtime=useAssistRuntime();
  const isCurrent=(entry:PersistedAssistLocateResult)=>!!runtime.revision&&entry.prompt?.configRevision===runtime.revision&&entry.scopeKey===input.scope;

  useEffect(() => {
    if(!runtime.loaded){setHydrate({status:"pending"});return;}
    if (!input.ownerId) {
      setHydrate({ status: "empty" });
      return;
    }
    const saved = readAssistLocateResult({
      kind: input.kind,
      ownerId: input.ownerId,
      scopeKey: input.scope,
      allowStale:true,
    });
    setHydrate(saved ? {status:isCurrent(saved)?"ready":"stale",value:saved}:{status:"empty"});
  }, [input.kind, input.ownerId, input.scope,runtime.loaded,runtime.revision]);

  function persist(payload: {
    result: unknown;
    askUser?: string;
    applied?: boolean;
    candidateIndex?: number;
    citation?: CitationContext;
    prompt?: AssistPromptSnapshot;
    raw?: string;
  }) {
    if (!input.ownerId) return;
    const saved = writeAssistLocateResult({
      kind: input.kind,
      ownerId: input.ownerId,
      scopeKey: input.scope,
      result: payload.result,
      askUser: payload.askUser,
      applied: payload.applied,
      candidateIndex: payload.candidateIndex,
      citation: payload.citation,
      prompt: payload.prompt,
      raw: payload.raw,
    });
    if (saved) {
      setHydrate({status:isCurrent(saved)?"ready":"stale",value:saved});
    }
  }

  return {
    hydrate,
    persist,
    hasSavedResult: hydrate.status === "ready",
  };
}
