import { useState } from "react";
import { clearAssistCaches } from "../domain/assist-cache-maintenance";
import { Button } from "./ui";

/** 数据来源说明弹窗内的清理入口：只删可重算的 AI 辅助缓存，不动已生成的排查记录。 */
export function AssistCacheCleaner() {
  const [status, setStatus] = useState<"idle" | "clearing" | "done" | "failed">("idle");

  async function clear() {
    if (status === "clearing") return;
    setStatus("clearing");
    try {
      await clearAssistCaches();
      setStatus("done");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="assist-cache-cleaner">
      <Button
        type="button"
        variant="secondary"
        disabled={status === "clearing"}
        onClick={() => void clear()}
      >
        {status === "clearing" ? "清理中…" : "清理 AI 辅助缓存"}
      </Button>
      {status === "done" ? (
        <span role="status">AI 辅助缓存已清理（不影响已生成的排查记录）。</span>
      ) : null}
      {status === "failed" ? <span role="alert">清理失败，请稍后重试。</span> : null}
    </div>
  );
}
