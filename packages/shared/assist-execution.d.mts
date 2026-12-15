import type { SourceReference } from "./assist-sources.mjs";
import type { AssistCheck } from "./assist-verdict.mjs";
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

type ExecutionAssistParseOk = { ok: true; value: ExecutionAssistResult };
type ExecutionAssistParseFail = { ok: false; error: string };
type ExecutionAssistParseResult = ExecutionAssistParseOk | ExecutionAssistParseFail;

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
