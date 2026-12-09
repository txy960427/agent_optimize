import test from "node:test";
import assert from "node:assert/strict";
import { parseLocateResult } from "@agent-optimize/shared/assist-locate-trace.mjs";
import { parseLocateStepResult } from "@agent-optimize/shared/assist-locate-step.mjs";
test("定位输出：未知版本、非法入口和候选分类不能通过", () => {
  assert.equal(
    parseLocateResult({
      version: 999,
      tasks: [],
      candidates: [],
      askUser: "请补充",
    }).ok,
    false,
  );
  assert.equal(
    parseLocateStepResult({
      version: 2,
      entryUsed: "invented",
      candidates: [],
      askUser: "请补充",
    }).ok,
    false,
  );
  assert.equal(
    parseLocateResult(
      {
        version: 2,
        candidates: [
          {
            traceId: "t1",
            traceIndex: 1,
            role: "invented",
            confidence: "high",
            reason: "x",
          },
        ],
      },
      [{ id: "t1" }],
    ).ok,
    false,
  );
});
test("定位输出：任务段与位置都必须来自本次提供材料", () => {
  assert.equal(
    parseLocateResult(
      {
        version: 2,
        tasks: [{ id: "T1", traceIndexes: [99] }],
        selectedTaskId: "T1",
        candidates: [],
        askUser: null,
      },
      [{ id: "t1" }],
    ).ok,
    false,
  );
  assert.equal(
    parseLocateStepResult(
      {
        version: 2,
        entryUsed: "compare",
        candidates: [
          { stepIndex: 1, positionKey: "does-not-exist", reason: "x" },
        ],
      },
      [{ index: 1, positionKey: "real" }],
    ).ok,
    false,
  );
});
