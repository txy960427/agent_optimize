import type { LocateResult } from "../../../../shared/assist-locate-trace.mjs";
import { canApplyCitations, citationsForCandidate, type CitationContext } from "../../../../shared/assist-sources.mjs";
import { AssistReferences } from "../../components/AssistReferences";
import { useAssistRequestScope } from "../../components/useAssistRequestScope";
import { archiveLocatorCitation } from "../../domain/assist-source-storage";
import { sourceQuery } from "../../api/realData";
import { useEffect, useState } from "react";
import { Settings2, Sparkles } from "lucide-react";
import {
  DEFAULT_LOCATE_SYSTEM,
  DEFAULT_LOCATE_USER_TEMPLATE,
  normalizeLocateIssue,
  readLocatePromptConfig,
  requireLocateIssue,
  restoreLocatePromptConfig,
  resolveLocateFocus,
  writeLocatePromptConfig,
} from "../../../../shared/assist-locate-trace.mjs";
import {
  readAssistIssue,
  writeAssistIssue,
} from "../../../../shared/assist-locate-step.mjs";
import {
  fetchAssistStatus,
  locateSessionTrace,
  type AssistStatus,
} from "../../api/assistLocate";
import type { TraceSummary } from "../../api/realData";
import { Button, Modal } from "../../components/ui";

export type AssistRecommend = {
  citationContext?: CitationContext;
  acceptedBy?: "manual" | "automatic";
  traceId: string;
  reason: string;
};

type Props = {
  sessionId: string;
  traces: TraceSummary[];
  onRecommendTrace: (pick: AssistRecommend) => void;
};

export function SessionAssistLocate({
  sessionId,
  traces,
  onRecommendTrace,
}: Props) {
  const [status, setStatus] = useState<AssistStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [issue, setIssue] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [askUser, setAskUser] = useState("");
  const [result,setResult]=useState<LocateResult>();
  const [citation,setCitation]=useState<CitationContext>();
  const [system, setSystem] = useState(DEFAULT_LOCATE_SYSTEM);
  const [userTemplate, setUserTemplate] = useState(DEFAULT_LOCATE_USER_TEMPLATE);
  const [promptSource, setPromptSource] = useState<"default" | "local">("default");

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
    setIssue(readAssistIssue(window.localStorage, sessionId));
  }, [sessionId]);

  useEffect(() => {
    const config = readLocatePromptConfig(window.localStorage);
    setSystem(config.system);
    setUserTemplate(config.userTemplate);
    setPromptSource(config.source);
  }, [configOpen]);

  function updateIssue(value: string) {
    setIssue(value);
    const text = normalizeLocateIssue(value);
    if (text) writeAssistIssue(window.localStorage, { sessionId, issue: text });
  }

  const scope=JSON.stringify([issue,sessionId,traces]);
  const requestScope=useAssistRequestScope(scope);
  useEffect(()=>{setResult(undefined);setCitation(undefined);setAskUser("");setLoading(false);},[scope]);
  async function recommend(candidate: LocateResult["candidates"][number], index:number, manual=false, context=citation, ticket=requestScope.begin()) {
    if(!manual && !canApplyCitations(context,index)) return;
    const selected=citationsForCandidate(context,index);
    setLoading(true);
    const record=selected && selected.mode!=="off" ? await archiveLocatorCitation(candidate.traceId,sourceQuery(),"locate-trace",selected,manual?"manual":"automatic") : null;
    if(!requestScope.isCurrent(ticket)) return;
    setLoading(false);
    if(record?.error) setError(record.error);
    onRecommendTrace({
      traceId:candidate.traceId,reason:candidate.reason || "模型未给出单独理由。",
      citationContext:selected,acceptedBy:manual?"manual":"automatic",
    });
  }

  const configured = !!status?.configured;
  const disabledReason = configured
    ? ""
    : "LLM辅助定位尚未配置。可在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL 后重启服务。";

  async function runLocate() {
    if (!configured) return;
    const issueError = requireLocateIssue(issue);
    if (issueError) {
      setError(issueError);
      return;
    }
    const ticket=requestScope.begin();
    setResult(undefined);setCitation(undefined);
    setLoading(true);
    setError("");
    setAskUser("");
    const issueText = normalizeLocateIssue(issue);
    writeAssistIssue(window.localStorage, { sessionId, issue: issueText });
    try {
      const prompt = readLocatePromptConfig(window.localStorage);
      const response = await locateSessionTrace({
        sessionId,
        signal:ticket.signal,
        issue: issueText,
        promptOverride:
          prompt.source === "local"
            ? { system: prompt.system, userTemplate: prompt.userTemplate }
            : undefined,
      });
      if(!requestScope.isCurrent(ticket)) return;
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setResult(response.result);setCitation(response.citationContext);
      if (response.result.askUser) {
        setAskUser(response.result.askUser);
        return;
      }
      const focus = resolveLocateFocus(response.result, traces);
      if (!focus?.traceId) {
        setError("模型没有给出可标出的 Trace。");
        return;
      }
      const matched =
        response.result.candidates.find((item) => item.traceId === focus.traceId) ??
        response.result.candidates[0];
      const index=response.result.candidates.indexOf(matched!);
      if(matched && canApplyCitations(response.citationContext,index) && requestScope.isCurrent(ticket)) {
        await recommend(matched,index,false,response.citationContext,ticket);
      }
    } catch (reason) {
      if(requestScope.isCurrent(ticket)) setError(String((reason as Error)?.message ?? reason));
    } finally {
      if(requestScope.isCurrent(ticket)) setLoading(false);
    }
  }

  function savePrompt() {
    writeLocatePromptConfig(window.localStorage, { system, userTemplate });
    setPromptSource("local");
    setConfigOpen(false);
  }

  function restorePrompt() {
    const next = restoreLocatePromptConfig(window.localStorage);
    setSystem(next.system);
    setUserTemplate(next.userTemplate);
    setPromptSource(next.source);
  }

  return (
    <div className="pt-assist">
      <div className="pt-assist-actions">
        <Button
          type="button"
          variant="secondary"
          disabled={!configured}
          title={disabledReason || "根据要查的问题，在会话里标出首条偏离的 Trace"}
          onClick={() => setOpen((value) => !value)}
        >
          <Sparkles size={14} />
          {configured ? "辅助定位 Trace" : "辅助定位 · 尚未配置"}
        </Button>
        <button
          type="button"
          className="pt-assist-config"
          onClick={() => setConfigOpen(true)}
          title="配置定位提示词"
        >
          <Settings2 size={14} />
          配置提示词
        </button>
      </div>

      {open && (
        <section className="pt-assist-panel" aria-label="辅助定位 Trace">
          {!configured && <p className="pt-assist-note">{disabledReason}</p>}
          {configured && (
            <>
              <label>
                问题与预期（必填，全流程只填这里）
                <textarea
                  rows={2}
                  value={issue}
                  required
                  aria-required="true"
                  onChange={(event) => updateIssue(event.target.value)}
                  placeholder="例如：后来查选中检查不对，应返回当前真实选中"
                />
              </label>
              <div className="pt-assist-run">
                <Button
                  type="button"
                  disabled={loading || !normalizeLocateIssue(issue)}
                  onClick={() => void runLocate()}
                >
                  {loading ? "定位中…" : "开始定位"}
                </Button>
                {status?.mode === "mock" && (
                  <span className="pt-assist-mode">当前 mock 模式</span>
                )}
              </div>
            </>
          )}
          {error && <p className="pt-assist-error">{error}</p>}
          {askUser && <p className="pt-assist-ask">需要补充：{askUser}</p>}
          {result?.candidates.map((candidate,index)=><section key={index} className="assist-locate-candidate">
            <h4>候选 {index+1} · {({first_fault:"关键步骤",first_unexpected:"优先核查",related:"相关位置",cascade:"后续影响"} as Record<string,string>)[candidate.role] || "建议核查"}</h4><p>{candidate.reason}</p>
            <AssistReferences context={citation} candidateIndex={index}/>
            {!result.askUser && <Button type="button" variant="secondary" disabled={loading} onClick={()=>void recommend(candidate,index,true)}>人工核对后定位此候选</Button>}
          </section>)}
        </section>
      )}

      <Modal
        title="配置辅助定位提示词"
        description="仅保存在本机浏览器。输出必须仍是约定 JSON。"
        open={configOpen}
        onOpenChange={setConfigOpen}
      >
        <div className="pt-assist-prompt dialog-body">
          <p className="pt-assist-note">
            当前：{promptSource === "local" ? "本机自定义" : "仓库默认稿"}。
            用户必填：{"{{issue}}"}；系统自动填：{"{{sessionId}} {{n}} {{traces_summary_json}}"}
          </p>
          <label>
            System
            <textarea
              rows={10}
              value={system}
              onChange={(event) => setSystem(event.target.value)}
            />
          </label>
          <label>
            User 模板
            <textarea
              rows={10}
              value={userTemplate}
              onChange={(event) => setUserTemplate(event.target.value)}
            />
          </label>
          <div className="pt-assist-run">
            <Button type="button" onClick={savePrompt}>
              保存到本机
            </Button>
            <Button type="button" variant="secondary" onClick={restorePrompt}>
              恢复默认
            </Button>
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
