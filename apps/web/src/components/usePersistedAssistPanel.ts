import {useAssistRuntime} from "../api/assistSettings";
import {assistValueFingerprint} from "@agent-optimize/shared/assist-settings.mjs";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import {
  readAssistNodeResult,
  assistResultFreshness,
  resolveAssistStepKey,
  writeAssistNodeResult,
  type AssistNodeId,
  type AssistPromptSnapshot,
  type PersistedAssistNodeResult,
} from "../domain/assist-result-storage";

type HydrateState =
  | { status: "pending" }
  | { status: "empty" }
  | { status: "stale"; value: PersistedAssistNodeResult }
  | { status: "ready"; value: PersistedAssistNodeResult };

/**
 * 按 trace + step 读写单节点 AI 辅助结果：打开回填，再跑覆盖。
 */
export function usePersistedAssistPanel(input: {
  nodeId: AssistNodeId;
  traceId: string;
  stepKey?: string;
  stepIndex?: string | number;
  /** 材料/问题变化时重新尝试回填 */
  scope: string;
}) {
  const stepKey = useMemo(
    () =>
      resolveAssistStepKey({
        locationKey: input.stepKey,
        stepIndex: input.stepIndex,
      }),
    [input.stepKey, input.stepIndex],
  );
  const [hydrate, setHydrate] = useState<HydrateState>({ status: "pending" });
  const runtime=useAssistRuntime();

  useEffect(() => {
    if(!runtime.loaded){setHydrate({status:"pending"});return;}
    if (!input.traceId || !stepKey) {
      setHydrate({ status: "empty" });
      return;
    }
    const saved = readAssistNodeResult({
      traceId: input.traceId,
      stepKey,
      nodeId: input.nodeId,
    });
    setHydrate(saved ? {status:assistResultFreshness(saved,{revision:runtime.revision,scope:input.scope})==="current"?"ready":"stale",value:saved} : {status:"empty"});
  }, [input.scope, input.traceId, stepKey, input.nodeId,runtime.loaded,runtime.revision]);

  function persist(payload: {
    result: unknown;
    askUser?: string;
    applied?: boolean;
    citation?: CitationContext;
    prompt?: AssistPromptSnapshot;
    raw?: string;
  }) {
    if (!input.traceId || !stepKey) return;
    const saved = writeAssistNodeResult({
      scopeFingerprint:assistValueFingerprint(input.scope),
      traceId: input.traceId,
      stepKey,
      nodeId: input.nodeId,
      result: payload.result,
      askUser: payload.askUser,
      applied: payload.applied,
      citation: payload.citation,
      prompt: payload.prompt,
      raw: payload.raw,
      source: "assist",
    });
    if (saved) {
      setHydrate({status:assistResultFreshness(saved,{revision:runtime.revision,scope:input.scope})==="current"?"ready":"stale",value:saved});
    }
  }

  return { stepKey, hydrate, persist, hasSavedResult: hydrate.status === "ready" };
}
