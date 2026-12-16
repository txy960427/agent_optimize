// 实操决策页两个独立效应：调试台跳转（预取聊天页地址）与刷新清未提交草稿。
// 自 PracticeDecision.tsx 下沉（等级 4 · 阶段 3 步骤 3.3B），效应体逐行原文搬移。
import { useEffect, useRef, useState } from "react";
import { loadDebugHealth } from "../../api/debugConsole";
import type { Investigation, PracticeState } from "../../domain/data";
import type { deskSettlement } from "../../domain/decision-desk";

export function useDebugChatUrl(settlement: ReturnType<typeof deskSettlement>) {
  const [debugChatUrl, setDebugChatUrl] = useState("");
  // 调试跳转：预取聊天页地址（ucopilot-ui?debug），点击时同步 window.open，避免被弹窗拦截。
  useEffect(() => {
    if (settlement.kind !== "candidate") return;
    let cancelled = false;
    loadDebugHealth()
      .then((health) => {
        if (!cancelled && health.chatUrl) setDebugChatUrl(health.chatUrl);
      })
      .catch(() => {
        /* 连不上时留空，点按钮再兜底重试 */
      });
    return () => {
      cancelled = true;
    };
  }, [settlement.kind]);
  const openDebugConsole = () => {
    const target = debugChatUrl;
    const win = window.open(target || "about:blank", "_blank");
    if (win && !target) {
      loadDebugHealth()
        .then((health) => {
          if (health.chatUrl) win.location.href = health.chatUrl;
        })
        .catch(() => {
          win.close();
        });
    }
  };
  return { openDebugConsole };
}

export function useClearDraftsOnReload(
  inv: Investigation,
  practice: PracticeState,
  update: (p: Partial<Investigation>) => void,
) {
  const clearedAssistOnReload = useRef(false);
  useEffect(() => {
    if (clearedAssistOnReload.current) return;
    clearedAssistOnReload.current = true;
    const nav = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (nav?.type !== "reload") return;
    const clearGate =
      !(practice.rootSubmitted ?? inv.stage >= 3) &&
      !inv.gateAnswer &&
      !!(practice.gateDraft || practice.gateNote || practice.gateHint);
    const clearE1 = !inv.answers.E1 && !!(practice.drafts?.E1 || practice.draftNotes?.E1);
    const clearD2 = !inv.answers.D2 && !!(practice.drafts?.D2 || practice.draftNotes?.D2);
    if (!clearGate && !clearE1 && !clearD2) return;
    const nextDrafts = { ...(practice.drafts ?? {}) };
    const nextNotes = { ...(practice.draftNotes ?? {}) };
    if (clearE1) {
      delete nextDrafts.E1;
      delete nextNotes.E1;
    }
    if (clearD2) {
      delete nextDrafts.D2;
      delete nextNotes.D2;
    }
    update({
      practice: {
        ...practice,
        ...(clearGate
          ? { gateDraft: undefined, gateNote: "", gateHint: "" }
          : {}),
        drafts: nextDrafts,
        draftNotes: nextNotes,
      },
    });
  }, [inv.id]);
}
