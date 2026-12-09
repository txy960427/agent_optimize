import { useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Copy, RefreshCw, X } from "lucide-react";
import {
  compileAssistSettingsPrompt,
  type AssistSettings,
} from "@agent-optimize/shared/assist-settings.mjs";
import {
  previewAssistSettings,
  readAssistPreviewContext,
  useAssistRuntime,
} from "../../api/assistSettings";
import { copyText } from "../../lib/copyText";
import "./assist-preview-dialog.css";

type Props = {
  settings: AssistSettings;
  capabilities: { id: string; label: string }[];
  nodeId: string;
  onNodeChange: (id: string) => void;
  open: boolean;
  onOpenChange: (value: boolean) => void;
};
export function AssistPromptPreview({
  settings,
  capabilities,
  nodeId,
  onNodeChange,
  open,
  onOpenChange,
}: Props) {
  useAssistRuntime();
  const context = readAssistPreviewContext(nodeId);
  const [message, setMessage] = useState<"system" | "user">("system");
  const [mode, setMode] = useState<"actual" | "template">("template");
  const [actual, setActual] =
    useState<Awaited<ReturnType<typeof previewAssistSettings>>>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [copied, setCopied] = useState(false);
  const requestRef = useRef(0);
  const compiled = useMemo(
    () => compileAssistSettingsPrompt(settings, nodeId),
    [settings, nodeId],
  );
  async function loadActual() {
    const request = ++requestRef.current;
    setMode("actual");
    setActual(undefined);
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const value = await previewAssistSettings(nodeId, settings);
      if (request === requestRef.current) setActual(value);
    } catch (e) {
      if (request === requestRef.current) {
        setError((e as Error).message);
        setMode("template");
      }
    } finally {
      if (request === requestRef.current) setBusy(false);
    }
  }
  useEffect(() => {
    requestRef.current++;
    setActual(undefined);
    setError("");
    setCopied(false);
    setBusy(false);
    if (open && context) void loadActual();
    else setMode("template");
    return () => {
      requestRef.current++;
    };
  }, [open, nodeId, settings, context?.fingerprint]);
  const text =
    mode === "actual"
      ? actual
        ? message === "system"
          ? actual.prompt.system
          : actual.prompt.user
        : ""
      : message === "system"
        ? compiled.system
        : compiled.userTemplate;
  const ready = mode === "template" || !!actual;
  async function copy() {
    if (await copyText(text)) setCopied(true);
    else setError("复制失败，请在文本中选择复制。");
  }
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="ai-final-overlay" />
        <Dialog.Content
          className="ai-final-dialog"
          aria-describedby="ai-final-description"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            document
              .querySelector<HTMLButtonElement>('[data-preview-trigger="true"]')
              ?.focus();
          }}
        >
          <header className="ai-final-heading">
            <div>
              <Dialog.Title>模型请求预览</Dialog.Title>
              <Dialog.Description id="ai-final-description">
                完整 System / User · 使用当前配置草稿组装
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                className="ai-final-close"
                aria-label="关闭预览"
              >
                <X size={18} />
              </button>
            </Dialog.Close>
          </header>
          <div className="ai-final-controls">
            <label>
              查看节点
              <select
                aria-label="预览节点"
                value={nodeId}
                onChange={(e) => onNodeChange(e.target.value)}
              >
                {["判断节点", "定位辅助"].map((label, index) => (
                  <optgroup key={label} label={label}>
                    {capabilities
                      .filter((c) => c.id.startsWith("locate-") === !!index)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label>
              输入材料
              <select
                aria-label="预览材料"
                value={mode}
                onChange={(e) => {
                  if (e.target.value === "actual") void loadActual();
                  else {
                    requestRef.current++;
                    setMode("template");
                    setActual(undefined);
                    setBusy(false);
                    setCopied(false);
                  }
                }}
              >
                <option value="actual" disabled={!context}>
                  当前运行材料
                </option>
                <option value="template">模板（含占位符）</option>
              </select>
            </label>
            {mode === "actual" && (
              <button
                type="button"
                className="ai-final-refresh"
                onClick={loadActual}
                disabled={busy}
                aria-label="重新载入运行材料"
              >
                <RefreshCw size={14} />
              </button>
            )}
          </div>
          <div className="ai-final-message-bar">
            <div className="pt-input-tabs" role="tablist" aria-label="请求消息">
              {(["system", "user"] as const).map((part) => (
                <button
                  type="button"
                  role="tab"
                  key={part}
                  aria-selected={message === part}
                  onClick={() => {
                    setMessage(part);
                    setCopied(false);
                  }}
                >
                  {part === "system" ? "System" : "User"}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="ai-final-copy"
              onClick={copy}
              disabled={!ready}
              aria-label={`复制完整 ${message === "system" ? "System" : "User"}`}
            >
              <Copy size={14} />
              {copied ? "已复制" : "复制全文"}
            </button>
          </div>
          {error && (
            <p className="ai-final-error" role="alert">
              {error}
            </p>
          )}
          {busy ? (
            <div className="ai-final-loading" role="status">
              正在组装当前运行材料…
            </div>
          ) : (
            <pre
              className="ai-final-code"
              tabIndex={0}
              aria-label={`完整 ${message === "system" ? "System" : "User"} 文本`}
            >
              {text}
            </pre>
          )}
          <footer className="ai-final-footer">
            <span>
              {mode === "actual" && actual
                ? `已代入当前运行材料 · ${String(context?.value.traceId ?? context?.value.sessionId ?? "当前记录")}`
                : context
                  ? "模板预览：保留变量占位符。"
                  : "没有当前节点的运行材料，展示组装后的模板；在实操台打开该节点后可查看真实值。"}
            </span>
            <span>只读 · 不调用模型</span>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
