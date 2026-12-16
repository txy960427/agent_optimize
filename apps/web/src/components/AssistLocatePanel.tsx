import { useAssistPreviewContext, useAssistRuntime } from "../api/assistSettings";
import {
  canApplyCitations,
  citationsForCandidate,
  type CitationContext,
} from "@agent-optimize/shared/assist-sources.mjs";
import { useAssistRequestScope } from "./useAssistRequestScope";
import { usePersistedLocateResult } from "./usePersistedLocateResult";
import { archiveLocatorCitation } from "../domain/assist-source-storage";
import { sourceQuery } from "../api/realData";
import { useEffect, useRef, useState } from "react";
import { Pencil, Sparkles } from "lucide-react";
import {
  normalizeLocateIssue,
  readAssistIssue,
  requireLocateIssue,
  writeAssistIssue,
} from "@agent-optimize/shared/assist-locate-step.mjs";
import {
  fetchAssistStatus,
  type AssistPostResponse,
  type AssistPromptPayload,
  type AssistStatus,
} from "../api/assistLocate";
import { Button, Modal } from "./ui";
import type { LocateEvidenceDetail } from "./LocateEvidenceModal";

/** 两种定位模式共有的候选骨架（角色/置信度/理由） */
type AssistLocateCandidate = {
  role: string;
  confidence: string;
  reason: string;
};

/** 两种定位模式共有的结果骨架（候选列表 + 追问） */
type AssistLocateResult<TCandidate extends AssistLocateCandidate> = {
  candidates: TCandidate[];
  askUser: string | null;
};

/** 证据弹窗里每个候选的定位标示（键 + 展示名） */
type AssistLocateEvidenceEntry = {
  key: string;
  targetLabel: string;
  targetTitle: string;
};

/**
 * 定位面板规格：定位·会话与定位·步骤共用同一面板主体（AssistLocatePanel），
 * 两种模式的差异全部收在这张表里——持久化归属、按钮文案与提示语、
 * 请求调用与挑焦点、证据标示与推荐回调。规格由两个薄包装
 * （SessionAssistLocate / TraceAssistLocate）构造，面板行为对两种模式完全一致。
 */
export type AssistLocatePanelSpec<
  TResult extends AssistLocateResult<TCandidate>,
  TCandidate extends AssistLocateCandidate,
> = {
  /** 持久化种类：定位·会话=locate-trace，定位·步骤=locate-step */
  kind: "locate-trace" | "locate-step";
  /** 持久化与恢复应用的去重键：定位·会话=会话 id，定位·步骤=Trace id */
  ownerId: string;
  /** 问题与预期的存取键：两模式都用会话 id（步骤模式无会话时退回 Trace id） */
  issueOwnerId: string;
  /** 变化时重读已存问题：定位·会话=会话 id，定位·步骤=会话 id+Trace id */
  issueReloadKey: string;
  /** CSS 前缀：定位·会话=pt-assist，定位·步骤=tw-assist */
  cssPrefix: string;
  /** 是否有可定位对象（步骤模式无步骤时为 false，按钮禁用） */
  hasTargets: boolean;
  /** 配置后的主按钮文案 */
  buttonLabel: string;
  /** 配置后的主按钮提示语（空步骤等场景由包装算好整串传入） */
  buttonTitle: string;
  /** 问题弹窗占位示例 */
  placeholder: string;
  /** 预览上下文（问题在面板内部 state，故以问题为入参） */
  previewContext: (issue: string) => Record<string, unknown>;
  /** 失效范围材料（同上以问题为入参，面板负责 JSON.stringify） */
  scopeValue: (issue: string) => unknown[];
  /** 发起定位请求 */
  callLocate: (input: {
    signal: AbortSignal;
    issue: string;
  }) => Promise<AssistPostResponse<TResult>>;
  /** 从结果挑出要标出的候选；挑不出返回 null（面板统一报 focusError） */
  pickFocus: (result: TResult) => {
    candidate: TCandidate;
    index: number;
  } | null;
  /** 挑不出焦点时的错误文案 */
  focusError: string;
  /** 引用归档目标：定位·会话=候选 Trace id，定位·步骤=面板的 Trace id */
  archiveTarget: (candidate: TCandidate) => string;
  /** 证据弹窗里每个候选的标示 */
  evidenceEntry: (item: TCandidate) => AssistLocateEvidenceEntry;
  /** 推荐回调：包装把候选映射成各自页面的载荷 */
  emitRecommend: (pick: {
    candidate: TCandidate;
    result: TResult;
    selected: CitationContext | undefined;
    manual: boolean;
    evidence: LocateEvidenceDetail;
    switchCandidate: (index: number) => Promise<void>;
  }) => void;
  onIssueChange?: (issue: string) => void;
};

export function AssistLocatePanel<
  TResult extends AssistLocateResult<TCandidate>,
  TCandidate extends AssistLocateCandidate,
>({ spec }: { spec: AssistLocatePanelSpec<TResult, TCandidate> }) {
  const runtime = useAssistRuntime();
  const [status, setStatus] = useState<AssistStatus | null>(null);
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueIntent, setIssueIntent] = useState<"start" | "edit">("edit");
  const [issue, setIssue] = useState("");
  const [draftIssue, setDraftIssue] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [askUser, setAskUser] = useState("");
  const [result, setResult] = useState<TResult>();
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
    const saved = readAssistIssue(window.localStorage, spec.issueOwnerId);
    setIssue(saved);
    spec.onIssueChange?.(saved);
  }, [spec.issueReloadKey, spec.onIssueChange]);

  function commitIssue(value: string) {
    const text = normalizeLocateIssue(value);
    setIssue(text);
    if (text)
      writeAssistIssue(window.localStorage, {
        sessionId: spec.issueOwnerId,
        issue: text,
      });
    spec.onIssueChange?.(text);
    return text;
  }

  useAssistPreviewContext(spec.kind, spec.previewContext(issue));
  const scope = JSON.stringify(spec.scopeValue(issue));
  const requestScope = useAssistRequestScope(scope);
  const persistence = usePersistedLocateResult({
    kind: spec.kind,
    ownerId: spec.ownerId,
    scope,
  });
  const restoredApplyRef = useRef("");

  useEffect(() => {
    if (persistence.hydrate.status === "pending") return;
    setLoading(false);
    setError("");
    if (persistence.hydrate.status === "ready") {
      const saved = persistence.hydrate.value;
      const nextResult = saved.result as TResult;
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
    const nextResult = saved.result as TResult;
    if (!nextResult?.candidates?.length || nextResult.askUser) return;
    const index =
      typeof saved.candidateIndex === "number" ? saved.candidateIndex : 0;
    const candidate = nextResult.candidates[index];
    if (!candidate) return;
    const token = `${spec.ownerId}:${saved.savedAt}:${index}`;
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
  }, [persistence.hydrate, spec.ownerId]);

  function buildEvidence(
    nextResult: TResult,
    index: number,
    nextCitation?: CitationContext,
    nextPrompt?: AssistPromptPayload,
    nextRaw = "",
  ): LocateEvidenceDetail {
    return {
      candidates: nextResult.candidates.map((item) => ({
        ...spec.evidenceEntry(item),
        role: item.role,
        confidence: item.confidence,
        reason: item.reason,
      })),
      candidateIndex: index,
      citationContext: nextCitation,
      prompt: nextPrompt,
      raw: nextRaw,
      askUser: nextResult.askUser,
    };
  }

  async function recommend(
    candidate: TCandidate,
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
            spec.archiveTarget(candidate),
            sourceQuery(),
            spec.kind,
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
    spec.emitRecommend({
      candidate,
      result: nextResult,
      selected,
      manual,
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

  const configured = runtime.loaded ? runtime.configured : !!status?.configured;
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
    writeAssistIssue(window.localStorage, {
      sessionId: spec.issueOwnerId,
      issue: issueText,
    });
    const ticket = requestScope.begin();
    setResult(undefined);
    setCitation(undefined);
    setPromptPayload(undefined);
    setRawPayload("");
    setLoading(true);
    setError("");
    setAskUser("");
    try {
      const response = await spec.callLocate({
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
      const focus = spec.pickFocus(response.result);
      if (!focus) {
        setError(spec.focusError);
        return;
      }
      const auto = canApplyCitations(response.citationContext, focus.index);
      if (requestScope.isCurrent(ticket)) {
        await recommend(
          focus.candidate,
          focus.index,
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
    if (!configured || !spec.hasTargets || loading) return;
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
    <div className={spec.cssPrefix}>
      <div className={`${spec.cssPrefix}-actions`}>
        <Button
          type="button"
          variant={loading ? "primary" : "secondary"}
          className={loading ? "is-loading" : ""}
          disabled={!configured || !spec.hasTargets || loading}
          title={disabledReason || spec.buttonTitle}
          onClick={onMainClick}
        >
          <Sparkles size={14} />
          {loading
            ? "定位中…"
            : configured
              ? spec.buttonLabel
              : "AI辅助定位 · 未配置"}
        </Button>
        <button
          type="button"
          className={`${spec.cssPrefix}-config`}
          onClick={() => openIssueModal("edit")}
          title="查看或修改问题与预期"
        >
          <Pencil size={14} />
          问题与预期
        </button>
      </div>

      {error && !issueOpen ? (
        <p className={`${spec.cssPrefix}-error`} role="alert">
          {error}
        </p>
      ) : null}
      {askUser && !issueOpen ? (
        <p className={`${spec.cssPrefix}-ask`}>需要补充：{askUser}</p>
      ) : null}
      {status?.mode === "mock" && loading ? (
        <p className={`${spec.cssPrefix}-mode`}>当前 mock 模式</p>
      ) : null}

      <Modal title="问题与预期" open={issueOpen} onOpenChange={setIssueOpen}>
        <div className={`${spec.cssPrefix}-prompt dialog-body`}>
          <textarea
            rows={4}
            value={draftIssue}
            required
            aria-required="true"
            aria-label="问题与预期"
            onChange={(event) => setDraftIssue(event.target.value)}
            placeholder={spec.placeholder}
          />
          {error && issueOpen ? (
            <p className={`${spec.cssPrefix}-error`} role="alert">
              {error}
            </p>
          ) : null}
          <div className={`${spec.cssPrefix}-run`}>
            {issueIntent === "start" ? (
              <Button
                type="button"
                disabled={!configured || !spec.hasTargets}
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
