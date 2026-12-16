import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  RefreshCw,
  RotateCcw,
  Save,
} from "lucide-react";
import { Button, downloadFile } from "../../components/ui";
import { DataSourceSwitch } from "../../app/DataSourceSwitch";
import {
  ASSIST_CAPABILITIES,
  defaultAssistSettings,
  validateAssistSettings,
  assistValueFingerprint,
  migrateLegacyAssistPrompt,
  type AssistSettings,
  type AssistCommonKey,
} from "@agent-optimize/shared/assist-settings.mjs";
import {
  settingsRequest,
  ensureAssistRuntime,
  useAssistRuntime,
  type AssistSettingsDocument,
} from "../../api/assistSettings";
import { AssistNodeEditor } from "./AssistNodeEditor";
import { AssistCommonEditor } from "./AssistCommonEditor";
import { AssistPromptPreview } from "./AssistPromptPreview";
import "./assist-settings.css";

const legacyKeys: Record<string, string> = {
  "locate-trace": "agent-tuning-assist-locate-prompt",
  "locate-step": "agent-tuning-assist-locate-step-prompt",
  D1: "agent-tuning-assist-gate-prompt",
  H1: "agent-tuning-assist-history-prompt",
  H1A: "agent-tuning-assist-history-action-prompt",
  H2: "agent-tuning-assist-assembly-prompt",
  H3: "agent-tuning-assist-selection-prompt",
  H4: "agent-tuning-assist-execution-prompt",
  H4E: "agent-tuning-assist-tool-runtime-prompt",
  E1: "agent-tuning-assist-environment-prompt",
  D2: "agent-tuning-assist-decision-prompt",
};
function localPrompt(id: string) {
  try {
    const value = JSON.parse(localStorage.getItem(legacyKeys[id]) ?? "null");
    return typeof value?.system === "string" &&
      typeof value?.userTemplate === "string"
      ? value
      : null;
  } catch {
    return null;
  }
}

export function AssistSettingsPage() {
  const runtime = useAssistRuntime();
  const initialNode = new URLSearchParams(
    location.hash.split("?")[1] ?? "",
  ).get("node");
  const [document, setDocument] = useState<AssistSettingsDocument>();
  const [draft, setDraft] = useState<AssistSettings>();
  const [tab, setTab] = useState(initialNode ? "nodes" : "common");
  const [nodeId, setNodeId] = useState(initialNode ?? "D1");
  const [commonKey, setCommonKey] = useState<AssistCommonKey>("role");
  const [nodeFiles, setNodeFiles] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState<{ error: boolean; text: string }>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewNodeId, setPreviewNodeId] = useState(initialNode ?? "D1");
  const defaults = useMemo(() => defaultAssistSettings(), []);
  const capabilities = document?.capabilities ?? [];
  const current = draft?.nodes[nodeId];
  const dirty =
    !!draft &&
    !!document &&
    assistValueFingerprint(draft) !== assistValueFingerprint(document.draft);
  useEffect(() => {
    let alive = true;
    settingsRequest()
      .then((value) => {
        if (!alive) return;
        setDocument(value);
        setDraft(value.draft);
        if (!value.draft.nodes[nodeId]) setNodeId("D1");
      })
      .catch((e) => alive && setNotice({ error: true, text: e.message }));
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = setTimeout(() => setNotice(undefined), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  function change(edit: (value: AssistSettings) => void) {
    setDraft((value) => {
      if (!value) return value;
      const next = structuredClone(value);
      edit(next);
      return next;
    });
    setNotice(undefined);
  }
  async function save() {
    if (!draft) return;
    setBusy("save");
    setNotice(undefined);
    try {
      const payload = structuredClone(draft);
      validateAssistSettings(payload);
      const value = await settingsRequest("", "PUT", { settings: payload });
      setDocument((v) => ({ ...value, capabilities: v?.capabilities }));
      setDraft(value.draft);
      setNotice({
        error: false,
        text: "草稿已保存，请重新加载后才会用于辅助核对。",
      });
    } catch (e) {
      setNotice({ error: true, text: (e as Error).message });
    } finally {
      setBusy("");
    }
  }
  async function reload() {
    setBusy("reload");
    setNotice(undefined);
    try {
      const value = await settingsRequest("/reload", "POST", {});
      setDocument((v) => ({ ...value, capabilities: v?.capabilities }));
      setDraft(value.draft);
      await ensureAssistRuntime(true);
      setNotice({
        error: false,
        text: "配置已重新加载。",
      });
    } catch (e) {
      setNotice({ error: true, text: (e as Error).message });
    } finally {
      setBusy("");
    }
  }
  function importLegacy() {
    if (!draft) return;
    const value = localPrompt(nodeId);
    if (!value) {
      setNotice({ error: true, text: "此节点没有浏览器旧稿。" });
      return;
    }
    setDraft(migrateLegacyAssistPrompt(draft, nodeId, value));
    setNotice({
      error: false,
      text: "旧稿已导入编辑区，原稿仍保留。请核对后保存并重新加载。",
    });
  }
  function backupLegacy() {
    downloadFile(
      "ai-prompts-browser-backup.json",
      JSON.stringify(
        Object.fromEntries(
          Object.entries(legacyKeys).flatMap(([id, key]) => {
            const raw = localStorage.getItem(key);
            return raw ? [[id, { key, raw }]] : [];
          }),
        ),
        null,
        2,
      ),
    );
  }
  return (
    <main id="main" className="pt-work ai-config-page">
      <nav className="pt-work-nav ai-config-nav" aria-label="实操工具">
        <a href="#/cases">
          <ArrowLeft size={14} />
          实操台
        </a>
        <ChevronRight size={12} />
        <strong className="current">AI 辅助配置</strong>
        <div className="pt-title-tools">
          <DataSourceSwitch />
        </div>
      </nav>
      <div className="ai-config-toolbar">
        <div
          className="pt-input-tabs ai-config-tabs"
          role="tablist"
          aria-label="AI 配置分类"
        >
          {[
            { id: "common", label: "公共提示词配置" },
            { id: "nodes", label: "判断节点提示词配置" },
            { id: "model", label: "全局模型配置" },
          ].map((item) => (
            <button
              type="button"
              key={item.id}
              role="tab"
              aria-selected={tab === item.id}
              aria-controls={`ai-tab-${item.id}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="ai-config-actions">
          <Button onClick={save} disabled={!!busy || !dirty}>
            <Save size={14} />
            {busy === "save" ? "保存中…" : "保存配置"}
          </Button>
          <Button
            variant="secondary"
            onClick={reload}
            disabled={!!busy || dirty || !draft}
            title={dirty ? "请先保存编辑内容" : "加载已保存配置"}
          >
            <RefreshCw size={14} />
            {busy === "reload" ? "加载中…" : "重新加载"}
          </Button>
        </div>
      </div>
      {notice && (
        <p
          className={`ai-config-message ${notice.error ? "is-error" : ""}`}
          role={notice.error ? "alert" : "status"}
        >
          {notice.text}
        </p>
      )}
      {document?.loadError && (
        <p className="ai-config-error" role="alert">
          配置文件读取失败：{document.loadError}
          。当前保留可用配置，请修正后重新加载。
        </p>
      )}
      {document?.pending && !dirty ? (
        <p className="ai-config-message is-pending" role="status">
          已有保存但未加载的配置（含密钥变更）。点「重新加载」后才会用于辅助核对。
        </p>
      ) : null}
      {!draft || !document ? (
        <p className="ai-loading" role="status">
          {notice?.error
            ? "暂时无法读取配置，请检查服务连接。"
            : "正在读取服务端配置…"}
        </p>
      ) : (
        <div id={`ai-tab-${tab}`} role="tabpanel" className="ai-tab-content">
          {tab === "common" && (
            <div>
              <AssistCommonEditor
                settings={draft}
                saved={document.draft}
                defaults={defaults}
                selectedKey={commonKey}
                onSelect={(key) => {
                  setCommonKey(key);
                }}
                onChange={change}
                onPreview={() => {
                  setPreviewNodeId(nodeId);
                  setPreviewOpen(true);
                }}
              />
            </div>
          )}
          {tab === "nodes" && current && (
            <AssistNodeEditor
              settings={draft}
              saved={document.draft}
              defaults={defaults}
              capabilities={capabilities}
              nodeId={nodeId}
              selectedFiles={nodeFiles}
              onFileChange={(id, key) =>
                setNodeFiles((v) => ({ ...v, [id]: key }))
              }
              onNodeChange={setNodeId}
              onChange={change}
              onPreview={() => {
                setPreviewNodeId(nodeId);
                setPreviewOpen(true);
              }}
              onImportLegacy={importLegacy}
              onBackupLegacy={backupLegacy}
              legacyAvailable={!!localPrompt(nodeId)}
            />
          )}
          {tab === "model" && (
            <section className="ai-model-panel" aria-label="全局模型配置">
              <header className="ai-panel-heading">
                <div>
                  <h2>模型连接</h2>
                  <p>
                    全部 {ASSIST_CAPABILITIES.length} 项辅助能力共用。当前生效模型：
                    {runtime.model || document.active.global.model || "未配置"}
                    。
                  </p>
                </div>
                <button
                  type="button"
                  className="ai-text-button"
                  disabled={!document.modelDefaults}
                  onClick={() =>
                    change((v) => {
                      v.global.baseUrl = document.modelDefaults!.baseUrl;
                      v.global.model = document.modelDefaults!.model;
                    })
                  }
                >
                  <RotateCcw size={13} />
                  恢复服务端连接
                </button>
              </header>
              <div className="ai-editor-body">
                <div className="ai-form-grid">
                  <label className="ai-form-wide">
                    模型服务地址
                    <input
                      type="url"
                      value={draft.global.baseUrl}
                      placeholder="https://…/v1"
                      onChange={(e) =>
                        change((v) => {
                          v.global.baseUrl = e.target.value;
                        })
                      }
                    />
                    <small>
                      {draft.global.baseUrl === document.modelDefaults?.baseUrl
                        ? "沿用服务端默认地址"
                        : "当前填写的覆盖地址"}
                      ；留空时使用服务端默认值。
                    </small>
                  </label>
                  <label className="ai-form-wide">
                    模型名称
                    <input
                      value={draft.global.model}
                      placeholder="服务支持的模型名称"
                      onChange={(e) =>
                        change((v) => {
                          v.global.model = e.target.value;
                        })
                      }
                    />
                    <small>
                      {draft.global.model === document.modelDefaults?.model
                        ? "沿用服务端默认模型"
                        : "当前填写的覆盖模型"}
                      。
                    </small>
                  </label>
                  <label className="ai-form-wide">
                    API Key
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={draft.global.apiKey ?? ""}
                      placeholder={
                        document.apiKeyConfigured
                          ? "服务端已配置；留空保留原值"
                          : "填写密钥，或沿用服务端环境变量"
                      }
                      onChange={(e) =>
                        change((v) => {
                          if (e.target.value) v.global.apiKey = e.target.value;
                          else delete v.global.apiKey;
                        })
                      }
                    />
                    <small>密钥仅保存在服务端，不会进入提示词预览。</small>
                  </label>
                </div>
                <details className="ai-advanced">
                  <summary>高级调用参数</summary>
                  <div className="ai-form-grid">
                    {[
                      {
                        key: "timeoutMs",
                        label: "超时（毫秒）",
                        optional: false,
                      },
                      {
                        key: "temperature",
                        label: "Temperature（留空则不发送）",
                        optional: true,
                      },
                      {
                        key: "maxOutputTokens",
                        label: "最大输出 Tokens（可留空）",
                        optional: true,
                      },
                      {
                        key: "retryCount",
                        label: "网络错误重试次数",
                        optional: false,
                      },
                    ].map((f) => (
                      <label key={f.key}>
                        {f.label}
                        <input
                          type="number"
                          step={f.key === "temperature" ? 0.1 : 1}
                          value={
                            draft.global[
                              f.key as
                                | "timeoutMs"
                                | "temperature"
                                | "maxOutputTokens"
                                | "retryCount"
                            ] ?? ""
                          }
                          onChange={(e) =>
                            change((v) => {
                              const key = f.key as
                                | "timeoutMs"
                                | "temperature"
                                | "maxOutputTokens"
                                | "retryCount";
                              if (e.target.value === "") {
                                if (
                                  key === "temperature" ||
                                  key === "maxOutputTokens"
                                ) {
                                  v.global[key] = null;
                                  return;
                                }
                                const fallback = defaults.global[key];
                                v.global[key] =
                                  typeof fallback === "number" &&
                                  Number.isFinite(fallback)
                                    ? fallback
                                    : key === "timeoutMs"
                                      ? 300000
                                      : 1;
                                return;
                              }
                              v.global[key] = Number(e.target.value);
                            })
                          }
                        />
                      </label>
                    ))}
                  </div>
                </details>
              </div>
            </section>
          )}
        </div>
      )}
      {draft && (
        <AssistPromptPreview
          settings={draft}
          capabilities={capabilities}
          nodeId={previewNodeId}
          onNodeChange={setPreviewNodeId}
          open={previewOpen}
          onOpenChange={setPreviewOpen}
        />
      )}
    </main>
  );
}
