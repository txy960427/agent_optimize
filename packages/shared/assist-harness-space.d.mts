import type { SourceReference } from "./assist-sources.mjs";
export const ASSIST_HARNESS_SPACE_PROMPT_KEY: string;
export const ASSIST_HARNESS_SPACE_SCHEMA_VERSION: number;
export const HARNESS_SPACE_OBJECTS: string[];
export const DEFAULT_HARNESS_SPACE_CRITERIA_TEXT: string;
export const DEFAULT_HARNESS_SPACE_SYSTEM: string;
export const DEFAULT_HARNESS_SPACE_USER_TEMPLATE: string;

export type HarnessSpaceObject = "prompt" | "skill" | "tool" | "memory";

export type HarnessSpaceAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown";
  secondary: HarnessSpaceObject | null;
  reason: string;
  selectionFault: "skill" | "tool" | null;
  askUser: string | null;
  references?: SourceReference[];
};

export type HarnessSpaceAssistParseOk = { ok: true; value: HarnessSpaceAssistResult };
export type HarnessSpaceAssistParseFail = { ok: false; error: string };
export type HarnessSpaceAssistParseResult = HarnessSpaceAssistParseOk | HarnessSpaceAssistParseFail;

export type HarnessSpacePromptConfig = {
  system: string;
  userTemplate: string;
  source: "default" | "local";
};

export type HarnessSpaceMaterialsSummary = {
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
    schema?: unknown;
    kind: "tool" | "skill";
    label: string;
    text: string;
    paramsNote: string;
    usedInStep: boolean;
    usedInRound: boolean;
  }>;
  stepUsedTools: string[];
  input: {
    task: { text: string } | null;
    rules: Array<{ text: string }>;
    tools: Array<{ text: string }>;
    priorSteps: number;
    earlierTurns: number;
  };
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

export function summarizeHarnessSpaceMaterials(...args: unknown[]): HarnessSpaceMaterialsSummary;
export function buildHarnessSpacePrompt(input?: Record<string, unknown>): { system: string; user: string };
export function parseHarnessSpaceResult(raw: unknown): HarnessSpaceAssistParseResult;
export function applyHarnessSpaceAssistToForm(result: HarnessSpaceAssistResult | null | undefined): {
  draft: HarnessSpaceAssistResult["decision"] | "";
  secondary: HarnessSpaceObject | null;
  note: string;
  applied: boolean;
};
export function readHarnessSpacePromptConfig(storage?: PromptStorage | null): HarnessSpacePromptConfig;
export function writeHarnessSpacePromptConfig(storage: PromptStorage, input: { system: string; userTemplate: string }): void;
export function restoreHarnessSpacePromptConfig(storage: PromptStorage): HarnessSpacePromptConfig;
