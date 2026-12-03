export const ASSIST_DECISION_PROMPT_KEY: string;
export const ASSIST_DECISION_SCHEMA_VERSION: number;
export const DEFAULT_DECISION_CRITERIA_TEXT: string;
export const DEFAULT_DECISION_SYSTEM: string;
export const DEFAULT_DECISION_USER_TEMPLATE: string;

export type DecisionCheck = { ok: boolean | null; note: string };
export type DecisionEvidence = { part: string; ref: string; point: string };

export type DecisionAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown";
  confidence: "high" | "medium" | "low";
  checks: {
    decision: DecisionCheck;
    selection: DecisionCheck;
    boundary: DecisionCheck;
  };
  evidence: DecisionEvidence[];
  reason: string;
  askUser: string | null;
  notes: string;
};

export type DecisionAssistParseOk = { ok: true; value: DecisionAssistResult };
export type DecisionAssistParseFail = { ok: false; error: string };
export type DecisionAssistParseResult = DecisionAssistParseOk | DecisionAssistParseFail;

export type DecisionPromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type DecisionMaterialsSummary = {
  decision: {
    reply: string;
    calls: Array<{
      index: number;
      name: string;
      argsText: string;
      catalogNote: string;
      paramsNote: string;
      resultText: string;
      hasResult: boolean;
    }>;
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

export function summarizeDecisionMaterials(
  decisionBreakdown?: Record<string, unknown>,
  options?: { limit?: number },
): DecisionMaterialsSummary;

export function buildDecisionPrompt(input?: {
  issueBrief?: string;
  sessionId?: string;
  traceId?: string;
  stepLabel?: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  criteriaText?: string;
  materials?: DecisionMaterialsSummary;
  decisionBreakdown?: Record<string, unknown>;
  system?: string;
  userTemplate?: string;
}): { system: string; user: string };

export function parseDecisionResult(raw: unknown): DecisionAssistParseResult;

export function applyDecisionAssistToForm(result: DecisionAssistResult | null | undefined): {
  draft: "" | "yes" | "no" | "unknown";
  note: string;
  applied: boolean;
};

export function readDecisionPromptConfig(storage?: PromptStorage | null): DecisionPromptConfig;
export function writeDecisionPromptConfig(
  storage: PromptStorage,
  input: { system: string; userTemplate: string },
): void;
export function restoreDecisionPromptConfig(storage: PromptStorage): DecisionPromptConfig;
