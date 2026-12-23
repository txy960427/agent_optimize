// 服务端级联编排的默认节点执行器：按节点映射到既有 assist 单节点入口。
// 输入 = 请求 body.context（公共上下文） + body.nodeInputs[nodeId]（该节点材料/专属字段）
//       + 编排器给的上游理由 prior（cascadePriorJson） + 默认判断标准常量。
// 单节点入口的提示词构建、模型调用、解析、引用核验仍由 assist-locate.mjs 负责，不重复实现。
import { DEFAULT_ASSEMBLY_CRITERIA_TEXT } from "@agent-optimize/shared/assist-assembly.mjs";
import { DEFAULT_DECISION_CRITERIA_TEXT } from "@agent-optimize/shared/assist-decision.mjs";
import { DEFAULT_ENVIRONMENT_CRITERIA_TEXT } from "@agent-optimize/shared/assist-environment.mjs";
import { DEFAULT_EXECUTION_CRITERIA_TEXT } from "@agent-optimize/shared/assist-execution.mjs";
import { DEFAULT_GATE_CRITERIA_TEXT } from "@agent-optimize/shared/assist-gate.mjs";
import { DEFAULT_HARNESS_SPACE_CRITERIA_TEXT } from "@agent-optimize/shared/assist-harness-space.mjs";
import { DEFAULT_HISTORY_ACTION_CRITERIA_TEXT } from "@agent-optimize/shared/assist-history-action.mjs";
import { DEFAULT_HISTORY_CRITERIA_TEXT } from "@agent-optimize/shared/assist-history.mjs";
import { DEFAULT_SELECTION_CRITERIA_TEXT } from "@agent-optimize/shared/assist-selection.mjs";
import { DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT } from "@agent-optimize/shared/assist-tool-runtime.mjs";
import {
  judgeAssemblyInput,
  judgeDecisionInput,
  judgeEnvironmentInput,
  judgeExecutionInput,
  judgeGateInput,
  judgeHarnessSpaceInput,
  judgeHistoryActionInput,
  judgeHistoryInput,
  judgeSelectionInput,
  judgeToolRuntimeInput,
} from "./assist-locate.mjs";

export const CASCADE_NODE_ENTRIES = {
  D1: judgeGateInput,
  H1: judgeHistoryInput,
  H1A: judgeHistoryActionInput,
  H2: judgeAssemblyInput,
  H3: judgeSelectionInput,
  H4: judgeExecutionInput,
  H4E: judgeToolRuntimeInput,
  E1: judgeEnvironmentInput,
  D2: judgeDecisionInput,
  D2S: judgeHarnessSpaceInput,
};

export const CASCADE_NODE_DEFAULT_CRITERIA = {
  D1: DEFAULT_GATE_CRITERIA_TEXT,
  H1: DEFAULT_HISTORY_CRITERIA_TEXT,
  H1A: DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
  H2: DEFAULT_ASSEMBLY_CRITERIA_TEXT,
  H3: DEFAULT_SELECTION_CRITERIA_TEXT,
  H4: DEFAULT_EXECUTION_CRITERIA_TEXT,
  H4E: DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT,
  E1: DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
  D2: DEFAULT_DECISION_CRITERIA_TEXT,
  D2S: DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
};

const ANSWERS = new Set(["yes", "no", "unknown", "na"]);

export function createDefaultCascadeExecutor({ getConfig, getConfigRevision } = {}) {
  return async (nodeId, payload) => {
    const entry = CASCADE_NODE_ENTRIES[nodeId];
    if (!entry) throw new Error(`未知判断节点：${nodeId}`);
    const body = payload?.input ?? {};
    if (getConfigRevision && body.configRevision && body.configRevision !== getConfigRevision()) {
      throw new Error("配置已重新加载，本次核对已停止。");
    }
    const context = body.context && typeof body.context === "object" ? body.context : {};
    const nodeInput =
      body.nodeInputs &&
      typeof body.nodeInputs === "object" &&
      body.nodeInputs[nodeId] &&
      typeof body.nodeInputs[nodeId] === "object"
        ? body.nodeInputs[nodeId]
        : {};
    const config = getConfig?.();
    if (!config?.assist?.configured) throw new Error("LLM 辅助尚未配置。");
    const response = await entry({
      ...context,
      ...nodeInput,
      config,
      referenceMode: config.assist?.referenceMode,
      sourceContext: {
        ...(context.sourceContext ?? {}),
        source: body.source ?? context.source,
        project: body.project ?? context.project,
      },
      cascadePriorJson: payload?.prior,
      requestId: body.requestId,
      criteriaText: nodeInput.criteriaText ?? CASCADE_NODE_DEFAULT_CRITERIA[nodeId],
    });
    if (!response.ok) throw new Error(response.error);
    // 单节点入口（runAssistNode）成功时把解析结果放在 value；result 是 HTTP 外壳字段名，二者兼容读取。
    const result = response.value ?? response.result ?? {};
    const rawDecision =
      nodeId === "D1"
        ? (result.decision ?? result.gate)
        : nodeId === "H2"
          ? (result.decision ?? result.assembly)
          : result.decision;
    return {
      decision: ANSWERS.has(rawDecision) ? rawDecision : "unknown",
      reason: result.reason || "",
      askUser: result.askUser,
      selectionFault: result.selectionFault,
      secondary: result.secondary ?? null,
      detail: {
        source: "api",
        parsed: result,
        citationContext: response.citationContext,
        prompt: response.prompt,
        raw: response.raw || JSON.stringify(result, null, 2),
      },
    };
  };
}
