import {useAssistPreviewContext,useAssistRuntime} from "../../api/assistSettings";
import {AssistConfigNotice} from "../../components/AssistConfigNotice";
import type { LocateStepResult } from "@agent-optimize/shared/assist-locate-step.mjs";
import {
  canApplyCitations,
  citationsForCandidate,
  type CitationContext,
} from "@agent-optimize/shared/assist-sources.mjs";
import { useAssistRequestScope } from "../../components/useAssistRequestScope";
import { usePersistedLocateResult } from "../../components/usePersistedLocateResult";
import { archiveLocatorCitation } from "../../domain/assist-source-storage";
import { sourceQuery } from "../../api/realData";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pencil, Sparkles } from "lucide-react";
import {
  normalizeLocateIssue,
  readAssistIssue,
  requireLocateIssue,
  resolveLocateStepFocus,
  summarizeStepsForAssist,
  writeAssistIssue,
} from "@agent-optimize/shared/assist-locate-step.mjs";
import type { AssistStepSummary } from "@agent-optimize/shared/assist-locate-step.mjs";
import {
  fetchAssistStatus,
  locateTraceStep,
  type AssistPromptPayload,
  type AssistStatus,
} from "../../api/assistLocate";
import { Button, Modal } from "../../components/ui";
import type { LocateEvidenceDetail } from "../../components/LocateEvidenceModal";

export type StepAssistRecommend = {
  citationContext?: CitationContext;
  acceptedBy?: "manual" | "automatic";
  positionKey: string;
  reason: string;
  entryUsed: string;
  evidence?: LocateEvidenceDetail;
  switchCandidate?: (index: number) => Promise<void>;
};

type Props = {
  traceId: string;
  sessionId?: string;
  steps: AssistStepSummary[];
  requestPreview?: string;
  outputPreview?: string;
  onRecommendStep: (pick: StepAssistRecommend) => void;
  onIssueChange?: (issue: string) => void;
};

export function TraceAssistLocate({
  traceId,
  sessionId = "",
  steps,
  requestPreview = "",
  outputPreview = "",
  onRecommendStep,
  onIssueChange,
}: Props) {
  const runtime=useAssistRuntime();
  const [status, setStatus] = useState<AssistStatus | null>(null);
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueIntent, setIssueIntent] = useState<"start" | "edit">("edit");
  const [issue, setIssue] = useState("");
  const [draftIssue, setDraftIssue] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [askUser, setAskUser] = useState("");
  const [result, setResult] = useState<LocateStepResult>();
  const [citation, setCitation] = useState<CitationContext>();
  const [promptPayload, setPromptPayload] = useState<AssistPromptPayload>();
  const [rawPayload, setRawPayload] = useState("");
  const summary = useMemo(() => summarizeStepsForAssist(steps), [steps]);

  useEffect(() => {
    const controller = new AbortController();
    fetchAssistStatus(controller.signal)
      .then(setStatus)
      .catch(() =>
        setStatus({ configured: false, mode: "off", model: null }),
      );
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const saved = readAssistIssue(window.localStorage, sessionId);
    setIssue(saved);
    onIssueChange?.(saved);
  }, [sessionId, traceId, onIssueChange]);

  function commitIssue(value: string) {
    const text = normalizeLocateIssue(value);
    setIssue(text);
    if (text) writeAssistIssue(window.localStorage, { sessionId, issue: text });
    onIssueChange?.(text);
    return text;
  }

  useAssistPreviewContext("locate-step",{issue,traceId,steps:summary,requestPreview,outputPreview});
  const scope = JSON.stringify([
    issue,
    traceId,
    summary,
    requestPreview,
    outputPreview,
  ]);
  const requestScope = useAssistRequestScope(scope);
  const persistence = usePersistedLocateResult({
    kind: "locate-step",
    ownerId: traceId,
    scope,
  });
  const restoredApplyRef = useRef("");

  useEffect(() => {
    if (persistence.hydrate.status === "pending") return;
    setLoading(false);
    setError("");
    if (persistence.hydrate.status === "ready") {
      const saved = persistence.hydrate.value;
      const nextResult = saved.result as LocateStepResult;
      setResult(nextResult);
      setCitation(saved.citation);
      setPromptPayload(saved.prompt);
      setRawPayload(saved.raw || "");
      setAskUser(saved.askUser || nextResult?.askUser || "");
      return;
    }
    setResult(undefined);
    setCitation(undefined);
    setPromptPayload(undefined);
    setRawPayload("");
    setAskUser("");
  }, [persistence.hydrate]);

  useEffect(() => {
    if (persistence.hydrate.status !== "ready") return;
    const saved = persistence.hydrate.value;
    if (!saved.applied || saved.askUser) return;
    const nextResult = saved.result as LocateStepResult;
    if (!nextResult?.candidates?.length || nextResult.askUser) return;
    const index =
      typeof saved.candidateIndex === "number" ? saved.candidateIndex : 0;
    const candidate = nextResult.candidates[index];
    if (!candidate) return;
    const token = `${traceId}:${saved.savedAt}:${index}`;
    if (restoredApplyRef.current === token) return;
    restoredApplyRef.current = token;
    void recommend(
      candidate,
      index,
      true,
      saved.citation,
      requestScope.begin(),
      nextResult,
      saved.prompt,
      saved.raw || "",
      { skipPersist: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persistence.hydrate, traceId]);

  function buildEvidence(
    nextResult: LocateStepResult,
    index: number,
    nextCitation?: CitationContext,
    nextPrompt?: AssistPromptPayload,
    nextRaw = "",
  ): LocateEvidenceDetail {
    return {
      candidates: nextResult.candidates.map((item) => ({
        key: item.positionKey,
        role: item.role,
        confidence: item.confidence,
        reason: item.reason,
        targetLabel: `步骤 ${item.stepIndex}`,
        targetTitle: item.positionKey,
      })),
      candidateIndex: index,
      citationContext: nextCitation,
      prompt: nextPrompt,
      raw: nextRaw,
      askUser: nextResult.askUser,
    };
  }

  async function recommend(
    candidate: LocateStepResult["candidates"][number],
    index: number,
    manual = false,
    context = citation,
    ticket = requestScope.begin(),
    nextResult = result,
    nextPrompt = promptPayload,
    nextRaw = rawPayload,
    options?: { skipPersist?: boolean },
  ) {
    if (!nextResult) return;
    if (!manual && !canApplyCitations(context, index)) return;
    const selected = citationsForCandidate(context, index);
    setLoading(true);
    const record =
      selected && selected.mode !== "off"
        ? await archiveLocatorCitation(
            traceId,
            sourceQuery(),
            "locate-step",
            selected,
            manual ? "manual" : "automatic",
          )
        : null;
    if (!requestScope.isCurrent(ticket)) return;
    setLoading(false);
    if (record?.error) setError(record.error);
    if (!options?.skipPersist) {
      persistence.persist({
        result: nextResult,
        askUser: nextResult.askUser || "",
        citation: context,
        prompt: nextPrompt,
        raw: nextRaw,
        applied: true,
        candidateIndex: index,
      });
    }
    const evidence = buildEvidence(nextResult, index, context, nextPrompt, nextRaw);
    onRecommendStep({
      positionKey: candidate.positionKey,
      reason: candidate.reason || "AI未给出单独理由。",
      citationContext: selected,
      acceptedBy: manual ? "manual" : "automatic",
      entryUsed: nextResult.entryUsed || "compare",
      evidence,
      switchCandidate: (nextIndex) =>
        switchToCandidate(nextIndex, nextResult, context, nextPrompt, nextRaw),
    });
  }

  async function switchToCandidate(
    index: number,
    nextResult = result,
    context = citation,
    nextPrompt = promptPayload,
    nextRaw = rawPayload,
  ) {
    const candidate = nextResult?.candidates[index];
    if (!candidate) return;
    const ticket = requestScope.begin();
    await recommend(
      candidate,
      index,
      true,
      context,
      ticket,
      nextResult,
      nextPrompt,
      nextRaw,
    );
  }

  const configured = runtime.loaded?runtime.configured:!!status?.configured;
  const disabledReason = configured
    ? ""
    : "LLM辅助定位尚未配置。请在服务端打开辅助模型后重启 API。密钥只留在服务端。";

  async function runLocate(nextIssue = issue) {
    if (!configured) return;
    const issueError = requireLocateIssue(nextIssue);
    if (issueError) {
      setError(issueError);
      return;
    }
    const issueText = normalizeLocateIssue(nextIssue);
    writeAssistIssue(window.localStorage, { sessionId, issue: issueText });
    const ticket = requestScope.begin();
    setResult(undefined);
    setCitation(undefined);
    setPromptPayload(undefined);
    setRawPayload("");
    setLoading(true);
    setError("");
    setAskUser("");
    try {
      const response = await locateTraceStep({
        traceId,
        signal: ticket.signal,
        issue: issueText,
        steps: summary,
        requestPreview,
        outputPreview,
      });
      if (!requestScope.isCurrent(ticket)) return;
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setResult(response.result);
      setCitation(response.citationContext);
      setPromptPayload(response.prompt);
      setRawPayload(response.raw);
      if (response.result.askUser) {
        setAskUser(response.result.askUser);
        persistence.persist({
          result: response.result,
          askUser: response.result.askUser,
          citation: response.citationContext,
          prompt: response.prompt,
          raw: response.raw,
          applied: false,
        });
        return;
      }
      const focus = resolveLocateStepFocus(response.result, summary);
      if (!focus?.positionKey) {
        setError("AI没有给出可标出的步骤。");
        return;
      }
      const matched =
        response.result.candidates.find(
          (item) => item.positionKey === focus.positionKey,
        ) ?? response.result.candidates[0];
      const index = response.result.candidates.indexOf(matched!);
      if (!matched || index < 0) {
        setError("AI没有给出可标出的步骤。");
        return;
      }
      const auto = canApplyCitations(response.citationContext, index);
      if (requestScope.isCurrent(ticket)) {
        await recommend(
          matched,
          index,
          !auto,
          response.citationContext,
          ticket,
          response.result,
          response.prompt,
          response.raw,
        );
      }
    } catch (reason) {
      if (!requestScope.isCurrent(ticket)) return;
      const message = String((reason as Error)?.message ?? reason);
      if (
        (reason as Error)?.name === "AbortError" ||
        /operation was aborted|aborted/i.test(message)
      ) {
        return;
      }
      setError(message);
    } finally {
      if (requestScope.isCurrent(ticket)) setLoading(false);
    }
  }

  function openIssueModal(intent: "start" | "edit") {
    setDraftIssue(issue);
    setIssueIntent(intent);
    setError("");
    setIssueOpen(true);
  }

  function onMainClick() {
    if (!configured || summary.length === 0 || loading) return;
    if (!normalizeLocateIssue(issue)) {
      openIssueModal("start");
      return;
    }
    void runLocate(issue);
  }

  function saveIssueOnly() {
    const text = commitIssue(draftIssue);
    if (!text) {
      setError(requireLocateIssue(draftIssue) || "请先填写问题与预期。");
      return;
    }
    setError("");
    setIssueOpen(false);
  }

  function startFromModal() {
    const text = commitIssue(draftIssue);
    if (!text) {
      setError(requireLocateIssue(draftIssue) || "请先填写问题与预期。");
      return;
    }
    setError("");
    setIssueOpen(false);
    // 等 issue 写入 state、scope 稳定后再跑，避免刚 begin 就被 abort
    window.setTimeout(() => void runLocate(text), 0);
  }

  return (
    <div className="tw-assist">
      <AssistConfigNotice stale={persistence.hydrate.status==="stale"?persistence.hydrate.value:undefined}/>
      <div className="tw-assist-actions">
        <Button
          type="button"
          variant={loading ? "primary" : "secondary"}
          className={loading ? "is-loading" : ""}
          disabled={!configured || summary.length === 0 || loading}
          title={
            disabledReason ||
            (summary.length === 0
              ? "当前运行段没有可定位步骤"
              : "用辅助AI在步骤里标出关键异常起点；已填写问题与预期时直接开始")
          }
          onClick={onMainClick}
        >
          <Sparkles size={14} />
          {loading
            ? "定位中…"
            : configured
              ? "AI辅助定位步骤"
              : "AI辅助定位 · 未配置"}
        </Button>
        <button
          type="button"
          className="tw-assist-config"
          onClick={() => openIssueModal("edit")}
          title="查看或修改问题与预期"
        >
          <Pencil size={14} />
          问题与预期
        </button>
      </div>

      {error && !issueOpen ? (
        <p className="tw-assist-error" role="alert">
          {error}
        </p>
      ) : null}
      {askUser && !issueOpen ? (
        <p className="tw-assist-ask">需要补充：{askUser}</p>
      ) : null}
      {status?.mode === "mock" && loading ? (
        <p className="tw-assist-mode">当前 mock 模式</p>
      ) : null}

      <Modal title="问题与预期" open={issueOpen} onOpenChange={setIssueOpen}>
        <div className="tw-assist-prompt dialog-body">
          <textarea
            rows={4}
            value={draftIssue}
            required
            aria-required="true"
            aria-label="问题与预期"
            onChange={(event) => setDraftIssue(event.target.value)}
            placeholder="例如：希望直接前台打开，不要只后台加载"
          />
          {error && issueOpen ? (
            <p className="tw-assist-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="tw-assist-run">
            {issueIntent === "start" ? (
              <Button
                type="button"
                disabled={!configured || summary.length === 0}
                onClick={startFromModal}
              >
                开始定位
              </Button>
            ) : (
              <Button type="button" onClick={saveIssueOnly}>
                保存
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
