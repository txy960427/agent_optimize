export type Verdict = "" | "yes" | "no" | "unknown";
export type Answer = Exclude<Verdict, ""> | "na";
export type Criterion = "complete" | "precise" | "consistent";

export interface DecisionNode {
  id: string;
  title: string;
  description: string;
  yes: string;
  no: string;
  na?: string;
}

export const gateQuestionTitle: string;
export const decisionNodes: DecisionNode[];
export const decisionBranches: Pick<DecisionNode, "id" | "yes" | "no" | "na">[];

export type DecisionSideJudgmentObject = "prompt" | "skill" | "tool" | "memory";
export interface DecisionSideJudgment {
  id: "D2S";
  trigger: string;
  title: string;
  description: string;
  objects: { id: DecisionSideJudgmentObject; name: string }[];
}
export const decisionSideJudgment: DecisionSideJudgment;

export function decisionQuestionLabel(id: string): string;
export function decisionQuestionShortLabel(id: string): string;
export function decisionQuestionIndex(id: string): number | null;
export function decisionQuestionLabelWrapped(id: string): string;

export type DeriveOptions = {
  gate?: Verdict;
  selectionFault?: Partial<Record<string, "skill" | "tool">>;
};
export type DeriveResult = {
  path: { id: string; answer: Answer }[];
  current: string | null;
  candidate: string | null;
  pending: boolean;
};

export function gateFromVerdicts(verdicts: Record<Criterion, Verdict>): Verdict;
export function decisionTarget(id: string, answer: Answer): string | null;
export function deriveDecision(
  verdicts: Record<Criterion, Verdict>,
  answers: Record<string, Answer>,
  entry?: "D1" | "H4",
  options?: DeriveOptions,
): DeriveResult;
