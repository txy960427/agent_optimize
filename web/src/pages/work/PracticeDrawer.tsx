import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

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
