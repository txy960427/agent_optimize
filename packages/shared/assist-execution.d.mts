import type { SourceReference } from "./assist-sources.mjs";
import type { AssistCheck } from "./assist-verdict.mjs";
export const ASSIST_EXECUTION_PROMPT_KEY: string;
export const ASSIST_EXECUTION_SCHEMA_VERSION: number;
export const DEFAULT_EXECUTION_CRITERIA_TEXT: string;
export const DEFAULT_EXECUTION_SYSTEM: string;
export const DEFAULT_EXECUTION_USER_TEMPLATE: string;

export type ExecutionAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown" | "na";
  reason: string;
  selectionFault: "skill" | "tool" | null;
  askUser: string | null;
  checks?: AssistCheck[];
  references?: SourceReference[];
};

export type ExecutionAssistParseOk = { ok: true; value: ExecutionAssistResult };
export type ExecutionAssistParseFail = { ok: false; error: string };
export type ExecutionAssistParseResult = ExecutionAssistParseOk | ExecutionAssistParseFail;

export type ExecutionPromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type ExecutionMaterialsSummary = {
  summary: string;
  calls: Array<{
    index: number;
    name: string;
    argsText: string;
    catalogText: string;
    resultText: string;
    status: "returned" | "missing" | "empty";
  }>;
  orphanResults: Array<{ index: number; label: string; text: string }>;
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

export function summarizeExecutionMaterials(...args: unknown[]): ExecutionMaterialsSummary;
export function buildExecutionPrompt(input?: Record<string, unknown>): { system: string; user: string };
export function parseExecutionResult(raw: unknown): ExecutionAssistParseResult;
export function applyExecutionAssistToForm(result: ExecutionAssistResult | null | undefined): {
  draft: ExecutionAssistResult["decision"] | "";
  note: string;
  applied: boolean;
};
export function readExecutionPromptConfig(storage?: PromptStorage | null): ExecutionPromptConfig;
export function writeExecutionPromptConfig(storage: PromptStorage, input: { system: string; userTemplate: string }): void;
export function restoreExecutionPromptConfig(storage: PromptStorage): ExecutionPromptConfig;
