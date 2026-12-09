export type AssistSettingsNode = {
  intro: string;
  sections: { id: string; title: string; text: string }[];
  userTemplate: string;
  assemblySpecText?: string;
};
export type AssistCommonKey =
  | "role"
  | "evidenceRules"
  | "insufficientRules"
  | "citationRules";
export type AssistSettings = {
  version: 3;
  global: {
    mode: string;
    baseUrl: string;
    model: string;
    timeoutMs: number;
    temperature: number | null;
    maxOutputTokens: number | null;
    retryCount: number;
    apiKey?: string;
  };
  common: Record<AssistCommonKey, string> & {
    referenceMode: string;
    traceSummaryLimit: number;
    stepSummaryLimit: number;
  };
  nodes: Record<string, AssistSettingsNode>;
};
export type AssistCompositionBlock = {
  id: string;
  title: string;
  source: "common" | "node" | "protocol";
  text: string;
  configPath?: string;
  editable: boolean;
};
export type AssistComposition = {
  system: AssistCompositionBlock[];
  user: AssistCompositionBlock[];
};
export const ASSIST_CAPABILITIES: {
  id: string;
  label: string;
  defaultSystem: string;
  defaultUserTemplate: string;
  variables: string[];
}[];
export const ASSIST_COMMON_MODULES: {
  key: AssistCommonKey;
  title: string;
  message: "System";
  scope: "all";
  description: string;
}[];
export function defaultAssistSettings(
  base?: Record<string, unknown>,
): AssistSettings;
export function migrateAssistSettings(value: unknown): AssistSettings;
export function validateAssistSettings(settings: unknown): AssistSettings;
export function compileAssistSettingsPrompt(
  settings: AssistSettings,
  id: string,
  options?: { referenceMode?: string },
): { system: string; userTemplate: string; composition: AssistComposition };
export function assistValueFingerprint(value: unknown): string;
export function assistVariableDescription(name: string): string;
export function migrateLegacyAssistPrompt(
  settings: AssistSettings,
  id: string,
  legacy: { system: string; userTemplate: string },
): AssistSettings;
