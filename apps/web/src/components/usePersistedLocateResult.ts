import { useEffect, useRef, useState } from "react";
import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import {
  readAssistLocateResultAsync,
  writeAssistLocateResultAsync,
  type AssistLocateKind,
  type PersistedAssistLocateResult,
} from "../domain/assist-locate-result-storage";
import type { CachePersistence } from "../domain/local-cache-storage";
import type { AssistPromptSnapshot } from "../domain/assist-result-storage";
import { scopedDataScope } from "../domain/evidence-scope";

type HydrateState =
  | { status: "pending" }
  | { status: "empty" }
  | { status: "ready"; value: PersistedAssistLocateResult };

/**
 * 按 session/trace 读写定位结果：打开回填，再跑覆盖。
 * 数据源/项目 + 问题与材料范围共同决定槽位，旧模式/旧材料的结果保留但不复用。
 */
export function usePersistedLocateResult(input: {
  kind: AssistLocateKind;
  ownerId: string;
  /** 问题与材料范围；与数据源共同作为缓存槽位，变化时不复用旧结果 */
  scope: string;
}) {
  const [hydrate, setHydrate] = useState<HydrateState>({ status: "pending" });
  const hydrateToken = useRef(0);

  useEffect(() => {
    const token = ++hydrateToken.current;
    let cancelled = false;
    if (!input.ownerId) {
      setHydrate({ status: "empty" });
      return;
    }
    void readAssistLocateResultAsync({
      kind: input.kind,
      ownerId: input.ownerId,
      dataScope: scopedDataScope(input.scope),
    }).then((saved) => {
      // 挂起读取若晚于本次写入返回，不能覆盖刚保存的结果
      if (cancelled || hydrateToken.current !== token) return;
      setHydrate(saved ? { status: "ready", value: saved } : { status: "empty" });
    });
    return () => {
      cancelled = true;
    };
  }, [input.kind, input.ownerId, input.scope]);

  async function persist(payload: {
    result: unknown;
    askUser?: string;
    applied?: boolean;
    candidateIndex?: number;
    citation?: CitationContext;
    prompt?: AssistPromptSnapshot;
    raw?: string;
  }): Promise<CachePersistence> {
    if (!input.ownerId) return "failed";
    const { entry, persistence } = await writeAssistLocateResultAsync({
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
      dataScope: scopedDataScope(input.scope),
    });
    if (entry) {
      hydrateToken.current += 1;
      setHydrate({ status: "ready", value: entry });
    }
    return persistence;
  }

  return {
    hydrate,
    persist,
    hasSavedResult: hydrate.status === "ready",
  };
}
