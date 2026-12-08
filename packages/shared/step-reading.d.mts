export type PromptSection = { title: string; body: string };
export type ToolDefinition = {
  name: string;
  description: string;
  parameters: unknown;
};
export type HistoryEntry = {
  label: string;
  name: string;
  stepLabel: string;
  text: string;
};
export function promptSections(text: unknown): PromptSection[];
export function systemPromptText(input: unknown): string;
export function systemSections(input: unknown): PromptSection[];
export function toolCatalog(input: unknown): ToolDefinition[];
export function definitionFor(
  catalog: ToolDefinition[],
  name: string,
): ToolDefinition | null;
export function parameterNames(parameters: unknown): string[];
export function skillHeading(text: unknown): string;
export function historyEntries(
  input: unknown,
  traceInput: unknown,
  earlier?: {
    index?: number;
    executions?: { call?: { id?: string } | null }[];
  }[],
): HistoryEntry[];
export function isBlankPayload(value: unknown): boolean;
export function reasoningText(output: unknown): string;
export function parsePayload(
  value: unknown,
):
  | { kind: "empty" }
  | { kind: "fields"; data: unknown }
  | { kind: "invalid"; raw: string }
  | { kind: "text"; text: string };
