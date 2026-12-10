import { useEffect, useState } from "react";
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
  | { status: "ready"; value: PersistedAssistLocateResult };

/**
 * 按 session/trace 读写定位结果：打开回填，再跑覆盖。
 */
export function usePersistedLocateResult(input: {
  kind: AssistLocateKind;
  ownerId: string;
  /** 问题与材料范围；仅作记录，不再据此判过期 */
  scope: string;
}) {
  const [hydrate, setHydrate] = useState<HydrateState>({ status: "pending" });

  useEffect(() => {
    if (!input.ownerId) {
      setHydrate({ status: "empty" });
      return;
    }
    const saved = readAssistLocateResult({
      kind: input.kind,
      ownerId: input.ownerId,
    });
    setHydrate(saved ? { status: "ready", value: saved } : { status: "empty" });
  }, [input.kind, input.ownerId]);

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
      setHydrate({ status: "ready", value: saved });
    }
  }

  return {
    hydrate,
    persist,
    hasSavedResult: hydrate.status === "ready",
  };
}
