import type { SourceReference } from "./assist-sources.mjs";
export const ASSIST_HISTORY_PROMPT_KEY: string;
export const ASSIST_HISTORY_SCHEMA_VERSION: number;
export const DEFAULT_HISTORY_CRITERIA_TEXT: string;
export const DEFAULT_HISTORY_SYSTEM: string;
export const DEFAULT_HISTORY_USER_TEMPLATE: string;

export type HistoryAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown" | "na";
  reason: string;
  selectionFault: "skill" | "tool" | null;
  askUser: string | null;
  references?: SourceReference[];
};

export type HistoryAssistParseOk = { ok: true; value: HistoryAssistResult };
export type HistoryAssistParseFail = { ok: false; error: string };
export type HistoryAssistParseResult = HistoryAssistParseOk | HistoryAssistParseFail;

export type HistoryPromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type HistoryRetrievalSide = {
  collected: boolean;
  callsTotal?: number;
  retrievalCalls?: Array<{
    index: number;
    name: string;
    argsText: string;
    status: string;
    resultText: string;
  }>;
  hasRetrievalCall?: boolean;
  historyEmpty?: boolean;
};

export type HistoryMaterialsSummary = {
  history: Array<{ index: number; label: string; text: string; sourcePath: string }>;
  knowledge: Array<{ index: number; label: string; text: string; sourcePath: string }>;
  taskState: Array<{ index: number; label: string; text: string; sourcePath: string }>;
  empty: boolean;
  retrievalSide?: HistoryRetrievalSide;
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

export function summarizeHistoryMaterials(...args: unknown[]): HistoryMaterialsSummary;
export function summarizeRetrievalSide(historyActionBreakdown?: unknown): HistoryRetrievalSide;
export function buildHistoryPrompt(input?: Record<string, unknown>): { system: string; user: string };
export function parseHistoryResult(raw: unknown): HistoryAssistParseResult;
export function applyHistoryAssistToForm(result: HistoryAssistResult | null | undefined): {
  draft: HistoryAssistResult["decision"] | "";
  note: string;
  applied: boolean;
};
export function readHistoryPromptConfig(storage?: PromptStorage | null): HistoryPromptConfig;
export function writeHistoryPromptConfig(storage: PromptStorage, input: { system: string; userTemplate: string }): void;
export function restoreHistoryPromptConfig(storage: PromptStorage): HistoryPromptConfig;
