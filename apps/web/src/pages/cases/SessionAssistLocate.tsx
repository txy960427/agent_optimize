import {useAssistPreviewContext,useAssistRuntime} from "../../api/assistSettings";
import {AssistConfigNotice} from "../../components/AssistConfigNotice";
import type { LocateResult } from "@agent-optimize/shared/assist-locate-trace.mjs";
import {
  canApplyCitations,
  citationsForCandidate,
  type CitationContext,
} from "@agent-optimize/shared/assist-sources.mjs";
import { useAssistRequestScope } from "../../components/useAssistRequestScope";
import { usePersistedLocateResult } from "../../components/usePersistedLocateResult";
import { archiveLocatorCitation } from "../../domain/assist-source-storage";
import { sourceQuery } from "../../api/realData";
import { useEffect, useRef, useState } from "react";
import { Pencil, Sparkles } from "lucide-react";
import {
  normalizeLocateIssue,
  requireLocateIssue,
  resolveLocateFocus,
} from "@agent-optimize/shared/assist-locate-trace.mjs";
import {
  readAssistIssue,
  writeAssistIssue,
} from '@agent-optimize/shared/assist-locate-step.mjs';
import {
  fetchAssistStatus,
  locateSessionTrace,
  type AssistPromptPayload,
  type AssistStatus,
} from "../../api/assistLocate";
import type { TraceSummary } from "../../api/realData";
import { Button, Modal } from "../../components/ui";
import type { LocateEvidenceDetail } from "./LocateEvidenceModal";

export type AssistRecommend = {
  citationContext?: CitationContext;
  acceptedBy?: "manual" | "automatic";
  traceId: string;
  reason: string;
  evidence?: LocateEvidenceDetail;
  switchCandidate?: (index: number) => Promise<void>;
};

type Props = {
  sessionId: string;
  traces: TraceSummary[];
  onRecommendTrace: (pick: AssistRecommend) => void;
  onIssueChange?: (issue: string) => void;
};

export function SessionAssistLocate({
  sessionId,
  traces,
  onRecommendTrace,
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
  const [result, setResult] = useState<LocateResult>();
  const [citation, setCitation] = useState<CitationContext>();
  const [promptPayload, setPromptPayload] = useState<AssistPromptPayload>();
  const [rawPayload, setRawPayload] = useState("");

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
  }, [sessionId, onIssueChange]);

  function commitIssue(value: string) {
    const text = normalizeLocateIssue(value);
    setIssue(text);
    if (text) writeAssistIssue(window.localStorage, { sessionId, issue: text });
    onIssueChange?.(text);
    return text;
  }

  // 只用稳定身份做失效范围，避免 traces 对象引用抖动把进行中的定位 abort 掉
  useAssistPreviewContext("locate-trace",{issue:normalizeLocateIssue(issue),sessionId,traces});
  const scope = JSON.stringify([
    normalizeLocateIssue(issue),
    sessionId,
    traces.map((row) => [row.id,row.input,row.output]),
  ]);
  const requestScope = useAssistRequestScope(scope);
  const persistence = usePersistedLocateResult({
    kind: "locate-trace",
    ownerId: sessionId,
    scope,
  });
  const restoredApplyRef = useRef("");

  useEffect(() => {
    if (persistence.hydrate.status === "pending") return;
    setLoading(false);
    setError("");
    if (persistence.hydrate.status === "ready") {
      const saved = persistence.hydrate.value;
      const nextResult = saved.result as LocateResult;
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
    const nextResult = saved.result as LocateResult;
    if (!nextResult?.candidates?.length || nextResult.askUser) return;
    const index =
      typeof saved.candidateIndex === "number" ? saved.candidateIndex : 0;
    const candidate = nextResult.candidates[index];
    if (!candidate) return;
    const token = `${sessionId}:${saved.savedAt}:${index}`;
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
    // recommend 依赖稳定后的 hydrate；刻意不列入 recommend 本体
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persistence.hydrate, sessionId]);

  function buildEvidence(
    nextResult: LocateResult,
    index: number,
    nextCitation?: CitationContext,
    nextPrompt?: AssistPromptPayload,
    nextRaw = "",
  ): LocateEvidenceDetail {
    return {
      candidates: nextResult.candidates.map((item) => ({
        key: item.traceId,
        role: item.role,
        confidence: item.confidence,
        reason: item.reason,
        targetLabel: `Trace ${item.traceId.slice(0, 10)}${item.traceId.length > 10 ? "…" : ""}`,
        targetTitle: item.traceId,
      })),
      candidateIndex: index,
      citationContext: nextCitation,
      prompt: nextPrompt,
      raw: nextRaw,
      askUser: nextResult.askUser,
    };
  }

  async function recommend(
    candidate: LocateResult["candidates"][number],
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
            candidate.traceId,
            sourceQuery(),
            "locate-trace",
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
    onRecommendTrace({
      traceId: candidate.traceId,
      reason: candidate.reason || "AI未给出单独理由。",
      citationContext: selected,
      acceptedBy: manual ? "manual" : "automatic",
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
    const ticket = requestScope.begin();
    setResult(undefined);
    setCitation(undefined);
    setPromptPayload(undefined);
    setRawPayload("");
    setLoading(true);
    setError("");
    setAskUser("");
    const issueText = normalizeLocateIssue(nextIssue);
    writeAssistIssue(window.localStorage, { sessionId, issue: issueText });
    try {
      const response = await locateSessionTrace({
        sessionId,
        signal: ticket.signal,
        issue: issueText,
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
      const focus = resolveLocateFocus(response.result, traces);
      if (!focus?.traceId) {
        setError("AI没有给出可标出的 Trace。");
        return;
      }
      const matched =
        response.result.candidates.find((item) => item.traceId === focus.traceId) ??
        response.result.candidates[0];
      const index = response.result.candidates.indexOf(matched!);
      if (!matched || index < 0) {
        setError("AI没有给出可标出的 Trace。");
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
        // 输入变更/卸载触发的取消不提示；真超时会走接口 JSON 错误文案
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
    if (!configured || loading) return;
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
    <div className="pt-assist">
      <AssistConfigNotice stale={persistence.hydrate.status==="stale"?persistence.hydrate.value:undefined}/>
      <div className="pt-assist-actions">
        <Button
          type="button"
          variant={loading ? "primary" : "secondary"}
          className={loading ? "is-loading" : ""}
          disabled={!configured || loading}
          title={
            disabledReason ||
            "用辅助AI在会话里标出首条偏离的 Trace；已填写问题与预期时直接开始"
          }
          onClick={onMainClick}
        >
          <Sparkles size={14} />
          {loading
            ? "定位中…"
            : configured
              ? "AI辅助定位Trace"
              : "AI辅助定位 · 未配置"}
        </Button>
        <button
          type="button"
          className="pt-assist-config"
          onClick={() => openIssueModal("edit")}
          title="查看或修改问题与预期"
        >
          <Pencil size={14} />
          问题与预期
        </button>
      </div>

      {error && !issueOpen ? (
        <p className="pt-assist-error" role="alert">
          {error}
        </p>
      ) : null}
      {askUser && !issueOpen ? (
        <p className="pt-assist-ask">需要补充：{askUser}</p>
      ) : null}
      {status?.mode === "mock" && loading ? (
        <p className="pt-assist-mode">当前 mock 模式</p>
      ) : null}

      <Modal title="问题与预期" open={issueOpen} onOpenChange={setIssueOpen}>
        <div className="pt-assist-prompt dialog-body">
          <textarea
            rows={4}
            value={draftIssue}
            required
            aria-required="true"
            aria-label="问题与预期"
            onChange={(event) => setDraftIssue(event.target.value)}
            placeholder="例如：后来查选中检查不对，应返回当前真实选中"
          />
          {error && issueOpen ? (
            <p className="pt-assist-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="pt-assist-run">
            {issueIntent === "start" ? (
              <Button type="button" disabled={!configured} onClick={startFromModal}>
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

export function focusSessionTrace(traceId: string) {
  const node = document.querySelector(
    `[data-trace-id="${CSS.escape(traceId)}"]`,
  ) as HTMLElement | null;
  if (!node) return;
  node.scrollIntoView({ block: "nearest", behavior: "smooth" });
  node.classList.remove("is-assist-focus");
  void node.offsetWidth;
  node.classList.add("is-assist-focus");
  window.setTimeout(() => node.classList.remove("is-assist-focus"), 1600);
}
