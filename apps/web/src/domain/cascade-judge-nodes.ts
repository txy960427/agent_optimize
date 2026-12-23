// 级联台每节点判断分发表：9 个在用节点的「材料构造 + 判断客户端调用 + 决策读取」。
// 原先以 9 个同构 if 块写在 LlmCascadeDesk.judgeNode 里（每块约 30 行，仅材料入参与
// 决策兜底字段不同），此处收成一张表；材料入参、判断标准常量、专属字段、决策兜底
// 字段均逐字照搬——「改结构不改行为」。
import {
  DEFAULT_ASSEMBLY_CRITERIA_TEXT,
  summarizeAssemblyMaterials,
} from "@agent-optimize/shared/assist-assembly.mjs";
import {
  DEFAULT_DECISION_CRITERIA_TEXT,
  summarizeDecisionMaterials,
} from "@agent-optimize/shared/assist-decision.mjs";
import {
  DEFAULT_EXECUTION_CRITERIA_TEXT,
  summarizeExecutionMaterials,
} from "@agent-optimize/shared/assist-execution.mjs";
import {
  DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
  summarizeEnvironmentMaterials,
} from "@agent-optimize/shared/assist-environment.mjs";
import {
  DEFAULT_GATE_CRITERIA_TEXT,
  summarizeGateMaterials,
} from "@agent-optimize/shared/assist-gate.mjs";
import {
  DEFAULT_HISTORY_CRITERIA_TEXT,
  summarizeHistoryMaterials,
  summarizeRetrievalSide,
} from "@agent-optimize/shared/assist-history.mjs";
import {
  DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
  summarizeHistoryActionMaterials,
} from "@agent-optimize/shared/assist-history-action.mjs";
import {
  DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
  summarizeHarnessSpaceMaterials,
} from "@agent-optimize/shared/assist-harness-space.mjs";
import {
  DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT,
  summarizeToolRuntimeMaterials,
} from "@agent-optimize/shared/assist-tool-runtime.mjs";
import {
  DEFAULT_SELECTION_CRITERIA_TEXT,
  summarizeSelectionMaterials,
} from "@agent-optimize/shared/assist-selection.mjs";
import {
  summarizeStepBackground,
  withStepBackground,
} from "@agent-optimize/shared/assist-step-background.mjs";
import {
  deskAssemblyStructure,
  type DeskDecisionBreakdown,
  type DeskExecutionBreakdown,
  type DeskHistoryActionBreakdown,
  type DeskHistoryBreakdown,
  type DeskInputBreakdown,
  type DeskRecord,
  type DeskSelectionBreakdown,
  type DeskStepOutput,
  type DeskToolRuntimeBreakdown,
} from "./decision-desk";
import {
  judgeAssemblyInput,
  judgeDecisionInput,
  judgeEnvironmentInput,
  judgeExecutionInput,
  judgeGateInput,
  judgeHistoryActionInput,
  judgeHistoryInput,
  judgeSelectionInput,
  judgeToolRuntimeInput,
  type AssistPostResponse,
} from "../api/assistLocate";
import { decisionQuestionShortLabel, type Answer } from "./data";
import type { CascadeStepDetail } from "./cascade-run";

export type CascadeNodeVerdict = {
  decision: Answer;
  reason: string;
  askUser?: string | null;
  selectionFault?: "" | "skill" | "tool";
  detail: CascadeStepDetail;
};

export function asAnswer(value: unknown): Answer {
  return value === "yes" || value === "no" || value === "unknown" || value === "na"
    ? value
    : "unknown";
}

export async function stubNodeVerdict(nodeId: string): Promise<CascadeNodeVerdict> {
  const reason = `「${decisionQuestionShortLabel(nodeId)}」暂无专用 AI辅助核对，级联按「是」继续。`;
  const parsed = {
    source: "stub",
    nodeId,
    decision: "yes",
    reason,
  };
  return {
    decision: "yes",
    reason,
    detail: {
      source: "stub",
      parsed,
      raw: JSON.stringify(parsed, null, 2),
    },
  };
}

/** 判断客户端公共入参（LlmCascadeDesk.buildJudgeCommon 的返回形状） */
export type CascadeJudgeCommon = {
  configRevision?: string;
  issueBrief: string;
  sourceContext?: Record<string, unknown>;
  sessionId?: string;
  traceId: string;
  stepLabel?: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  traceStepsJson?: unknown;
  sessionNeighborsJson?: unknown;
  cascadePriorJson?: unknown;
  signal?: AbortSignal;
};

/** 判断结果公共形状：decision 为主，模型输入/Prompt 装配保留历史兜底字段（gate/assembly） */
type CascadeJudgeResult = {
  decision?: unknown;
  gate?: unknown;
  assembly?: unknown;
  reason?: string;
  askUser?: string | null;
};

export type CascadeJudgeNode = {
  run: (common: CascadeJudgeCommon) => Promise<AssistPostResponse<CascadeJudgeResult>>;
  readDecision: (result: CascadeJudgeResult) => unknown;
};

/** 每节点判断所需的材料构造入参（LlmCascadeDesk 各 useMemo 的产出） */
export type CascadeJudgeDeps = {
  inputBreakdown: DeskInputBreakdown;
  stepOutput: DeskStepOutput;
  historyBreakdown: DeskHistoryBreakdown;
  historyActionBreakdown: DeskHistoryActionBreakdown;
  skillSelectionBreakdown: DeskSelectionBreakdown;
  decisionBreakdown: DeskDecisionBreakdown;
  executionBreakdown: DeskExecutionBreakdown;
  toolRuntimeBreakdown: DeskToolRuntimeBreakdown;
  stepResults: DeskRecord[];
  environment: DeskRecord[];
};

/** 各节点判断所需的材料入参（也作为服务端编排的 nodeInputs 发送）；与材料构造单一来源。 */
export function buildCascadeNodeInputs(deps: CascadeJudgeDeps) {
  const stepBackground = () =>
    summarizeStepBackground({ inputBreakdown: deps.inputBreakdown, stepOutput: deps.stepOutput });
  const actionInput = {
    calls: deps.historyActionBreakdown.calls.map((call) => ({
      name: call.name,
      argsText: call.argsText,
      resultText: call.result?.text,
      status: call.status,
    })),
    results: deps.historyActionBreakdown.results.map((item) => ({
      label: item.label,
      text: item.text,
      empty: item.empty,
    })),
    historyEmpty: deps.historyActionBreakdown.historyEmpty,
  };
  const runtimeInput = {
    priorReason: deps.toolRuntimeBreakdown.priorReason,
    calls: deps.toolRuntimeBreakdown.calls.map((call) => ({
      name: call.name,
      argsText: call.argsText,
      resultText: call.result?.text,
      status: call.status,
    })),
    environmentClues: deps.toolRuntimeBreakdown.environmentClues.map((clue) => ({
      label: clue.name,
      text: clue.text,
    })),
  };
  return {
    D1: {
      criteriaText: DEFAULT_GATE_CRITERIA_TEXT,
      materials: summarizeGateMaterials(deps.inputBreakdown, {
        stepOutput: deps.stepOutput,
        stepResults: deps.stepResults,
      }),
    },
    H1: {
      criteriaText: DEFAULT_HISTORY_CRITERIA_TEXT,
      materials: withStepBackground(
        {
          ...summarizeHistoryMaterials(deps.historyBreakdown),
          retrievalSide: summarizeRetrievalSide(deps.historyActionBreakdown),
        },
        stepBackground(),
      ),
    },
    H1A: {
      criteriaText: DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
      materials: withStepBackground(summarizeHistoryActionMaterials(actionInput), stepBackground()),
      historyActionBreakdown: actionInput,
    },
    H2: {
      criteriaText: DEFAULT_ASSEMBLY_CRITERIA_TEXT,
      materials: withStepBackground(
        summarizeAssemblyMaterials(deps.inputBreakdown, {
          structure: deskAssemblyStructure(deps.inputBreakdown),
        }),
        stepBackground(),
      ),
    },
    H3: {
      criteriaText: DEFAULT_SELECTION_CRITERIA_TEXT,
      materials: withStepBackground(summarizeSelectionMaterials(deps.skillSelectionBreakdown), stepBackground()),
    },
    D2: {
      criteriaText: DEFAULT_DECISION_CRITERIA_TEXT,
      materials: withStepBackground(summarizeDecisionMaterials(deps.decisionBreakdown), stepBackground()),
    },
    H4: {
      criteriaText: DEFAULT_EXECUTION_CRITERIA_TEXT,
      materials: withStepBackground(summarizeExecutionMaterials(deps.executionBreakdown), stepBackground()),
    },
    H4E: {
      criteriaText: DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT,
      materials: withStepBackground(summarizeToolRuntimeMaterials(runtimeInput), stepBackground()),
      toolRuntimeBreakdown: runtimeInput,
    },
    E1: {
      criteriaText: DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
      materials: withStepBackground(summarizeEnvironmentMaterials(deps.environment), stepBackground()),
    },
    D2S: {
      criteriaText: DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
      materials: withStepBackground(
        summarizeHarnessSpaceMaterials({
          decisionBreakdown: deps.decisionBreakdown,
          inputBreakdown: deps.inputBreakdown,
        }),
        stepBackground(),
      ),
    },
  };
}

export function buildCascadeJudgeNodes(deps: CascadeJudgeDeps): Record<string, CascadeJudgeNode> {
  const inputs = buildCascadeNodeInputs(deps);
  return {
    D1: {
      run: (common) => judgeGateInput({ ...common, ...inputs.D1 }),
      readDecision: (result) => result.decision ?? result.gate,
    },
    H1: {
      run: (common) => judgeHistoryInput({ ...common, ...inputs.H1 }),
      readDecision: (result) => result.decision,
    },
    H1A: {
      run: (common) => judgeHistoryActionInput({ ...common, ...inputs.H1A }),
      readDecision: (result) => result.decision,
    },
    H2: {
      run: (common) => judgeAssemblyInput({ ...common, ...inputs.H2 }),
      readDecision: (result) => result.decision ?? result.assembly,
    },
    H3: {
      run: (common) => judgeSelectionInput({ ...common, ...inputs.H3 }),
      readDecision: (result) => result.decision,
    },
    D2: {
      run: (common) => judgeDecisionInput({ ...common, ...inputs.D2 }),
      readDecision: (result) => result.decision,
    },
    H4: {
      run: (common) => judgeExecutionInput({ ...common, ...inputs.H4 }),
      readDecision: (result) => result.decision,
    },
    H4E: {
      run: (common) => judgeToolRuntimeInput({ ...common, ...inputs.H4E }),
      readDecision: (result) => result.decision,
    },
    E1: {
      run: (common) => judgeEnvironmentInput({ ...common, ...inputs.E1 }),
      readDecision: (result) => result.decision,
    },
  };
}

/** 判定映射：失败抛 response.error；成功按 readDecision 读决策（非法值归证据不足），
 *  reason/askUser/引用上下文/提示词/raw 兜底统一收口。 */
export async function cascadeJudgeVerdict(
  response: AssistPostResponse<CascadeJudgeResult>,
  readDecision: (result: CascadeJudgeResult) => unknown,
): Promise<CascadeNodeVerdict> {
  if (!response.ok) throw new Error(response.error);
  return {
    decision: asAnswer(readDecision(response.result)),
    reason: response.result.reason || "",
    askUser: response.result.askUser,
    detail: {
      source: "api",
      parsed: response.result,
      citationContext: response.citationContext,
      prompt: response.prompt,
      raw: response.raw || JSON.stringify(response.result, null, 2),
    },
  };
}
