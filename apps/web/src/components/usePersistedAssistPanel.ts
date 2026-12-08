import { useEffect, useMemo, useRef, useState } from "react";
import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import {
  readAssistNodeResult,
  resolveAssistStepKey,
  writeAssistNodeResult,
  type AssistNodeId,
  type AssistPromptSnapshot,
  type PersistedAssistNodeResult,
} from "../domain/assist-result-storage";

type HydrateState =
  | { status: "pending" }
  | { status: "empty" }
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
  const skipNextScopeClear = useRef(false);

  useEffect(() => {
    if (!input.traceId || !stepKey) {
      setHydrate({ status: "empty" });
      return;
    }
    if (skipNextScopeClear.current) {
      skipNextScopeClear.current = false;
      return;
    }
    const saved = readAssistNodeResult({
      traceId: input.traceId,
      stepKey,
      nodeId: input.nodeId,
    });
    setHydrate(saved ? { status: "ready", value: saved } : { status: "empty" });
  }, [input.scope, input.traceId, stepKey, input.nodeId]);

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
      skipNextScopeClear.current = true;
      setHydrate({ status: "ready", value: saved });
    }
  }

  return { stepKey, hydrate, persist, hasSavedResult: hydrate.status === "ready" };
}
