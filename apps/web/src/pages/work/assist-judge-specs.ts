// 等级 3：10 个辅助面板 → 1 张规格表。
// 每个面板与共享骨架（AssistJudgePanel）的差异全部收进本表：判断客户端 + 判断标准、
// 材料构造、专属请求字段（历史取回发起/工具运行条件）、落库映射与形状、决策兜底字段
// （模型输入读 gate、Prompt 装配读 assembly）、判定行前缀/后缀、核对清单开关、结果区
// 插槽、文案。材料构造与请求字段逐字照搬自原面板——「改结构不改行为」。
import {
  DEFAULT_ASSEMBLY_CRITERIA_TEXT,
  applyAssemblyAssistToForm,
  summarizeAssemblyMaterials,
} from "@agent-optimize/shared/assist-assembly.mjs";
import {
  DEFAULT_DECISION_CRITERIA_TEXT,
  applyDecisionAssistToForm,
  summarizeDecisionMaterials,
} from "@agent-optimize/shared/assist-decision.mjs";
import {
  DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
  applyEnvironmentAssistToForm,
  summarizeEnvironmentMaterials,
} from "@agent-optimize/shared/assist-environment.mjs";
import {
  DEFAULT_GATE_CRITERIA_TEXT,
  applyGateAssistToForm,
  summarizeGateMaterials,
} from "@agent-optimize/shared/assist-gate.mjs";
import {
  DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
  applyHarnessSpaceAssistToForm,
  summarizeHarnessSpaceMaterials,
} from "@agent-optimize/shared/assist-harness-space.mjs";
import {
  DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
  applyHistoryActionAssistToForm,
  summarizeHistoryActionMaterials,
} from "@agent-optimize/shared/assist-history-action.mjs";
import {
  DEFAULT_HISTORY_CRITERIA_TEXT,
  applyHistoryAssistToForm,
  summarizeHistoryMaterials,
  summarizeRetrievalSide,
} from "@agent-optimize/shared/assist-history.mjs";
import {
  DEFAULT_SELECTION_CRITERIA_TEXT,
  applySelectionAssistToForm,
  summarizeSelectionMaterials,
} from "@agent-optimize/shared/assist-selection.mjs";
import {
  DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT,
  applyToolRuntimeAssistToForm,
  summarizeToolRuntimeMaterials,
} from "@agent-optimize/shared/assist-tool-runtime.mjs";
import {
  DEFAULT_EXECUTION_CRITERIA_TEXT,
  applyExecutionAssistToForm,
  summarizeExecutionMaterials,
} from "@agent-optimize/shared/assist-execution.mjs";
import {
  summarizeStepBackground,
  withStepBackground,
} from "@agent-optimize/shared/assist-step-background.mjs";
import type { AssistCheck } from "@agent-optimize/shared/assist-verdict.mjs";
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
  type AssistPostResponse,
} from "../../api/assistLocate";
import type {
  DeskAssemblyStructure,
  DeskDecisionBreakdown,
  DeskExecutionBreakdown,
  DeskHistoryActionBreakdown,
  DeskHistoryBreakdown,
  DeskInputBreakdown,
  DeskRecord,
  DeskSelectionBreakdown,
  DeskStepOutput,
  DeskToolRuntimeBreakdown,
} from "../../domain/decision-desk";

/** 面板判断结果的公共形状：decision 为主，模型输入/Prompt 装配保留历史兜底字段 */
export type AssistJudgeResult = {
  decision?: string;
  gate?: string;
  assembly?: string;
  reason?: string;
  askUser?: string | null;
  checks?: AssistCheck[];
  secondary?: string | null;
};

/** 落库映射的公共形状：三种落库形状各取所需字段（Skill 选用带固定空字段 selectionFault） */
export type AssistJudgeForm = {
  applied: boolean;
  draft?: string;
  note?: string;
  gateDraft?: string;
  gateNote?: string;
  secondary?: string | null;
  selectionFault?: string;
};

/** 每面板判断所需的材料构造入参（实操台各构造器的产出，一次传入全表共用） */
export type AssistJudgeDeps = {
  inputBreakdown: DeskInputBreakdown;
  stepOutput?: DeskStepOutput;
  stepResults: DeskRecord[];
  historyBreakdown: DeskHistoryBreakdown;
  historyActionBreakdown: DeskHistoryActionBreakdown;
  skillSelectionBreakdown: DeskSelectionBreakdown;
  decisionBreakdown: DeskDecisionBreakdown;
  executionBreakdown: DeskExecutionBreakdown;
  toolRuntimeBreakdown: DeskToolRuntimeBreakdown;
  environmentRecords: DeskRecord[];
  assemblyStructure: DeskAssemblyStructure;
};

/** 判断请求公共字段（材料由规格的 buildMaterials 构造后随请求发出） */
export type AssistJudgeRequest = {
  issueBrief: string;
  sessionId?: string;
  traceId: string;
  stepLabel?: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  sourceContext?: Record<string, unknown>;
  signal?: AbortSignal;
  traceStepsJson?: unknown;
  sessionNeighborsJson?: unknown;
  cascadePriorJson?: unknown;
  materials: unknown;
};

export type AssistJudgeSpecId =
  | "D1"
  | "H1"
  | "H1A"
  | "H2"
  | "H3"
  | "D2"
  | "D2S"
  | "H4"
  | "H4E"
  | "E1";

export type AssistJudgeSpec = {
  nodeId: AssistJudgeSpecId;
  /** 落库形状：总问型写 gateDraft/gateNote；草稿型写 draft/note；次优化型写 secondary */
  applyKind: "gate" | "draft" | "secondary";
  /** 判定行决策兜底字段：模型输入读 gate、Prompt 装配读 assembly */
  decisionFallback?: "gate" | "assembly";
  /** 判定行前缀：applied=三元「建议结果：/已写入：」；written=固定「已写入：」 */
  verdictPrefix: "applied" | "written";
  /** 判定行后缀：apply=「· 理由已填入判断依据/· 请先核对依据」；harnessSpace=按决策三态 */
  verdictSpan: "apply" | "harnessSpace";
  /** 结果区是否带逐条核对清单 */
  hasChecks: boolean;
  /** 结果区插槽：harnessSpace=次优化对象单选 + 清除按钮 */
  resultExtra: "none" | "harnessSpace";
  className: string;
  panelAriaLabel: string;
  nodeLabel: string;
  buttonTitle: string;
  buttonLabel: string;
  buttonLoadingLabel: string;
  buildMaterials: (deps: AssistJudgeDeps) => unknown;
  /** request 为宽松入参：各面板判断客户端的材料类型各不相同，由各条目在客户端
   *  调用处自行展开并附加判断标准与专属字段（运行时合同由特征测试钉死）。 */
  run: (
    request: any,
    deps: AssistJudgeDeps,
  ) => Promise<AssistPostResponse<AssistJudgeResult>>;
  applyToForm: (result: any) => AssistJudgeForm;
};

/** 历史取回发起的请求专属字段（原面板 toHistoryActionInput 逐字照搬） */
function toHistoryActionInput(breakdown: DeskHistoryActionBreakdown) {
  return {
    calls: breakdown.calls.map((call) => ({
      name: call.name,
      argsText: call.argsText,
      resultText: call.result?.text,
      status: call.status,
    })),
    results: breakdown.results.map((item) => ({
      label: item.label,
      text: item.text,
      empty: item.empty,
    })),
    historyEmpty: breakdown.historyEmpty,
  };
}

/** 工具运行条件的请求专属字段（原面板 toToolRuntimeInput 逐字照搬） */
function toToolRuntimeInput(breakdown: DeskToolRuntimeBreakdown) {
  return {
    priorReason: breakdown.priorReason,
    calls: breakdown.calls.map((call) => ({
      name: call.name,
      argsText: call.argsText,
      resultText: call.result?.text,
      status: call.status,
    })),
    environmentClues: breakdown.environmentClues.map((clue) => ({
      label: clue.name,
      text: clue.text,
    })),
  };
}

function stepBackground(deps: AssistJudgeDeps) {
  return summarizeStepBackground({
    inputBreakdown: deps.inputBreakdown,
    stepOutput: deps.stepOutput,
  });
}

export const assistJudgeSpecs: Record<AssistJudgeSpecId, AssistJudgeSpec> = {
  D1: {
    nodeId: "D1",
    applyKind: "gate",
    decisionFallback: "gate",
    verdictPrefix: "applied",
    verdictSpan: "apply",
    hasChecks: false,
    resultExtra: "none",
    className: "pt-assist pt-gate-assist",
    panelAriaLabel: "辅助判断本步输入",
    nodeLabel: "输入",
    buttonTitle: "根据四 Tab 材料与问题与预期，建议总问选项；已填写问题与预期时直接开始",
    buttonLabel: "AI辅助判断",
    buttonLoadingLabel: "判断中…",
    buildMaterials: (deps) =>
      summarizeGateMaterials(deps.inputBreakdown, {
        stepOutput: deps.stepOutput,
        stepResults: deps.stepResults,
      }),
    run: (request) =>
      judgeGateInput({ ...request, criteriaText: DEFAULT_GATE_CRITERIA_TEXT }),
    applyToForm: applyGateAssistToForm,
  },
  H1: {
    nodeId: "H1",
    applyKind: "draft",
    verdictPrefix: "written",
    verdictSpan: "apply",
    hasChecks: false,
    resultExtra: "none",
    className: "pt-assist pt-gate-assist",
    panelAriaLabel: "辅助判断历史取回",
    nodeLabel: "历史取回",
    buttonTitle: "根据历史材料与问题与预期，建议是否正确取回；已填写问题与预期时直接开始",
    buttonLabel: "AI辅助判断",
    buttonLoadingLabel: "判断中…",
    buildMaterials: (deps) =>
      withStepBackground(
        {
          ...summarizeHistoryMaterials(deps.historyBreakdown),
          retrievalSide: summarizeRetrievalSide(deps.historyActionBreakdown),
        },
        stepBackground(deps),
      ),
    run: (request) =>
      judgeHistoryInput({ ...request, criteriaText: DEFAULT_HISTORY_CRITERIA_TEXT }),
    applyToForm: applyHistoryAssistToForm,
  },
  H1A: {
    nodeId: "H1A",
    applyKind: "draft",
    verdictPrefix: "written",
    verdictSpan: "apply",
    hasChecks: false,
    resultExtra: "none",
    className: "pt-assist pt-gate-assist",
    panelAriaLabel: "辅助判断历史取回发起",
    nodeLabel: "历史取回发起",
    buttonTitle: "根据取回类调用与历史旁证，建议是否已发起取回；已填写问题与预期时直接开始",
    buttonLabel: "AI辅助判断",
    buttonLoadingLabel: "判断中…",
    buildMaterials: (deps) =>
      withStepBackground(
        summarizeHistoryActionMaterials(toHistoryActionInput(deps.historyActionBreakdown)),
        stepBackground(deps),
      ),
    run: (request, deps) =>
      judgeHistoryActionInput({
        ...request,
        criteriaText: DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
        historyActionBreakdown: toHistoryActionInput(deps.historyActionBreakdown),
      }),
    applyToForm: applyHistoryActionAssistToForm,
  },
  H2: {
    nodeId: "H2",
    applyKind: "draft",
    decisionFallback: "assembly",
    verdictPrefix: "applied",
    verdictSpan: "apply",
    hasChecks: true,
    resultExtra: "none",
    className: "pt-assist pt-gate-assist",
    panelAriaLabel: "辅助判断 Prompt 装配",
    nodeLabel: "装配",
    buttonTitle: "根据本步装配与问题与预期，建议是否按规范；已填写问题与预期时直接开始",
    buttonLabel: "AI辅助判断",
    buttonLoadingLabel: "判断中…",
    buildMaterials: (deps) =>
      withStepBackground(
        summarizeAssemblyMaterials(deps.inputBreakdown, {
          structure: deps.assemblyStructure,
        }),
        stepBackground(deps),
      ),
    run: (request) =>
      judgeAssemblyInput({ ...request, criteriaText: DEFAULT_ASSEMBLY_CRITERIA_TEXT }),
    applyToForm: applyAssemblyAssistToForm,
  },
  H3: {
    nodeId: "H3",
    applyKind: "draft",
    verdictPrefix: "written",
    verdictSpan: "apply",
    hasChecks: true,
    resultExtra: "none",
    className: "pt-assist pt-gate-assist",
    panelAriaLabel: "辅助判断 Skill 选用",
    nodeLabel: "Skill 选用",
    buttonTitle: "根据本步 Skill 选用与问题与预期，建议是否合理；已填写问题与预期时直接开始",
    buttonLabel: "AI辅助判断",
    buttonLoadingLabel: "判断中…",
    buildMaterials: (deps) =>
      withStepBackground(
        summarizeSelectionMaterials(deps.skillSelectionBreakdown),
        stepBackground(deps),
      ),
    run: (request) =>
      judgeSelectionInput({ ...request, criteriaText: DEFAULT_SELECTION_CRITERIA_TEXT }),
    applyToForm: applySelectionAssistToForm,
  },
  D2: {
    nodeId: "D2",
    applyKind: "draft",
    verdictPrefix: "applied",
    verdictSpan: "apply",
    hasChecks: true,
    resultExtra: "none",
    className: "pt-assist pt-gate-assist",
    panelAriaLabel: "辅助判断本步决策",
    nodeLabel: "决策",
    buttonTitle: "根据本步决策与问题与预期，建议是否正确；已填写问题与预期时直接开始",
    buttonLabel: "AI辅助判断",
    buttonLoadingLabel: "判断中…",
    buildMaterials: (deps) =>
      withStepBackground(
        summarizeDecisionMaterials(deps.decisionBreakdown),
        stepBackground(deps),
      ),
    run: (request) =>
      judgeDecisionInput({ ...request, criteriaText: DEFAULT_DECISION_CRITERIA_TEXT }),
    applyToForm: applyDecisionAssistToForm,
  },
  D2S: {
    nodeId: "D2S",
    applyKind: "secondary",
    verdictPrefix: "applied",
    verdictSpan: "harnessSpace",
    hasChecks: false,
    resultExtra: "harnessSpace",
    className: "pt-assist pt-harness-space-assist",
    panelAriaLabel: "harness是否有优化空间旁挂判断",
    nodeLabel: "harness是否有优化空间",
    buttonTitle:
      "模型判断已判否；判断动手改模型前，harness 侧是否还有低成本改进可试；已填写问题与预期时直接开始",
    buttonLabel: "AI辅助旁挂判断",
    buttonLoadingLabel: "旁挂判断中…",
    buildMaterials: (deps) =>
      withStepBackground(
        summarizeHarnessSpaceMaterials({
          decisionBreakdown: deps.decisionBreakdown,
          inputBreakdown: deps.inputBreakdown,
        }),
        stepBackground(deps),
      ),
    run: (request) =>
      judgeHarnessSpaceInput({
        ...request,
        criteriaText: DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
      }),
    applyToForm: applyHarnessSpaceAssistToForm,
  },
  H4: {
    nodeId: "H4",
    applyKind: "draft",
    verdictPrefix: "written",
    verdictSpan: "apply",
    hasChecks: true,
    resultExtra: "none",
    className: "pt-assist pt-gate-assist",
    panelAriaLabel: "辅助判断工具执行",
    nodeLabel: "执行",
    buttonTitle: "根据本步执行配对与问题与预期，建议是否按约定完成；已填写问题与预期时直接开始",
    buttonLabel: "AI辅助判断",
    buttonLoadingLabel: "判断中…",
    buildMaterials: (deps) =>
      withStepBackground(
        summarizeExecutionMaterials(deps.executionBreakdown),
        stepBackground(deps),
      ),
    run: (request) =>
      judgeExecutionInput({ ...request, criteriaText: DEFAULT_EXECUTION_CRITERIA_TEXT }),
    applyToForm: applyExecutionAssistToForm,
  },
  H4E: {
    nodeId: "H4E",
    applyKind: "draft",
    verdictPrefix: "written",
    verdictSpan: "apply",
    hasChecks: false,
    resultExtra: "none",
    className: "pt-assist pt-gate-assist",
    panelAriaLabel: "辅助判断工具运行条件",
    nodeLabel: "工具运行条件",
    buttonTitle: "根据失败线索判断运行条件是否支撑；已填写问题与预期时直接开始",
    buttonLabel: "AI辅助判断",
    buttonLoadingLabel: "判断中…",
    buildMaterials: (deps) =>
      withStepBackground(
        summarizeToolRuntimeMaterials(toToolRuntimeInput(deps.toolRuntimeBreakdown)),
        stepBackground(deps),
      ),
    run: (request, deps) =>
      judgeToolRuntimeInput({
        ...request,
        criteriaText: DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT,
        toolRuntimeBreakdown: toToolRuntimeInput(deps.toolRuntimeBreakdown),
      }),
    applyToForm: applyToolRuntimeAssistToForm,
  },
  E1: {
    nodeId: "E1",
    applyKind: "draft",
    verdictPrefix: "written",
    verdictSpan: "apply",
    hasChecks: false,
    resultExtra: "none",
    className: "pt-assist pt-gate-assist",
    panelAriaLabel: "辅助判断环境",
    nodeLabel: "环境",
    buttonTitle: "根据环境与安全监测材料，建议环境是否正常；已填写问题与预期时直接开始",
    buttonLabel: "AI辅助判断",
    buttonLoadingLabel: "判断中…",
    buildMaterials: (deps) =>
      withStepBackground(
        summarizeEnvironmentMaterials(deps.environmentRecords),
        stepBackground(deps),
      ),
    run: (request) =>
      judgeEnvironmentInput({ ...request, criteriaText: DEFAULT_ENVIRONMENT_CRITERIA_TEXT }),
    applyToForm: applyEnvironmentAssistToForm,
  },
};
