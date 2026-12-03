export const ASSIST_HISTORY_PROMPT_KEY: string;
export const ASSIST_HISTORY_SCHEMA_VERSION: number;
export const DEFAULT_HISTORY_CRITERIA_TEXT: string;
export const DEFAULT_HISTORY_SYSTEM: string;
export const DEFAULT_HISTORY_USER_TEMPLATE: string;

export type HistoryCheck = { ok: boolean | null; note: string };
export type HistoryEvidence = { part: string; ref: string; point: string };

export type HistoryAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown" | "na";
  confidence: "high" | "medium" | "low";
  checks: {
    relevance: HistoryCheck;
    retrieval: HistoryCheck;
    boundary: HistoryCheck;
  };
  evidence: HistoryEvidence[];
  reason: string;
  askUser: string | null;
  notes: string;
};

export type HistoryAssistParseOk = { ok: true; value: HistoryAssistResult };
export type HistoryAssistParseFail = { ok: false; error: string };
export type HistoryAssistParseResult = HistoryAssistParseOk | HistoryAssistParseFail;

export type HistoryPromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type HistoryMaterialsSummary = {
  history: Array<{ index: number; label: string; text: string; sourcePath: string }>;
  knowledge: Array<{ index: number; label: string; text: string; sourcePath: string }>;
  taskState: Array<{ index: number; label: string; text: string; sourcePath: string }>;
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

export function summarizeHistoryMaterials(
  historyBreakdown?: Record<string, unknown>,
  options?: { limit?: number },
): HistoryMaterialsSummary;

export function buildHistoryPrompt(input?: {
  issueBrief?: string;
  sessionId?: string;
  traceId?: string;
  stepLabel?: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  criteriaText?: string;
  materials?: HistoryMaterialsSummary;
  historyBreakdown?: Record<string, unknown>;
  system?: string;
  userTemplate?: string;
}): { system: string; user: string };

export function parseHistoryResult(raw: unknown): HistoryAssistParseResult;

export function applyHistoryAssistToForm(result: HistoryAssistResult | null | undefined): {
  draft: "" | "yes" | "no" | "unknown" | "na";
  note: string;
  applied: boolean;
};

export function readHistoryPromptConfig(storage?: PromptStorage | null): HistoryPromptConfig;
export function writeHistoryPromptConfig(
  storage: PromptStorage,
  input: { system: string; userTemplate: string },
): void;
export function restoreHistoryPromptConfig(storage: PromptStorage): HistoryPromptConfig;
