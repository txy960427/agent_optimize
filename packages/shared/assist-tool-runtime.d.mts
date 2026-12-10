import type { SourceReference } from "./assist-sources.mjs";
export const ASSIST_TOOL_RUNTIME_PROMPT_KEY: string;
export const ASSIST_TOOL_RUNTIME_SCHEMA_VERSION: number;
export const DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT: string;
export const DEFAULT_TOOL_RUNTIME_SYSTEM: string;
export const DEFAULT_TOOL_RUNTIME_USER_TEMPLATE: string;

export type ToolRuntimeAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown" | "na";
  reason: string;
  selectionFault: "skill" | "tool" | null;
  askUser: string | null;
  references?: SourceReference[];
};

export type ToolRuntimeAssistParseOk = { ok: true; value: ToolRuntimeAssistResult };
export type ToolRuntimeAssistParseFail = { ok: false; error: string };
export type ToolRuntimeAssistParseResult =
  | ToolRuntimeAssistParseOk
  | ToolRuntimeAssistParseFail;

export type ToolRuntimePromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type ToolRuntimeMaterialsSummary = {
  priorReason: string;
  calls: Array<{
    index: number;
    name: string;
    argsText: string;
    resultText: string;
    status: string;
    runtimeLike: boolean;
  }>;
  environmentClues: Array<{
    index: number;
    label: string;
    text: string;
    runtimeLike: boolean;
  }>;
  hasRuntimeHint: boolean;
  empty: boolean;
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

export function looksLikeRuntimeFailure(text?: string): boolean;
export function summarizeToolRuntimeMaterials(...args: unknown[]): ToolRuntimeMaterialsSummary;
export function buildToolRuntimePrompt(input?: Record<string, unknown>): {
  system: string;
  user: string;
};
export function parseToolRuntimeResult(raw: unknown): ToolRuntimeAssistParseResult;
export function applyToolRuntimeAssistToForm(
  result: ToolRuntimeAssistResult | null | undefined,
): {
  draft: ToolRuntimeAssistResult["decision"] | "";
  note: string;
  applied: boolean;
};
export function readToolRuntimePromptConfig(storage?: PromptStorage | null): ToolRuntimePromptConfig;
export function writeToolRuntimePromptConfig(
  storage: PromptStorage,
  input: { system: string; userTemplate: string },
): void;
export function restoreToolRuntimePromptConfig(storage: PromptStorage): ToolRuntimePromptConfig;