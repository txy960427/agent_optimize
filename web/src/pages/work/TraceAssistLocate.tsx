import { useEffect, useMemo, useState } from "react";
import { Settings2, Sparkles } from "lucide-react";
import {
  DEFAULT_LOCATE_STEP_SYSTEM,
  DEFAULT_LOCATE_STEP_USER_TEMPLATE,
  normalizeLocateIssue,
  readAssistIssue,
  readLocateStepPromptConfig,
  requireLocateIssue,
  resolveLocateStepFocus,
  restoreLocateStepPromptConfig,
  summarizeStepsForAssist,
  writeAssistIssue,
  writeLocateStepPromptConfig,
} from "../../../../shared/assist-locate-step.mjs";
import type { AssistStepSummary } from "../../../../shared/assist-locate-step.mjs";
import {
  fetchAssistStatus,
  locateTraceStep,
  type AssistStatus,
} from "../../api/assistLocate";
import { Button, Modal } from "../../components/ui";

export type StepAssistRecommend = {
  positionKey: string;
  reason: string;
  entryUsed: string;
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
  const [status, setStatus] = useState<AssistStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [issue, setIssue] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [askUser, setAskUser] = useState("");
  const [system, setSystem] = useState(DEFAULT_LOCATE_STEP_SYSTEM);
  const [userTemplate, setUserTemplate] = useState(DEFAULT_LOCATE_STEP_USER_TEMPLATE);
  const [promptSource, setPromptSource] = useState<"default" | "local">("default");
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

  function updateIssue(value: string) {
    setIssue(value);
    const text = normalizeLocateIssue(value);
    if (text) writeAssistIssue(window.localStorage, { sessionId, issue: text });
    onIssueChange?.(text);
  }

  useEffect(() => {
    const config = readLocateStepPromptConfig(window.localStorage);
    setSystem(config.system);
    setUserTemplate(config.userTemplate);
    setPromptSource(config.source);
  }, [configOpen]);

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
    const issueText = normalizeLocateIssue(issue);
    writeAssistIssue(window.localStorage, { sessionId, issue: issueText });
    setLoading(true);
    setError("");
    setAskUser("");
    try {
      const prompt = readLocateStepPromptConfig(window.localStorage);
      const response = await locateTraceStep({
        traceId,
        issue: issueText,
        steps: summary,
        requestPreview,
        outputPreview,
        promptOverride:
          prompt.source === "local"
            ? { system: prompt.system, userTemplate: prompt.userTemplate }
            : undefined,
      });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      if (response.result.askUser) {
        setAskUser(response.result.askUser);
        return;
      }
      const focus = resolveLocateStepFocus(response.result, summary);
      if (!focus?.positionKey) {
        setError("模型没有给出可标出的步骤。");
        return;
      }
      const matched =
        response.result.candidates.find(
          (item) => item.positionKey === focus.positionKey,
        ) ?? response.result.candidates[0];
      onRecommendStep({
        positionKey: focus.positionKey,
        reason: (matched?.reason || "").trim() || "模型未给出单独理由。",
        entryUsed: response.result.entryUsed || "",
      });
    } catch (reason) {
      setError(String((reason as Error)?.message ?? reason));
    } finally {
      setLoading(false);
    }
  }

  function savePrompt() {
    writeLocateStepPromptConfig(window.localStorage, { system, userTemplate });
    setPromptSource("local");
    setConfigOpen(false);
  }

  function restorePrompt() {
    const next = restoreLocateStepPromptConfig(window.localStorage);
    setSystem(next.system);
    setUserTemplate(next.userTemplate);
    setPromptSource(next.source);
  }

  return (
    <div className="tw-assist">
      <div className="tw-assist-actions">
        <Button
          type="button"
          variant="secondary"
          disabled={!configured || summary.length === 0}
          title={
            disabledReason ||
            (summary.length === 0
              ? "当前运行段没有可定位步骤"
              : "根据要查的问题，在步骤里标出关键异常起点")
          }
          onClick={() => setOpen((value) => !value)}
        >
          <Sparkles size={14} />
          {configured ? "辅助定位步骤" : "辅助定位 · 尚未配置"}
        </Button>
        <button
          type="button"
          className="tw-assist-config"
          onClick={() => setConfigOpen(true)}
          title="配置步骤定位提示词"
        >
          <Settings2 size={14} />
          配置提示词
        </button>
      </div>

      {open && (
        <section className="tw-assist-panel" aria-label="辅助定位步骤">
          {!configured && <p className="tw-assist-note">{disabledReason}</p>}
          {configured && (
            <>
              <label>
                问题与预期（沿用前面填写，可改；全流程只这一处）
                <textarea
                  rows={2}
                  value={issue}
                  required
                  aria-required="true"
                  onChange={(event) => updateIssue(event.target.value)}
                  placeholder="例如：希望直接前台打开，不要只后台加载"
                />
              </label>
              <div className="tw-assist-run">
                <Button
                  type="button"
                  disabled={loading || !normalizeLocateIssue(issue) || summary.length === 0}
                  onClick={() => void runLocate()}
                >
                  {loading ? "定位中…" : "开始定位"}
                </Button>
                {status?.mode === "mock" && (
                  <span className="tw-assist-mode">当前 mock 模式</span>
                )}
              </div>
            </>
          )}
          {error && <p className="tw-assist-error">{error}</p>}
          {askUser && <p className="tw-assist-ask">需要补充：{askUser}</p>}
        </section>
      )}

      <Modal
        title="配置步骤定位提示词"
        description="仅保存在本机浏览器。输出必须仍是约定 JSON。占位符写在模板里。"
        open={configOpen}
        onOpenChange={setConfigOpen}
      >
        <div className="tw-assist-prompt dialog-body">
          <p className="tw-assist-note">
            当前：{promptSource === "local" ? "本机自定义" : "仓库默认稿"}。
            用户：{"{{issue}}"}；系统自动填：{"{{traceId}} {{n}} {{request_preview}} {{output_preview}} {{steps_summary_json}}"}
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
              rows={8}
              value={userTemplate}
              onChange={(event) => setUserTemplate(event.target.value)}
            />
          </label>
          <div className="tw-assist-run">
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
