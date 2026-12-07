import { canApplyCitations, type CitationContext } from "../../../../shared/assist-sources.mjs";
import { AssistReferences } from "../../components/AssistReferences";
import { useAssistRequestScope } from "../../components/useAssistRequestScope";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AssistContextProps } from "../../../../shared/assist-verdict.mjs";
import { Settings2, Sparkles } from "lucide-react";
import {
  DEFAULT_ASSEMBLY_CRITERIA_TEXT,
  DEFAULT_ASSEMBLY_SYSTEM,
  DEFAULT_ASSEMBLY_USER_TEMPLATE,
  applyAssemblyAssistToForm,
  normalizeLocateIssue,
  readAssemblyPromptConfig,
  requireLocateIssue,
  restoreAssemblyPromptConfig,
  summarizeAssemblyMaterials,
  writeAssemblyPromptConfig,
  type AssemblyAssistResult,
} from "../../../../shared/assist-assembly.mjs";
import type { DeskAssemblyStructure, DeskInputBreakdown } from "../../domain/decision-desk";
import {
  fetchAssistStatus,
  judgeAssemblyInput,
  type AssistStatus,
} from "../../api/assistLocate";
import { Button, Modal } from "../../components/ui";

const assemblyLabels: Record<string, string> = {
  yes: "是",
  no: "否",
  na: "不适用",
  unknown: "不清楚（证据不足）",
};

type Props = AssistContextProps & {
  enabled: boolean;
  issueBrief: string;
  sessionId?: string;
  traceId: string;
  stepLabel: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  breakdown: DeskInputBreakdown;
  structure: DeskAssemblyStructure;
  autoStart?: boolean;
  onApply: (next: { draft: string; note: string }) => void;
};

export function AssemblyAssist({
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
  breakdown,
  structure,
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
  const [assist, setAssist] = useState<AssemblyAssistResult | null>(null);
  const [system, setSystem] = useState(DEFAULT_ASSEMBLY_SYSTEM);
  const [userTemplate, setUserTemplate] = useState(DEFAULT_ASSEMBLY_USER_TEMPLATE);
  const [promptSource, setPromptSource] = useState<"default" | "local">("default");
  const autoStarted = useRef(false);
  const materials = useMemo(
    () => summarizeAssemblyMaterials(breakdown, { structure }),
    [breakdown, structure],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchAssistStatus(controller.signal)
      .then(setStatus)
      .catch(() => setStatus({ configured: false, mode: "off", model: null }));
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const config = readAssemblyPromptConfig(window.localStorage);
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

  function applyResult(result: AssemblyAssistResult, context?: CitationContext, manual = false) {
    if (result.askUser || (!manual && !canApplyCitations(context))) return;
      const form = applyAssemblyAssistToForm(result);
      if (form.applied && form.draft) {
        onApply({
          draft: form.draft,
          note: form.note,
        });
        setApplied(true);
        if (context && context.mode !== "off") onCitationAccepted?.("H2", context, manual ? "manual" : "automatic");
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
      const prompt = readAssemblyPromptConfig(window.localStorage);
      const response = await judgeAssemblyInput({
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
        criteriaText: DEFAULT_ASSEMBLY_CRITERIA_TEXT,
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
    writeAssemblyPromptConfig(window.localStorage, { system, userTemplate });
    setPromptSource("local");
    setConfigOpen(false);
  }

  function restorePrompt() {
    const next = restoreAssemblyPromptConfig(window.localStorage);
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
            (!enabled ? "当前节点不可编辑" : "根据本步装配与问题与预期，建议是否按规范")
          }
          onClick={() => setOpen((value) => !value)}
        >
          <Sparkles size={14} />
          {configured ? "辅助判断装配" : "辅助判断 · 尚未配置"}
        </Button>
        <button
          type="button"
          className="pt-assist-config"
          onClick={() => setConfigOpen(true)}
          title="配置装配判断提示词"
        >
          <Settings2 size={14} />
          配置提示词
        </button>
      </div>

      {open && (
        <section className="pt-assist-panel" aria-label="辅助判断 Prompt 装配">
          {!configured && <p className="pt-assist-note">{disabledReason}</p>}
          {configured && (
            <>
              {normalizeLocateIssue(issueBrief) ? (
                <p className="pt-assist-note" title={normalizeLocateIssue(issueBrief)}>
                  沿用右上角「问题与预期」，无需再填。输入已默认足够，只评本步装配。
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
              {applied ? "已写入：" : "建议结果："}<strong>{assemblyLabels[assist.decision] ?? assist.decision}</strong>
              <span>{applied ? "· 理由已填入判断依据" : "· 请先核对依据"}</span>
            </p>
          ) : null}
        </section>
      )}

      <Modal
        title="配置装配判断提示词"
        description="仅保存在本机浏览器。输出必须仍是约定 JSON。"
        open={configOpen}
        onOpenChange={setConfigOpen}
      >
        <div className="pt-assist-prompt dialog-body">
          <p className="pt-assist-note">
            当前：{promptSource === "local" ? "本机自定义" : "仓库默认稿"}。占位符：
            {
              "{{issueBrief}} {{sessionId}} {{traceId}} {{stepLabel}} {{assemblyStructureJson}} {{specStatus}} {{rulesSummary}} {{historyRelatedSummaryJson}} {{taskFeedbackSummaryJson}} {{toolsCatalogSummaryJson}}"
            }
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
