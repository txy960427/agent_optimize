import { AssistSourceLocation } from "../../components/AssistSourceLocation";
import { locateCitationSource } from "../../domain/assist-source-location";
import type { SourceEntry } from "@agent-optimize/shared/assist-sources.mjs";
import { useCitationArchive } from "../../components/useCitationArchive";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import { ArrowLeft, ArrowRight, Quote } from "lucide-react";
import { AssemblyAssist } from "./AssemblyAssist";
import { DecisionAssist } from "./DecisionAssist";
import { EnvironmentAssist } from "./EnvironmentAssist";
import { GateAssist } from "./GateAssist";
import { HarnessSpaceAssist } from "./HarnessSpaceAssist";
import { ExecutionAssist } from "./ExecutionAssist";
import { HistoryActionAssist } from "./HistoryActionAssist";
import { HistoryAssist } from "./HistoryAssist";
import { ToolRuntimeAssist } from "./ToolRuntimeAssist";
import { LlmCascadeDesk } from "./LlmCascadeDesk";
import { SelectionAssist } from "./SelectionAssist";
import { SettleRecordModal } from "./SettleRecordModal";
import { fixRouteForCandidate } from "../../domain/fix-route";
import { loadDebugHealth } from "../../api/debugConsole";
import {
  decisionNodes,
  deriveDecision,
  issueBriefOf,
  objectById,
  type Answer,
  type Investigation,
  type Verdict,
} from "../../domain/data";
import {
  assemblyMaterialParts,
  deskAssemblyStructure,
  deskContrast,
  deskDecisionBreakdown,
  deskEnvironmentBreakdown,
  deskEvidence,
  deskExecutionBreakdown,
  deskHistoryActionBreakdown,
  deskHistoryBreakdown,
  deskInputBreakdown,
  deskToolRuntimeBreakdown,
  deskSkillSelectionBreakdown,
  deskSettlement,
  deskSettleRecord,
  deskStepOutput,
  deskSubmitError,
  deskSurface,
  ENVIRONMENT_ALERT_EMPTY,
  ENVIRONMENT_FAILURE_EMPTY,
  ENVIRONMENT_INDIRECT_NOTE,
  ENVIRONMENT_TAG_EMPTY,
  decisionMaterialParts,
  historyMaterialParts,
  inputMaterialParts,
  selectionMaterialParts,
  type DeskContrast,
  type DeskDecisionBreakdown,
  type DeskEnvironmentBreakdown,
  type DeskEvidenceItem,
  type DeskExecutionBreakdown,
  type DeskHistoryActionBreakdown,
  type DeskHistoryBreakdown,
  type DeskToolRuntimeBreakdown,
  type DeskInputBreakdown,
  type DeskSelectionBreakdown,
  type DeskStepOutput,
  type DeskTrailItem,
} from "../../domain/decision-desk";
import { practiceState, keepAnswersBefore, stepToolEvidence, stepsFor } from "../../domain/practice";
import { normalizeAssistPreviewText } from "@agent-optimize/shared/assist-preview-text.mjs";
import {
  buildSessionNeighborsJson,
  buildTraceStepsJson,
} from '@agent-optimize/shared/assist-verdict.mjs';
import { contentText, recordText, type RealTrace } from "../../api/realData";
import { Button, Modal, Notice } from "../../components/ui";
import { DecisionDiagram } from "../learn/DecisionExplorer";
import { type Reference } from "./RecordReader";

const labels: Record<string, string> = {
  yes: "是",
  no: "否",
  unknown: "证据不足",
  na: "不适用",
};
const gateLabels: Record<string, string> = {
  yes: "是",
  no: "否",
  unknown: "证据不足",
};
const gateChoiceLabels: Record<string, string> = {
  yes: "是",
  no: "否",
  unknown: "证据不足",
};

function verdictsFromGate(gate: Verdict): Investigation["verdicts"] {
  if (gate === "yes") return { complete: "yes", precise: "yes", consistent: "yes" };
  if (gate === "no") return { complete: "no", precise: "yes", consistent: "yes" };
  if (gate === "unknown") return { complete: "unknown", precise: "unknown", consistent: "unknown" };
  return { complete: "", precise: "", consistent: "" };
}
const decisionIds = new Set(["D1", ...decisionNodes.map((node) => node.id)]);

function ContrastStrip({ contrast }: { contrast: DeskContrast }) {
  return (
    <details className={contrast.empty ? "pt-contrast is-empty" : "pt-contrast"}>
      <summary>
        <strong>{contrast.title}</strong>
        <span>{contrast.summary}</span>
      </summary>
      {contrast.lines.length ? (
        <ul>
          {contrast.lines.map((line) => (
            <li key={line.label + line.text}>
              <em>{line.label}</em>
              <p>{line.text}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  );
}

/** Tab 短名；完整名见 inputMaterialParts / assemblyMaterialParts。 */
const inputTabLabels: Record<string, string> = {
  taskFeedback: "任务与反馈",
  rules: "系统提示词",
  historyRelated: "历史相关",
  tools: "Skill·工具",
};

const historyTabLabels: Record<string, string> = {
  history: "会话历史",
  knowledge: "记忆知识",
  taskState: "任务状态",
};

const decisionTabLabels: Record<string, string> = {
  decision: "本步决策",
  tools: "工具目录",
};

const selectionTabLabels: Record<string, string> = {
  selection: "本步选用",
  tools: "Skill 点名工具",
  skills: "技能目录",
};

function selectionTabFilled(
  breakdown: DeskSelectionBreakdown,
  id: string,
): boolean {
  if (id === "selection") return breakdown.calls.length > 0;
  if (id === "tools")
    return breakdown.tools.some(
      (item) => !item.empty && item.kind !== "skill",
    );
  if (id === "skills")
    return breakdown.tools.some((item) => !item.empty && item.kind === "skill");
  return false;
}

function tabFilled(breakdown: DeskInputBreakdown, id: string): boolean {
  if (id === "taskFeedback") return !!(breakdown.task || breakdown.priorSteps.length);
  if (id === "rules") return breakdown.rules.some((item) => !item.empty);
  if (id === "historyRelated") return breakdown.earlierTurns.length > 0;
  if (id === "tools") return breakdown.tools.some((item) => !item.empty);
  return false;
}

function historyTabFilled(breakdown: DeskHistoryBreakdown, id: string): boolean {
  if (id === "history") return breakdown.history.some((item) => !item.empty);
  if (id === "knowledge") return breakdown.knowledge.some((item) => !item.empty);
  if (id === "taskState") return breakdown.taskState.some((item) => !item.empty);
  return false;
}

function decisionTabFilled(breakdown: DeskDecisionBreakdown, id: string): boolean {
  if (id === "decision") {
    return (
      breakdown.reply.some((item) => !item.empty) ||
      breakdown.calls.length > 0 ||
      breakdown.stepResults.some((item) => !item.empty)
    );
  }
  if (id === "tools") return breakdown.tools.some((item) => !item.empty);
  return false;
}

function ToolResultBody({ item }: { item: DeskEvidenceItem }) {
  if (item.format === "json" && item.data !== undefined) {
    return <JsonBlock value={item.data} />;
  }
  if (item.text) return <p>{item.text}</p>;
  return <p className="is-absent">无返回正文</p>;
}

function JsonBlock({ value }: { value: unknown }) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return (
    <pre className="pt-json" tabIndex={0}>
      {text}
    </pre>
  );
}

function EntryBody({ item }: { item: DeskEvidenceItem }) {
  if (item.format === "json" && item.data !== undefined) {
    return <JsonBlock value={item.data} />;
  }
  if (item.text) return <p>{item.text}</p>;
  return null;
}

function DecisionBlock({
  decisions,
}: {
  decisions: { name: string; args: unknown; argsText: string }[];
}) {
  return (
    <>
      {decisions.map((decision, decisionIndex) => (
        <div key={`decision:${decisionIndex}:${decision.name}`}>
          <div className="pt-step-fold-item">
            <em>决策</em>
            <p className="pt-decision-use">使用了工具 {decision.name}</p>
          </div>
          <div className="pt-step-fold-item">
            <em>调用入参</em>
            {decision.args &&
            typeof decision.args === "object" &&
            !Array.isArray(decision.args) &&
            Object.keys(decision.args as object).length ? (
              <JsonBlock value={decision.args} />
            ) : (
              <p>{decision.argsText}</p>
            )}
          </div>
        </div>
      ))}
    </>
  );
}

function clipDesc(text: string, limit = 72): { preview: string; clipped: boolean } {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (trimmed.length <= limit) return { preview: trimmed, clipped: false };
  return { preview: `${trimmed.slice(0, limit)}…`, clipped: true };
}

function CatalogEntries({
  items,
  kindLabel,
  emptyText,
  openKey,
  setOpenKey,
}: {
  items: DeskEvidenceItem[];
  kindLabel: string;
  emptyText: string;
  openKey: string;
  setOpenKey: (key: string) => void;
}) {
  if (!items.length) return <p className="is-absent">{emptyText}</p>;
  return (
    <>
      <p className="pt-catalog-count">
        {items.length} 个{kindLabel}
      </p>
      <ul className="pt-catalog">
        {items.map((item) => {
          const open = openKey === item.key;
          const names = (item.parameters ?? []).map((parameter) => parameter.name);
          const used = !!item.usedInStep || !!item.usedInRound;
          const { preview, clipped } = clipDesc(item.text || "");
          return (
            <li key={item.key} data-used={used ? "yes" : undefined}>
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpenKey(open ? "" : item.key)}
              >
                <span className="pt-kind">{kindLabel}</span>
                <span className="pt-catalog-title">
                  <strong>{item.label}</strong>
                  {item.usedInStep ? (
                    <span className="pt-used-tag">本步用过</span>
                  ) : item.usedInRound ? (
                    <span className="pt-used-tag">本轮用过</span>
                  ) : null}
                </span>
                {item.text ? (
                  <span className="pt-desc">
                    {preview}
                    {clipped ? <small className="pt-desc-more"> 展开</small> : null}
                  </span>
                ) : null}
                {names.length ? <span className="pt-extra">{names.join("、")}</span> : null}
              </button>
              {open ? (
                <div className="pt-catalog-detail">
                  {item.text ? <p>{item.text}</p> : null}
                  {item.parameters?.length ? (
                    <ul>
                      {item.parameters.map((parameter) => (
                        <li key={parameter.name}>
                          <b>{parameter.name}</b>
                          {parameter.detail ? <span>{parameter.detail}</span> : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function SelectionMaterials({ breakdown }: { breakdown: DeskSelectionBreakdown }) {
  const parts = selectionMaterialParts;
  const tabLabels = selectionTabLabels;
  const [part, setPart] = useState("selection");
  const [openKey, setOpenKey] = useState("");
  const active = parts.find(([id]) => id === part) ?? parts[0];
  const catalogByName = new Map(
    breakdown.tools.filter((item) => !item.empty).map((item) => [item.label, item]),
  );
  const ranked = breakdown.tools
    .filter((item) => !item.empty)
    .slice()
    .sort(
      (left, right) =>
        Number(!!right.usedInStep) - Number(!!left.usedInStep) ||
        Number(!!right.usedInRound) - Number(!!left.usedInRound),
    );
  const skills = ranked.filter((item) => item.kind === "skill");
  const toolRows = ranked.filter((item) => item.kind !== "skill");
  return (
    <>
      <div
        className="pt-input-tabs"
        role="tablist"
        aria-label="Skill 选用"
      >
        {parts.map(([id, label]) => {
          const filled = selectionTabFilled(breakdown, id);
          const short = tabLabels[id] ?? label;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              title={label}
              aria-label={`${label}（${filled ? "有" : "无"}）`}
              aria-selected={id === active[0]}
              data-filled={filled ? "yes" : "no"}
              onClick={() => setPart(id)}
            >
              {short}
              <small>{filled ? "有" : "无"}</small>
            </button>
          );
        })}
      </div>
      <div className="pt-input-panel" role="tabpanel">
        {active[0] === "selection" ? (
          <div className="pt-task-rail">
            <article className="pt-input-entry">
              <div className="pt-step-fold-body">
                <div className="pt-step-fold-item">
                  <em>场景</em>
                  <p>{breakdown.scene}</p>
                </div>
                {breakdown.calls.length ? (
                  <ol className="pt-select-order" aria-label="本步选用顺序">
                    {breakdown.calls.map((call) => {
                      const catalog = catalogByName.get(call.name);
                      const kind =
                        catalog?.kind === "skill"
                          ? "技能"
                          : catalog
                            ? "工具"
                            : "选用";
                      const open = openKey === call.key;
                      const desc = catalog?.text?.trim() || "";
                      const { preview, clipped } = clipDesc(desc);
                      const hasArgs =
                        !!call.argsText && call.argsText !== "无参数";
                      const canExpand = !!desc || hasArgs;
                      return (
                        <li key={call.key}>
                          <button
                            type="button"
                            className="pt-select-order-btn"
                            aria-expanded={open}
                            onClick={() =>
                              canExpand && setOpenKey(open ? "" : call.key)
                            }
                          >
                            <span className="pt-kind">{kind}</span>
                            <span className="pt-catalog-title">
                              <strong>{call.name}</strong>
                              {!open && hasArgs ? (
                                <span
                                  className="pt-used-tag"
                                  title={call.argsText}
                                >
                                  {call.argsText}
                                </span>
                              ) : null}
                              {open ? (
                                <small className="pt-desc-more">收起</small>
                              ) : null}
                            </span>
                            {open ? null : desc ? (
                              <span className="pt-desc">
                                {preview}
                                {clipped || hasArgs ? (
                                  <small className="pt-desc-more"> 展开</small>
                                ) : null}
                              </span>
                            ) : (
                              <span className="pt-extra">
                                {hasArgs ? (
                                  <>
                                    目录中未见说明
                                    <small className="pt-desc-more"> 展开</small>
                                  </>
                                ) : (
                                  "目录中未见说明"
                                )}
                              </span>
                            )}
                          </button>
                          {open ? (
                            <div className="pt-catalog-detail">
                              {desc ? (
                                <p>{desc}</p>
                              ) : (
                                <p className="is-absent">目录中未见说明</p>
                              )}
                              {hasArgs ? (
                                <p>
                                  <b>入参摘要</b> {call.argsText}
                                </p>
                              ) : null}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <div className="pt-step-fold-item">
                    <em>选用</em>
                    <p className="is-absent">
                      本步无调用意图；「没有调用」不等于选用错误。
                    </p>
                  </div>
                )}
              </div>
            </article>
          </div>
        ) : active[0] === "skills" ? (
          <CatalogEntries
            items={skills}
            kindLabel="技能"
            emptyText="这次输入里没有技能说明。"
            openKey={openKey}
            setOpenKey={setOpenKey}
          />
        ) : (
          <CatalogEntries
            items={toolRows}
            kindLabel="工具"
            emptyText={breakdown.tools[0]?.text || "这次输入里没有工具。"}
            openKey={openKey}
            setOpenKey={setOpenKey}
          />
        )}
      </div>
    </>
  );
}

const executionStatusLabel: Record<DeskExecutionBreakdown["calls"][number]["status"], string> = {
  returned: "有返回",
  missing: "未见返回",
  empty: "返回为空",
};

function EnvironmentMaterials({
  breakdown,
  onCite,
}: {
  breakdown: DeskEnvironmentBreakdown;
  onCite: (item: DeskEvidenceItem) => void;
}) {
  const sections: {
    key: string;
    title: string;
    items: DeskEnvironmentBreakdown["alerts"];
    emptyText: string;
  }[] = [
    {
      key: "alerts",
      title: "异常状态",
      items: breakdown.alerts,
      emptyText: breakdown.alertEmptyText,
    },
    {
      key: "hints",
      title: "执行失败线索",
      items: breakdown.failureHints,
      emptyText: breakdown.failureEmptyText,
    },
    {
      key: "tags",
      title: "运行标签（仅上下文）",
      items: breakdown.tags,
      emptyText: breakdown.tagEmptyText,
    },
  ];
  return (
    <div className="pt-input-panel">
      <div className="pt-task-rail">
        <article className="pt-input-entry">
          <div className="pt-step-fold-body">
            {sections.map((section) => (
              <div key={section.key} className="pt-decision-call">
                <div className="pt-step-fold-item">
                  <em>{section.title}</em>
                  {!section.items.length ? <p className="is-absent">{section.emptyText}</p> : null}
                </div>
                {section.items.map((item) => (
                  <div key={item.id} className="pt-step-fold-item">
                    <em>{item.name}</em>
                    <p>{item.text}</p>
                    {item.sourcePath ? (
                      <button
                        type="button"
                        onClick={() =>
                          onCite({
                            key: item.id,
                            label: item.name,
                            text: item.text,
                            empty: false,
                            sourcePath: item.sourcePath,
                          })
                        }
                      >
                        <Quote size={12} />
                        引用
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            ))}
            <div className="pt-step-fold-item">
              <em>说明</em>
              <p className="pt-desk-note">{breakdown.note}</p>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}

function HistoryActionMaterials({
  breakdown,
  onCite,
}: {
  breakdown: DeskHistoryActionBreakdown;
  onCite: (item: DeskEvidenceItem) => void;
}) {
  return (
    <>
      <div className="pt-assembly" aria-label="取回动作概况">
        <div className="pt-assembly-top">
          <strong>{breakdown.summary}</strong>
          <span className="pt-pane-hint">
            历史材料仍空：{breakdown.historyEmpty ? "是（旁证）" : "否"}
          </span>
        </div>
      </div>
      <div className="pt-input-panel">
        <div className="pt-task-rail">
          <article className="pt-input-entry">
            <div className="pt-step-fold-body">
              {breakdown.calls.length ? (
                breakdown.calls.map((call) => (
                  <div key={call.key} className="pt-decision-call">
                    <div className="pt-step-fold-item">
                      <em>调用</em>
                      <p className="pt-decision-use">
                        {call.name}
                        {call.retrievalLike ? (
                          <span className="pt-used-tag">像取回/检索</span>
                        ) : null}
                        <span className="pt-used-tag">{executionStatusLabel[call.status]}</span>
                      </p>
                    </div>
                    <div className="pt-step-fold-item">
                      <em>入参</em>
                      <p>{call.argsText || "无参数"}</p>
                    </div>
                    {call.result ? (
                      <div className="pt-step-fold-item">
                        <em>返回</em>
                        <p>{call.result.text || "（空）"}</p>
                        {call.result.sourcePath ? (
                          <button type="button" onClick={() => onCite(call.result!)}>
                            <Quote size={12} />
                            引用
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ))
              ) : (
                <p className="is-absent">未见可核对的调用列表</p>
              )}
            </div>
          </article>
        </div>
      </div>
      <HistoryMaterials breakdown={breakdown.historySide} onCite={onCite} />
    </>
  );
}

function HistoryRetrievalAside({
  breakdown,
  onCite,
}: {
  breakdown: DeskHistoryActionBreakdown;
  onCite: (item: DeskEvidenceItem) => void;
}) {
  const retrieval = breakdown.calls.filter((call) => call.retrievalLike);
  if (!breakdown.calls.length) return null;
  return (
    <div className="pt-assembly" aria-label="取回侧旁证">
      <div className="pt-assembly-top">
        <strong>{breakdown.summary}</strong>
        <span className="pt-pane-hint">
          旁证：区分「没发起/取坏」与「取对了没装进」
        </span>
      </div>
      {retrieval.length ? (
        <div className="pt-step-fold-body">
          {retrieval.map((call) => (
            <div key={call.key} className="pt-decision-call">
              <div className="pt-step-fold-item">
                <em>调用</em>
                <p className="pt-decision-use">
                  {call.name}
                  <span className="pt-used-tag">{executionStatusLabel[call.status]}</span>
                </p>
              </div>
              <div className="pt-step-fold-item">
                <em>入参</em>
                <p>{call.argsText || "无参数"}</p>
              </div>
              {call.result ? (
                <div className="pt-step-fold-item">
                  <em>返回</em>
                  <p>{call.result.text || "（空）"}</p>
                  {call.result.sourcePath ? (
                    <button type="button" onClick={() => onCite(call.result!)}>
                      <Quote size={12} />
                      引用
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="is-absent">
          未见取回/检索类调用（倾向漏取：本题否 → 下一题核是否已发起）
        </p>
      )}
    </div>
  );
}

function ToolRuntimeMaterials({
  breakdown,
  onCite,
}: {
  breakdown: DeskToolRuntimeBreakdown;
  onCite: (item: DeskEvidenceItem) => void;
}) {
  return (
    <>
      <div className="pt-assembly" aria-label="失败线索概况">
        <div className="pt-assembly-top">
          <strong>{breakdown.summary}</strong>
        </div>
        {breakdown.priorReason ? (
          <p className="pt-desk-note">
            <em>工具侧判定理由</em> {breakdown.priorReason}
          </p>
        ) : (
          <p className="pt-desk-note">尚未记录上游 H4 判断依据。</p>
        )}
      </div>
      <ExecutionMaterials
        breakdown={{
          summary: breakdown.summary,
          calls: breakdown.calls,
          orphanResults: [],
        }}
        onCite={onCite}
      />
      <EnvironmentMaterials
        breakdown={{
          summary: breakdown.summary,
          alerts: breakdown.environmentClues.filter((item) => item.kind === "alert"),
          failureHints: breakdown.environmentClues.filter(
            (item) => item.kind === "failure_hint",
          ),
          tags: [],
          alertEmptyText: ENVIRONMENT_ALERT_EMPTY,
          failureEmptyText: ENVIRONMENT_FAILURE_EMPTY,
          tagEmptyText: ENVIRONMENT_TAG_EMPTY,
          records: breakdown.environmentClues.map((clue) => ({
            id: clue.id,
            name: clue.name,
            text: clue.text,
            sourcePath: clue.sourcePath,
          })),
          empty: !breakdown.environmentClues.length,
          note: ENVIRONMENT_INDIRECT_NOTE,
        }}
        onCite={onCite}
      />
    </>
  );
}

function ExecutionMaterials({
  breakdown,
  onCite,
}: {
  breakdown: DeskExecutionBreakdown;
  onCite: (item: DeskEvidenceItem) => void;
}) {
  return (
    <>
      <div className="pt-assembly" aria-label="执行概况">
        <div className="pt-assembly-top">
          <strong>{breakdown.summary}</strong>
        </div>
        {breakdown.calls.length ? (
          <div className="pt-assembly-flow" aria-label="调用配对">
            {breakdown.calls.map((call, index) => (
              <span key={call.key} className="pt-assembly-slot">
                {index > 0 ? <span className="pt-assembly-arrow">·</span> : null}
                <span data-filled={call.status === "returned" ? "yes" : "no"}>
                  {call.name}
                  <small>{executionStatusLabel[call.status]}</small>
                </span>
              </span>
            ))}
          </div>
        ) : null}
      </div>
      <div className="pt-input-panel">
        {breakdown.calls.length || breakdown.orphanResults.length ? (
          <div className="pt-task-rail">
            <article className="pt-input-entry">
              <div className="pt-step-fold-body">
                {breakdown.calls.map((call) => {
                  const hasArgsObject =
                    call.args &&
                    typeof call.args === "object" &&
                    !Array.isArray(call.args) &&
                    Object.keys(call.args as object).length > 0;
                  const paramCount = call.catalog?.parameters?.length ?? 0;
                  return (
                    <div key={call.key} className="pt-decision-call">
                      <div className="pt-step-fold-item">
                        <em>调用</em>
                        <p className="pt-decision-use">
                          {call.name}
                          <span className="pt-used-tag">{executionStatusLabel[call.status]}</span>
                        </p>
                      </div>
                      <div className="pt-step-fold-item">
                        <em>调用入参</em>
                        {hasArgsObject ? (
                          <JsonBlock value={call.args} />
                        ) : (
                          <p>{call.argsText || "无参数"}</p>
                        )}
                      </div>
                      <div className="pt-step-fold-item">
                        <em>工具结果 · {call.name}</em>
                        {call.result ? (
                          <>
                            <ToolResultBody item={call.result} />
                            {call.result.sourcePath ? (
                              <button type="button" onClick={() => onCite(call.result!)}>
                                <Quote size={12} />
                                引用
                              </button>
                            ) : null}
                          </>
                        ) : (
                          <p className="is-absent">未见对应返回。</p>
                        )}
                      </div>
                      {call.catalog ? (
                        <details className="pt-step-fold-item pt-param-fold">
                          <summary>
                            <em>工具说明（约定对照）</em>
                            <span>
                              {call.catalog.text ? "需要时展开" : "目录中未见说明正文"}
                              {paramCount ? ` · ${paramCount} 个参数` : " · 无参数说明"}
                            </span>
                          </summary>
                          {call.catalog.text ? (
                            <p>{call.catalog.text}</p>
                          ) : (
                            <p className="is-absent">目录中未见说明正文。</p>
                          )}
                          {paramCount ? (
                            <ul className="pt-param-list">
                              {call.catalog.parameters!.map((parameter) => (
                                <li key={parameter.name}>
                                  <b>{parameter.name}</b>
                                  {parameter.detail ? <span>{parameter.detail}</span> : null}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="is-absent">目录中未见参数说明。</p>
                          )}
                        </details>
                      ) : (
                        <div className="pt-step-fold-item">
                          <em>工具说明（约定对照）</em>
                          <p className="is-absent">工具目录中未匹配到 {call.name}。</p>
                        </div>
                      )}
                    </div>
                  );
                })}
                {breakdown.orphanResults.map((item) => (
                  <div key={item.key} className="pt-step-fold-item">
                    <em>{item.label}</em>
                    <ToolResultBody item={item} />
                    {item.sourcePath ? (
                      <button type="button" onClick={() => onCite(item)}>
                        <Quote size={12} />
                        引用
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            </article>
          </div>
        ) : (
          <p className="is-absent">本步无调用意图，也没有可核的执行返回。</p>
        )}
      </div>
    </>
  );
}

function DecisionMaterials({ breakdown }: { breakdown: DeskDecisionBreakdown }) {
  const [part, setPart] = useState("decision");
  const [openKey, setOpenKey] = useState("");
  const active = decisionMaterialParts.find(([id]) => id === part) ?? decisionMaterialParts[0];
  const tools = breakdown.tools
    .filter((item) => !item.empty)
    .slice()
    .sort(
      (left, right) =>
        Number(!!right.usedInStep) - Number(!!left.usedInStep) ||
        Number(!!right.usedInRound) - Number(!!left.usedInRound),
    );
  const skills = tools.filter((item) => item.kind === "skill");
  const toolRows = tools.filter((item) => item.kind !== "skill");
  const hasDecision =
    breakdown.reply.some((item) => !item.empty) ||
    breakdown.calls.length > 0 ||
    breakdown.stepResults.length > 0;
  const matchedResultKeys = new Set(
    breakdown.calls.map((call) => call.result?.key).filter(Boolean) as string[],
  );
  const orphanResults = breakdown.stepResults.filter(
    (item) => !item.empty && !matchedResultKeys.has(item.key),
  );
  return (
    <>
      <div className="pt-input-tabs" role="tablist" aria-label="本步模型决策">
        {decisionMaterialParts.map(([id, label]) => {
          const filled = decisionTabFilled(breakdown, id);
          const short = decisionTabLabels[id] ?? label;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              title={label}
              aria-label={`${label}（${filled ? "有" : "无"}）`}
              aria-selected={id === active[0]}
              data-filled={filled ? "yes" : "no"}
              onClick={() => setPart(id)}
            >
              {short}
              <small>{filled ? "有" : "无"}</small>
            </button>
          );
        })}
      </div>
      <div className="pt-input-panel" role="tabpanel">
        {active[0] === "decision" ? (
          hasDecision ? (
            <div className="pt-task-rail">
              <article className="pt-input-entry">
                <div className="pt-step-fold-body">
                  {breakdown.reply
                    .filter((item) => !item.empty)
                    .map((item) => (
                      <div key={item.key} className="pt-step-fold-item">
                        <em>发言</em>
                        <EntryBody item={item} />
                      </div>
                    ))}
                  {breakdown.calls.map((call) => (
                    <div key={call.key} className="pt-decision-call">
                      <div className="pt-step-fold-item">
                        <em>决策</em>
                        <p className="pt-decision-use">使用了工具 {call.name}</p>
                      </div>
                      {call.catalog ? (
                        <>
                          <div className="pt-step-fold-item">
                            <em>工具说明</em>
                            {call.catalog.text ? (
                              <p>{call.catalog.text}</p>
                            ) : (
                              <p className="is-absent">目录中未见说明正文。</p>
                            )}
                          </div>
                          <details className="pt-step-fold-item pt-param-fold">
                            <summary>
                              <em>参数说明</em>
                              <span>
                                {call.catalog.parameters?.length
                                  ? `${call.catalog.parameters.length} 个参数`
                                  : "无"}
                              </span>
                            </summary>
                            {call.catalog.parameters?.length ? (
                              <ul className="pt-param-list">
                                {call.catalog.parameters.map((parameter) => (
                                  <li key={parameter.name}>
                                    <b>{parameter.name}</b>
                                    {parameter.detail ? <span>{parameter.detail}</span> : null}
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <p className="is-absent">目录中未见参数说明。</p>
                            )}
                          </details>
                        </>
                      ) : (
                        <div className="pt-step-fold-item">
                          <em>工具说明</em>
                          <p className="is-absent">工具目录中未匹配到 {call.name}。</p>
                        </div>
                      )}
                      <div className="pt-step-fold-item">
                        <em>调用入参</em>
                        {call.args &&
                        typeof call.args === "object" &&
                        !Array.isArray(call.args) &&
                        Object.keys(call.args as object).length ? (
                          <JsonBlock value={call.args} />
                        ) : (
                          <p>{call.argsText}</p>
                        )}
                      </div>
                      <div className="pt-step-fold-item">
                        <em>工具结果 · {call.name}</em>
                        {call.result ? (
                          <ToolResultBody item={call.result} />
                        ) : (
                          <p className="is-absent">未见本步工具返回。</p>
                        )}
                      </div>
                    </div>
                  ))}
                  {orphanResults.map((item) => (
                    <div key={item.key} className="pt-step-fold-item">
                      <em>{item.label}</em>
                      <ToolResultBody item={item} />
                    </div>
                  ))}
                  {!breakdown.reply.some((item) => !item.empty) &&
                  !breakdown.calls.length &&
                  !orphanResults.length ? (
                    <p className="is-absent">本步未见决策或工具返回。</p>
                  ) : null}
                </div>
              </article>
            </div>
          ) : (
            <p className="is-absent">本步未见决策或工具返回。</p>
          )
        ) : tools.length === 0 ? (
          <p className="is-absent">{breakdown.tools[0]?.text || "这次输入里没有。"}</p>
        ) : (
          <>
            <p className="pt-catalog-count">
              {toolRows.length} 个工具，{skills.length} 个技能
            </p>
            <ul className="pt-catalog">
              {tools.map((item) => {
                const open = openKey === item.key;
                const names = (item.parameters ?? []).map((parameter) => parameter.name);
                const used = !!item.usedInStep || !!item.usedInRound;
                return (
                  <li key={item.key} data-used={used ? "yes" : undefined}>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setOpenKey(open ? "" : item.key)}
                    >
                      <span className="pt-kind">{item.kind === "skill" ? "技能" : "工具"}</span>
                      <span className="pt-catalog-title">
                        <strong>{item.label}</strong>
                        {item.usedInStep ? (
                          <span className="pt-used-tag">本步用过</span>
                        ) : item.usedInRound ? (
                          <span className="pt-used-tag">本轮用过</span>
                        ) : null}
                      </span>
                      {item.text ? <span className="pt-desc">{item.text}</span> : null}
                      {names.length ? <span className="pt-extra">{names.join("、")}</span> : null}
                    </button>
                    {open ? (
                      <div className="pt-catalog-detail">
                        {item.text ? <p>{item.text}</p> : null}
                        {item.parameters?.length ? (
                          <ul>
                            {item.parameters.map((parameter) => (
                              <li key={parameter.name}>
                                <b>{parameter.name}</b>
                                {parameter.detail ? <span>{parameter.detail}</span> : null}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </>
  );
}

function HistoryMaterials({
  breakdown,
  onCite,
}: {
  breakdown: DeskHistoryBreakdown;
  onCite: (item: DeskEvidenceItem) => void;
}) {
  const [part, setPart] = useState("history");
  const active = historyMaterialParts.find(([id]) => id === part) ?? historyMaterialParts[0];
  const rows =
    active[0] === "knowledge"
      ? breakdown.knowledge
      : active[0] === "taskState"
        ? breakdown.taskState
        : breakdown.history;
  return (
    <>
      <div className="pt-input-tabs" role="tablist" aria-label="历史相关取回">
        {historyMaterialParts.map(([id, label]) => {
          const filled = historyTabFilled(breakdown, id);
          const short = historyTabLabels[id] ?? label;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              title={label}
              aria-label={`${label}（${filled ? "有" : "无"}）`}
              aria-selected={id === active[0]}
              data-filled={filled ? "yes" : "no"}
              onClick={() => setPart(id)}
            >
              {short}
              <small>{filled ? "有" : "无"}</small>
            </button>
          );
        })}
      </div>
      <div className="pt-input-panel" role="tabpanel">
        {rows.every((item) => item.empty) ? (
          <p className="is-absent">{rows[0]?.text || "这一类没有对应消息"}</p>
        ) : (
          rows
            .filter((item) => !item.empty)
            .map((item) => (
              <article key={item.key} className="pt-input-entry">
                <em>{item.label}</em>
                <EntryBody item={item} />
                {item.sourcePath ? (
                  <button type="button" onClick={() => onCite(item)}>
                    <Quote size={12} />
                    引用
                  </button>
                ) : null}
              </article>
            ))
        )}
      </div>
    </>
  );
}

function InputMaterials({
  breakdown,
  stepOutput,
  stepResults,
  variant = "input",
}: {
  breakdown: DeskInputBreakdown;
  stepOutput: DeskStepOutput;
  stepResults: { id: string; name: string; text: string }[];
  variant?: "input" | "assembly";
}) {
  const assembly = variant === "assembly";
  const parts = assembly ? assemblyMaterialParts : inputMaterialParts;
  const [part, setPart] = useState(assembly ? "rules" : "taskFeedback");
  const [openKey, setOpenKey] = useState("");
  const [priorsOpen, setPriorsOpen] = useState(false);
  const [openPriorKey, setOpenPriorKey] = useState("");
  const [currentOpen, setCurrentOpen] = useState(!assembly);
  const active = parts.find(([id]) => id === part) ?? parts[0];
  const structure = assembly ? deskAssemblyStructure(breakdown) : null;
  const stepToolNames = new Set(stepOutput.decisions.map((item) => item.name).filter(Boolean));
  const tools = breakdown.tools
    .filter((item) => !item.empty && item.kind === "tool")
    .slice()
    .sort(
      (left, right) =>
        Number(stepToolNames.has(right.label)) - Number(stepToolNames.has(left.label)) ||
        Number(!!right.usedInRound) - Number(!!left.usedInRound),
    );
  const skills = breakdown.tools.filter((item) => !item.empty && item.kind === "skill");
  const toolAbsent = breakdown.tools.every((item) => item.empty);
  const priorCount = breakdown.priorSteps.length;
  const hasCurrent = !stepOutput.empty || stepResults.length > 0;
  return (
    <>
      {structure ? (
        <div className="pt-assembly" aria-label="装配结构">
          <div className="pt-assembly-top">
            <strong>装配结构</strong>
            {structure.specPending ? (
              <span className="pt-assembly-spec" title={structure.specText}>
                暂无装配规范
              </span>
            ) : null}
          </div>
          <div className="pt-assembly-flow" role="tablist" aria-label="Prompt 装配材料">
            {structure.slots.map((slot, index) => (
              <span key={slot.id} className="pt-assembly-slot">
                {index > 0 ? <span className="pt-assembly-arrow">→</span> : null}
                <button
                  type="button"
                  role="tab"
                  title={slot.label}
                  aria-label={`${slot.label}（${slot.filled ? "有" : "无"}）`}
                  aria-selected={part === slot.id}
                  aria-current={part === slot.id}
                  data-filled={slot.filled ? "yes" : "no"}
                  onClick={() => setPart(slot.id)}
                >
                  {slot.short}
                  <small>{slot.filled ? "有" : "无"}</small>
                </button>
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div
          className="pt-input-tabs"
          role="tablist"
          aria-label="本步模型输入"
        >
          {parts.map(([id, label]) => {
            const filled = tabFilled(breakdown, id);
            const short = inputTabLabels[id] ?? label;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                title={label}
                aria-label={`${label}（${filled ? "有" : "无"}）`}
                aria-selected={id === active[0]}
                data-filled={filled ? "yes" : "no"}
                onClick={() => setPart(id)}
              >
                {short}
                <small>{filled ? "有" : "无"}</small>
              </button>
            );
          })}
        </div>
      )}
      <div className="pt-input-panel" role="tabpanel">
        {active[0] === "tools" ? (
          toolAbsent ? (
            <p className="is-absent">{breakdown.tools[0]?.text || "这次输入里没有。"}</p>
          ) : (
            <>
              <p className="pt-catalog-count">
                {tools.length} 个工具，{skills.length} 个技能
              </p>
              <ul className="pt-catalog">
                {[...tools, ...skills].map((item) => {
                  const open = openKey === item.key;
                  const names = (item.parameters ?? []).map((parameter) => parameter.name);
                  const usedInStep = stepToolNames.has(item.label);
                  const used = usedInStep || !!item.usedInRound;
                  return (
                    <li key={item.key} data-used={used ? "yes" : undefined}>
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setOpenKey(open ? "" : item.key)}
                      >
                        <span className="pt-kind">{item.kind === "skill" ? "技能" : "工具"}</span>
                        <span className="pt-catalog-title">
                          <strong>{item.label}</strong>
                          {usedInStep ? (
                            <span className="pt-used-tag">本步用过</span>
                          ) : item.usedInRound ? (
                            <span className="pt-used-tag">本轮用过</span>
                          ) : null}
                        </span>
                        {item.text ? <span className="pt-desc">{item.text}</span> : null}
                        {names.length ? <span className="pt-extra">{names.join("、")}</span> : null}
                      </button>
                      {open ? (
                        <div className="pt-catalog-detail">
                          {item.text ? <p>{item.text}</p> : null}
                          {item.parameters?.length ? (
                            <ul>
                              {item.parameters.map((parameter) => (
                                <li key={parameter.name}>
                                  <b>{parameter.name}</b>
                                  {parameter.detail ? <span>{parameter.detail}</span> : null}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          )
        ) : active[0] === "taskFeedback" ? (
          <div className="pt-task-rail">
            {breakdown.task ? (
              <article className="pt-input-entry">
                <em>{breakdown.task.label}</em>
                <EntryBody item={breakdown.task} />
              </article>
            ) : (
              <p className="is-absent">本轮未见用户任务。</p>
            )}
            <details
              className="pt-input-entry pt-step-fold"
              open={currentOpen}
              onToggle={(event) => setCurrentOpen(event.currentTarget.open)}
            >
              <summary>
                <em>本步决策</em>
              </summary>
              <div className="pt-step-fold-body">
                {hasCurrent ? (
                  <>
                    {stepOutput.text ? (
                      <div className="pt-step-fold-item">
                        <em>发言</em>
                        <p>{stepOutput.text}</p>
                      </div>
                    ) : null}
                    <DecisionBlock decisions={stepOutput.decisions} />
                    {stepResults.map((item) => (
                      <div key={item.id} className="pt-step-fold-item">
                        <em>工具结果 · {item.name || "未命名"}</em>
                        {(() => {
                          const trimmed = item.text.trim();
                          if (
                            (trimmed.startsWith("{") || trimmed.startsWith("[")) &&
                            trimmed.length
                          ) {
                            try {
                              return <JsonBlock value={JSON.parse(trimmed)} />;
                            } catch {
                              /* fallthrough */
                            }
                          }
                          return item.text ? <p>{item.text}</p> : <p className="is-absent">无返回正文</p>;
                        })()}
                      </div>
                    ))}
                    {!stepOutput.decisions.length && !stepOutput.text && !stepResults.length ? (
                      <p className="is-absent">本步未见决策或工具返回。</p>
                    ) : null}
                  </>
                ) : (
                  <p className="is-absent">本步未见决策或工具返回。</p>
                )}
              </div>
            </details>
            {priorCount ? (
              <details
                className="pt-input-entry pt-step-fold"
                open={priorsOpen}
                onToggle={(event) => setPriorsOpen(event.currentTarget.open)}
              >
                <summary>
                  <em>前序步骤（{priorCount}）</em>
                </summary>
                <div className="pt-step-fold-body pt-prior-list">
                  {breakdown.priorSteps.map((step) => (
                    <details
                      key={step.key}
                      className="pt-prior-item"
                      open={openPriorKey === step.key}
                      onToggle={(event) => {
                        event.stopPropagation();
                        const next = event.currentTarget.open;
                        setOpenPriorKey(
                          next ? step.key : openPriorKey === step.key ? "" : openPriorKey,
                        );
                      }}
                    >
                      <summary>
                        <em>{step.title}</em>
                      </summary>
                      <div className="pt-step-fold-body">
                        {step.reply ? (
                          <div className="pt-step-fold-item">
                            <em>发言</em>
                            <EntryBody item={step.reply} />
                          </div>
                        ) : null}
                        <DecisionBlock decisions={step.decisions} />
                        {step.results.map((item) => (
                          <div key={item.key} className="pt-step-fold-item">
                            <em>{item.label}</em>
                            <EntryBody item={item} />
                          </div>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              </details>
            ) : (
              <article className="pt-input-entry">
                <em>前序步骤</em>
                <p className="is-absent">当前多半是本轮第一步，输入里还没有前序步骤。</p>
              </article>
            )}
          </div>
        ) : active[0] === "rules" ? (
          breakdown.rules.every((item) => item.empty) ? (
            <p className="is-absent">{breakdown.rules[0]?.text || "这次输入里没有。"}</p>
          ) : (
            breakdown.rules
              .filter((item) => !item.empty)
              .map((item) => (
                <article key={item.key} className="pt-input-entry pt-system-prompt">
                  <div className="pt-md">
                    <Markdown>{item.text}</Markdown>
                  </div>
                </article>
              ))
          )
        ) : (
          <>
            {assembly ? (
              <p className="pt-assembly-tab-note">
                本节点不主核取回对错（上一节点已判）；这里只看历史相关信息是否作为输入块被装入。
              </p>
            ) : null}
            {breakdown.earlierTurns.length === 0 ? (
              <p className="is-absent">没有更早轮次（本 Trace 可能从当前用户话开始）。</p>
            ) : (
              <div className="pt-task-rail">
                <article className="pt-input-entry">
                  <em>更早轮次（{breakdown.earlierTurns.length}）</em>
                </article>
                {breakdown.earlierTurns.map((turn) => (
                  <details key={turn.key} className="pt-input-entry pt-step-fold">
                    <summary>
                      <em>{turn.title}</em>
                    </summary>
                    <div className="pt-step-fold-body">
                      {turn.entries.map((item) => (
                        <div key={item.key} className="pt-step-fold-item">
                          <em>{item.label}</em>
                          <EntryBody item={item} />
                        </div>
                      ))}
                    </div>
                  </details>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

function trailMark(item: DeskTrailItem): string {
  if (item.state === "current") return "当前";
  if (item.state === "stopped") return "已停";
  if (item.id === "D1" && item.answer) {
    return gateLabels[item.answer] ?? labels[item.answer];
  }
  return item.answer ? labels[item.answer] : "已答";
}

export function PracticeDecision({
  trace,
  inv,
  update,
  go: _go,
  notify,
  autoSettleOpen = false,
}: {
  trace: RealTrace;
  inv: Investigation;
  update: (p: Partial<Investigation>) => void;
  go: (p: string) => void;
  notify: (s: string) => void;
  /** 从 /findings 进入时自动打开排查记录弹窗 */
  autoSettleOpen?: boolean;
}) {
  const [locatedSource, setLocatedSource] = useState<SourceEntry | null>(null);
  void _go;
  const practice = practiceState(inv),
    submitted = practice.rootSubmitted ?? inv.stage >= 3;
  const gateDraft: Verdict =
    practice.gateDraft ??
    inv.gateAnswer ??
    (inv.verdicts.complete || inv.verdicts.precise || inv.verdicts.consistent
      ? inv.verdicts.complete === "no" || inv.verdicts.precise === "no" || inv.verdicts.consistent === "no"
        ? "no"
        : inv.verdicts.complete === "yes" && inv.verdicts.precise === "yes" && inv.verdicts.consistent === "yes"
          ? "yes"
          : inv.verdicts.complete === "unknown" ||
              inv.verdicts.precise === "unknown" ||
              inv.verdicts.consistent === "unknown"
            ? "unknown"
            : ""
      : "");
  const gateNote = practice.gateNote ?? inv.decisionNotes.D1 ?? "";
  const surface = deskSurface({
    submitted,
    verdicts: inv.verdicts,
    answers: inv.answers,
    entry: inv.location?.entry,
    gate: submitted ? inv.gateAnswer || undefined : undefined,
    selectionFault: inv.selectionFault,
  });
  const brief = issueBriefOf(inv);
  const settlement = deskSettlement({
    submitted,
    verdicts: inv.verdicts,
    answers: inv.answers,
    entry: inv.location?.entry,
    gate: submitted ? inv.gateAnswer || undefined : undefined,
    selectionFault: inv.selectionFault,
    issueBrief: brief,
    pending: inv.pending,
  });
  const focus =
    surface.panel === "candidate"
      ? (surface.trail.at(-1)?.id ?? surface.candidateId ?? "D1")
      : (surface.nodeId ?? "D1");
  const [inspected, setInspected] = useState(focus),
    [routeOpen, setRouteOpen] = useState(false),
    [settleOpen, setSettleOpen] = useState(false),
    [debugChatUrl, setDebugChatUrl] = useState(""),
    [error, setError] = useState("");
  // 调试跳转：预取聊天页地址（ucopilot-ui?debug），点击时同步 window.open，避免被弹窗拦截。
  useEffect(() => {
    if (settlement.kind !== "candidate") return;
    let cancelled = false;
    loadDebugHealth()
      .then((health) => {
        if (!cancelled && health.chatUrl) setDebugChatUrl(health.chatUrl);
      })
      .catch(() => {
        /* 连不上时留空，点按钮再兜底重试 */
      });
    return () => {
      cancelled = true;
    };
  }, [settlement.kind]);
  const openDebugConsole = () => {
    const target = debugChatUrl;
    const win = window.open(target || "about:blank", "_blank");
    if (win && !target) {
      loadDebugHealth()
        .then((health) => {
          if (health.chatUrl) win.location.href = health.chatUrl;
        })
        .catch(() => {
          win.close();
        });
    }
  };
  const clearedAssistOnReload = useRef(false);
  const autoOpenedSettle = useRef(false);
  useEffect(() => {
    setInspected(focus);
    setError("");
  }, [focus]);
  useEffect(() => {
    if (autoOpenedSettle.current) return;
    // 只保留 /findings 深链自动开记录弹窗；页内生成记录不再自动弹窗，改按钮打开
    if (!autoSettleOpen) return;
    if (settlement.kind !== "candidate" && settlement.kind !== "pending") return;
    autoOpenedSettle.current = true;
    setSettleOpen(true);
  }, [autoSettleOpen, settlement.kind]);
  useEffect(() => {
    if (clearedAssistOnReload.current) return;
    clearedAssistOnReload.current = true;
    const nav = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (nav?.type !== "reload") return;
    const clearGate =
      !(practice.rootSubmitted ?? inv.stage >= 3) &&
      !inv.gateAnswer &&
      !!(practice.gateDraft || practice.gateNote || practice.gateHint);
    const clearE1 = !inv.answers.E1 && !!(practice.drafts?.E1 || practice.draftNotes?.E1);
    const clearD2 = !inv.answers.D2 && !!(practice.drafts?.D2 || practice.draftNotes?.D2);
    if (!clearGate && !clearE1 && !clearD2) return;
    const nextDrafts = { ...(practice.drafts ?? {}) };
    const nextNotes = { ...(practice.draftNotes ?? {}) };
    if (clearE1) {
      delete nextDrafts.E1;
      delete nextNotes.E1;
    }
    if (clearD2) {
      delete nextDrafts.D2;
      delete nextNotes.D2;
    }
    update({
      practice: {
        ...practice,
        ...(clearGate
          ? { gateDraft: undefined, gateNote: "", gateHint: "" }
          : {}),
        drafts: nextDrafts,
        draftNotes: nextNotes,
      },
    });
  }, [inv.id]);
  const node = decisionNodes.find((item) => item.id === inspected),
    isRoot = inspected === "D1",
    outcome = !decisionIds.has(inspected);
  const editable = inspected === surface.nodeId || surface.trail.some((item) => item.id === inspected);
  const model =
    trace.observations.find((o) => o.id === inv.modelObservationId) ??
    trace.observations.find((o) => o.id === inv.observationId && o.type === "GENERATION");
  const draft = practice.drafts?.[inspected] ?? inv.answers[inspected];
  const note = practice.draftNotes?.[inspected] ?? inv.decisionNotes[inspected] ?? "";
  const evidenceNode = decisionIds.has(inspected) ? inspected : null;
  const relatedTools = stepToolEvidence(trace, inv);
  const stepEnvObservations = [
    ...(model ? [model] : []),
    ...relatedTools,
  ];
  const environmentBreakdown = deskEnvironmentBreakdown({
    stepObservations: stepEnvObservations,
    traceObservations: trace.observations,
  });
  const evidenceSource = {
    input: model?.input,
    output: model?.output,
    tools: relatedTools.map((record) => ({
      id: record.id,
      name: record.name,
      text: normalizeAssistPreviewText(
        contentText(record.output).trim() || recordText(record.output),
      ),
    })),
    environment: environmentBreakdown.records,
    inputPrefix: model ? `observation:${model.id}.input` : "input",
    outputPrefix: model ? `observation:${model.id}.output` : "output",
    issueBrief: brief,
  };
  const evidence = evidenceNode ? deskEvidence(evidenceNode, evidenceSource) : [];
  const contrast = evidenceNode ? deskContrast(evidenceNode, evidenceSource) : null;
  const inputBreakdown = deskInputBreakdown(
    evidenceSource.input,
    evidenceSource.inputPrefix,
  );
  const assemblyStructure = deskAssemblyStructure(inputBreakdown);
  const historyBreakdown = deskHistoryBreakdown(
    evidenceSource.input,
    evidenceSource.inputPrefix,
  );
  const decisionBreakdown = deskDecisionBreakdown({
    ...evidenceSource,
    stepResults: evidenceSource.tools,
  });
  const executionBreakdown = deskExecutionBreakdown({
    ...evidenceSource,
    stepResults: evidenceSource.tools,
  });
  const historyActionBreakdown = deskHistoryActionBreakdown({
    ...evidenceSource,
    stepResults: evidenceSource.tools,
  });
  const h4PriorReason =
    practice.draftNotes?.H4 ??
    inv.decisionNotes?.H4 ??
    "";
  const toolRuntimeBreakdown = deskToolRuntimeBreakdown(
    {
      ...evidenceSource,
      stepResults: evidenceSource.tools,
      stepObservations: stepEnvObservations,
      traceObservations: trace.observations,
    },
    h4PriorReason,
  );
  const selectionSource = {
    input: evidenceSource.input,
    output: evidenceSource.output,
    inputPrefix: evidenceSource.inputPrefix,
    outputPrefix: evidenceSource.outputPrefix,
  };
  const skillSelectionBreakdown = deskSkillSelectionBreakdown(selectionSource);
  const stepOutput = deskStepOutput(evidenceSource.output);
  const showPendingSettlement =
    settlement.kind === "pending" &&
    (inspected === settlement.stoppedNodeId || !decisionIds.has(inspected));
  function pick(id: string) {
    setInspected(id);
    setError("");
  }
  function refer(ref: Reference) {
    const references = inv.references ?? [];
    if (!references.some((item) => item.path === ref.path))
      update({ references: [...references, ref] });
    notify("已添加原文引用");
  }
  function cite(item: DeskEvidenceItem) {
    if (!item.sourcePath || item.empty) return;
    if (
      item.sourcePath.startsWith("observation:") &&
      !item.sourcePath.includes(".input") &&
      !item.sourcePath.includes(".output")
    ) {
      const observationId = item.sourcePath.slice("observation:".length);
      refer({ observationId, field: "output", path: `${item.sourcePath}.output` });
      return;
    }
    const field =
      evidenceNode === "D2" || evidenceNode === "H3"
        ? "output"
        : "input";
    refer({ observationId: model?.id ?? trace.id, field, path: item.sourcePath });
  }
  function submit() {
    if (!editable) return;
    if (isRoot) {
      const savedNote = gateNote.trim();
      const message = deskSubmitError({ kind: "gate", gate: gateDraft, note: savedNote });
      if (message) {
        setError(message);
        return;
      }
      const nextVerdicts = verdictsFromGate(gateDraft);
      const settled = deriveDecision(nextVerdicts, {}, inv.location?.entry, {
        gate: gateDraft,
      });
      const done = !!settled.candidate || settled.pending;
      update({
        stage: done ? 4 : 3,
        gateAnswer: gateDraft,
        verdicts: nextVerdicts,
        answers: {},
        selectionFault: {},
        decisionNotes: savedNote ? { D1: savedNote } : {},
        pending: gateDraft === "unknown" ? savedNote : "",
        history: [
          ...inv.history,
          ...(submitted
            ? [
                "重新提交总问，清除后续判断；原路径：" +
                  JSON.stringify(surface.trail.map((item) => item.id)),
              ]
            : []),
        ],
        practice: {
          ...practice,
          rootSubmitted: true,
          drafts: {},
          draftNotes: {},
          gateDraft,
          gateNote,
          gateHint: "",
          selectionFaultDrafts: {},
        },
      });
      if (done) setSettleOpen(true);
    } else {
      const message = deskSubmitError({
        kind: "node",
        answer: draft ?? "",
        note,
        nodeId: inspected,
      });
      if (message) {
        setError(message);
        return;
      }
      const keep = keepAnswersBefore(inv, inspected);
      const nextAnswers = { ...keep.answers, [inspected]: draft as Answer };
      const settled = deriveDecision(inv.verdicts, nextAnswers, inv.location?.entry, {
        gate: inv.gateAnswer || undefined,
        selectionFault: keep.selectionFault,
      });
      const done = !!settled.candidate || settled.pending;
      update({
        ...keep,
        stage: done ? 4 : 3,
        answers: nextAnswers,
        selectionFault: keep.selectionFault ?? {},
        decisionNotes: { ...keep.decisionNotes, [inspected]: note },
        pending: draft === "unknown" ? note : inv.gateAnswer === "unknown" ? inv.pending : "",
        // 模型判断保存为非「否」时，旁挂次优化记录不再成立，一并清空
        ...(inspected === "D2" && draft !== "no" ? { secondary: undefined } : {}),
        history: [
          ...inv.history,
          ...(inv.answers[inspected]
            ? ["修改" + inspected + "，原路径：" + JSON.stringify(surface.trail.map((item) => item.id))]
            : []),
        ],
        practice: {
          ...practice,
          drafts: {},
          draftNotes: {},
        },
      });
      if (done) setSettleOpen(true);
    }
    setError("");
  }
  const activeAnswers = Object.fromEntries(
    surface.trail.flatMap((item) => (item.answer ? [[item.id, item.answer]] : [])),
  );
  const stepLabel = inv.location?.label ?? `步骤 ${inv.loop}`;
  const assistStepKey = inv.location?.key || `step:${inv.loop}`;
  const modelLabel = model?.name || model?.model || "未记录";
  const citationArchive = useCitationArchive(inv, update);
  const assistContext = {
    onCitationAccepted: citationArchive.accept,
    onLocateSource: setLocatedSource,
    canLocateSource: (source: SourceEntry) =>
      locateCitationSource(source, trace) !== null,
    sourceContext: {
      sourceFingerprint: trace.source.fingerprint,
      sourceVersion: trace.source.version,
      positionKey: inv.location?.key,
      modelObservationId: model?.id,
    },
    traceStepsJson: buildTraceStepsJson(stepsFor(trace, inv), inv.loop),
    sessionNeighborsJson: buildSessionNeighborsJson(
      [
        {
          id: trace.id,
          time: trace.startTime || "",
          stepCount: trace.loopCount || trace.generationCount || 0,
        },
        ...(trace.related || []).map((item) => ({
          id: item.id,
          time: item.startTime || "",
          stepCount: item.loopCount || item.generationCount || 0,
        })),
      ].sort((a, b) => String(a.time).localeCompare(String(b.time))),
      trace.id,
    ),
    cascadePriorJson: surface.trail.filter(item=>item.answer&&item.id!==surface.nodeId).map(item=>({nodeId:item.id,label:item.title,decision:item.answer,reason:item.id==="D1"?(inv.practice?.gateNote??""):(inv.decisionNotes[item.id]??"")})),
  };
  const titleText = isRoot
    ? "本步模型输入是否齐全、精准、一致？"
    : outcome
      ? objectById(inspected).name
      : (node?.title ?? "优化方向排查");
  const canReplaySettle =
    settlement.kind === "candidate" || settlement.kind === "pending";
  const settleRecord = canReplaySettle
    ? deskSettleRecord({
        submitted,
        verdicts: inv.verdicts,
        answers: inv.answers,
        entry: inv.location?.entry,
        gate: submitted ? inv.gateAnswer || undefined : undefined,
        selectionFault: inv.selectionFault,
        issueBrief: brief,
        pending: inv.pending,
        decisionNotes: inv.decisionNotes,
        secondary: inv.secondary,
        reviewMode: practice.reviewMode === "manual" ? "manual" : "llm",
        locationLabel: stepLabel,
        modelLabel,
        sessionId: trace.sessionId,
        sessionTraceCount: trace.related?.length
          ? trace.related.length + 1
          : undefined,
        traceId: trace.id,
        traceStartTime: trace.startTime,
        platform: trace.source?.platform,
        inputSummary: trace.input || contentText(model?.input).trim(),
        outputSummary: trace.output || contentText(model?.output).trim(),
        stepCount: trace.loopCount || trace.loops?.length || 0,
        toolOrder: relatedTools
          .map((item) => item.name)
          .filter((name, index, list) => name && list.indexOf(name) === index),
      })
    : null;
  function reopenLastForReview() {
    const last = surface.trail.filter((item) => item.answer).at(-1);
    if (!last) {
      setSettleOpen(false);
      return;
    }
    if (last.id === "D1") {
      update({
        stage: 3,
        gateAnswer: "",
        answers: {},
        selectionFault: {},
        practice: {
          ...practice,
          rootSubmitted: false,
          gateDraft: inv.gateAnswer || undefined,
          gateNote: inv.decisionNotes.D1 || "",
          drafts: {},
          draftNotes: {},
        },
      });
    } else {
      const keep = keepAnswersBefore(inv, last.id);
      update({
        ...keep,
        stage: 3,
        practice: {
          ...practice,
          drafts: { ...(practice.drafts ?? {}), [last.id]: last.answer! },
          draftNotes: {
            ...(practice.draftNotes ?? {}),
            [last.id]: inv.decisionNotes[last.id] || "",
          },
        },
      });
    }
    setSettleOpen(false);
  }
  // LLM 辅助：未落结案答案前走级联诊断台；树走完自动生成记录后仍留在级联台（reviewMode "llm"），
  // 普通决策台只经「改人工核对」进入。
  const cascadeAnswers = Object.keys(inv.answers ?? {}).length;
  if (
    practice.reviewMode === "llm" ||
    (practice.reviewMode !== "manual" && !inv.gateAnswer && cascadeAnswers === 0)
  ) {
    // 级联台提前返回；「开始进行 debug」不再弹抽屉，直接新标签跳聊天页调试环境。
    return (
      <LlmCascadeDesk
        trace={trace}
        inv={inv}
        update={update}
        notify={notify}
        onOpenDebug={openDebugConsole}
      />
    );
  }
  return (
    <section className="pt-decision">
      {outcome ? (
        <header className="pt-work-title">
          <div>
            <h1>
              <span className="pt-node-kicker">结案</span>
              {titleText}
            </h1>
          </div>
          <div>
            <Button variant="secondary" onClick={() => setRouteOpen(true)}>
              查看完整路线
            </Button>
            <Button
              variant="secondary"
              onClick={() => update({ stage: 1, practice: { ...practice, pane: "confirm" } })}
            >
              <ArrowLeft size={14} />
              回看定位步骤
            </Button>
          </div>
        </header>
      ) : (
        <>
          <h1 className="sr-only">{titleText}</h1>
          <div className="pt-desk-chrome">
            <div className="pt-desk-chrome-main">
              <nav className="pt-desk-trail" aria-label="已走路径">
                {surface.trail.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={inspected === item.id ? "step" : undefined}
                    aria-label={`节点 ${index + 1}：${item.title}（${trailMark(item)}）`}
                    title={item.title}
                    onClick={() => pick(item.id)}
                  >
                    <span className="pt-trail-index">
                      节点 {index + 1}
                      <em>{trailMark(item)}</em>
                    </span>
                    <strong>{item.title}</strong>
                  </button>
                ))}
              </nav>
              <div className="pt-desk-chrome-actions">
                {canReplaySettle ? (
                  <Button variant="secondary" onClick={() => setSettleOpen(true)}>
                    查看排查记录
                  </Button>
                ) : null}
                {settlement.kind === "candidate" &&
                fixRouteForCandidate(settlement.candidateId)?.fixable ? (
                  <Button variant="secondary" onClick={openDebugConsole}>
                    开始进行 debug
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={() => setRouteOpen(true)}>
                  查看完整路线
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => update({ stage: 1, practice: { ...practice, pane: "confirm" } })}
                >
                  <ArrowLeft size={14} />
                  回看定位步骤
                </Button>
              </div>
            </div>
            <p className="pt-desk-locate" aria-label="当前定位">
              <span title={trace.sessionId || undefined}>
                Session {trace.sessionId || "未记录"}
              </span>
              <span title={trace.id}>Trace {trace.id.slice(0, 12)}…</span>
              <span>{stepLabel}</span>
              <span title={modelLabel}>本步模型 {modelLabel}</span>
            </p>
          </div>
        </>
      )}
      <div className="pt-desk">
        <section className="pt-desk-evidence" aria-label="这一节点的原文">
          <header className="pt-desk-pane-head">
            <h2>
              {isRoot ? (
                <>
                  {stepLabel} · 模型收到的输入
                  <span className="pt-pane-hint">本轮任务 · 本步决策 · 前序步骤</span>
                </>
              ) : inspected === "H1" ? (
                <>
                  {stepLabel} · 历史相关取回
                  <span className="pt-pane-hint">会话历史 · 记忆知识 · 任务状态</span>
                </>
              ) : inspected === "H1A" ? (
                <>
                  {stepLabel} · 历史取回发起
                  <span className="pt-pane-hint">取回类调用 · 历史旁证</span>
                </>
              ) : inspected === "H2" ? (
                <>
                  {stepLabel} · Prompt 装配
                  <span className="pt-pane-hint">装没装 · 装成什么样 · 顺序对不对</span>
                </>
              ) : inspected === "H3" ? (
                <>
                  {stepLabel} · Skill 选用
                  <span className="pt-pane-hint">Skill 选用 · 技能目录 · 点名工具</span>
                </>
              ) : inspected === "D2" ? (
                <>
                  {stepLabel} · 本步模型决策
                  <span className="pt-pane-hint">发言 · 决策 · 工具说明 · 入参 · 结果</span>
                </>
              ) : inspected === "H4" ? (
                <>
                  {stepLabel} · 工具侧
                  <span className="pt-pane-hint">直连选用 · 执行配对 · 返回</span>
                </>
              ) : inspected === "H4E" ? (
                <>
                  {stepLabel} · 工具运行条件
                  <span className="pt-pane-hint">失败配对 · 运行线索 · 上游理由</span>
                </>
              ) : inspected === "E1" ? (
                <>
                  {stepLabel} · 环境与安全
                  <span className="pt-pane-hint">异常状态 · 失败线索 · 运行标签</span>
                </>
              ) : evidenceNode ? (
                <>
                  {stepLabel} · 本节点证据
                </>
              ) : (
                "材料"
              )}
            </h2>
          </header>
          {contrast ? <ContrastStrip contrast={contrast} /> : null}
          {isRoot ? (
            <InputMaterials
              key="D1"
              breakdown={inputBreakdown}
              stepOutput={stepOutput}
              stepResults={evidenceSource.tools}
            />
          ) : inspected === "H1" ? (
            <>
              <HistoryRetrievalAside breakdown={historyActionBreakdown} onCite={cite} />
              <HistoryMaterials breakdown={historyBreakdown} onCite={cite} />
            </>
          ) : inspected === "H1A" ? (
            <HistoryActionMaterials breakdown={historyActionBreakdown} onCite={cite} />
          ) : inspected === "H2" ? (
            <InputMaterials
              key="H2"
              variant="assembly"
              breakdown={inputBreakdown}
              stepOutput={stepOutput}
              stepResults={evidenceSource.tools}
            />
          ) : inspected === "H3" ? (
            <SelectionMaterials breakdown={skillSelectionBreakdown} />
          ) : inspected === "D2" ? (
            <DecisionMaterials breakdown={decisionBreakdown} />
          ) : inspected === "H4" ? (
            <ExecutionMaterials breakdown={executionBreakdown} onCite={cite} />
          ) : inspected === "H4E" ? (
            <ToolRuntimeMaterials breakdown={toolRuntimeBreakdown} onCite={cite} />
          ) : inspected === "E1" ? (
            <EnvironmentMaterials breakdown={environmentBreakdown} onCite={cite} />
          ) : evidenceNode ? (
            <>
              {evidence.map((item) => (
              <article key={item.key} className={item.empty ? "pt-desk-card is-empty" : "pt-desk-card"}>
                <em>{item.label}</em>
                <pre>{item.text}</pre>
                {!item.empty && item.sourcePath && (
                  <button type="button" onClick={() => cite(item)}>
                    <Quote size={12} />
                    引用
                  </button>
                )}
              </article>
              ))}
            </>
          ) : (
            <p className="pt-desk-note">候选对象不另附原文。点上面已答的节点，可以回看当时的材料。</p>
          )}
        </section>
        <div className="pt-desk-side">
        <section className="pt-issue-panel" aria-label="当前问题描述与预期">
          <header className="pt-desk-pane-head">
            <h2>当前问题描述与预期</h2>
          </header>
          <p className="pt-issue-body">
            {brief || "尚未填写"}
            <button
              type="button"
              className="pt-text-button"
              onClick={() => update({ stage: 1, practice: { ...practice, pane: "confirm" } })}
            >
              修改
            </button>
          </p>
        </section>
        <section className="pt-desk-judge" aria-label="当前节点判断标准">
          {!showPendingSettlement && !outcome ? (
            <header className="pt-desk-pane-head">
              <h2>
                当前节点判断标准
                <span className="pt-desk-pane-question">
                  {isRoot
                    ? "本步模型输入是否齐全、精准、一致？"
                    : (node?.title ?? titleText)}
                </span>
              </h2>
            </header>
          ) : null}
          {showPendingSettlement ? (
            <>
              <h2 className="pt-judge-title">待补材料</h2>
              <p className="pt-desk-note">
                证据不足，本期不生成优化对象。可查看排查记录或改判后继续。
              </p>
              <Button onClick={() => setSettleOpen(true)}>查看排查记录</Button>
            </>
          ) : outcome ? (
            <>
              <h2 className="pt-judge-title">{objectById(inspected).name}</h2>
              <Notice>先完成当前节点，再确认能否进入这个对象。</Notice>
            </>
          ) : (
            <>
              {node?.description && !isRoot && inspected !== "D2" ? (
                <p className="pt-desk-note">{node.description}</p>
              ) : null}
              {!editable && <Notice>此节点尚未到达。预览不会改变当前路线。</Notice>}
              {isRoot ? (
                <fieldset className="pt-node-question" disabled={!editable}>
                  <legend className="sr-only">本步模型输入是否齐全、精准、一致</legend>
                  <div className="pt-gate-hint is-open">
                    <ol className="pt-gate-steps">
                      <li>
                        <strong>齐全</strong>
                        ：该有的任务、规则、历史相关、Skill/工具说明、反馈，是否已进入本步输入。
                      </li>
                      <li>
                        <strong>精准</strong>
                        ：已出现内容是否正确、相关，有无失效、冗余或干扰。
                      </li>
                      <li>
                        <strong>一致</strong>
                        ：各块之间、以及与问题与预期是否衔接，是否使用当前有效信息。工具/Skill
                        说明若明显误导预期，应选「否」。
                      </li>
                    </ol>
                  </div>
                  <div className="pt-judge-choice-row">
                    <GateAssist
                      enabled={editable}
                      issueBrief={brief}
                      sessionId={trace.sessionId}
                      traceId={trace.id}
                      stepLabel={stepLabel}
                      stepKey={assistStepKey}
                      stepIndex={inv.loop}
                      stepCount={trace.loopCount || trace.generationCount || ""}
                      observationName={modelLabel}
                      {...assistContext}
                      breakdown={inputBreakdown}
                      stepOutput={stepOutput}
                      stepResults={evidenceSource.tools}
                      onApply={({ gateDraft: nextGate, gateNote: nextNote }) => {
                        update({
                          practice: {
                            ...practice,
                            gateDraft: nextGate === "na" ? "unknown" : nextGate,
                            gateHint: "",
                            gateNote: nextNote,
                          },
                        });
                        setError("");
                      }}
                    />
                    <div role="radiogroup" aria-label="总问" className="pt-gate-choices">
                      {(["yes", "no", "unknown"] as Verdict[]).map((value) => (
                        <label key={value} className={gateDraft === value ? "chosen" : ""}>
                          <input
                            type="radio"
                            name="decision-gate"
                            checked={gateDraft === value}
                            onChange={() => {
                              update({
                                practice: {
                                  ...practice,
                                  gateDraft: value,
                                  gateNote,
                                  gateHint: "",
                                },
                              });
                              setError("");
                            }}
                          />
                          {gateChoiceLabels[value]}
                        </label>
                      ))}
                    </div>
                  </div>
                  <label className="pt-field">
                    判断依据 / 待补信息
                    <textarea
                      aria-label="总问依据"
                      placeholder="否或证据不足时请写清：缺了哪块，或哪段不准/不一致"
                      value={gateNote}
                      onChange={(event) =>
                        update({
                          practice: {
                            ...practice,
                            gateDraft,
                            gateHint: "",
                            gateNote: event.target.value,
                          },
                        })
                      }
                    />
                  </label>
                </fieldset>
              ) : (
                <fieldset className="pt-node-question" disabled={!editable}>
                  <legend className="sr-only">{node?.title}</legend>
                  {inspected === "D2" ? (
                    <div className="pt-gate-hint is-open">
                      <ol className="pt-gate-steps">
                        <li>
                          <strong>决策</strong>
                          ：对照右上角预期，本步发言与调用是否选对、说对。
                        </li>
                        <li>
                          <strong>选型</strong>
                          ：对照工具目录，该不该调、调哪个是否合理。
                        </li>
                        <li>
                          <strong>边界</strong>
                          ：输入默认已够用；工具执行失败留给环境节点，不在此判否。选「是」且涉及工具调用时，下一步回核工具执行。
                        </li>
                      </ol>
                    </div>
                  ) : null}
                  <div className="pt-judge-choice-row">
                    {inspected === "H3" ? (
                      <SelectionAssist
                        enabled={editable}
                        issueBrief={brief}
                        sessionId={trace.sessionId}
                        traceId={trace.id}
                        stepLabel={stepLabel}
                        stepKey={assistStepKey}
                        stepIndex={inv.loop}
                        stepCount={trace.loopCount || trace.generationCount || ""}
                        observationName={modelLabel}
                        {...assistContext}
                        selectionBreakdown={skillSelectionBreakdown}
                        inputBreakdown={inputBreakdown}
                        stepOutput={stepOutput}
                        onApply={({ draft: nextDraft, note: nextNote }) => {
                          update({
                            practice: {
                              ...practice,
                              drafts: { ...practice.drafts, H3: nextDraft },
                              draftNotes: { ...practice.draftNotes, H3: nextNote },
                            },
                          });
                          setError("");
                        }}
                      />
                    ) : null}
                    {inspected === "D2" ? (
                      <DecisionAssist
                        enabled={editable}
                        issueBrief={brief}
                        sessionId={trace.sessionId}
                        traceId={trace.id}
                        stepLabel={stepLabel}
                        stepKey={assistStepKey}
                        stepIndex={inv.loop}
                        stepCount={trace.loopCount || trace.generationCount || ""}
                        observationName={modelLabel}
                        {...assistContext}
                        decisionBreakdown={decisionBreakdown}
                        inputBreakdown={inputBreakdown}
                        stepOutput={stepOutput}
                        onApply={({ draft: nextDraft, note: nextNote }) => {
                          update({
                            practice: {
                              ...practice,
                              drafts: { ...practice.drafts, D2: nextDraft },
                              draftNotes: { ...practice.draftNotes, D2: nextNote },
                            },
                          });
                          setError("");
                        }}
                      />
                    ) : null}
                    {inspected === "D2" && draft === "no" ? (
                      <HarnessSpaceAssist
                        enabled={editable}
                        issueBrief={brief}
                        sessionId={trace.sessionId}
                        traceId={trace.id}
                        stepLabel={stepLabel}
                        stepKey={assistStepKey}
                        stepIndex={inv.loop}
                        stepCount={trace.loopCount || trace.generationCount || ""}
                        observationName={modelLabel}
                        {...assistContext}
                        decisionBreakdown={decisionBreakdown}
                        inputBreakdown={inputBreakdown}
                        stepOutput={stepOutput}
                        onApply={({ secondary }) => {
                          update({
                            secondary: secondary
                              ? { object: secondary.object, note: secondary.note }
                              : undefined,
                          });
                        }}
                      />
                    ) : null}
                    {inspected === "H2" ? (
                      <AssemblyAssist
                        enabled={editable}
                        issueBrief={brief}
                        sessionId={trace.sessionId}
                        traceId={trace.id}
                        stepLabel={stepLabel}
                        stepKey={assistStepKey}
                        stepIndex={inv.loop}
                        stepCount={trace.loopCount || trace.generationCount || ""}
                        observationName={modelLabel}
                        {...assistContext}
                        breakdown={inputBreakdown}
                        structure={assemblyStructure}
                        stepOutput={stepOutput}
                        onApply={({ draft: nextDraft, note: nextNote }) => {
                          update({
                            practice: {
                              ...practice,
                              drafts: {
                                ...practice.drafts,
                                H2: nextDraft as Answer,
                              },
                              draftNotes: { ...practice.draftNotes, H2: nextNote },
                            },
                          });
                          setError("");
                        }}
                      />
                    ) : null}
                    {inspected === "H4" ? (
                      <ExecutionAssist
                        enabled={editable}
                        issueBrief={brief}
                        sessionId={trace.sessionId}
                        traceId={trace.id}
                        stepLabel={stepLabel}
                        stepKey={assistStepKey}
                        stepIndex={inv.loop}
                        stepCount={trace.loopCount || trace.generationCount || ""}
                        observationName={modelLabel}
                        {...assistContext}
                        executionBreakdown={executionBreakdown}
                        inputBreakdown={inputBreakdown}
                        stepOutput={stepOutput}
                        onApply={({ draft: nextDraft, note: nextNote }) => {
                          update({
                            practice: {
                              ...practice,
                              drafts: {
                                ...practice.drafts,
                                H4: nextDraft as Answer,
                              },
                              draftNotes: { ...practice.draftNotes, H4: nextNote },
                            },
                          });
                          setError("");
                        }}
                      />
                    ) : null}
                    {inspected === "H1" ? (
                      <HistoryAssist
                        enabled={editable}
                        issueBrief={brief}
                        sessionId={trace.sessionId}
                        traceId={trace.id}
                        stepLabel={stepLabel}
                        stepKey={assistStepKey}
                        stepIndex={inv.loop}
                        stepCount={trace.loopCount || trace.generationCount || ""}
                        observationName={modelLabel}
                        {...assistContext}
                        historyBreakdown={historyBreakdown}
                        historyActionBreakdown={historyActionBreakdown}
                        inputBreakdown={inputBreakdown}
                        stepOutput={stepOutput}
                        onApply={({ draft: nextDraft, note: nextNote }) => {
                          update({
                            practice: {
                              ...practice,
                              drafts: {
                                ...practice.drafts,
                                H1: nextDraft as Answer,
                              },
                              draftNotes: { ...practice.draftNotes, H1: nextNote },
                            },
                          });
                          setError("");
                        }}
                      />
                    ) : null}
                    {inspected === "H1A" ? (
                      <HistoryActionAssist
                        enabled={editable}
                        issueBrief={brief}
                        sessionId={trace.sessionId}
                        traceId={trace.id}
                        stepLabel={stepLabel}
                        stepKey={assistStepKey}
                        stepIndex={inv.loop}
                        stepCount={trace.loopCount || trace.generationCount || ""}
                        observationName={modelLabel}
                        {...assistContext}
                        historyActionBreakdown={historyActionBreakdown}
                        inputBreakdown={inputBreakdown}
                        stepOutput={stepOutput}
                        onApply={({ draft: nextDraft, note: nextNote }) => {
                          update({
                            practice: {
                              ...practice,
                              drafts: {
                                ...practice.drafts,
                                H1A: nextDraft as Answer,
                              },
                              draftNotes: { ...practice.draftNotes, H1A: nextNote },
                            },
                          });
                          setError("");
                        }}
                      />
                    ) : null}
                    {inspected === "H4E" ? (
                      <ToolRuntimeAssist
                        enabled={editable}
                        issueBrief={brief}
                        sessionId={trace.sessionId}
                        traceId={trace.id}
                        stepLabel={stepLabel}
                        stepKey={assistStepKey}
                        stepIndex={inv.loop}
                        stepCount={trace.loopCount || trace.generationCount || ""}
                        observationName={modelLabel}
                        {...assistContext}
                        toolRuntimeBreakdown={toolRuntimeBreakdown}
                        inputBreakdown={inputBreakdown}
                        stepOutput={stepOutput}
                        onApply={({ draft: nextDraft, note: nextNote }) => {
                          update({
                            practice: {
                              ...practice,
                              drafts: {
                                ...practice.drafts,
                                H4E: nextDraft as Answer,
                              },
                              draftNotes: { ...practice.draftNotes, H4E: nextNote },
                            },
                          });
                          setError("");
                        }}
                      />
                    ) : null}
                    {inspected === "E1" ? (
                      <EnvironmentAssist
                        enabled={editable}
                        issueBrief={brief}
                        sessionId={trace.sessionId}
                        traceId={trace.id}
                        stepLabel={stepLabel}
                        stepKey={assistStepKey}
                        stepIndex={inv.loop}
                        stepCount={trace.loopCount || trace.generationCount || ""}
                        observationName={modelLabel}
                        {...assistContext}
                        environmentRecords={evidenceSource.environment}
                        inputBreakdown={inputBreakdown}
                        stepOutput={stepOutput}
                        onApply={({ draft: nextDraft, note: nextNote }) => {
                          update({
                            practice: {
                              ...practice,
                              drafts: {
                                ...practice.drafts,
                                E1: nextDraft as Answer,
                              },
                              draftNotes: { ...practice.draftNotes, E1: nextNote },
                            },
                          });
                          setError("");
                        }}
                      />
                    ) : null}
                    <div role="radiogroup" aria-label="节点判断">
                      {(["yes", "no", ...(node?.na ? ["na"] : []), "unknown"] as Answer[]).map((answer) => (
                        <label key={answer} className={draft === answer ? "chosen" : ""}>
                          <input
                            type="radio"
                            name={"decision-" + inspected}
                            checked={draft === answer}
                            onChange={() => {
                              update({
                                practice: {
                                  ...practice,
                                  drafts: { ...practice.drafts, [inspected]: answer },
                                },
                              });
                              setError("");
                            }}
                          />
                          {labels[answer]}
                        </label>
                      ))}
                    </div>
                  </div>
                  <label className="pt-field">
                    判断依据 / 待补信息
                    <textarea
                      aria-label="判断依据 / 待补信息"
                      value={note}
                      onChange={(event) =>
                        update({
                          practice: {
                            ...practice,
                            draftNotes: { ...practice.draftNotes, [inspected]: event.target.value },
                          },
                        })
                      }
                    />
                  </label>
                </fieldset>
              )}
              {error && (
                <p className="pt-inline-error" role="alert">
                  {error}
                </p>
              )}
              {editable && (
                <Button onClick={submit}>
                  提交这一节点
                  <ArrowRight size={14} />
                </Button>
              )}
            </>
          )}
        </section>
        </div>
      </div>
      <Modal
        open={routeOpen}
        onOpenChange={setRouteOpen}
        title="完整决策路径"
        description="只读查看。提交判断仍在当前页面。"
      >
        <div className="pt-route-map">
          <DecisionDiagram
            current={surface.nodeId ?? undefined}
            selected={surface.trail.map((item) => item.id)}
            answers={activeAnswers}
            candidate={surface.candidateId}
            inspected={inspected}
            compact
          />
        </div>
      </Modal>
      <AssistSourceLocation
        source={locatedSource}
        trace={trace}
        onClose={() => setLocatedSource(null)}
      />
      <SettleRecordModal
        citations={inv.assistCitations}
        onImportCitations={citationArchive.merge}
        open={settleOpen}
        record={settleRecord}
        candidateId={
          settlement.kind === "candidate" ? settlement.candidateId : null
        }
        onOpenChange={setSettleOpen}
        onReview={reopenLastForReview}
      />
    </section>
  );
}
