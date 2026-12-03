export const ASSIST_ENVIRONMENT_PROMPT_KEY: string;
export const ASSIST_ENVIRONMENT_SCHEMA_VERSION: number;
export const DEFAULT_ENVIRONMENT_CRITERIA_TEXT: string;
export const DEFAULT_ENVIRONMENT_SYSTEM: string;
export const DEFAULT_ENVIRONMENT_USER_TEMPLATE: string;

export type EnvironmentCheck = { ok: boolean | null; note: string };
export type EnvironmentEvidence = { part: string; ref: string; point: string };

export type EnvironmentAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown" | "na";
  confidence: "high" | "medium" | "low";
  checks: {
    condition: EnvironmentCheck;
    observation: EnvironmentCheck;
    boundary: EnvironmentCheck;
  };
  evidence: EnvironmentEvidence[];
  reason: string;
  askUser: string | null;
  notes: string;
};

export type EnvironmentAssistParseOk = { ok: true; value: EnvironmentAssistResult };
export type EnvironmentAssistParseFail = { ok: false; error: string };
export type EnvironmentAssistParseResult = EnvironmentAssistParseOk | EnvironmentAssistParseFail;

export type EnvironmentPromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type EnvironmentMaterialsSummary = {
  items: Array<{ index: number; name: string; text: string; id: string }>;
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

export function summarizeEnvironmentMaterials(
  records?: Array<Record<string, unknown>>,
  options?: { limit?: number },
): EnvironmentMaterialsSummary;

export function buildEnvironmentPrompt(input?: {
  issueBrief?: string;
  sessionId?: string;
  traceId?: string;
  stepLabel?: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  criteriaText?: string;
  materials?: EnvironmentMaterialsSummary;
  environmentRecords?: Array<Record<string, unknown>>;
  system?: string;
  userTemplate?: string;
}): { system: string; user: string };

export function parseEnvironmentResult(raw: unknown): EnvironmentAssistParseResult;

export function applyEnvironmentAssistToForm(
  result: EnvironmentAssistResult | null | undefined,
): {
  draft: "" | "yes" | "no" | "unknown" | "na";
  note: string;
  applied: boolean;
};

export function readEnvironmentPromptConfig(storage?: PromptStorage | null): EnvironmentPromptConfig;
export function writeEnvironmentPromptConfig(
  storage: PromptStorage,
  input: { system: string; userTemplate: string },
): void;
export function restoreEnvironmentPromptConfig(storage: PromptStorage): EnvironmentPromptConfig;
