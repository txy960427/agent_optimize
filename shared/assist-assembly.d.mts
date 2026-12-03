export const ASSIST_ASSEMBLY_PROMPT_KEY: string;
export const ASSIST_ASSEMBLY_SCHEMA_VERSION: number;
export const DEFAULT_ASSEMBLY_CRITERIA_TEXT: string;
export const DEFAULT_ASSEMBLY_SYSTEM: string;
export const DEFAULT_ASSEMBLY_USER_TEMPLATE: string;

export type AssemblyCheck = { ok: boolean | null; note: string };
export type AssemblyEvidence = { part: string; ref: string; point: string };

export type AssemblyAssistResult = {
  version: number;
  assembly: "yes" | "no" | "na" | "unknown";
  confidence: "high" | "medium" | "low";
  checks: {
    complete: AssemblyCheck;
    accurate: AssemblyCheck;
    structure: AssemblyCheck;
  };
  evidence: AssemblyEvidence[];
  reason: string;
  askUser: string | null;
  notes: string;
};

export type AssemblyAssistParseOk = { ok: true; value: AssemblyAssistResult };
export type AssemblyAssistParseFail = { ok: false; error: string };
export type AssemblyAssistParseResult = AssemblyAssistParseOk | AssemblyAssistParseFail;

export type AssemblyPromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type AssemblyMaterialsSummary = {
  assembly: {
    summary: string;
    slots: Array<{
      id: string;
      label: string;
      short: string;
      filled: boolean;
    }>;
    specPending: boolean;
    specText: string;
    boundary: string;
  };
  rules: string[];
  historyRelated: Array<{
    turn: number;
    title: string;
    entryCount: number;
    preview: Array<{ label: string; text: string }>;
  }>;
  taskFeedback: {
    task: { label: string; text: string } | null;
    priorSteps: Array<{
      step: number;
      title: string;
      reply: string;
      decisionNames: string[];
    }>;
  };
  tools: Array<{
    kind: "tool" | "skill";
    label: string;
    text: string;
    usedInRound: boolean;
  }>;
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

export function summarizeAssemblyMaterials(
  breakdown?: Record<string, unknown>,
  options?: {
    structure?: {
      summary?: string;
      slots?: Array<{
        id?: string;
        label?: string;
        short?: string;
        filled?: boolean;
      }>;
      specPending?: boolean;
      specText?: string;
      boundary?: string;
    } | null;
    limit?: number;
  },
): AssemblyMaterialsSummary;

export function buildAssemblyPrompt(input?: {
  issueBrief?: string;
  sessionId?: string;
  traceId?: string;
  stepLabel?: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  criteriaText?: string;
  materials?: AssemblyMaterialsSummary;
  breakdown?: Record<string, unknown>;
  structure?: AssemblyMaterialsSummary["assembly"] | null;
  system?: string;
  userTemplate?: string;
}): { system: string; user: string };

export function parseAssemblyResult(raw: unknown): AssemblyAssistParseResult;

export function applyAssemblyAssistToForm(result: AssemblyAssistResult | null | undefined): {
  draft: string;
  note: string;
  applied: boolean;
};

export function readAssemblyPromptConfig(storage: PromptStorage | null | undefined): AssemblyPromptConfig;
export function writeAssemblyPromptConfig(
  storage: PromptStorage,
  input: { system: string; userTemplate: string },
): void;
export function restoreAssemblyPromptConfig(storage: PromptStorage): AssemblyPromptConfig;
