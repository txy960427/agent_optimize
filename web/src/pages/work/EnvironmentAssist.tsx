import { canApplyCitations, type CitationContext } from "../../../../shared/assist-sources.mjs";
import { AssistReferences } from "../../components/AssistReferences";
import { useAssistRequestScope } from "../../components/useAssistRequestScope";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AssistContextProps } from "../../../../shared/assist-verdict.mjs";
import { Settings2, Sparkles } from "lucide-react";
import {
  DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
  DEFAULT_ENVIRONMENT_SYSTEM,
  DEFAULT_ENVIRONMENT_USER_TEMPLATE,
  applyEnvironmentAssistToForm,
  normalizeLocateIssue,
  readEnvironmentPromptConfig,
  requireLocateIssue,
  restoreEnvironmentPromptConfig,
  summarizeEnvironmentMaterials,
  writeEnvironmentPromptConfig,
  type EnvironmentAssistResult,
} from "../../../../shared/assist-environment.mjs";
import {
  fetchAssistStatus,
  judgeEnvironmentInput,
  type AssistStatus,
} from "../../api/assistLocate";
import { Button, Modal } from "../../components/ui";

const decisionLabels: Record<string, string> = {
  yes: "是",
  no: "否",
  unknown: "不清楚（证据不足）",
  na: "不适用",
};

type EnvRecord = { id?: string; name?: string; label?: string; text?: string };

type Props = AssistContextProps & {
  enabled: boolean;
  issueBrief: string;
  sessionId?: string;
  traceId: string;
  stepLabel: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  environmentRecords: EnvRecord[];
  autoStart?: boolean;
  onApply: (next: {
    draft: "yes" | "no" | "unknown" | "na";
    note: string;
  }) => void;
};

export function EnvironmentAssist({
  enabled,
  issueBrief,
  sessionId = "",
  traceId,
  stepLabel,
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
  environmentRecords,
  autoStart = false,
  onApply,
}: Props) {
  const [status, setStatus] = useState<AssistStatus | null>(null);
  const [open, setOpen] = useState(!!autoStart);
  const [configOpen, setConfigOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [askUser, setAskUser] = useState("");
  const [citation, setCitation] = useState<CitationContext | undefined>();
  const [applied, setApplied] = useState(false);
  const [assist, setAssist] = useState<EnvironmentAssistResult | null>(null);
  const [system, setSystem] = useState(DEFAULT_ENVIRONMENT_SYSTEM);
  const [userTemplate, setUserTemplate] = useState(DEFAULT_ENVIRONMENT_USER_TEMPLATE);
  const [promptSource, setPromptSource] = useState<"default" | "local">("default");
  const autoStarted = useRef(false);
  const materials = useMemo(
    () => summarizeEnvironmentMaterials(environmentRecords),
    [environmentRecords],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchAssistStatus(controller.signal)
      .then(setStatus)
      .catch(() => setStatus({ configured: false, mode: "off", model: null }));
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const config = readEnvironmentPromptConfig(window.localStorage);
    setSystem(config.system);
    setUserTemplate(config.userTemplate);
    setPromptSource(config.source);
  }, [configOpen]);

  const configured = !!status?.configured;
  const disabledReason = configured
    ? ""
    : "LLM辅助判断尚未配置。可在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL 后重启服务。";

  const scope = JSON.stringify([issueBrief, traceId, sessionId, stepIndex, stepLabel, sourceContext, materials]);
  const requestScope = useAssistRequestScope(scope);
  useEffect(() => { setAssist(null); setCitation(undefined); setApplied(false); setAskUser(""); setLoading(false); }, [scope]);

  function applyResult(result: EnvironmentAssistResult, context?: CitationContext, manual = false) {
    if (result.askUser || (!manual && !canApplyCitations(context))) return;
      const form = applyEnvironmentAssistToForm(result);
      if (form.applied && form.draft) {
        onApply({
          draft: form.draft,
          note: form.note,
        });
        setApplied(true);
        if (context && context.mode !== "off") onCitationAccepted?.("E1", context, manual ? "manual" : "automatic");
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
    setLoading(true);
    setError("");
    setAskUser("");
    setAssist(null);
    try {
      const prompt = readEnvironmentPromptConfig(window.localStorage);
      const response = await judgeEnvironmentInput({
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
        criteriaText: DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
        materials,
        promptOverride:
          prompt.source === "local"
            ? { system: prompt.system, userTemplate: prompt.userTemplate }
            : undefined,
      });
      if (!requestScope.isCurrent(ticket)) return;
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setAssist(response.result);
      setCitation(response.citationContext);
      if (response.result.askUser) {
        setAskUser(response.result.askUser);
        return;
      }
      applyResult(response.result, response.citationContext);
    } catch (reason) {
      if (requestScope.isCurrent(ticket)) setError(String((reason as Error)?.message ?? reason));
    } finally {
      if (requestScope.isCurrent(ticket)) setLoading(false);
    }
  }

  useEffect(() => {
    if (!autoStart || autoStarted.current) return;
    if (!configured || !enabled || !normalizeLocateIssue(issueBrief)) return;
    autoStarted.current = true;
    setOpen(true);
    void runJudge();
  }, [autoStart, configured, enabled, issueBrief]);

  function savePrompt() {
    writeEnvironmentPromptConfig(window.localStorage, { system, userTemplate });
    setPromptSource("local");
    setConfigOpen(false);
  }

  function restorePrompt() {
    const next = restoreEnvironmentPromptConfig(window.localStorage);
    setSystem(next.system);
    setUserTemplate(next.userTemplate);
    setPromptSource(next.source);
  }

  return (
    <div className="pt-assist pt-gate-assist">
      <div className="pt-assist-actions">
        <Button
          type="button"
          variant="secondary"
          disabled={!configured || !enabled}
          title={
            disabledReason ||
            (!enabled ? "当前节点不可编辑" : "根据环境与安全监测材料，建议环境是否正常")
          }
          onClick={() => setOpen((value) => !value)}
        >
          <Sparkles size={14} />
          {configured ? "辅助判断环境" : "辅助判断 · 尚未配置"}
        </Button>
        <button
          type="button"
          className="pt-assist-config"
          onClick={() => setConfigOpen(true)}
          title="配置环境判断提示词"
        >
          <Settings2 size={14} />
          配置提示词
        </button>
      </div>

      {open && (
        <section className="pt-assist-panel" aria-label="辅助判断环境">
          {!configured && <p className="pt-assist-note">{disabledReason}</p>}
          {configured && (
            <>
              {normalizeLocateIssue(issueBrief) ? (
                <p className="pt-assist-note" title={normalizeLocateIssue(issueBrief)}>
                  沿用右上角「问题与预期」。无环境材料时不得默认通过，应倾向「不清楚」。
                </p>
              ) : (
                <p className="pt-assist-note">请先在右上角填写「问题与预期」，再开始辅助判断。</p>
              )}
              <div className="pt-assist-run">
                <Button
                  type="button"
                  disabled={loading || !normalizeLocateIssue(issueBrief) || !enabled}
                  onClick={() => void runJudge()}
                >
                  {loading ? "判断中…" : "开始辅助判断"}
                </Button>
                {status?.mode === "mock" && <span className="pt-assist-mode">当前 mock 模式</span>}
              </div>
            </>
          )}
          {error && <p className="pt-assist-error">{error}</p>}
          {assist && <AssistReferences context={citation} onLocate={onLocateSource} canLocate={canLocateSource}/>}
          {assist && !assist.askUser && !applied && <Button type="button" variant="secondary" onClick={() => applyResult(assist, citation, true)}>人工核对后采用</Button>}
          {askUser && <p className="pt-assist-ask">需要补充：{askUser}</p>}
          {assist && !assist.askUser ? (
            <p className="pt-gate-assist-verdict" aria-live="polite">
              已写入：
              <strong>{decisionLabels[assist.decision] ?? assist.decision}</strong>
              <span>{applied ? "· 理由已填入判断依据" : "· 请先核对依据"}</span>
            </p>
          ) : null}
        </section>
      )}

      <Modal
        title="配置环境判断提示词"
        description="仅保存在本机浏览器。输出必须仍是约定 JSON。"
        open={configOpen}
        onOpenChange={setConfigOpen}
      >
        <div className="pt-assist-prompt dialog-body">
          <p className="pt-assist-note">
            当前：{promptSource === "local" ? "本机自定义" : "仓库默认稿"}。占位符：
            {"{{issueBrief}} {{sessionId}} {{traceId}} {{stepLabel}} {{environmentSummaryJson}}"}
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
