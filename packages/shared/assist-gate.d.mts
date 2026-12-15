import type { SourceReference } from "./assist-sources.mjs";
const ASSIST_GATE_SCHEMA_VERSION: number;
export const DEFAULT_GATE_CRITERIA_TEXT: string;
export const DEFAULT_GATE_SYSTEM: string;
export const DEFAULT_GATE_USER_TEMPLATE: string;

export type GateAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown";
  gate?: "yes" | "no" | "unknown";
  reason: string;
  selectionFault: "skill" | "tool" | null;
  askUser: string | null;
  references?: SourceReference[];
};

type GateAssistParseOk = { ok: true; value: GateAssistResult };
type GateAssistParseFail = { ok: false; error: string };
type GateAssistParseResult = GateAssistParseOk | GateAssistParseFail;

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
    entries: Array<{ label: string; text: string }>;
  }>;
  tools: Array<{
    schema?: unknown;
    kind: "tool" | "skill";
    label: string;
    text: string;
    usedInRound: boolean;
    usedInStep: boolean;
  }>;
  usedTools: string[];
  stepUsedTools: string[];
};

export {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";

export function summarizeGateMaterials(
  breakdown?: unknown,
  options?: { stepOutput?: unknown; stepResults?: unknown[] },
): GateMaterialsSummary;

export function buildGatePrompt(input?: Record<string, unknown>): {
  system: string;
  user: string;
};

export function parseGateResult(raw: unknown): GateAssistParseResult;

export function applyGateAssistToForm(result: GateAssistResult | null | undefined): {
  gateDraft: GateAssistResult["decision"] | "";
  gateNote: string;
  applied: boolean;
};
