import type { SourceReference } from "./assist-sources.mjs";
export const ASSIST_LOCATE_STEP_PROMPT_KEY: string;
export const ASSIST_ISSUE_STORAGE_KEY: string;
export const ASSIST_LOCATE_STEP_SCHEMA_VERSION: number;
export const DEFAULT_LOCATE_STEP_SYSTEM: string;
export const DEFAULT_LOCATE_STEP_USER_TEMPLATE: string;

export type AssistStepSummary = {
  index: number;
  positionKey: string;
  kind: string;
  name: string;
  durationMs: number | null;
  errorCount: number;
  toolNames: string[];
  textPreview: string;
  handoffPreview: string;
};

export type LocateStepCandidate = {
  rank: number;
  stepIndex: number;
  positionKey: string;
  role: string;
  confidence: string;
  reason: string;
  evidence: string[];
  references?: SourceReference[];
};

export type LocateStepFocus = {
  stepIndex: number;
  positionKey: string;
  action: string;
};

export type LocateStepResult = {
  version: number;
  entryUsed: string;
  candidates: LocateStepCandidate[];
  focus: LocateStepFocus | null;
  askUser: string | null;
  notes: string;
};

export type LocateStepParseOk = { ok: true; value: LocateStepResult };
export type LocateStepParseFail = { ok: false; error: string };
export type LocateStepParseResult = LocateStepParseOk | LocateStepParseFail;

export type LocateStepPromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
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

/** 解开嵌套 JSON 字符串造成的多余转义；不截断。 */
export function normalizeAssistPreviewText(value: unknown): string;

export function summarizeStepsForAssist(
  steps?: Array<Partial<AssistStepSummary> & { positionKey?: string }>,
  limit?: number,
): AssistStepSummary[];

export function parseLocateStepResult(
  raw: unknown,
  steps?: Array<Partial<AssistStepSummary>>,
): LocateStepParseResult;

export function resolveLocateStepFocus(
  result: LocateStepResult | null | undefined,
  steps?: Array<Partial<AssistStepSummary>>,
): LocateStepFocus | null;

export function buildLocateStepPrompt(input?: {
  summaryLimit?:number;
  issue?: string;
  traceId?: string;
  steps?: Array<Partial<AssistStepSummary>>;
  requestPreview?: string;
  outputPreview?: string;
  system?: string;
  userTemplate?: string;
}): { system: string; user: string };

export function readLocateStepPromptConfig(storage: PromptStorage): LocateStepPromptConfig;
export function writeLocateStepPromptConfig(
  storage: PromptStorage,
  input: { system: string; userTemplate: string },
): void;
export function restoreLocateStepPromptConfig(storage: PromptStorage): LocateStepPromptConfig;

export function writeAssistIssue(
  storage: PromptStorage,
  input: { sessionId?: string; issue: string },
): void;
export function readAssistIssue(storage: PromptStorage, sessionId?: string): string;
