import { useAssistPreviewContext, useAssistRuntime } from "../../api/assistSettings";
import { AssistConfigNotice } from "../../components/AssistConfigNotice";
import { type CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import { AssistReferences } from "../../components/AssistReferences";
import { useAssistRequestScope } from "../../components/useAssistRequestScope";
import { usePersistedAssistPanel } from "../../components/usePersistedAssistPanel";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AssistContextProps } from "@agent-optimize/shared/assist-verdict.mjs";
import { Sparkles } from "lucide-react";
import {
  DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
  applyHistoryActionAssistToForm,
  normalizeLocateIssue,
  requireLocateIssue,
  summarizeHistoryActionMaterials,
  type HistoryActionAssistResult,
} from "@agent-optimize/shared/assist-history-action.mjs";
import {
  summarizeStepBackground,
  withStepBackground,
} from "@agent-optimize/shared/assist-step-background.mjs";
import type {
  DeskHistoryActionBreakdown,
  DeskInputBreakdown,
  DeskStepOutput,
} from "../../domain/decision-desk";
import {
  fetchAssistStatus,
  judgeHistoryActionInput,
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
  historyActionBreakdown: DeskHistoryActionBreakdown;
  inputBreakdown?: DeskInputBreakdown;
  stepOutput?: DeskStepOutput;
  autoStart?: boolean;
  onApply: (next: {
    draft: "yes" | "no" | "unknown" | "na";
    note: string;
  }) => void;
};

function toHistoryActionInput(breakdown: DeskHistoryActionBreakdown) {
  return {
    calls: breakdown.calls.map((call) => ({
      name: call.name,
      argsText: call.argsText,
      resultText: call.result?.text,
      status: call.status,
    })),
    results: breakdown.results.map((item) => ({
      label: item.label,
      text: item.text,
      empty: item.empty,
    })),
    historyEmpty: breakdown.historyEmpty,
  };
}

export function HistoryActionAssist({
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
  historyActionBreakdown,
  inputBreakdown,
  stepOutput,
  autoStart = false,
  onApply,
}: Props) {
  const runtime = useAssistRuntime();
  const [status, setStatus] = useState<AssistStatus | null>(null);
  const [open, setOpen] = useState(!!autoStart);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [askUser, setAskUser] = useState("");
  const [citation, setCitation] = useState<CitationContext | undefined>();
  const [applied, setApplied] = useState(false);
  const [promptPayload, setPromptPayload] = useState<AssistPromptPayload>();
  const [rawPayload, setRawPayload] = useState("");
  const [assist, setAssist] = useState<HistoryActionAssistResult | null>(null);
  const autoStarted = useRef(false);
  const materials = useMemo(
    () =>
      withStepBackground(
        summarizeHistoryActionMaterials(toHistoryActionInput(historyActionBreakdown)),
        summarizeStepBackground({ inputBreakdown, stepOutput }),
      ),
    [historyActionBreakdown, inputBreakdown, stepOutput],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchAssistStatus(controller.signal)
      .then(setStatus)
      .catch(() => setStatus({ configured: false, mode: "off", model: null }));
    return () => controller.abort();
  }, []);

  const configured = runtime.loaded ? runtime.configured : !!status?.configured;
  const disabledReason = configured
    ? ""
    : "LLM辅助判断尚未配置。请在统一 AI 配置中设置模型，保存并重新加载。";

  useAssistPreviewContext("H1A", {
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
    nodeId: "H1A",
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
      const result = saved.result as HistoryActionAssistResult;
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
    const result = saved.result as HistoryActionAssistResult;
    if (!result || result.askUser) return;
    const token = `${persistence.stepKey}:${saved.savedAt}`;
    if (restoredApplyRef.current === token) return;
    restoredApplyRef.current = token;
    const form = applyHistoryActionAssistToForm(result);
    if (form.applied && form.draft) {
      onApply({ draft: form.draft, note: form.note });
    }
  }, [persistence.hydrate, persistence.stepKey, onApply]);

  function applyResult(
    result: HistoryActionAssistResult,
    context?: CitationContext,
    manual = false,
  ) {
    if (result.askUser) return;
    const form = applyHistoryActionAssistToForm(result);
    if (form.applied && form.draft) {
      onApply({
        draft: form.draft,
        note: form.note,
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
      if (context && context.mode !== "off")
        onCitationAccepted?.("H1A", context, manual ? "manual" : "automatic");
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
      const response = await judgeHistoryActionInput({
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
        criteriaText: DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
        materials,
        historyActionBreakdown: toHistoryActionInput(historyActionBreakdown),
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
      if (requestScope.isCurrent(ticket))
        setError(String((reason as Error)?.message ?? reason));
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
    open && (!normalizeLocateIssue(issueBrief) || !!error || !!assist || !!askUser);

  return (
    <div className="pt-assist pt-gate-assist">
      <AssistConfigNotice
        stale={
          persistence.hydrate.status === "stale" ? persistence.hydrate.value : undefined
        }
      />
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
              : "根据取回类调用与历史旁证，建议是否已发起取回；已填写问题与预期时直接开始")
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
        <section className="pt-assist-panel" aria-label="辅助判断历史取回发起">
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
                  decisionLabel: assist
                    ? (decisionLabels[assist.decision] ?? assist.decision)
                    : askUser
                      ? "待补充"
                      : undefined,
                  reason: assist?.reason,
                  askUser: askUser || assist?.askUser,
                  nodeLabel: "历史取回发起",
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
              <span>{applied ? "· 理由已填入判断依据" : "· 请先核对依据"}</span>
              <AssistReferences
                compact
                context={citation}
                onLocate={onLocateSource}
                canLocate={canLocateSource}
                evidence={{
                  decisionLabel: assist
                    ? (decisionLabels[assist.decision] ?? assist.decision)
                    : askUser
                      ? "待补充"
                      : undefined,
                  reason: assist?.reason,
                  askUser: askUser || assist?.askUser,
                  nodeLabel: "历史取回发起",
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