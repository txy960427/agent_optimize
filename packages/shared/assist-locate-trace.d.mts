import type { SourceReference } from "./assist-sources.mjs";
const ASSIST_LOCATE_SCHEMA_VERSION: number;
export const DEFAULT_LOCATE_SYSTEM: string;
export const DEFAULT_LOCATE_USER_TEMPLATE: string;

type AssistTraceSummary = {
  index: number;
  id: string;
  startTime: string;
  duration: number | null;
  errorCount: number;
  observationCount: number;
  input: string;
  output: string;
};

type LocateTask = {
  id: string;
  title: string;
  traceIndexes: number[];
  summary: string;
};

type LocateCandidate = {
  rank: number;
  traceIndex: number;
  traceId: string;
  role: string;
  confidence: string;
  reason: string;
  evidence: string[];
  references?: SourceReference[];
};

type LocateFocus = {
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

type LocateParseOk = { ok: true; value: LocateResult };
type LocateParseFail = { ok: false; error: string };
type LocateParseResult = LocateParseOk | LocateParseFail;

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
