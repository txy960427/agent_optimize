import type { Observation } from "../web/src/domain/data";
import type {
  RealTrace,
  SemanticSegment,
  SemanticStep,
  SemanticFlowStep,
} from "../web/src/api/realData";
export type ToolCall = {
  id?: string;
  name?: string;
  args?: unknown;
  function?: { name?: string; arguments?: unknown };
};
export type Execution = {
  name: string;
  recordId: string;
  record?: Observation;
  call?: ToolCall | null;
  args?: unknown;
  result?: Record<string, unknown>;
  directOutput?: unknown;
  recordedCall?: boolean;
  missing?: boolean;
  skillLoad?: { skillId: string; rule: string } | null;
  childContainerId?: string | null;
};
export type WorkspaceSegment = Omit<SemanticSegment, "steps" | "children"> & {
  source: SemanticSegment;
  id: string;
  depth: number;
  parentKey: string | null;
  steps: WorkspacePosition[];
  children: WorkspaceSegment[];
};
export type WorkspacePosition = {
  key: string;
  index: number;
  kind: "step" | "flow-step" | "boundary";
  title: string;
  ids: string[];
  rawName: string;
  source: SemanticStep | SemanticFlowStep;
  segment: WorkspaceSegment;
  models: Observation[];
  executions: Execution[];
  children: WorkspaceSegment[];
  skillReads: { skillId: string; rule: string; recordId: string }[];
};
export type TraceWorkspace = {
  trace: RealTrace;
  byId: Map<string, Observation>;
  roots: WorkspaceSegment[];
  segments: WorkspaceSegment[];
  segmentById: Map<string, WorkspaceSegment>;
  positions: Map<string, WorkspacePosition>;
  mainSteps: WorkspacePosition[];
  mainOrder: string[];
  modelCount: number;
  toolCount: number;
};
export function projectTrace(trace: RealTrace): TraceWorkspace;
export function messageContent(message: Record<string, unknown>): unknown;
export function callIdOf(value: unknown): string | undefined;
export function toolCalls(value: unknown): ToolCall[];
export function callName(value: unknown): string;
export function callArgs(value: unknown): unknown;
export function isToolDefinition(value: Record<string, unknown>): boolean;
export function classifyInput(value: unknown): {
  messages: Record<string, unknown>[];
  groups: Record<
    "system" | "conversation" | "results" | "definitions" | "other",
    { message: Record<string, unknown>; index: number }[]
  >;
  externalDefinitions: unknown[];
  rawEntryCount: number;
};
export function actualOutputText(model?: Observation | null): string;
