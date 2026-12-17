import { useState } from "react";
import { Quote } from "lucide-react";
import {
  decisionMaterialParts,
  selectionMaterialParts,
  type DeskContrast,
  type DeskDecisionBreakdown,
  type DeskEnvironmentBreakdown,
  type DeskEvidenceItem,
  type DeskExecutionBreakdown,
  type DeskSelectionBreakdown,
} from "../../domain/decision-desk";

export function ContrastStrip({ contrast }: { contrast: DeskContrast }) {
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

export function JsonBlock({ value }: { value: unknown }) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return (
    <pre className="pt-json" tabIndex={0}>
      {text}
    </pre>
  );
}

export function EntryBody({ item }: { item: DeskEvidenceItem }) {
  if (item.format === "json" && item.data !== undefined) {
    return <JsonBlock value={item.data} />;
  }
  if (item.text) return <p>{item.text}</p>;
  return null;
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

export function SelectionMaterials({ breakdown }: { breakdown: DeskSelectionBreakdown }) {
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

export const executionStatusLabel: Record<DeskExecutionBreakdown["calls"][number]["status"], string> = {
  returned: "有返回",
  missing: "未见返回",
  empty: "返回为空",
};

export function EnvironmentMaterials({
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

export function ExecutionMaterials({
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

export function DecisionMaterials({ breakdown }: { breakdown: DeskDecisionBreakdown }) {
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
