import type { SourceReference } from "./assist-sources.mjs";
const ASSIST_ENVIRONMENT_SCHEMA_VERSION: number;
export const DEFAULT_ENVIRONMENT_CRITERIA_TEXT: string;
export const DEFAULT_ENVIRONMENT_SYSTEM: string;
export const DEFAULT_ENVIRONMENT_USER_TEMPLATE: string;

export type EnvironmentAssistResult = {
  version: number;
  decision: "yes" | "no" | "unknown" | "na";
  reason: string;
  selectionFault: "skill" | "tool" | null;
  askUser: string | null;
  references?: SourceReference[];
};

type EnvironmentAssistParseOk = { ok: true; value: EnvironmentAssistResult };
type EnvironmentAssistParseFail = { ok: false; error: string };
type EnvironmentAssistParseResult = EnvironmentAssistParseOk | EnvironmentAssistParseFail;

export type EnvironmentMaterialsSummary = {
  items: Array<{ index: number; name: string; text: string; id: string }>;
  empty: boolean;
};

export {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";

export function summarizeEnvironmentMaterials(...args: unknown[]): EnvironmentMaterialsSummary;
export function buildEnvironmentPrompt(input?: Record<string, unknown>): { system: string; user: string };
export function parseEnvironmentResult(raw: unknown): EnvironmentAssistParseResult;
export function applyEnvironmentAssistToForm(result: EnvironmentAssistResult | null | undefined): {
  draft: EnvironmentAssistResult["decision"] | "";
  note: string;
  applied: boolean;
};
