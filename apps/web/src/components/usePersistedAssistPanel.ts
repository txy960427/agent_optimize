import { useEffect, useMemo, useRef, useState } from "react";
import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import {
  readAssistNodeResultAsync,
  resolveAssistStepKey,
  writeAssistNodeResultAsync,
  type AssistNodeId,
  type AssistPromptSnapshot,
  type PersistedAssistNodeResult,
} from "../domain/assist-result-storage";
import { scopedDataScope } from "../domain/evidence-scope";
import type { CachePersistence } from "../domain/local-cache-storage";

type HydrateState =
  | { status: "pending" }
  | { status: "empty" }
  | { status: "ready"; value: PersistedAssistNodeResult };

/**
 * 按 trace + step 读写单节点 AI 辅助结果：打开回填，再跑覆盖。
 * 数据源/项目 + 材料与问题范围共同决定缓存槽位，旧模式/旧材料结果保留但不复用。
 */
export function usePersistedAssistPanel(input: {
  nodeId: AssistNodeId;
  traceId: string;
  stepKey?: string;
  stepIndex?: string | number;
  /** 材料/问题范围；与数据源共同作为缓存槽位，变化时不复用旧结果 */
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
  const hydrateToken = useRef(0);

  useEffect(() => {
    const token = ++hydrateToken.current;
    let cancelled = false;
    if (!input.traceId || !stepKey) {
      setHydrate({ status: "empty" });
      return;
    }
    void readAssistNodeResultAsync({
      traceId: input.traceId,
      stepKey,
      nodeId: input.nodeId,
      dataScope: scopedDataScope(input.scope),
    }).then((saved) => {
      // 挂起读取若晚于本次写入返回，不能覆盖刚保存的结果
      if (cancelled || hydrateToken.current !== token) return;
      setHydrate(saved ? { status: "ready", value: saved } : { status: "empty" });
    });
    return () => {
      cancelled = true;
    };
  }, [input.traceId, stepKey, input.nodeId, input.scope]);

  async function persist(payload: {
    result: unknown;
    askUser?: string;
    applied?: boolean;
    citation?: CitationContext;
    prompt?: AssistPromptSnapshot;
    raw?: string;
  }): Promise<CachePersistence> {
    if (!input.traceId || !stepKey) return "failed";
    const { entry: saved, persistence } = await writeAssistNodeResultAsync({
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
      dataScope: scopedDataScope(input.scope),
    });
    if (saved) {
      hydrateToken.current += 1;
      setHydrate({ status: "ready", value: saved });
    }
    return persistence;
  }

  return { stepKey, hydrate, persist, hasSavedResult: hydrate.status === "ready" };
}
