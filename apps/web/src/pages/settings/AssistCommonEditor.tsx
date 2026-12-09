import "./assist-common-editor.css";
import "./assist-node-editor.css";
import { useState } from "react";
import {
  FileText,
  Folder,
  RotateCcw,
  Settings2,
  SquareArrowOutUpRight,
} from "lucide-react";
import {
  ASSIST_COMMON_MODULES,
  type AssistSettings,
  type AssistCommonKey,
} from "@agent-optimize/shared/assist-settings.mjs";
import { AssistCodeEditor } from "./AssistCodeEditor";

const COMMON_SIDES = [
  { id: "judge", label: "判断节点" },
  { id: "locate", label: "定位辅助" },
] as const;

type CommonSideId = (typeof COMMON_SIDES)[number]["id"];

type Props = {
  settings: AssistSettings;
  saved: AssistSettings;
  defaults: AssistSettings;
  selectedKey: AssistCommonKey;
  onSelect: (key: AssistCommonKey) => void;
  onChange: (edit: (value: AssistSettings) => void) => void;
  onPreview: () => void;
};
export function AssistCommonEditor({
  settings,
  saved,
  defaults,
  selectedKey,
  onSelect,
  onChange,
  onPreview,
}: Props) {
  const [sideId, setSideId] = useState<CommonSideId>("judge");
  const module =
    ASSIST_COMMON_MODULES.find((m) => m.key === selectedKey) ??
    ASSIST_COMMON_MODULES[0];
  const key = module.key;
  const side = COMMON_SIDES.find((s) => s.id === sideId) ?? COMMON_SIDES[0];
  const anyDirty = ASSIST_COMMON_MODULES.some(
    (m) =>
      settings.common[m.key] !== saved.common[m.key] ||
      (m.key === "citationRules" &&
        settings.common.referenceMode !== saved.common.referenceMode),
  );
  function dirty(id: AssistCommonKey) {
    return (
      settings.common[id] !== saved.common[id] ||
      (id === "citationRules" &&
        settings.common.referenceMode !== saved.common.referenceMode)
    );
  }
  return (
    <div className="ai-common-workspace ai-node-workspace">
      <aside className="ai-common-sidebar ai-node-sidebar">
        <div className="ai-directory-title">
          <Folder size={14} />
          <strong>选择侧</strong>
        </div>
        <div className="ai-node-mobile-controls">
          <select
            aria-label="配置侧"
            value={sideId}
            onChange={(e) => setSideId(e.target.value as CommonSideId)}
          >
            {COMMON_SIDES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <select
            aria-label="公共提示词内容"
            value={key}
            onChange={(e) => onSelect(e.target.value as AssistCommonKey)}
          >
            <optgroup label="System">
              {ASSIST_COMMON_MODULES.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.title}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
        <nav className="ai-node-tree" aria-label="公共提示词目录">
          <div className="ai-node-group">
            <div className="ai-node-group-label">应用侧</div>
            {COMMON_SIDES.map((s) => (
              <button
                type="button"
                key={s.id}
                aria-label={s.label}
                aria-current={sideId === s.id ? "page" : undefined}
                aria-description={
                  anyDirty && sideId === s.id ? "有未保存修改" : undefined
                }
                className={sideId === s.id ? "selected" : ""}
                onClick={() => setSideId(s.id)}
              >
                <FileText size={13} />
                <span>{s.label}</span>
                {anyDirty && sideId === s.id && (
                  <i className="ai-dirty-dot" aria-hidden="true" />
                )}
              </button>
            ))}
          </div>
        </nav>
        <details className="ai-common-options">
          <summary>
            <Settings2 size={13} />
            材料选项
          </summary>
          <div>
            {[
              { key: "traceSummaryLimit", label: "Trace 摘要字数" },
              { key: "stepSummaryLimit", label: "步骤摘要字数" },
            ].map((field) => (
              <label key={field.key}>
                {field.label}
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={
                    settings.common[
                      field.key as "traceSummaryLimit" | "stepSummaryLimit"
                    ]
                  }
                  onChange={(e) =>
                    onChange((v) => {
                      Object.assign(v.common, {
                        [field.key]: Number(e.target.value),
                      });
                    })
                  }
                />
              </label>
            ))}
            <p>仅影响定位概览的摘要长度。</p>
          </div>
        </details>
      </aside>
      <div className="ai-common-main ai-node-main">
        <header className="ai-common-editor-toolbar">
          <div className="ai-editor-file">
            <FileText size={15} />
            <span className="ai-node-file-owner">{side.label}</span>
            <span className="ai-node-file-slash">/</span>
            <strong>{module.title}</strong>
            {dirty(key) && (
              <i className="ai-dirty-dot" aria-label="当前模块未保存" />
            )}
          </div>
          <div className="ai-common-editor-actions">
            <button
              type="button"
              aria-label="恢复此模块默认值"
              onClick={() =>
                onChange((v) => {
                  v.common[key] = defaults.common[key];
                })
              }
            >
              <RotateCcw size={13} />
              <span>恢复默认</span>
            </button>
            <button
              type="button"
              data-preview-trigger="true"
              onClick={onPreview}
            >
              <SquareArrowOutUpRight size={13} />
              预览完整节点
            </button>
          </div>
        </header>
        <nav className="ai-node-segments" aria-label="公共提示词段落">
          <div className="ai-node-segment-group">
            <span className="ai-node-segment-label">System</span>
            {ASSIST_COMMON_MODULES.map((m) => (
              <button
                type="button"
                key={m.key}
                aria-label={m.title}
                aria-current={key === m.key ? "page" : undefined}
                aria-description={dirty(m.key) ? "有未保存修改" : undefined}
                className={key === m.key ? "selected" : ""}
                onClick={() => onSelect(m.key)}
              >
                {m.title}
                {dirty(m.key) && (
                  <i className="ai-dirty-dot" aria-hidden="true" />
                )}
              </button>
            ))}
          </div>
        </nav>
        <div className="ai-common-meta">
          <span>
            <b>System</b>
            <span className="ai-meta-divider" />
            {side.label}公共规则
          </span>
          {key === "citationRules" && (
            <label>
              引用方式
              <select
                aria-label="引用方式"
                value={settings.common.referenceMode}
                onChange={(e) =>
                  onChange((v) => {
                    v.common.referenceMode = e.target.value;
                  })
                }
              >
                <option value="short_quote">材料编号 + 原文</option>
                <option value="source_only">仅材料编号</option>
                <option value="off">不附引用</option>
              </select>
            </label>
          )}
        </div>
        <AssistCodeEditor
          key={`${sideId}:${key}`}
          value={settings.common[key]}
          label={module.title}
          path={`common.${key}`}
          onChange={(text) =>
            onChange((v) => {
              v.common[key] = text;
            })
          }
        />
        <footer className="ai-editor-status">
          <span>{module.description}</span>
          <span>{settings.common[key].split("\n").length} 行</span>
        </footer>
      </div>
    </div>
  );
}
