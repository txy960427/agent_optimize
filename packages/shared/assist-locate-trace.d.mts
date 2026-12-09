import type { SourceReference } from "./assist-sources.mjs";
export const ASSIST_LOCATE_PROMPT_KEY: string;
export const ASSIST_LOCATE_SCHEMA_VERSION: number;
export const DEFAULT_LOCATE_SYSTEM: string;
export const DEFAULT_LOCATE_USER_TEMPLATE: string;

export type AssistTraceSummary = {
  index: number;
  id: string;
  startTime: string;
  duration: number | null;
  errorCount: number;
  observationCount: number;
  input: string;
  output: string;
};

export type LocateTask = {
  id: string;
  title: string;
  traceIndexes: number[];
  summary: string;
};

export type LocateCandidate = {
  rank: number;
  traceIndex: number;
  traceId: string;
  role: string;
  confidence: string;
  reason: string;
  evidence: string[];
  references?: SourceReference[];
};

export type LocateFocus = {
  traceIndex: number;
  traceId: string;
  action: string;
};

export type LocateResult = {
  version: number;
  tasks: LocateTask[];
  selectedTaskId: string | null;
  candidates: LocateCandidate[];
  focus: LocateFocus | null;
  askUser: string | null;
  notes: string;
};

export type LocateParseOk = { ok: true; value: LocateResult };
export type LocateParseFail = { ok: false; error: string };
export type LocateParseResult = LocateParseOk | LocateParseFail;

export type LocatePromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type PromptStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export function summarizeTracesForAssist(
  traces?: Array<{
    id: string;
    input?: unknown;
    output?: unknown;
    errorCount?: number;
    startTime?: string;
    duration?: number | null;
    observationCount?: number;
  }>,
  limit?: number,
): AssistTraceSummary[];

export function extractJsonObject(text: unknown): unknown;

export function parseLocateResult(
  raw: unknown,
  traces?: Array<{ id: string }>,
): LocateParseResult;

export function resolveLocateFocus(
  result: LocateResult | null | undefined,
  traces?: Array<{ id: string }>,
): LocateFocus | null;

export function normalizeLocateIssue(value: unknown): string;
export function requireLocateIssue(value: unknown): string;

export function buildLocatePrompt(input?: {
  summaryLimit?:number;
  issue?: string;
  symptom?: string;
  expected?: string;
  sessionId?: string;
  traces?: Array<{
    id: string;
    input?: unknown;
    output?: unknown;
    errorCount?: number;
    startTime?: string;
    duration?: number | null;
    observationCount?: number;
  }>;
  system?: string;
  userTemplate?: string;
}): { system: string; user: string };

export function readLocatePromptConfig(storage?: PromptStorage | null): LocatePromptConfig;
export function writeLocatePromptConfig(
  storage: PromptStorage,
  value: { system: string; userTemplate: string },
): void;
export function restoreLocatePromptConfig(storage: PromptStorage): LocatePromptConfig;
