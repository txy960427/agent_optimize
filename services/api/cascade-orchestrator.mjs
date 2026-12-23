// 服务端级联编排：共享状态机（packages/shared/cascade-run.mjs）驱动 + 内存运行管理。
// 与前端 LlmCascadeDesk 的 runCascade 循环对齐：同一状态机、同样先 prior 再调节点、
// D2 判否后串行旁挂一次（失败不阻断主路）、节点异常暂停并记录错误、停止后剔除运行中步骤。
import { formatCascadePriorJson } from "@agent-optimize/shared/assist-verdict.mjs";
import {
  applyCascadeSideJudgment,
  applyCascadeVerdict,
  cascadeActiveWork,
  cascadeMarkRunning,
  cascadePriorReasons,
  createCascadeRun,
  stopCascadeRun,
} from "@agent-optimize/shared/cascade-run.mjs";

const ANSWERS = new Set(["yes", "no", "unknown", "na"]);
const asAnswer = (value) => (ANSWERS.has(value) ? value : "unknown");

export function createCascadeOrchestrator({
  runNode,
  makeId,
  now = () => new Date().toISOString(),
} = {}) {
  if (typeof runNode !== "function") throw new TypeError("runNode 必须为函数");
  const runs = new Map();
  let seq = 0;
  const idFactory = makeId ?? (() => `crun-${Date.now()}-${++seq}`);

  const snapshot = (record) => ({
    runId: record.runId,
    status: record.run.status,
    run: record.run,
    error: record.error,
    events: record.events,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });

  function start(input = {}, options = {}) {
    const runId = idFactory();
    const record = {
      runId,
      run: createCascadeRun({
        entry: input.entry,
        continueAfterFinding: input.continueAfterFinding,
        maxFindings: input.maxFindings,
        maxSteps: input.maxSteps,
      }),
      error: "",
      events: [],
      createdAt: now(),
      updatedAt: now(),
      stopRequested: false,
    };
    runs.set(runId, record);
    const emit = (type, extra = {}) => {
      const event = { type, at: now(), ...extra };
      record.events.push(event);
      options.onEvent?.(event, snapshot(record));
    };
    const commit = (next) => {
      record.run = next;
      record.updatedAt = now();
    };
    const stopped = () => record.stopRequested || options.signal?.aborted === true;

    const done = (async () => {
      try {
        emit("start");
        while (!stopped()) {
          const work = cascadeActiveWork(record.run);
          if (!work) {
            commit({ ...record.run, status: "done" });
            break;
          }
          if (record.run.steps.filter((step) => step.status === "done").length >= record.run.maxSteps) {
            commit({ ...record.run, status: "done" });
            break;
          }
          const prior = formatCascadePriorJson(cascadePriorReasons(record.run, work.threadId));
          commit(cascadeMarkRunning(record.run, work.threadId, work.nodeId));
          emit("step_start", { threadId: work.threadId, nodeId: work.nodeId });
          try {
            const verdict = await runNode(work.nodeId, {
              prior,
              run: record.run,
              threadId: work.threadId,
              input,
            });
            if (stopped()) break;
            const decision = asAnswer(verdict?.decision);
            commit(
              applyCascadeVerdict(record.run, {
                threadId: work.threadId,
                nodeId: work.nodeId,
                decision,
                reason: verdict?.reason ?? "",
                askUser: verdict?.askUser,
                selectionFault: verdict?.selectionFault,
                detail: verdict?.detail,
              }),
            );
            emit("step_done", { threadId: work.threadId, nodeId: work.nodeId, decision });
            // 旁挂判定：模型判断判否后串行多跑一次；不占步数、单次不级联；失败不阻断主路
            if (
              work.nodeId === "D2" &&
              decision === "no" &&
              !verdict?.askUser &&
              !record.run.sideJudgment
            ) {
              emit("side_start", { threadId: work.threadId });
              try {
                const sidePrior = formatCascadePriorJson(
                  cascadePriorReasons(record.run, work.threadId),
                );
                const side = await runNode("D2S", {
                  prior: sidePrior,
                  run: record.run,
                  threadId: work.threadId,
                  input,
                });
                if (stopped()) break;
                const sideDecision =
                  side?.decision === "yes" || side?.decision === "no" ? side.decision : "unknown";
                commit(
                  applyCascadeSideJudgment(record.run, {
                    decision: sideDecision,
                    secondary: side?.secondary ?? null,
                    reason: side?.reason ?? "",
                    askUser: side?.askUser,
                    detail: side?.detail,
                  }),
                );
                emit("side_done", { decision: sideDecision, secondary: side?.secondary ?? null });
              } catch {
                // 旁挂失败不记次优化，主路结论不受影响
                emit("side_error");
              }
            }
          } catch (reason) {
            if (stopped()) break;
            const message = String(reason?.message ?? reason);
            commit(
              applyCascadeVerdict(record.run, {
                threadId: work.threadId,
                nodeId: work.nodeId,
                decision: "unknown",
                reason: "",
                error: message,
                detail: { source: "api", raw: message, parsed: { error: message } },
              }),
            );
            record.error = message;
            emit("error", { threadId: work.threadId, nodeId: work.nodeId, message });
            break;
          }
        }
        if (record.stopRequested) commit(stopCascadeRun(record.run));
        emit("done", { status: record.run.status });
      } catch (error) {
        record.error = String(error?.message ?? error);
        commit({ ...record.run, status: "paused" });
        emit("error", { message: record.error });
      }
      return snapshot(record);
    })();
    return { runId, done };
  }

  const get = (runId) => {
    const record = runs.get(runId);
    return record ? snapshot(record) : null;
  };

  const stop = (runId) => {
    const record = runs.get(runId);
    if (!record) return null;
    record.stopRequested = true;
    return snapshot(record);
  };

  return { start, get, stop, size: () => runs.size };
}
