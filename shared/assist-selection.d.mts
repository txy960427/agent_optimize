export const ASSIST_SELECTION_PROMPT_KEY: string;
export const ASSIST_SELECTION_SCHEMA_VERSION: number;
export const DEFAULT_SELECTION_CRITERIA_TEXT: string;
export const DEFAULT_SELECTION_SYSTEM: string;
export const DEFAULT_SELECTION_USER_TEMPLATE: string;

export type SelectionCheck = { ok: boolean | null; note: string };
export type SelectionEvidence = { part: string; ref: string; point: string };

export type SelectionAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown" | "na";
  selectionFault: "skill" | "tool" | null;
  confidence: "high" | "medium" | "low";
  checks: {
    intent: SelectionCheck;
    catalog: SelectionCheck;
    boundary: SelectionCheck;
  };
  evidence: SelectionEvidence[];
  reason: string;
  askUser: string | null;
  notes: string;
};

export type SelectionAssistParseOk = { ok: true; value: SelectionAssistResult };
export type SelectionAssistParseFail = { ok: false; error: string };
export type SelectionAssistParseResult = SelectionAssistParseOk | SelectionAssistParseFail;

export type SelectionPromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type SelectionMaterialsSummary = {
  selection: {
    scene: string;
    hasSkill: boolean;
    calls: Array<{ index: number; name: string; argsText: string }>;
    empty: boolean;
  };
  tools: Array<{
    kind: "tool" | "skill";
    label: string;
    text: string;
    paramsNote: string;
    usedInStep: boolean;
    usedInRound: boolean;
  }>;
  stepUsedTools: string[];
};

export type PromptStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";

export function summarizeSelectionMaterials(
  selectionBreakdown?: Record<string, unknown>,
  options?: { limit?: number },
): SelectionMaterialsSummary;

export function buildSelectionPrompt(input?: {
  issueBrief?: string;
  sessionId?: string;
  traceId?: string;
  stepLabel?: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  criteriaText?: string;
  materials?: SelectionMaterialsSummary;
  selectionBreakdown?: Record<string, unknown>;
  system?: string;
  userTemplate?: string;
}): { system: string; user: string };

export function parseSelectionResult(raw: unknown): SelectionAssistParseResult;

export function applySelectionAssistToForm(result: SelectionAssistResult | null | undefined): {
  draft: "" | "yes" | "no" | "unknown" | "na";
  note: string;
  selectionFault: "" | "skill" | "tool";
  applied: boolean;
};

export function readSelectionPromptConfig(storage?: PromptStorage | null): SelectionPromptConfig;
export function writeSelectionPromptConfig(
  storage: PromptStorage,
  input: { system: string; userTemplate: string },
): void;
export function restoreSelectionPromptConfig(storage: PromptStorage): SelectionPromptConfig;
