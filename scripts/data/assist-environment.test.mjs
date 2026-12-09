import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_ENVIRONMENT_SYSTEM,
  applyEnvironmentAssistToForm,
  buildEnvironmentPrompt,
  parseEnvironmentResult,
  summarizeEnvironmentMaterials,
} from '@agent-optimize/shared/assist-environment.mjs';

test("空环境材料 → empty", () => {
  const summary = summarizeEnvironmentMaterials([]);
  assert.equal(summary.empty, true);
  assert.equal(summary.items.length, 0);
});

test("system 要求无报错迹象即通过，且无当前 case 工具名", () => {
  assert.match(DEFAULT_ENVIRONMENT_SYSTEM, /先查运行条件，再进入模型决策核对/);
  assert.match(DEFAULT_ENVIRONMENT_SYSTEM, /先别假定模型决策已经正确/);
  assert.match(DEFAULT_ENVIRONMENT_SYSTEM, /无报错即通过/);
  assert.match(DEFAULT_ENVIRONMENT_SYSTEM, /材料为空同样算 yes/);
  assert.match(DEFAULT_ENVIRONMENT_SYSTEM, /间接运行线索|间接线索/);
  assert.doesNotMatch(DEFAULT_ENVIRONMENT_SYSTEM, /无材料不能默认通过|不得据此判 yes/);
  assert.doesNotMatch(DEFAULT_ENVIRONMENT_SYSTEM, /open_viewer_background|pa_query_study|open_app/);
  const prompt = buildEnvironmentPrompt({
    issueBrief: "应能正常执行",
    traceId: "t1",
    materials: summarizeEnvironmentMaterials([]),
  });
  assert.match(prompt.user, /运行环境与安全监测/);
  assert.match(prompt.user, /\[\]/);
});

test("间接线索材料会进 prompt", () => {
  const materials = summarizeEnvironmentMaterials([
    {
      id: "obs-1",
      name: "本步异常 · ERROR · tool_run",
      text: "permission denied",
    },
  ]);
  assert.equal(materials.empty, false);
  const prompt = buildEnvironmentPrompt({
    issueBrief: "应能正常执行",
    traceId: "t1",
    materials,
  });
  assert.match(prompt.user, /permission denied/);
  assert.match(prompt.user, /本步异常/);
});

test("parse：unknown；缺 reason 失败", () => {
  const ok = parseEnvironmentResult({
    version: 1,
    decision: "unknown",
    confidence: "low",
    checks: {
      condition: { ok: null, note: "" },
      observation: { ok: false, note: "无材料" },
      boundary: { ok: true, note: "" },
    },
    evidence: [{ part: "environment", ref: "empty", point: "无观测" }],
    reason: "无环境观测，不能默认通过",
    askUser: null,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.decision, "unknown");
  const form = applyEnvironmentAssistToForm(ok.value);
  assert.equal(form.applied, true);
  assert.equal(form.draft, "unknown");

  const bad = parseEnvironmentResult({ decision: "yes", reason: "" });
  assert.equal(bad.ok, false);
});
