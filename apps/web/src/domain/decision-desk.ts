// 证据台的页面模型：只描述当前这一问和已经走过的节点。分叉图不进入工作区。
// 拆分后本文件只做转出，实现见 decision-desk-evidence / -input / -judge / -settle。

export {
  EMPTY_GROUP,
  EMPTY_ENVIRONMENT,
  ENVIRONMENT_INDIRECT_NOTE,
  ENVIRONMENT_ALERT_EMPTY,
  ENVIRONMENT_FAILURE_EMPTY,
  ENVIRONMENT_TAG_EMPTY,
  type DeskContrast,
  type DeskEvidenceItem,
  type DeskRecord,
  deskContrast,
} from "./decision-desk-evidence";
export {
  EMPTY_ASSEMBLY_SPEC,
  EMPTY_TASK_STATE,
  inputMaterialParts,
  assemblyMaterialParts,
  type DeskAssemblyStructure,
  deskAssemblyStructure,
  historyMaterialParts,
  type DeskHistoryBreakdown,
  deskHistoryBreakdown,
  type DeskStepOutput,
  type DeskInputBreakdown,
  deskStepOutput,
  deskInputBreakdown,
} from "./decision-desk-input";
export {
  type DeskEnvironmentBreakdown,
  deskEnvironmentBreakdown,
  decisionMaterialParts,
  selectionMaterialParts,
  type DeskSelectionBreakdown,
  deskSkillSelectionBreakdown,
  type DeskDecisionBreakdown,
  normalizeStepResults,
  deskDecisionBreakdown,
  type DeskExecutionBreakdown,
  deskExecutionBreakdown,
  type DeskHistoryActionBreakdown,
  deskHistoryActionBreakdown,
  type DeskToolRuntimeBreakdown,
  deskToolRuntimeBreakdown,
} from "./decision-desk-judge";
export {
  deskEvidence,
  deskSettlement,
  type DeskTrailItem,
  deskSurface,
  deskSubmitError,
  type DeskSettleRecord,
  deskSettleRecord,
  formatSettleExport,
} from "./decision-desk-settle";
