import type { SourceReference } from "./assist-sources.mjs";
import type { AssistCheck } from "./assist-verdict.mjs";
export const ASSIST_SELECTION_PROMPT_KEY: string;
export const ASSIST_SELECTION_SCHEMA_VERSION: number;
export const DEFAULT_SELECTION_CRITERIA_TEXT: string;
export const DEFAULT_SELECTION_SYSTEM: string;
export const DEFAULT_SELECTION_USER_TEMPLATE: string;

export type SelectionAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown" | "na";
  reason: string;
  selectionFault: "skill" | "tool" | null;
  askUser: string | null;
  checks?: AssistCheck[];
  references?: SourceReference[];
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
    calls: Array<{ index: number; name: string; argsText: string; lane?: string }>;
    empty: boolean;
  };
  tools: Array<{
    schema?: unknown;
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

export function summarizeSelectionMaterials(...args: unknown[]): SelectionMaterialsSummary;
export function buildSelectionPrompt(input?: Record<string, unknown>): { system: string; user: string };
export function parseSelectionResult(raw: unknown): SelectionAssistParseResult;
export function applySelectionAssistToForm(result: SelectionAssistResult | null | undefined): {
  draft: SelectionAssistResult["decision"] | "";
  note: string;
  selectionFault: "" | "skill" | "tool";
  applied: boolean;
};
export function readSelectionPromptConfig(storage?: PromptStorage | null): SelectionPromptConfig;
export function writeSelectionPromptConfig(storage: PromptStorage, input: { system: string; userTemplate: string }): void;
export function restoreSelectionPromptConfig(storage: PromptStorage): SelectionPromptConfig;
