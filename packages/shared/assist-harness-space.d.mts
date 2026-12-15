import type { SourceReference } from "./assist-sources.mjs";
const ASSIST_HARNESS_SPACE_SCHEMA_VERSION: number;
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

type HarnessSpaceAssistParseOk = { ok: true; value: HarnessSpaceAssistResult };
type HarnessSpaceAssistParseFail = { ok: false; error: string };
type HarnessSpaceAssistParseResult = HarnessSpaceAssistParseOk | HarnessSpaceAssistParseFail;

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
    paramsNote?: string;
    usedInStep: boolean;
    usedInRound: boolean;
  }>;
  stepUsedTools: string[];
  input: {
    task: { text: string } | null;
    rules: Array<{ text: string }>;
    toolCount: number;
    priorSteps: number;
    earlierTurns: number;
  };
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
