import { useEffect, useSyncExternalStore } from "react";
import { apiUrl } from "./base";
import { sourceQuery } from "./realData";
import {
  assistValueFingerprint,
  type AssistSettings,
  type AssistComposition,
} from "@agent-optimize/shared/assist-settings.mjs";

type Runtime = {
  revision: string | null;
  model: string | null;
  loaded: boolean;
  contextVersion: number;
  configured: boolean;
  mode: string;
};
let runtime: Runtime = {
  revision: null,
  model: null,
  loaded: false,
  contextVersion: 0,
  configured: false,
  mode: "off",
};
const listeners = new Set<() => void>();
let pending: Promise<void> | null = null;
type Context = {
  value: Record<string, unknown>;
  dataScope: string;
  updatedAt: string;
  fingerprint: string;
};
const contexts = new Map<string, Context>();
function emit(next: Partial<Runtime>) {
  runtime = { ...runtime, ...next };
  listeners.forEach((fn) => fn());
}
export function updateAssistRuntimeStatus(data: {
  configRevision?: string;
  model?: string | null;
  configured?: boolean;
  mode?: string;
}) {
  if (
    runtime.revision !== (data.configRevision ?? null) ||
    !runtime.loaded ||
    runtime.model !== (data.model ?? null) ||
    runtime.configured !== !!data.configured
  )
    emit({
      revision: data.configRevision ?? null,
      model: data.model ?? null,
      loaded: true,
      configured: !!data.configured,
      mode: data.mode ?? "off",
    });
}
function getAssistRuntime() {
  return runtime;
}
export function useAssistRuntime() {
  const value = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getAssistRuntime,
    getAssistRuntime,
  );
  useEffect(() => {
    void ensureAssistRuntime().catch(() => {});
  }, []);
  return value;
}
export async function ensureAssistRuntime(force = false) {
  if (runtime.loaded && !force) return;
  if (pending) return pending;
  pending = (async () => {
    const response = await fetch(apiUrl("/api/assist/status"));
    if (!response.ok) throw new Error("无法读取当前 AI 配置，请检查服务连接。");
    updateAssistRuntimeStatus(await response.json());
  })().finally(() => {
    pending = null;
  });
  return pending;
}
export function registerAssistPreviewContext(
  id: string,
  value: Record<string, unknown>,
) {
  const dataScope = sourceQuery();
  const fingerprint = assistValueFingerprint({ value, dataScope });
  if (contexts.get(id)?.fingerprint === fingerprint) return;
  contexts.set(id, {
    value: structuredClone(value),
    dataScope,
    updatedAt: new Date().toISOString(),
    fingerprint,
  });
  emit({ contextVersion: runtime.contextVersion + 1 });
}
export function useAssistPreviewContext(
  id: string,
  value: Record<string, unknown>,
) {
  const fingerprint = assistValueFingerprint(value);
  useEffect(() => {
    registerAssistPreviewContext(id, value);
  }, [id, fingerprint]);
}
export function readAssistPreviewContext(id: string) {
  const context = contexts.get(id);
  return context?.dataScope === sourceQuery() ? context : null;
}
const routeNodes: Record<string, string> = {
  "locate-trace": "locate-trace",
  "locate-step": "locate-step",
  "judge-gate": "D1",
  "judge-history": "H1",
  "judge-history-action": "H1A",
  "judge-assembly": "H2",
  "judge-selection": "H3",
  "judge-execution": "H4",
  "judge-tool-runtime": "H4E",
  "judge-environment": "E1",
  "judge-decision": "D2",
  "judge-harness-space": "D2S",
};
export async function assistRequestFetch(url: string, options: RequestInit) {
  await ensureAssistRuntime();
  const body = JSON.parse(String(options.body ?? "{}"));
  const expected = body.configRevision ?? runtime.revision;
  const id = Object.entries(routeNodes).find(([route]) =>
    url.split("?")[0].endsWith("/" + route),
  )?.[1];
  if (id) registerAssistPreviewContext(id, body);
  const response = await fetch(url, {
    ...options,
    body: JSON.stringify({ ...body, configRevision: expected }),
  });
  if (response.status === 409) {
    const data = await response.clone().json();
    if (data.configRevision) emit({ revision: data.configRevision });
  }
  if (expected && runtime.revision && expected !== runtime.revision)
    return new Response(
      JSON.stringify({
        ok: false,
        code: "config_changed",
        error: "配置已重新加载，本次结果未采纳，请重新核对。",
      }),
      { status: 409, headers: { "Content-Type": "application/json" } },
    );
  return response;
}
export type AssistSettingsDocument = {
  modelDefaults?: AssistSettings["global"] & { apiKeyConfigured: boolean };
  modelSources?: Record<
    "baseUrl" | "model",
    "server-default" | "local-override"
  >;
  active: AssistSettings;
  draft: AssistSettings;
  revision: string;
  pending: boolean;
  apiKeyConfigured: boolean;
  loadError: string | null;
  capabilities?: {
    id: string;
    label: string;
    protocol: string;
    variables: { name: string; description: string }[];
  }[];
};
export async function settingsRequest(
  route = "",
  method = "GET",
  body?: unknown,
): Promise<AssistSettingsDocument> {
  const res = await fetch(apiUrl("/api/assist/config" + route), {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = await res.json();
  if (!res.ok) throw new Error(value.error ?? "配置操作失败");
  return value;
}
export async function previewAssistSettings(
  nodeId: string,
  settings: AssistSettings,
  previewMode: "actual" | "template" = "actual",
) {
  const context = readAssistPreviewContext(nodeId);
  if (!context && previewMode === "actual")
    throw new Error("请先在实操台打开对应节点，再载入真实材料。");
  const res = await fetch(
    apiUrl("/api/assist/config/preview?" + sourceQuery()),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nodeId,
        settings,
        previewMode,
        context: context?.value,
      }),
    },
  );
  const value = await res.json();
  if (!res.ok) throw new Error(value.error ?? "无法生成预览");
  return value as {
    prompt: {
      system: string;
      user: string;
      variables: Record<string, unknown>;
      model: string;
      configRevision: string;
      composition: AssistComposition;
    };
    draft: boolean;
  };
}
