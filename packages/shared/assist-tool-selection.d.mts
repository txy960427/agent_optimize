import type { SourceReference } from "./assist-sources.mjs";
export const ASSIST_TOOL_SELECTION_PROMPT_KEY: string;
export const ASSIST_TOOL_SELECTION_SCHEMA_VERSION: number;
export const DEFAULT_TOOL_SELECTION_CRITERIA_TEXT: string;
export const DEFAULT_TOOL_SELECTION_SYSTEM: string;
export const DEFAULT_TOOL_SELECTION_USER_TEMPLATE: string;

export type ToolSelectionAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown" | "na";
  reason: string;
  selectionFault: null;
  askUser: string | null;
  references?: SourceReference[];
};

export type ToolSelectionAssistParseOk = {
  ok: true;
  value: ToolSelectionAssistResult;
};
export type ToolSelectionAssistParseFail = { ok: false; error: string };
export type ToolSelectionAssistParseResult =
  | ToolSelectionAssistParseOk
  | ToolSelectionAssistParseFail;

export type ToolSelectionPromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type ToolSelectionMaterialsSummary = {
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

export function summarizeToolSelectionMaterials(
  ...args: unknown[]
): ToolSelectionMaterialsSummary;
export function buildToolSelectionPrompt(input?: Record<string, unknown>): {
  system: string;
  user: string;
};
export function parseToolSelectionResult(
  raw: unknown,
): ToolSelectionAssistParseResult;
export function applyToolSelectionAssistToForm(
  result: ToolSelectionAssistResult | null | undefined,
): {
  draft: ToolSelectionAssistResult["decision"] | "";
  note: string;
  applied: boolean;
};
export function readToolSelectionPromptConfig(
  storage?: PromptStorage | null,
): ToolSelectionPromptConfig;
export function writeToolSelectionPromptConfig(
  storage: PromptStorage,
  input: { system: string; userTemplate: string },
): void;
export function restoreToolSelectionPromptConfig(
  storage: PromptStorage,
): ToolSelectionPromptConfig;
