import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  defaultAssistSettings,
  validateAssistSettings,
  assistValueFingerprint,
} from "@agent-optimize/shared/assist-settings.mjs";

export const defaultAssistSettingsPath = fileURLToPath(
  new URL("../../data/assist-settings/config.json", import.meta.url),
);
export function createAssistSettingsStore({
  config = {},
  filePath = process.env.ASSIST_SETTINGS_PATH || defaultAssistSettingsPath,
} = {}) {
  let active = defaultAssistSettings(config.assist),
    draft = structuredClone(active),
    loadError = null;
  const baseKey = config.assist?.apiKey ?? "";
  const modelDefaults = { ...defaultAssistSettings(config.assist).global };
  delete modelDefaults.apiKey;
  function effectiveSettings(value) {
    const out = structuredClone(value);
    out.global.baseUrl = out.global.baseUrl || modelDefaults.baseUrl;
    out.global.model = out.global.model || modelDefaults.model;
    return out;
  }
  const revision = () =>
    assistValueFingerprint({
      ...active,
      credential: active.global.apiKey ?? baseKey,
    });
  function publicSettings(s) {
    const out = effectiveSettings(s);
    delete out.global.apiKey;
    return out;
  }
  /** 含密钥指纹：仅改 API Key 也会标 pending */
  function pendingFingerprint(settings) {
    return assistValueFingerprint({
      settings: publicSettings(settings),
      credential: settings.global.apiKey ?? baseKey,
    });
  }
  function readDocument() {
    const d = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (d.version !== 1 || !d.active || !d.draft)
      throw new Error("配置文件结构无效");
    return d;
  }
  function writeDocument(nextActive, nextDraft) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(
      temp,
      JSON.stringify(
        { version: 1, active: nextActive, draft: nextDraft },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    fs.renameSync(temp, filePath);
  }
  try {
    const doc = readDocument();
    active = validateAssistSettings(doc.active);
    draft = validateAssistSettings(doc.draft);
  } catch (e) {
    if (e.code !== "ENOENT") loadError = e.message;
  }
  return {
    getSnapshot() {
      const g = effectiveSettings(active).global;
      const apiKey = g.apiKey ?? baseKey;
      const configured =
        g.mode === "mock" ||
        (g.mode === "live" && !!g.baseUrl && !!apiKey && !!g.model);
      return {
        revision: revision(),
        settings: structuredClone(active),
        config: {
          ...config,
          assist: {
            ...config.assist,
            ...g,
            referenceMode: active.common.referenceMode,
            apiKey,
            configured,
            settings: structuredClone(active),
            configRevision: revision(),
          },
        },
      };
    },
    readPublic() {
      return {
        active: publicSettings(active),
        draft: publicSettings(draft),
        revision: revision(),
        pending: pendingFingerprint(active) !== pendingFingerprint(draft),
        apiKeyConfigured: !!(draft.global.apiKey ?? baseKey),
        loadError,
        modelDefaults: { ...modelDefaults, apiKeyConfigured: !!baseKey },
        modelSources: {
          baseUrl:
            active.global.baseUrl &&
            active.global.baseUrl !== modelDefaults.baseUrl
              ? "local-override"
              : "server-default",
          model:
            active.global.model && active.global.model !== modelDefaults.model
              ? "local-override"
              : "server-default",
        },
      };
    },
    save(value) {
      const incoming = structuredClone(value);
      if (
        incoming?.global &&
        incoming.global.apiKey === undefined &&
        draft.global.apiKey !== undefined
      )
        incoming.global.apiKey = draft.global.apiKey;
      const next = validateAssistSettings(incoming);
      writeDocument(active, next);
      draft = next;
      return this.readPublic();
    },
    reload() {
      const doc = readDocument();
      const next = validateAssistSettings(doc.draft);
      const hasConnection =
        !!(next.global.baseUrl || modelDefaults.baseUrl) &&
        !!(next.global.model || modelDefaults.model) &&
        !!(next.global.apiKey ?? baseKey);
      // 页面不提供模式开关：仅在「重新加载」时，把未启用但已配齐连接的 off 升为 live；mock 保持不动。
      if (next.global.mode === "off" && hasConnection) next.global.mode = "live";
      if (
        next.global.mode === "live" &&
        !hasConnection
      )
        throw new Error("global：live 模式需要地址、模型和服务端密钥");
      writeDocument(next, next);
      active = next;
      draft = structuredClone(next);
      loadError = null;
      return this.readPublic();
    },
  };
}
