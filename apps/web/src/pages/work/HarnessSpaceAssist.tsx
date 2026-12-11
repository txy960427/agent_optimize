import {useAssistPreviewContext,useAssistRuntime} from "../../api/assistSettings";
import type { AssistContextProps } from "@agent-optimize/shared/assist-verdict.mjs";
import { type CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import { AssistReferences } from "../../components/AssistReferences";
import { useAssistRequestScope } from "../../components/useAssistRequestScope";
import { usePersistedAssistPanel } from "../../components/usePersistedAssistPanel";
import { useEffect, useMemo, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import {
  DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
  applyHarnessSpaceAssistToForm,
  normalizeLocateIssue,
  requireLocateIssue,
  summarizeHarnessSpaceMaterials,
  type HarnessSpaceAssistResult,
  type HarnessSpaceObject,
} from "@agent-optimize/shared/assist-harness-space.mjs";
import {
  summarizeStepBackground,
  withStepBackground,
} from "@agent-optimize/shared/assist-step-background.mjs";
import type {
  DeskDecisionBreakdown,
  DeskInputBreakdown,
  DeskStepOutput,
} from "../../domain/decision-desk";
import { decisionSideJudgment } from "../../domain/data";
import {
  fetchAssistStatus,
  judgeHarnessSpaceInput,
  type AssistPromptPayload,
  type AssistStatus,
} from "../../api/assistLocate";
import { Button } from "../../components/ui";

const decisionLabels: Record<string, string> = {
  yes: "是",
  no: "否",
  unknown: "证据不足",
};

type Props = AssistContextProps & {
  enabled: boolean;
  issueBrief: string;
  sessionId?: string;
  traceId: string;
  stepLabel: string;
  stepKey?: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  traceStepsJson?: unknown;
  sessionNeighborsJson?: unknown;
  cascadePriorJson?: unknown;
  decisionBreakdown: DeskDecisionBreakdown;
  inputBreakdown?: DeskInputBreakdown;
  stepOutput?: DeskStepOutput;
  autoStart?: boolean;
  onApply: (next: {
    secondary: { object: HarnessSpaceObject; note: string } | null;
  }) => void;
};

/** 旁挂面板：模型判断答否后，判断动手改模型前 harness 侧是否还有低成本改进可试；判是记一个次优化对象。 */
export function HarnessSpaceAssist({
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
  decisionBreakdown,
  inputBreakdown,
  stepOutput,
  autoStart = false,
  onApply,
}: Props) {
  const runtime=useAssistRuntime();
  const [status, setStatus] = useState<AssistStatus | null>(null);
  const [open, setOpen] = useState(!!autoStart);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [askUser, setAskUser] = useState("");
  const [citation, setCitation] = useState<CitationContext | undefined>();
  const [applied, setApplied] = useState(false);
  const [promptPayload, setPromptPayload] = useState<AssistPromptPayload>();
  const [rawPayload, setRawPayload] = useState("");
  const [assist, setAssist] = useState<HarnessSpaceAssistResult | null>(null);
  const [objectChoice, setObjectChoice] = useState<HarnessSpaceObject | "">("");
  const autoStarted = useRef(false);
  const materials = useMemo(
    () =>
      withStepBackground(
        summarizeHarnessSpaceMaterials({ decisionBreakdown, inputBreakdown }),
        summarizeStepBackground({ inputBreakdown, stepOutput }),
      ),
    [decisionBreakdown, inputBreakdown, stepOutput],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchAssistStatus(controller.signal)
      .then(setStatus)
      .catch(() => setStatus({ configured: false, mode: "off", model: null }));
    return () => controller.abort();
  }, []);

  const configured = runtime.loaded?runtime.configured:!!status?.configured;
  const disabledReason = configured
    ? ""
    : "LLM辅助判断尚未配置。请在统一 AI 配置中设置模型，保存并重新加载。";

  useAssistPreviewContext("D2S",{issueBrief,sessionId,traceId,stepLabel,stepIndex,stepCount,observationName,sourceContext,traceStepsJson,sessionNeighborsJson,cascadePriorJson,materials});
  const scope = JSON.stringify({issueBrief,traceId,sessionId,stepIndex,stepLabel,stepCount,observationName,sourceContext,traceStepsJson,sessionNeighborsJson,cascadePriorJson,materials});
  const requestScope = useAssistRequestScope(scope);
  const persistence = usePersistedAssistPanel({
    nodeId: "D2S",
    traceId,
    stepKey,
    stepIndex,
    scope,
  });
  const restoredApplyRef = useRef<string>("");

  useEffect(() => {
    if (persistence.hydrate.status === "pending") return;
    setLoading(false);
    setError("");
    if (persistence.hydrate.status === "ready") {
      const saved = persistence.hydrate.value;
      const result = saved.result as HarnessSpaceAssistResult;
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

  useEffect(() => {
    if (persistence.hydrate.status !== "ready") return;
    const saved = persistence.hydrate.value;
    if (!saved.applied || saved.askUser) return;
    const result = saved.result as HarnessSpaceAssistResult;
    if (!result || result.askUser) return;
    const token = `${persistence.stepKey}:${saved.savedAt}`;
    if (restoredApplyRef.current === token) return;
    restoredApplyRef.current = token;
    const form = applyHarnessSpaceAssistToForm(result);
    onApply({
      secondary: form.secondary
        ? { object: form.secondary, note: form.note }
        : null,
    });
  }, [persistence.hydrate, persistence.stepKey, onApply]);

  function applyResult(result: HarnessSpaceAssistResult, context?: CitationContext, manual = false) {
    if (result.askUser) return;
    const form = applyHarnessSpaceAssistToForm(result);
    onApply({
      secondary: form.secondary
        ? { object: form.secondary, note: form.note }
        : null,
    });
    setApplied(true);
    setObjectChoice(form.secondary ?? "");
    if (manual) {
      persistence.persist({
        result,
        citation: context,
        prompt: promptPayload,
        raw: rawPayload,
        applied: true,
      });
    }
    if (context && context.mode !== "off") onCitationAccepted?.("D2S", context, manual ? "manual" : "automatic");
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
      const response = await judgeHarnessSpaceInput({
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
        criteriaText: DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
        materials,
      });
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
        persistence.persist({
          result: response.result,
          askUser: response.result.askUser,
          citation: response.citationContext,
          prompt: response.prompt,
          raw: response.raw || "",
          applied: false,
        });
        return;
      }
      persistence.persist({
        result: response.result,
        citation: response.citationContext,
        prompt: response.prompt,
        raw: response.raw || "",
        applied: true,
      });
      applyResult(response.result, response.citationContext);
    } catch (reason) {
      if (requestScope.isCurrent(ticket)) setError(String((reason as Error)?.message ?? reason));
    } finally {
      if (requestScope.isCurrent(ticket)) setLoading(false);
    }
  }

  useEffect(() => {
    if (!autoStart || autoStarted.current) return;
    if (persistence.hydrate.status === "pending") return;
    if (persistence.hydrate.status === "ready") {
      autoStarted.current = true;
      return;
    }
    if (!configured || !enabled || !normalizeLocateIssue(issueBrief)) return;
    autoStarted.current = true;
    setOpen(true);
    void runJudge();
  }, [autoStart, configured, enabled, issueBrief, persistence.hydrate.status]);

  function onMainClick() {
    if (!configured || !enabled || loading) return;
    setOpen(true);
    if (!normalizeLocateIssue(issueBrief)) return;
    void runJudge();
  }

  function chooseObject(object: HarnessSpaceObject) {
    if (!assist || assist.decision !== "yes") return;
    setObjectChoice(object);
    setApplied(true);
    onApply({ secondary: { object, note: assist.reason || "" } });
  }

  function clearSecondary() {
    setApplied(false);
    onApply({ secondary: null });
  }

  const showPanel =
    open &&
    (!normalizeLocateIssue(issueBrief) || !!error || !!assist || !!askUser);

  return (
    <div className="pt-assist pt-harness-space-assist">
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
              : "模型判断已判否；判断动手改模型前，harness 侧是否还有低成本改进可试；已填写问题与预期时直接开始")
          }
          onClick={onMainClick}
        >
          <Sparkles size={14} />
          {loading
            ? "旁挂判断中…"
            : configured
              ? "AI辅助旁挂判断"
              : "AI辅助旁挂判断 · 尚未配置"}
        </Button>
        {status?.mode === "mock" && <span className="pt-assist-mode">当前 mock 模式</span>}
      </div>

      {showPanel && (
        <section className="pt-assist-panel" aria-label="harness是否有优化空间旁挂判断">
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
                  decisionLabel: assist ? (decisionLabels[assist.decision] ?? assist.decision) : askUser ? "待补充" : undefined,
                  reason: assist?.reason,
                  askUser: askUser || assist?.askUser,
                  nodeLabel: "harness是否有优化空间",
                  prompt: promptPayload,
                  raw: rawPayload,
                }}
              />
            </p>
          )}
          {assist && !assist.askUser ? (
            <>
              <p className="pt-gate-assist-verdict" aria-live="polite">
                {applied ? "已写入：" : "建议结果："}
                <strong>{decisionLabels[assist.decision] ?? assist.decision}</strong>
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
                    decisionLabel: decisionLabels[assist.decision] ?? assist.decision,
                    reason: assist.reason,
                    askUser: assist.askUser,
                    nodeLabel: "harness是否有优化空间",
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
          ) : null}
        </section>
      )}

    </div>
  );
}
