import type { SourceReference } from "./assist-sources.mjs";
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

type HistoryActionAssistParseOk = { ok: true; value: HistoryActionAssistResult };
type HistoryActionAssistParseFail = { ok: false; error: string };
type HistoryActionAssistParseResult =
  | HistoryActionAssistParseOk
  | HistoryActionAssistParseFail;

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
export function mockHistoryActionCompletion(options?: { materials?: unknown }): string;
