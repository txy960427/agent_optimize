import { apiUrl } from './base';

// DEBUG 控制台只读代理客户端：走同源 /api/debug-console/*（后端代理 191 部署，见 services/api/debug-console.mjs）。
// 未配置 DEBUG_CONSOLE_URL 时后端返回 503，错误体自带配置提示；前端不直连内网地址。

export type DebugConsoleHealth = { status: string; baseUrl: string; testtoolUrl: string; chatUrl: string };
export type DebugConsoleRelease = {
  published?: boolean;
  version?: string;
  generated_at?: string;
  files?: number;
  artifacts?: { mode?: number; skill?: number; subagent?: number; tool?: number };
};
export type DebugConsoleRuntime = { running_version?: string; pending?: boolean; needs_reload?: boolean };
export type DebugConsoleState = {
  release?: DebugConsoleRelease;
  runtime?: DebugConsoleRuntime;
  drafts?: unknown[];
  versions?: { seq?: number; note?: string }[];
};
export type DebugMode = {
  name: string;
  base?: string | null;
  override?: string | null;
  sync?: string | null;
  selectable?: boolean;
  is_default?: boolean;
};
export type DebugModeCatalog = { modes?: DebugMode[] };

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(apiUrl('/api/debug-console/' + path), { signal });
  } catch (reason) {
    if ((reason as Error)?.name === 'AbortError') throw reason;
    throw new Error('暂时连不上数据服务，无法读取调试台状态。请确认 API 进程已启动后重试。');
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error('调试台接口未返回 JSON。请确认页面和 /api 来自同一次 dev。');
  }
  if (!response.ok) throw new Error(data.error ?? '读取调试台状态失败。');
  return data;
}

export function loadDebugHealth(signal?: AbortSignal) {
  return get<DebugConsoleHealth>('healthz', signal);
}
export function loadDebugState(signal?: AbortSignal) {
  return get<DebugConsoleState>('state', signal);
}
export function loadDebugModeCatalog(signal?: AbortSignal) {
  return get<DebugModeCatalog>('mode-catalog', signal);
}
