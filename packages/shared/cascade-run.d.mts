import type { Answer } from "./decision-route.mjs";
import type { CitationContext } from "./assist-sources.mjs";

export type CascadeStepStatus = "queued" | "running" | "done" | "error" | "skipped";

export type CascadeStepDetail = {
  source: "api" | "stub";
  raw?: string;
  prompt?: { system: string; user: string };
  parsed?: unknown;
  citationContext?: CitationContext;
};

export type CascadeStepRecord = {
  id: string;
  threadId: string;
  nodeId: string;
  status: CascadeStepStatus;
  decision?: Answer;
  selectionFault?: "skill" | "tool" | "";
  reason?: string;
  error?: string;
  detail?: CascadeStepDetail;
};

export type CascadeFinding = {
  id: string;
  objectId: string;
  nodeId: string;
  threadId: string;
  reason: string;
  primary: boolean;
};

export type CascadeThread = {
  id: string;
  label: string;
  hypothesis: string;
  status: "active" | "done" | "stopped";
  currentNodeId: string | null;
};

export type CascadeSideJudgment = {
  decision: "yes" | "no" | "unknown";
  secondary: "prompt" | "skill" | "tool" | "memory" | null;
  reason: string;
  detail?: CascadeStepDetail;
};

export type CascadeRun = {
  status: "idle" | "running" | "paused" | "done" | "stopped";
  entry: "D1" | "H4";
  threads: CascadeThread[];
  steps: CascadeStepRecord[];
  findings: CascadeFinding[];
  answers: Record<string, Answer>;
  selectionFault: "" | "skill" | "tool";
  continueAfterFinding: boolean;
  maxFindings: number;
  maxSteps: number;
  sideJudgment?: CascadeSideJudgment;
};

export type CascadeVerdictInput = {
  threadId: string;
  nodeId: string;
  decision: Answer;
  reason: string;
  askUser?: string | null;
  selectionFault?: "" | "skill" | "tool";
  error?: string;
  detail?: CascadeStepDetail;
};

export type CascadePriorItem = {
  nodeId: string;
  label: string;
  decision: Answer;
  reason: string;
  selectionFault?: "skill" | "tool";
};

export function createCascadeRun(input?: {
  entry?: "D1" | "H4";
  continueAfterFinding?: boolean;
  maxFindings?: number;
  maxSteps?: number;
}): CascadeRun;
export function cascadePriorReasons(
  run: CascadeRun,
  threadId: string,
  limit?: number,
): CascadePriorItem[];
export function cascadeRunningNode(run: CascadeRun): string | undefined;
export function cascadeVisitedIds(run: CascadeRun): string[];
export function cascadeRunKey(run: CascadeRun): string;
export function cascadeRecordDue(
  run: CascadeRun,
  inv: { practice?: { reviewMode?: string; cascadeAppliedKey?: string } },
): boolean;
export function cascadeFindingSource(
  run: CascadeRun,
  finding: CascadeFinding,
): { nodeId: string; reason: string };
export function cascadeMarkRunning(run: CascadeRun, threadId: string, nodeId: string): CascadeRun;
export function stopCascadeRun(run: CascadeRun): CascadeRun;
export function applyCascadeVerdict(run: CascadeRun, input: CascadeVerdictInput): CascadeRun;
export function cascadeActiveWork(run: CascadeRun): { threadId: string; nodeId: string } | null;
export function applyCascadeSideJudgment(
  run: CascadeRun,
  input: {
    decision: "yes" | "no" | "unknown";
    secondary?: "prompt" | "skill" | "tool" | "memory" | null;
    reason: string;
    askUser?: string | null;
    detail?: CascadeStepDetail;
  },
): CascadeRun;
