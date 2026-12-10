import type { SourceReference } from "./assist-sources.mjs";
export const ASSIST_HISTORY_ACTION_PROMPT_KEY: string;
export const ASSIST_HISTORY_ACTION_SCHEMA_VERSION: number;
export const DEFAULT_HISTORY_ACTION_CRITERIA_TEXT: string;
export const DEFAULT_HISTORY_ACTION_SYSTEM: string;
export const DEFAULT_HISTORY_ACTION_USER_TEMPLATE: string;

export type HistoryActionAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown" | "na";
  reason: string;
  selectionFault: "skill" | "tool" | null;
  askUser: string | null;
  references?: SourceReference[];
};

export type HistoryActionAssistParseOk = { ok: true; value: HistoryActionAssistResult };
export type HistoryActionAssistParseFail = { ok: false; error: string };
export type HistoryActionAssistParseResult =
  | HistoryActionAssistParseOk
  | HistoryActionAssistParseFail;

export type HistoryActionPromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type HistoryActionMaterialsSummary = {
  calls: Array<{
    index: number;
    name: string;
    argsText: string;
    resultText: string;
    status: string;
    retrievalLike: boolean;
  }>;
  results: Array<{ index: number; label: string; text: string }>;
  historyEmpty: boolean;
  hasRetrievalCall: boolean;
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

export function looksLikeRetrievalCall(name?: string): boolean;
export function summarizeHistoryActionMaterials(...args: unknown[]): HistoryActionMaterialsSummary;
export function buildHistoryActionPrompt(input?: Record<string, unknown>): {
  system: string;
  user: string;
};
export function parseHistoryActionResult(raw: unknown): HistoryActionAssistParseResult;
export function applyHistoryActionAssistToForm(
  result: HistoryActionAssistResult | null | undefined,
): {
  draft: HistoryActionAssistResult["decision"] | "";
  note: string;
  applied: boolean;
};
export function readHistoryActionPromptConfig(storage?: PromptStorage | null): HistoryActionPromptConfig;
export function writeHistoryActionPromptConfig(
  storage: PromptStorage,
  input: { system: string; userTemplate: string },
): void;
export function restoreHistoryActionPromptConfig(storage: PromptStorage): HistoryActionPromptConfig;