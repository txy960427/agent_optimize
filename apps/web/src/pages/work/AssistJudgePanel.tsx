// 等级 3：10 个辅助面板的共享骨架。状态组、状态查询、预览/请求范围/持久化三件套、
// 回填与恢复落库、发起判断、按钮与面板区渲染全部与原面板一致；每面板差异
// （判断客户端、材料、落库形状、判定行、核对清单、文案）全部从规格表读——
// 「改结构不改行为」。规格见 assist-judge-specs.ts。
import { useAssistPreviewContext, useAssistRuntime } from "../../api/assistSettings";
import { canApplyCitations, type CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import { AssistReferences } from "../../components/AssistReferences";
import { AssistChecksList } from "../../components/AssistChecksList";
import { useAssistRequestScope } from "../../components/useAssistRequestScope";
import { usePersistedAssistPanel } from "../../components/usePersistedAssistPanel";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AssistContextProps } from "@agent-optimize/shared/assist-verdict.mjs";
import { Sparkles } from "lucide-react";
import {
  normalizeLocateIssue,
  requireLocateIssue,
} from "@agent-optimize/shared/assist-locate-trace.mjs";
import { decisionSideJudgment } from "../../domain/data";
import {
  type AssistPromptPayload,
} from "../../api/assistLocate";
import { Button } from "../../components/ui";
import {
  type AssistJudgeDeps,
  type AssistJudgeForm,
  type AssistJudgeResult,
  type AssistJudgeSpec,
} from "./assist-judge-specs";

const verdictLabels: Record<string, string> = {
  yes: "是",
  no: "否",
  na: "不适用",
  unknown: "证据不足",
};

type Props = AssistContextProps & {
  spec: AssistJudgeSpec;
  enabled: boolean;
  issueBrief: string;
  sessionId?: string;
  traceId: string;
  stepLabel: string;
  stepKey?: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  deps: AssistJudgeDeps;
  /** 草稿型落库（8 个面板）：写 drafts/draftNotes */
  onApplyDraft?: (next: { draft: string; note: string }) => void;
  /** 总问型落库（模型输入）：写 gateDraft/gateNote */
  onApplyGate?: (next: { gateDraft: string; gateNote: string }) => void;
  /** 次优化型落库（harness 优化空间）：写 secondary，null 为清除 */
  onApplySecondary?: (next: {
    secondary: { object: string; note: string } | null;
  }) => void;
};

export function AssistJudgePanel({
  spec,
  enabled,
  issueBrief,
  sessionId = "",
  traceId,
  stepLabel,
  stepKey,
  stepIndex = "",
  stepCount = "",
  observationName = "",
  sourceContext,
  onCitationAccepted,
  onLocateSource,
  canLocateSource,
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  deps,
  onApplyDraft,
  onApplyGate,
  onApplySecondary,
}: Props) {
  const runtime = useAssistRuntime();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [askUser, setAskUser] = useState("");
  const [citation, setCitation] = useState<CitationContext | undefined>();
  const [applied, setApplied] = useState(false);
  const [promptPayload, setPromptPayload] = useState<AssistPromptPayload>();
  const [rawPayload, setRawPayload] = useState("");
  const [assist, setAssist] = useState<AssistJudgeResult | null>(null);
  const [objectChoice, setObjectChoice] = useState("");
  const materials = useMemo(() => spec.buildMaterials(deps), [spec, deps]);

  // 状态走 useAssistRuntime 单例（ensureAssistRuntime 去重，同屏只发一次
  // status GET）；不再每面板各自请求（审查修复 #5）。
  const configured = runtime.configured;
  const disabledReason = configured
    ? ""
    : "LLM辅助判断尚未配置。请在统一 AI 配置中设置模型，保存并重新加载。";

  useAssistPreviewContext(spec.nodeId, {
    issueBrief,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    sourceContext,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    materials,
  });
  const scope = JSON.stringify({
    issueBrief,
    traceId,
    sessionId,
    stepIndex,
    stepLabel,
    stepCount,
    observationName,
    sourceContext,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    materials,
  });
  const requestScope = useAssistRequestScope(scope);
  const persistence = usePersistedAssistPanel({
    nodeId: spec.nodeId,
    traceId,
    stepKey,
    stepIndex,
    scope,
  });
  const restoredApplyRef = useRef<string>("");

  function persistJudge(payload: Parameters<typeof persistence.persist>[0]) {
    void persistence.persist(payload).then((status) => {
      if (status === "failed") {
        setError("判断结果未能写入本地缓存（浏览器存储不可用），刷新后可能丢失。");
      }
    });
  }

  useEffect(() => {
    if (persistence.hydrate.status === "pending") return;
    setLoading(false);
    setError("");
    if (persistence.hydrate.status === "ready") {
      const saved = persistence.hydrate.value;
      const result = saved.result as AssistJudgeResult;
      setAssist(result);
      setCitation(saved.citation);
      setPromptPayload(saved.prompt);
      setRawPayload(saved.raw || "");
      setAskUser(saved.askUser || result?.askUser || "");
      setApplied(saved.applied);
      setObjectChoice(result?.secondary ?? "");
      setOpen(true);
      return;
    }
    setAssist(null);
    setCitation(undefined);
    setPromptPayload(undefined);
    setRawPayload("");
    setApplied(false);
    setAskUser("");
    setObjectChoice("");
  }, [persistence.hydrate]);

  /** 按落库形状发 onApply：草稿型/总问型须 form.applied 且主字段非空；次优化型始终发 */
  function emitApply(form: AssistJudgeForm): boolean {
    if (spec.applyKind === "secondary") {
      onApplySecondary?.({
        secondary: form.secondary
          ? { object: form.secondary, note: form.note ?? "" }
          : null,
      });
      return true;
    }
    if (spec.applyKind === "gate") {
      if (form.applied && form.gateDraft) {
        onApplyGate?.({ gateDraft: form.gateDraft, gateNote: form.gateNote ?? "" });
        return true;
      }
      return false;
    }
    if (form.applied && form.draft) {
      onApplyDraft?.({ draft: form.draft, note: form.note ?? "" });
      return true;
    }
    return false;
  }

  useEffect(() => {
    if (persistence.hydrate.status !== "ready") return;
    const saved = persistence.hydrate.value;
    if (!saved.applied || saved.askUser) return;
    const result = saved.result as AssistJudgeResult;
    if (!result || result.askUser || !canApplyCitations(saved.citation)) return;
    const token = `${persistence.stepKey}:${saved.savedAt}`;
    if (restoredApplyRef.current === token) return;
    restoredApplyRef.current = token;
    emitApply(spec.applyToForm(result));
  }, [persistence.hydrate, persistence.stepKey, spec, onApplyDraft, onApplyGate, onApplySecondary]);

  function applyResult(result: AssistJudgeResult, context?: CitationContext, manual = false) {
    if (result.askUser || (!manual && !canApplyCitations(context))) return;
    const form = spec.applyToForm(result);
    const emitted = emitApply(form);
    if (spec.applyKind === "secondary") {
      setApplied(true);
      setObjectChoice(form.secondary ?? "");
    } else if (!emitted) {
      return;
    } else {
      setApplied(true);
    }
    if (manual) {
      persistJudge({
        result,
        citation: context,
        prompt: promptPayload,
        raw: rawPayload,
        applied: true,
      });
    }
    if (context && context.mode !== "off")
      onCitationAccepted?.(spec.nodeId, context, manual ? "manual" : "automatic");
  }

  async function runJudge() {
    if (!configured || !enabled) return;
    const issueError = requireLocateIssue(issueBrief);
    if (issueError) {
      setError(issueError);
      return;
    }
    const ticket = requestScope.begin();
    setApplied(false);
    setCitation(undefined);
    setPromptPayload(undefined);
    setRawPayload("");
    setLoading(true);
    setError("");
    setAskUser("");
    setAssist(null);
    setObjectChoice("");
    try {
      const response = await spec.run(
        {
          issueBrief: normalizeLocateIssue(issueBrief),
          sessionId,
          traceId,
          stepLabel,
          stepIndex,
          stepCount,
          observationName,
          sourceContext,
          signal: ticket.signal,
          traceStepsJson,
          sessionNeighborsJson,
          cascadePriorJson,
          materials,
        },
        deps,
      );
      if (!requestScope.isCurrent(ticket)) return;
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setAssist(response.result);
      setCitation(response.citationContext);
      setPromptPayload(response.prompt);
      setRawPayload(response.raw || "");
      if (response.result.askUser) {
        setAskUser(response.result.askUser);
        persistJudge({
          result: response.result,
          askUser: response.result.askUser,
          citation: response.citationContext,
          prompt: response.prompt,
          raw: response.raw || "",
          applied: false,
        });
        return;
      }
      persistJudge({
        result: response.result,
        citation: response.citationContext,
        prompt: response.prompt,
        raw: response.raw || "",
        // 引用未核实（needs_review/pending）时不自动采纳：存档如实记未采纳，
        // 人工核对后采用时再经 applyResult(manual) 落 applied:true。
        applied: canApplyCitations(response.citationContext),
      });
      applyResult(response.result, response.citationContext);
    } catch (reason) {
      if (requestScope.isCurrent(ticket)) setError(String((reason as Error)?.message ?? reason));
    } finally {
      if (requestScope.isCurrent(ticket)) setLoading(false);
    }
  }

  function onMainClick() {
    if (!configured || !enabled || loading) return;
    setOpen(true);
    if (!normalizeLocateIssue(issueBrief)) return;
    void runJudge();
  }

  /** 次优化对象改选（仅 harness 优化空间结果区使用） */
  function chooseObject(object: string) {
    if (!assist || assist.decision !== "yes") return;
    setObjectChoice(object);
    setApplied(true);
    onApplySecondary?.({ secondary: { object, note: assist.reason || "" } });
  }

  /** 清除次优化记录（仅 harness 优化空间结果区使用） */
  function clearSecondary() {
    setApplied(false);
    onApplySecondary?.({ secondary: null });
  }

  const showPanel =
    open &&
    (!normalizeLocateIssue(issueBrief) || !!error || !!assist || !!askUser);

  const decisionText = spec.decisionFallback
    ? assist?.decision ?? assist?.[spec.decisionFallback]
    : assist?.decision;

  return (
    <div className={spec.className}>
      <div className="pt-assist-actions">
        <Button
          type="button"
          variant={loading ? "primary" : "secondary"}
          className={loading ? "is-loading" : ""}
          disabled={!configured || !enabled || loading}
          title={
            disabledReason ||
            (!enabled
              ? "当前节点不可编辑"
              : spec.buttonTitle)
          }
          onClick={onMainClick}
        >
          <Sparkles size={14} />
          {loading
            ? spec.buttonLoadingLabel
            : configured
              ? spec.buttonLabel
              : `${spec.buttonLabel} · 尚未配置`}
        </Button>
        {runtime.mode === "mock" && <span className="pt-assist-mode">当前 mock 模式</span>}
      </div>

      {showPanel && (
        <section className="pt-assist-panel" aria-label={spec.panelAriaLabel}>
          {!normalizeLocateIssue(issueBrief) ? (
            <p className="pt-assist-note">请先在右上角填写「问题与预期」，再点辅助判断。</p>
          ) : null}
          {error && <p className="pt-assist-error">{error}</p>}
          {askUser && (
            <p className="pt-assist-ask">
              需要补充：{askUser}{" "}
              <AssistReferences
                compact
                context={citation}
                onLocate={onLocateSource}
                canLocate={canLocateSource}
                evidence={{
                  decisionLabel: assist ? (verdictLabels[assist.decision ?? ""] ?? assist.decision) : askUser ? "待补充" : undefined,
                  reason: assist?.reason,
                  askUser: askUser || assist?.askUser,
                  nodeLabel: spec.nodeLabel,
                  prompt: promptPayload,
                  raw: rawPayload,
                }}
              />
            </p>
          )}
          {assist && !assist.askUser ? (
            spec.resultExtra === "harnessSpace" ? (
              <>
                <p className="pt-gate-assist-verdict" aria-live="polite">
                  {applied ? "已写入：" : "建议结果："}
                  <strong>{verdictLabels[assist.decision ?? ""] ?? assist.decision}</strong>
                  <span>
                    {assist.decision === "yes"
                      ? "· 有低成本 harness 改进可先试"
                      : assist.decision === "no"
                        ? "· 无次优化对象，先改模型"
                        : "· 证据不足，不记次优化"}
                  </span>
                  <AssistReferences
                    compact
                    context={citation}
                    onLocate={onLocateSource}
                    canLocate={canLocateSource}
                    evidence={{
                      decisionLabel: verdictLabels[assist.decision ?? ""] ?? assist.decision,
                      reason: assist.reason,
                      askUser: assist.askUser,
                      nodeLabel: spec.nodeLabel,
                      prompt: promptPayload,
                      raw: rawPayload,
                    }}
                  />
                </p>
                {assist.decision === "yes" ? (
                  <div className="pt-harness-space-object">
                    <p className="pt-assist-note">
                      次优化对象（默认 LLM 建议，可改）：主因仍是模型，此为动手改模型前可先试的低成本改动。
                    </p>
                    <div role="radiogroup" aria-label="次优化对象">
                      {decisionSideJudgment.objects.map((object) => (
                        <label key={object.id} className={objectChoice === object.id ? "chosen" : ""}>
                          <input
                            type="radio"
                            name="harness-space-object"
                            checked={objectChoice === object.id}
                            onChange={() => chooseObject(object.id)}
                          />
                          {object.name}
                        </label>
                      ))}
                    </div>
                    {assist.reason ? (
                      <p className="pt-assist-note">依据：{assist.reason}</p>
                    ) : null}
                    {applied ? (
                      <Button type="button" variant="secondary" onClick={clearSecondary}>
                        清除次优化记录
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : (
              <p className="pt-gate-assist-verdict" aria-live="polite">
                {spec.verdictPrefix === "applied" ? (applied ? "已写入：" : "建议结果：") : "已写入："}
                <strong>
                  {spec.decisionFallback
                    ? verdictLabels[(decisionText ?? "") as string] ?? decisionText
                    : verdictLabels[assist.decision ?? ""] ?? assist.decision}
                </strong>
                <span>{applied ? "· 理由已填入判断依据" : "· 请先核对依据"}</span>
                <AssistReferences
                  compact
                  context={citation}
                  onLocate={onLocateSource}
                  canLocate={canLocateSource}
                  evidence={{
                    decisionLabel: assist ? (verdictLabels[assist.decision ?? ""] ?? assist.decision) : askUser ? "待补充" : undefined,
                    reason: assist?.reason,
                    askUser: askUser || assist?.askUser,
                    nodeLabel: spec.nodeLabel,
                    prompt: promptPayload,
                    raw: rawPayload,
                  }}
                />
              </p>
            )
          ) : null}
          {assist && !assist.askUser && !applied && (
            <Button type="button" variant="secondary" onClick={() => applyResult(assist, citation, true)}>
              人工核对后采用
            </Button>
          )}
          {spec.hasChecks ? <AssistChecksList checks={assist?.checks} /> : null}
        </section>
      )}

    </div>
  );
}
