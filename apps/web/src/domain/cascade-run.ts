import { type CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import {
  decisionQuestionShortLabel,
  decisionTarget,
  type Answer,
} from "./data";

export type CascadeStepStatus =
  | "queued"
  | "running"
  | "done"
  | "error"
  | "skipped";

export type CascadeStepDetail = {
  /** 调用来源：api 节点 Assist / stub */
  source: "api" | "stub";
  /** 原始辅助AI输出或序列化结果 */
  raw?: string;
  /** 发给辅助AI的最终 system/user */
  prompt?: { system: string; user: string };
  /** 解析后的结构化结果 */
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
  /** 线程假设，会进入下一步 cascadeContext */
  hypothesis: string;
  status: "active" | "done" | "stopped";
  currentNodeId: string | null;
};

export type CascadeRun = {
  configRevision?: string;
  scopeFingerprint?: string;
  status: "idle" | "running" | "paused" | "done" | "stopped";
  entry: "D1" | "H4";
  threads: CascadeThread[];
  steps: CascadeStepRecord[];
  findings: CascadeFinding[];
  /** 主线程答案，供路线图点亮 */
  answers: Record<string, Answer>;
  selectionFault: "" | "skill" | "tool";
  /** 否后是否再开一条「若为是」线程扫次要 */
  continueAfterFinding: boolean;
  maxFindings: number;
  maxSteps: number;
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

const QUESTION_IDS = new Set(["D1", "H1", "H2", "H3", "H4", "D2", "E1"]);
/** 已有专用 LLM Assist 的节点；否后继续扫只开到这些节点 */
const NODES_WITH_LLM_ASSIST = new Set(["D1", "H1", "H2", "H3", "H4", "D2", "E1"]);

export function createCascadeRun(input?: {
  configRevision?: string;
  scopeFingerprint?: string;
  entry?: "D1" | "H4";
  continueAfterFinding?: boolean;
  maxFindings?: number;
  maxSteps?: number;
}): CascadeRun {
  const entry = input?.entry === "H4" ? "H4" : "D1";
  return {
    ...(input?.configRevision ? {configRevision:input.configRevision}:{}),
    ...(input?.scopeFingerprint ? {scopeFingerprint:input.scopeFingerprint}:{}),
    status: "idle",
    entry,
    threads: [
      {
        id: "main",
        label: "主路径",
        hypothesis: entry === "H4" ? "无模型步骤，直入工具执行核对" : "从总问开始核对",
        status: "active",
        currentNodeId: entry,
      },
    ],
    steps: [],
    findings: [],
    answers: {},
    selectionFault: "",
    // 默认关闭：H3 等已落到候选对象后不应再「假定为是」去扫 H4，否则会出现「主已否还进下一问」
    continueAfterFinding: input?.continueAfterFinding === true,
    maxFindings: input?.maxFindings ?? 4,
    maxSteps: input?.maxSteps ?? 16,
  };
}

export function cascadeConfigIsCurrent(run: Pick<CascadeRun,'configRevision'|'scopeFingerprint'>, revision:string|null, scopeFingerprint:string) {
  return !!revision&&run.configRevision===revision&&run.scopeFingerprint===scopeFingerprint;
}

export type CascadePriorItem = {
  nodeId: string;
  label: string;
  decision: Answer;
  reason: string;
  selectionFault?: "skill" | "tool";
};

export function cascadePriorReasons(
  run: CascadeRun,
  threadId: string,
  limit = 6,
): CascadePriorItem[] {
  return run.steps
    .filter(
      (step) =>
        step.threadId === threadId &&
        step.status === "done" &&
        step.decision &&
        step.reason,
    )
    .slice(-limit)
    .map((step) => {
      const item: CascadePriorItem = {
        nodeId: step.nodeId,
        label: decisionQuestionShortLabel(step.nodeId),
        decision: step.decision!,
        reason: String(step.reason || "").slice(0, 160),
      };
      if (
        step.nodeId === "H3" &&
        (step.selectionFault === "skill" || step.selectionFault === "tool")
      ) {
        item.selectionFault = step.selectionFault;
      }
      return item;
    });
}

export function cascadeRunningNode(run: CascadeRun): string | undefined {
  return run.steps.find((step) => step.status === "running")?.nodeId;
}

export function cascadeVisitedIds(run: CascadeRun): string[] {
  const ids = new Set<string>();
  for (const [id, answer] of Object.entries(run.answers)) {
    if (answer) ids.add(id);
  }
  for (const finding of run.findings) {
    ids.add(finding.nodeId);
    ids.add(finding.objectId);
  }
  const running = cascadeRunningNode(run);
  if (running) ids.add(running);
  return [...ids];
}

function resolveNoTarget(
  nodeId: string,
  selectionFault: "" | "skill" | "tool",
): string | null {
  if (nodeId === "H3") {
    return selectionFault === "tool" ? "@tool" : "@skill";
  }
  return decisionTarget(nodeId, "no");
}

function nextQuestion(target: string | null): string | null {
  if (!target) return null;
  if (target.startsWith("@")) return null;
  return QUESTION_IDS.has(target) ? target : null;
}

function outcomeId(target: string | null): string | null {
  if (!target?.startsWith("@")) return null;
  return target.slice(1);
}

let stepSeq = 0;
function nextStepId() {
  stepSeq += 1;
  return `cs-${stepSeq}`;
}

/** 标记某线程某节点开始跑。 */
export function cascadeMarkRunning(
  run: CascadeRun,
  threadId: string,
  nodeId: string,
): CascadeRun {
  const steps = run.steps.map((step) =>
    step.status === "running" ? { ...step, status: "done" as const } : step,
  );
  steps.push({
    id: nextStepId(),
    threadId,
    nodeId,
    status: "running",
  });
  return {
    ...run,
    status: "running",
    steps,
    threads: run.threads.map((thread) =>
      thread.id === threadId
        ? { ...thread, currentNodeId: nodeId, status: "active" }
        : thread,
    ),
  };
}

/**
 * 写入一步结论并推进线程。
 * - no → finding；可选再开「若为是」次要线程
 * - yes/na → 前进
 * - unknown → 线程暂停（整次 run paused）
 */
export function applyCascadeVerdict(
  run: CascadeRun,
  input: CascadeVerdictInput,
): CascadeRun {
  if (run.status === "stopped") return run;
  if (run.steps.length >= run.maxSteps) {
    return { ...run, status: "done" };
  }

  // 引用待核实只影响证据采纳，不改写 yes/no，也不再为此暂停级联。
  // 仅 askUser（模型主动追问）才改成 unknown 并暂停。
  const clarification = input.askUser?.trim() || "";
  if (clarification) {
    input = {
      ...input,
      decision: "unknown",
      reason: `需要补充：${clarification}`,
      selectionFault: "",
    };
  }

  const fault: "" | "skill" | "tool" =
    input.nodeId === "H3" && input.decision === "no"
      ? input.selectionFault === "tool"
        ? "tool"
        : "skill"
      : "";
  const faultField = fault || undefined;

  const steps: CascadeStepRecord[] = run.steps.map((step) => {
    if (step.threadId !== input.threadId || step.nodeId !== input.nodeId) {
      return step.status === "running" ? { ...step, status: "done" as const } : step;
    }
    if (step.status !== "running" && step.status !== "queued") return step;
    return {
      ...step,
      status: input.error ? ("error" as const) : ("done" as const),
      decision: input.decision,
      selectionFault: faultField,
      reason: input.reason,
      error: input.error,
      detail: input.detail ?? step.detail,
    };
  });
  if (!steps.some((s) => s.threadId === input.threadId && s.nodeId === input.nodeId)) {
    steps.push({
      id: nextStepId(),
      threadId: input.threadId,
      nodeId: input.nodeId,
      status: input.error ? "error" : "done",
      decision: input.decision,
      selectionFault: faultField,
      reason: input.reason,
      error: input.error,
      detail: input.detail,
    });
  }

  const isMain = input.threadId === "main";
  const answers = { ...run.answers };
  if (isMain && input.decision && input.decision !== "unknown" && !clarification) {
    answers[input.nodeId] = input.decision;
  }

  let selectionFault = run.selectionFault;
  if (isMain && fault) selectionFault = fault;

  let findings = [...run.findings];
  let threads = run.threads.map((thread) => ({ ...thread }));
  const thread = threads.find((item) => item.id === input.threadId);
  if (!thread) return { ...run, steps, answers, selectionFault };

  if (input.error) {
    thread.status = "stopped";
    thread.currentNodeId = input.nodeId;
    return {
      ...run,
      status: "paused",
      steps,
      answers,
      selectionFault,
      findings,
      threads,
    };
  }

  if (input.decision === "unknown") {
    thread.status = "stopped";
    thread.currentNodeId = input.nodeId;
    return {
      ...run,
      status: "paused",
      steps,
      answers,
      selectionFault,
      findings,
      threads,
    };
  }

  if (input.decision === "no") {
    const target = resolveNoTarget(input.nodeId, fault);
    const objectId = outcomeId(target);
    if (objectId) {
      if (findings.length < run.maxFindings) {
        findings.push({
          id: `f-${findings.length + 1}`,
          objectId,
          nodeId: input.nodeId,
          threadId: input.threadId,
          reason: input.reason,
          primary: findings.length === 0,
        });
      }
      thread.status = "done";
      thread.currentNodeId = null;

      if (
        run.continueAfterFinding &&
        findings.length < run.maxFindings &&
        !threads.some((item) => item.id === `${input.threadId}-cont`)
      ) {
        const yesTarget = nextQuestion(decisionTarget(input.nodeId, "yes"));
        // 下一问若无专用 LLM（如 H4/E1），继续扫只会 stub「是」落到架构等，噪声大，跳过
        if (yesTarget && NODES_WITH_LLM_ASSIST.has(yesTarget)) {
          threads.push({
            id: `${input.threadId}-cont`,
            label: `次要·若「${decisionQuestionShortLabel(input.nodeId)}」为是`,
            hypothesis: `主路径在「${decisionQuestionShortLabel(input.nodeId)}」判否（${objectId}）。本线程假定该步为是，继续下探次要问题。`,
            status: "active",
            currentNodeId: yesTarget,
          });
        }
      }
    } else {
      // 否走到下一问（如 D1→H1），不是对象
      const next = nextQuestion(target);
      thread.currentNodeId = next;
      if (!next) thread.status = "done";
    }
  } else {
    const target = decisionTarget(input.nodeId, input.decision);
    const objectId = outcomeId(target);
    if (objectId) {
      if (findings.length < run.maxFindings) {
        findings.push({
          id: `f-${findings.length + 1}`,
          objectId,
          nodeId: input.nodeId,
          threadId: input.threadId,
          reason: input.reason || "路径落到候选对象",
          primary: findings.length === 0,
        });
      }
      thread.status = "done";
      thread.currentNodeId = null;
    } else {
      const next = nextQuestion(target);
      thread.currentNodeId = next;
      if (!next) thread.status = "done";
    }
  }

  const active = threads.filter((item) => item.status === "active" && item.currentNodeId);
  const status =
    active.length > 0
      ? "running"
      : findings.length > 0 || Object.keys(answers).length > 0
        ? "done"
        : "done";

  return {
    ...run,
    status,
    steps,
    answers,
    selectionFault,
    findings,
    threads,
  };
}

export function cascadeActiveWork(
  run: CascadeRun,
): { threadId: string; nodeId: string } | null {
  const thread = run.threads.find(
    (item) => item.status === "active" && item.currentNodeId,
  );
  if (!thread?.currentNodeId) return null;
  return { threadId: thread.id, nodeId: thread.currentNodeId };
}

export function formatCascadeContext(
  prior: { nodeId: string; decision: Answer; reason: string }[],
  hypothesis: string,
): string {
  const lines = [
    hypothesis ? `线程假设：${hypothesis}` : "",
    ...prior.map(
      (item) =>
        `「${decisionQuestionShortLabel(item.nodeId)}」→ ${item.decision}：${item.reason.slice(0, 160)}`,
    ),
  ].filter(Boolean);
  return lines.join("\n").slice(0, 1200);
}
