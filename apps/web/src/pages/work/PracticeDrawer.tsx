import * as Dialog from "@radix-ui/react-dialog";
import { History, X, ArrowRight, Download, Upload } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { Investigation } from "../../domain/data";
import { localTime } from "../../api/realData";
import { Badge, Button } from "../../components/ui";
import {
  exportInvestigationBundle,
  parseInvestigationBundle,
} from '@agent-optimize/shared/investigation-transfer.mjs';
import { replaceInvestigations } from "../../domain/investigation-store";
export function PracticeDrawer({
  title,
  description,
  open,
  onClose,
  children,
}: {
  title: string;
  description?: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="pt-drawer-overlay" />
        <Dialog.Content className="pt-drawer">
          <header>
            <div>
              <Dialog.Title>{title}</Dialog.Title>
              <Dialog.Description>
                {description ?? "查看相关信息，关闭后返回当前任务。"}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button aria-label="关闭侧栏" className="icon-btn">
                <X size={19} />
              </button>
            </Dialog.Close>
          </header>
          <div className="pt-drawer-body">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function PracticeHistory({
  investigations,
  onResume,
  initialOpen = false,
}: {
  investigations: Investigation[];
  onResume: (id: string) => void;
  initialOpen?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [message, setMessage] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (initialOpen) setOpen(true);
  }, [initialOpen]);
  function download() {
    const bundle = exportInvestigationBundle(investigations);
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `investigations-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setMessage("已下载排查 JSON。文件不含 Trace 原文和密钥。");
  }
  async function onFile(file: File | undefined) {
    if (!file) return;
    try {
      const text = await file.text();
      const bundle = parseInvestigationBundle(text);
      const replaced = window.confirm("导入会替换当前浏览器里的排查记录，不会写入服务器。继续？");
      if (!replaced) return;
      replaceInvestigations(bundle.investigations as unknown as Investigation[]);
      setMessage(
        bundle.droppedEmbeddedTrace
          ? `已导入 ${bundle.investigations.length} 条，并去掉文件里夹带的原文。打开 Trace 时从接口重读；内容指纹不一致会要求人工复核。`
          : `已导入 ${bundle.investigations.length} 条。打开 Trace 时从接口重读原文；内容指纹不一致会要求人工复核。`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "导入失败。");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }
  return (
    <>
      <button className="pt-history-trigger" onClick={() => setOpen(true)}>
        <History size={15} />
        历史记录
      </button>
      <PracticeDrawer
        title="分析历史记录"
        description="只保存在当前浏览器。换电脑请导出 JSON；导入后按 Trace ID 从接口重读原文，不随账号同步。"
        open={open}
        onClose={() => setOpen(false)}
      >
        <div className="pt-history-transfer">
          <Button variant="secondary" onClick={download}>
            <Download size={14} />
            导出排查 JSON
          </Button>
          <Button variant="secondary" onClick={() => fileRef.current?.click()}>
            <Upload size={14} />
            导入排查 JSON
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => void onFile(event.target.files?.[0])}
          />
        </div>
        {message ? <p className="pt-history-note">{message}</p> : null}
        {investigations.length ? (
          investigations.map((inv) => (
            <article className="pt-history-item" key={inv.id}>
              <h3>{inv.symptom || "Trace " + inv.traceId.slice(0, 12)}</h3>
              <p>
                <Badge>
                  {inv.stage >= 4
                    ? "已结案 · 可回看记录"
                    : inv.stage >= 2
                      ? "优化方向排查"
                      : "步骤定位"}
                </Badge>
                <small>{localTime(inv.updatedAt, true)}</small>
              </p>
              <code>{inv.traceId}</code>
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen(false);
                  onResume(inv.id);
                }}
              >
                继续这次分析
                <ArrowRight size={14} />
              </Button>
            </article>
          ))
        ) : (
          <p>还没有保存的分析。选择Trace后开始定位即可保留草稿。</p>
        )}
      </PracticeDrawer>
    </>
  );
}
