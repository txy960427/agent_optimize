export const ASSIST_GATE_PROMPT_KEY: string;
export const ASSIST_GATE_SCHEMA_VERSION: number;
export const DEFAULT_GATE_CRITERIA_TEXT: string;
export const DEFAULT_GATE_SYSTEM: string;
export const DEFAULT_GATE_USER_TEMPLATE: string;

export type GateCheck = { ok: boolean | null; note: string };
export type GateEvidence = { part: string; ref: string; point: string };

export type GateAssistResult = {
  version: number;
  gate: "yes" | "no" | "unknown";
  hint: "missing" | "incorrect" | null;
  confidence: "high" | "medium" | "low";
  checks: {
    complete: GateCheck;
    precise: GateCheck;
    consistent: GateCheck;
  };
  evidence: GateEvidence[];
  reason: string;
  askUser: string | null;
  notes: string;
};

export type GateAssistParseOk = { ok: true; value: GateAssistResult };
export type GateAssistParseFail = { ok: false; error: string };
export type GateAssistParseResult = GateAssistParseOk | GateAssistParseFail;

export type GatePromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type GateMaterialsSummary = {
  taskFeedback: {
    task: { label: string; text: string } | null;
    currentStep: {
      reply: string;
      decisions: Array<{ name: string; argsText: string }>;
      results: Array<{ name: string; text: string }>;
      empty: boolean;
    };
    priorSteps: Array<{
      step: number;
      title: string;
      agentName: string;
      reply: string;
      decisions: Array<{ name: string; argsText: string }>;
      results: Array<{ label: string; text: string }>;
    }>;
  };
  rules: string[];
  historyRelated: Array<{
    turn: number;
    title: string;
    entryCount: number;
    preview: Array<{ label: string; text: string }>;
  }>;
  tools: Array<{
    kind: "tool" | "skill";
    label: string;
    text: string;
    usedInRound: boolean;
    usedInStep: boolean;
  }>;
  usedTools: string[];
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

export function summarizeGateMaterials(
  breakdown?: Record<string, unknown>,
  options?: {
    stepOutput?: {
      text?: string;
      decisions?: Array<{ name?: string; argsText?: string }>;
      empty?: boolean;
    } | null;
    stepResults?: Array<{ id?: string; name?: string; text?: string }>;
    limit?: number;
  },
): GateMaterialsSummary;

export function buildGatePrompt(input?: {
  issueBrief?: string;
  sessionId?: string;
  traceId?: string;
  stepLabel?: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  traceRequestPreview?: string;
  traceOutputPreview?: string;
  sessionNeighborsSummary?: string;
  criteriaText?: string;
  materials?: GateMaterialsSummary;
  breakdown?: Record<string, unknown>;
  stepOutput?: {
    text?: string;
    decisions?: Array<{ name?: string; argsText?: string }>;
    empty?: boolean;
  } | null;
  stepResults?: Array<{ id?: string; name?: string; text?: string }>;
  system?: string;
  userTemplate?: string;
}): { system: string; user: string };

export function parseGateResult(raw: unknown): GateAssistParseResult;

export function applyGateAssistToForm(result: GateAssistResult | null | undefined): {
  gateDraft: "" | "yes" | "no" | "unknown";
  gateNote: string;
  applied: boolean;
};

export function readGatePromptConfig(storage?: PromptStorage | null): GatePromptConfig;
export function writeGatePromptConfig(
  storage: PromptStorage,
  input: { system: string; userTemplate: string },
): void;
export function restoreGatePromptConfig(storage: PromptStorage): GatePromptConfig;
