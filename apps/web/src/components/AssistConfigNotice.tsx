import { RefreshCw } from "lucide-react";
import type { AssistPromptSnapshot } from "../domain/assist-result-storage";

/** 配置变更后旧结果提示；不再提供「配置本节点」入口。 */
export function AssistConfigNotice({
  stale,
}: {
  stale?: { savedAt: string; result: unknown; prompt?: AssistPromptSnapshot };
}) {
  if (!stale) return null;
  return (
    <div className="assist-config-notice">
      <details className="assist-stale-result">
        <summary>
          <RefreshCw size={14} />
          已有结果需重新核对
        </summary>
        <p>当前配置、问题或材料已变化，旧结论不再自动采纳。</p>
        <p>
          生成时间：{new Date(stale.savedAt).toLocaleString()} · 模型：
          {stale.prompt?.model ?? "未记录"} · 配置：
          {stale.prompt?.configRevision ?? "旧版未记录"}
        </p>
        <pre>{JSON.stringify(stale.result, null, 2)}</pre>
      </details>
    </div>
  );
}
