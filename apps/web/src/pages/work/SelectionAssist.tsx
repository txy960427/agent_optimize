import {useAssistPreviewContext,useAssistRuntime} from "../../api/assistSettings";
import {AssistConfigNotice} from "../../components/AssistConfigNotice";
import { type CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import { AssistReferences } from "../../components/AssistReferences";
import { useAssistRequestScope } from "../../components/useAssistRequestScope";
import { usePersistedAssistPanel } from "../../components/usePersistedAssistPanel";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AssistContextProps } from "@agent-optimize/shared/assist-verdict.mjs";
import { Sparkles } from "lucide-react";
import {
  DEFAULT_SELECTION_CRITERIA_TEXT,
  applySelectionAssistToForm,
  normalizeLocateIssue,
  requireLocateIssue,
  summarizeSelectionMaterials,
  type SelectionAssistResult,
} from "@agent-optimize/shared/assist-selection.mjs";
import {
  summarizeStepBackground,
  withStepBackground,
} from "@agent-optimize/shared/assist-step-background.mjs";
import type {
  DeskInputBreakdown,
  DeskSelectionBreakdown,
  DeskStepOutput,
} from "../../domain/decision-desk";
import {
  fetchAssistStatus,
  judgeSelectionInput,
  type AssistPromptPayload,
  type AssistStatus,
} from "../../api/assistLocate";
import { Button } from "../../components/ui";

const decisionLabels: Record<string, string> = {
  yes: "是",
  no: "否",
  unknown: "证据不足",
  na: "不适用",
};

const faultLabels: Record<string, string> = {
  skill: "Skill 约束选用",
  tool: "直连工具源内容",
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
  selectionBreakdown: DeskSelectionBreakdown;
  inputBreakdown?: DeskInputBreakdown;
  stepOutput?: DeskStepOutput;
  autoStart?: boolean;
  onApply: (next: {
    draft: "yes" | "no" | "unknown" | "na";
    note: string;
    selectionFault: "" | "skill" | "tool";
  }) => void;
};

export function SelectionAssist({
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
  selectionBreakdown,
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
  const [assist, setAssist] = useState<SelectionAssistResult | null>(null);
  const autoStarted = useRef(false);
  const materials = useMemo(
    () =>
      withStepBackground(
        summarizeSelectionMaterials(selectionBreakdown),
        summarizeStepBackground({ inputBreakdown, stepOutput }),
      ),
    [selectionBreakdown, inputBreakdown, stepOutput],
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

  useAssistPreviewContext("H3",{issueBrief,sessionId,traceId,stepLabel,stepIndex,stepCount,observationName,sourceContext,traceStepsJson,sessionNeighborsJson,cascadePriorJson,materials});
  const scope = JSON.stringify({issueBrief,traceId,sessionId,stepIndex,stepLabel,stepCount,observationName,sourceContext,traceStepsJson,sessionNeighborsJson,cascadePriorJson,materials});
  const requestScope = useAssistRequestScope(scope);
  const persistence = usePersistedAssistPanel({
    nodeId: "H3",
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
      const result = saved.result as SelectionAssistResult;
      setAssist(result);
      setCitation(saved.citation);
      setPromptPayload(saved.prompt);
      setRawPayload(saved.raw || "");
      setAskUser(saved.askUser || result?.askUser || "");
      setApplied(saved.applied);
      setOpen(true);
      return;
    }
    setAssist(null);
    setCitation(undefined);
    setPromptPayload(undefined);
    setRawPayload("");
    setApplied(false);
    setAskUser("");
  }, [persistence.hydrate]);

  useEffect(() => {
    if (persistence.hydrate.status !== "ready") return;
    const saved = persistence.hydrate.value;
    if (!saved.applied || saved.askUser) return;
    const result = saved.result as SelectionAssistResult;
    if (!result || result.askUser) return;
    const token = `${persistence.stepKey}:${saved.savedAt}`;
    if (restoredApplyRef.current === token) return;
    restoredApplyRef.current = token;
    const form = applySelectionAssistToForm(result);
    if (form.applied && form.draft) {
      onApply({
        draft: form.draft,
        note: form.note,
        selectionFault: form.selectionFault,
      });
    }
  }, [persistence.hydrate, persistence.stepKey, onApply]);

  function applyResult(result: SelectionAssistResult, context?: CitationContext, manual = false) {
    if (result.askUser) return;
      const form = applySelectionAssistToForm(result);
      if (form.applied && form.draft) {
        onApply({
          draft: form.draft,
          note: form.note,
          selectionFault: form.selectionFault,
        });
        setApplied(true);
        if (manual) {
          persistence.persist({
            result,
            citation: context,
            prompt: promptPayload,
            raw: rawPayload,
            applied: true,
          });
        }
        if (context && context.mode !== "off") onCitationAccepted?.("H3", context, manual ? "manual" : "automatic");
      }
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
    try {
      const response = await judgeSelectionInput({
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
        criteriaText: DEFAULT_SELECTION_CRITERIA_TEXT,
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

  const showPanel =
    open &&
    (!normalizeLocateIssue(issueBrief) || !!error || !!assist || !!askUser);

  return (
    <div className="pt-assist pt-gate-assist">
      <AssistConfigNotice stale={persistence.hydrate.status==="stale"?persistence.hydrate.value:undefined}/>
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
              : "根据本步选用与问题与预期，建议是否合理；已填写问题与预期时直接开始")
          }
          onClick={onMainClick}
        >
          <Sparkles size={14} />
          {loading
            ? "判断中…"
            : configured
              ? "AI辅助判断"
              : "AI辅助判断 · 尚未配置"}
        </Button>
        {status?.mode === "mock" && <span className="pt-assist-mode">当前 mock 模式</span>}
      </div>

      {showPanel && (
        <section className="pt-assist-panel" aria-label="辅助判断能力选用">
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
                  selectionFaultLabel:
                    assist?.decision === "no" && assist.selectionFault
                      ? (faultLabels[assist.selectionFault] ?? assist.selectionFault)
                      : undefined,
                  nodeLabel: "选用",
                  prompt: promptPayload,
                  raw: rawPayload,
                }}
              />
            </p>
          )}
          {assist && !assist.askUser ? (
            <p className="pt-gate-assist-verdict" aria-live="polite">
              已写入：
              <strong>{decisionLabels[assist.decision] ?? assist.decision}</strong>
              {assist.decision === "no" && assist.selectionFault ? (
                <span>· {faultLabels[assist.selectionFault] ?? assist.selectionFault}</span>
              ) : null}
              <span>{applied ? "· 理由已填入判断依据" : "· 请先核对依据"}</span>
              <AssistReferences
                compact
                context={citation}
                onLocate={onLocateSource}
                canLocate={canLocateSource}
                evidence={{
                  decisionLabel: assist ? (decisionLabels[assist.decision] ?? assist.decision) : askUser ? "待补充" : undefined,
                  reason: assist?.reason,
                  askUser: askUser || assist?.askUser,
                  selectionFaultLabel:
                    assist?.decision === "no" && assist.selectionFault
                      ? (faultLabels[assist.selectionFault] ?? assist.selectionFault)
                      : undefined,
                  nodeLabel: "选用",
                  prompt: promptPayload,
                  raw: rawPayload,
                }}
              />
            </p>
          ) : null}
        </section>
      )}

    </div>
  );
}
