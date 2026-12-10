import "./assist-common-editor.css";
import "./assist-node-editor.css";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  FileText,
  Folder,
  RotateCcw,
  Settings2,
  SquareArrowOutUpRight,
  Variable,
} from "lucide-react";
import {
  assistValueFingerprint,
  type AssistSettings,
  type AssistSettingsNode,
} from "@agent-optimize/shared/assist-settings.mjs";
import type { AssistSettingsDocument } from "../../api/assistSettings";
import {
  AssistCodeEditor,
  type AssistCodeEditorHandle,
} from "./AssistCodeEditor";

type NodeFile = {
  key: string;
  title: string;
  message: "System" | "User" | "输入配置";
};
type Props = {
  settings: AssistSettings;
  saved: AssistSettings;
  defaults: AssistSettings;
  capabilities: NonNullable<AssistSettingsDocument["capabilities"]>;
  nodeId: string;
  selectedFiles: Record<string, string>;
  onFileChange: (nodeId: string, key: string) => void;
  onNodeChange: (id: string) => void;
  onChange: (edit: (value: AssistSettings) => void) => void;
  onPreview: () => void;
  onImportLegacy: () => void;
  onBackupLegacy: () => void;
  legacyAvailable: boolean;
};
function filesFor(node: AssistSettingsNode, nodeId: string): NodeFile[] {
  return [
    { key: "intro", title: "节点职责", message: "System" },
    ...node.sections.map((s) => ({
      key: s.id,
      title: s.title,
      message: "System" as const,
    })),
    { key: "userTemplate", title: "User 提示词", message: "User" },
    ...(nodeId === "H2"
      ? [
          {
            key: "assemblySpecText",
            title: "装配规范",
            message: "输入配置" as const,
          },
        ]
      : []),
  ];
}
function valueFor(node: AssistSettingsNode, key: string) {
  if (key === "intro") return node.intro;
  if (key === "userTemplate") return node.userTemplate;
  if (key === "assemblySpecText") return node.assemblySpecText ?? "";
  return node.sections.find((s) => s.id === key)?.text ?? "";
}
function defaultKey(node: AssistSettingsNode) {
  return (
    node.sections.find((s) => s.title === "怎么判断")?.id ??
    node.sections.find((s) => s.title === "排查步骤")?.id ??
    "intro"
  );
}

export function AssistNodeEditor({
  settings,
  saved,
  defaults,
  capabilities,
  nodeId,
  selectedFiles,
  onFileChange,
  onNodeChange,
  onChange,
  onPreview,
  onImportLegacy,
  onBackupLegacy,
  legacyAvailable,
}: Props) {
  const [variablesOpen, setVariablesOpen] = useState(false);
  const editor = useRef<AssistCodeEditorHandle>(null);
  const node = settings.nodes[nodeId],
    capability = capabilities.find((c) => c.id === nodeId);
  const files = filesFor(node, nodeId),
    file =
      files.find((f) => f.key === selectedFiles[nodeId]) ??
      files.find((f) => f.key === defaultKey(node)) ??
      files[0];
  const value = valueFor(node, file.key);
  const groups = useMemo(
    () => [
      {
        id: "judge",
        label: "判断节点",
        items: capabilities.filter((c) => !c.id.startsWith("locate-")),
      },
      {
        id: "locate",
        label: "定位辅助",
        items: capabilities.filter((c) => c.id.startsWith("locate-")),
      },
    ],
    [capabilities],
  );
  const dirtyNodes = useMemo(
    () =>
      Object.fromEntries(
        capabilities.map((c) => [
          c.id,
          assistValueFingerprint(settings.nodes[c.id]) !==
            assistValueFingerprint(saved.nodes[c.id]),
        ]),
      ),
    [settings.nodes, saved.nodes, capabilities],
  );
  useEffect(() => {
    setVariablesOpen(false);
  }, [nodeId]);
  function selectFile(key: string) {
    onFileChange(nodeId, key);
    setVariablesOpen(false);
  }
  function changeText(text: string) {
    onChange((v) => {
      const target = v.nodes[nodeId];
      if (file.key === "intro") target.intro = text;
      else if (file.key === "userTemplate") target.userTemplate = text;
      else if (file.key === "assemblySpecText") target.assemblySpecText = text;
      else target.sections.find((s) => s.id === file.key)!.text = text;
    });
  }
  function fileDirty(key: string) {
    return valueFor(node, key) !== valueFor(saved.nodes[nodeId], key);
  }
  const hint =
    file.message === "System"
      ? "本节点的专属 System 内容，通用规则与输出协议会在请求时自动组装。"
      : file.message === "User"
        ? "完整 User 模板，占位符由当前节点的运行材料填入。"
        : "作为装配规范供本节点核对，实际装配仍以运行记录为准。";
  return (
    <div className="ai-common-workspace ai-node-workspace">
      <aside className="ai-common-sidebar ai-node-sidebar">
        <div className="ai-directory-title">
          <Folder size={14} />
          <strong>选择节点</strong>
        </div>
        <div className="ai-node-mobile-controls">
          <select
            aria-label="配置节点"
            value={nodeId}
            onChange={(e) => onNodeChange(e.target.value)}
          >
            {groups.map((group) => (
              <optgroup key={group.id} label={group.label}>
                {group.items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <select
            aria-label="节点提示词内容"
            value={file.key}
            onChange={(e) => selectFile(e.target.value)}
          >
            {["System", "User", "输入配置"].map((message) => (
              <optgroup key={message} label={message}>
                {files
                  .filter((f) => f.message === message)
                  .map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.title}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </div>
        <nav className="ai-node-tree" aria-label="节点提示词目录">
          {groups.map((group) => (
            <div className="ai-node-group" key={group.id}>
              <div className="ai-node-group-label">{group.label}</div>
              {group.items.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  aria-label={c.label}
                  aria-current={c.id === nodeId ? "page" : undefined}
                  aria-description={
                    dirtyNodes[c.id] ? "有未保存修改" : undefined
                  }
                  className={c.id === nodeId ? "selected" : ""}
                  onClick={() => onNodeChange(c.id)}
                >
                  <FileText size={13} />
                  <span>{c.label}</span>
                  {dirtyNodes[c.id] && (
                    <i className="ai-dirty-dot" aria-hidden="true" />
                  )}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <details className="ai-common-options ai-node-operations">
          <summary title="节点操作">
            <Settings2 size={13} />
            节点操作
          </summary>
          <div>
            <button
              type="button"
              onClick={() =>
                onChange((v) => {
                  v.nodes[nodeId] = structuredClone(defaults.nodes[nodeId]);
                })
              }
            >
              <RotateCcw size={12} />
              恢复此节点
            </button>
            <button
              type="button"
              disabled={!legacyAvailable}
              onClick={onImportLegacy}
            >
              导入此节点旧稿
            </button>
            <button type="button" onClick={onBackupLegacy}>
              备份全部旧稿
            </button>
            <p>操作仅针对当前节点；浏览器旧稿会保留。</p>
          </div>
        </details>
      </aside>
      <div className="ai-common-main ai-node-main">
        <header className="ai-common-editor-toolbar">
          <div className="ai-editor-file">
            <FileText size={15} />
            <span className="ai-node-file-owner">
              {capability?.label ?? nodeId}
            </span>
            <span className="ai-node-file-slash">/</span>
            <strong>{file.title}</strong>
            {fileDirty(file.key) && (
              <i className="ai-dirty-dot" aria-label="当前段未保存" />
            )}
          </div>
          <div className="ai-common-editor-actions">
            <button
              type="button"
              aria-label="恢复此段默认值"
              title="只恢复当前段的默认内容"
              onClick={() =>
                changeText(valueFor(defaults.nodes[nodeId], file.key))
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
        <nav className="ai-node-segments" aria-label="节点提示词段落">
          {(["System", "User", "输入配置"] as const).map((message) => {
            const items = files.filter((f) => f.message === message);
            if (!items.length) return null;
            return (
              <div className="ai-node-segment-group" key={message}>
                <span className="ai-node-segment-label">{message}</span>
                {items.map((item) => (
                  <button
                    type="button"
                    key={item.key}
                    aria-label={item.title}
                    aria-current={file.key === item.key ? "page" : undefined}
                    aria-description={
                      fileDirty(item.key) ? "有未保存修改" : undefined
                    }
                    className={file.key === item.key ? "selected" : ""}
                    onClick={() => selectFile(item.key)}
                  >
                    {item.title}
                    {fileDirty(item.key) && (
                      <i className="ai-dirty-dot" aria-hidden="true" />
                    )}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        {nodeId === "H3" &&
        /回查模型|selectionFault\s*=\s*tool|否时必须区分 selectionFault/.test(
          `${node.intro}\n${node.sections.map((s) => s.text).join("\n")}`,
        ) ? (
          <p className="ai-node-migrate-hint" role="status">
            本题只管 Skill 选用；直连工具选用与执行在 H4。自定义文案仍含旧「回查模型
            / selectionFault」规则时请更新，或恢复默认后再改。
          </p>
        ) : null}
        <div className="ai-common-meta">
          <span>
            <b>{file.message}</b>
            <span className="ai-meta-divider" />
            {file.message === "User"
              ? "完整输入模板"
              : file.message === "System"
                ? "本节点专属"
                : "装配规范"}
          </span>
          {file.message !== "输入配置" && (
            <button
              type="button"
              aria-expanded={variablesOpen}
              onClick={() => setVariablesOpen((v) => !v)}
            >
              <Variable size={13} />
              插入变量
              <ChevronDown size={12} />
            </button>
          )}
        </div>
        {variablesOpen && (
          <div className="ai-node-variable-picker" aria-label="可用节点变量">
            <header>
              <span>运行时自动填入，点击插入光标位置</span>
              <button type="button" onClick={() => setVariablesOpen(false)}>
                收起
              </button>
            </header>
            <ul>
              {capability?.variables.map((variable) => (
                <li key={variable.name}>
                  <button
                    type="button"
                    aria-label={`插入 ${variable.name}`}
                    onClick={() => {
                      editor.current?.insert(`{{${variable.name}}}`);
                      setVariablesOpen(false);
                    }}
                  >
                    <code>{`{{${variable.name}}}`}</code>
                    <span>{variable.description}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <AssistCodeEditor
          key={`${nodeId}:${file.key}`}
          ref={editor}
          value={value}
          label={file.title}
          path={`nodes.${nodeId}.${file.key === "intro" || file.key === "userTemplate" || file.key === "assemblySpecText" ? file.key : `sections.${file.key}`}`}
          onChange={changeText}
        />
        <footer className="ai-editor-status">
          <span title={hint}>{hint}</span>
          <span>{value.split("\n").length} 行</span>
        </footer>
      </div>
    </div>
  );
}
