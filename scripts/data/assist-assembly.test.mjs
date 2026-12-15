import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ASSEMBLY_SYSTEM,
  DEFAULT_ASSEMBLY_USER_TEMPLATE,
  applyAssemblyAssistToForm,
  buildAssemblyPrompt,
  parseAssemblyResult,
  summarizeAssemblyMaterials,
} from '@agent-optimize/shared/assist-assembly.mjs';

const breakdown = {
  task: { label: "本轮任务", text: "打开6498进行阅片", empty: false },
  priorSteps: [
    {
      step: 1,
      title: "前序步骤1",
      agentName: "host-agent",
      reply: null,
      decisions: [{ name: "open_viewer_background", argsText: "app=Viewer" }],
      results: [],
    },
  ],
  earlierTurns: [{ turn: 1, title: "更早轮次 1", entries: [{ label: "用户", text: "打开6498" }] }],
  rules: [{ empty: false, text: "You are an assistant." }],
  tools: [
    { empty: false, kind: "tool", label: "open_app", text: "前台打开", usedInRound: false },
    {
      empty: false,
      kind: "skill",
      label: "viewer-skill",
      text: "阅片技能说明",
      usedInRound: true,
    },
  ],
};

const structure = {
  summary: "系统提示词 → 历史相关 → 任务与反馈 → Skill·工具",
  slots: [
    { id: "rules", label: "系统提示词", short: "系统提示词", filled: true },
    { id: "historyRelated", label: "历史相关", short: "历史相关", filled: true },
    { id: "taskFeedback", label: "任务与反馈", short: "任务与反馈", filled: true },
    { id: "tools", label: "Skill 与工具说明", short: "Skill·工具", filled: true },
  ],
  specPending: true,
  specText: "暂无装配规范文档：本记录未提供必选块/推荐顺序。",
  boundary: "装配≠源文写差",
};

test("材料摘要带装配结构与四块材料", () => {
  const summary = summarizeAssemblyMaterials(breakdown, { structure });
  assert.equal(summary.assembly.specPending, true);
  assert.equal(summary.assembly.slots.length, 4);
  assert.equal(summary.assembly.slots.every((slot) => slot.filled), true);
  assert.match(summary.rules[0], /assistant/);
  assert.equal(summary.taskFeedback.task.text, "打开6498进行阅片");
  assert.equal(summary.tools.find((item) => item.label === "viewer-skill")?.kind, "skill");
});

test("装配结构不重复消息全文：只留角色/分组/长度；未用工具不带 Schema，用到的保留", () => {
  const rich = {
    ...breakdown,
    actualMessages: [
      { role: "system", group: "rules", sourcePath: "input.messages[0]", text: "You are an assistant." },
      { role: "user", group: "task", sourcePath: "input.messages[1]", text: "打开6498进行阅片" },
    ],
    tools: [
      { empty: false, kind: "tool", label: "open_app", text: "前台打开", usedInRound: false, schema: { type: "object" } },
      { empty: false, kind: "tool", label: "save_config", text: "保存配置", usedInRound: true, schema: { type: "object", required: ["mode"] } },
    ],
  };
  const summary = summarizeAssemblyMaterials(rich, { structure });
  assert.deepEqual(summary.assembly.actualMessages, [
    { role: "system", group: "rules", sourcePath: "input.messages[0]", textLength: 21 },
    { role: "user", group: "task", sourcePath: "input.messages[1]", textLength: 10 },
  ]);
  assert.equal(summary.tools.find((item) => item.label === "open_app").schema, undefined);
  assert.deepEqual(summary.tools.find((item) => item.label === "save_config").schema, {
    type: "object",
    required: ["mode"],
  });
  // 去重复不是截断：全文仍在四块材料里
  assert.match(summary.rules[0], /assistant/);
  assert.equal(summary.taskFeedback.task.text, "打开6498进行阅片");
  assert.equal(summary.tools.find((item) => item.label === "open_app").text, "前台打开");
});

test("提示词含装配边界、规范状态与材料占位", () => {
  assert.match(DEFAULT_ASSEMBLY_SYSTEM, /源文写差但已装入|装配≠源文写差/);
  assert.match(DEFAULT_ASSEMBLY_SYSTEM, /# 其他节点再看/);
  assert.match(DEFAULT_ASSEMBLY_SYSTEM, /decision/);
  assert.match(DEFAULT_ASSEMBLY_SYSTEM, /yes \/ no \/ unknown \/ na/);
  assert.match(DEFAULT_ASSEMBLY_SYSTEM, /"checks"/);
  assert.match(DEFAULT_ASSEMBLY_USER_TEMPLATE, /\{\{assemblyStructureJson\}\}/);
  assert.match(DEFAULT_ASSEMBLY_USER_TEMPLATE, /\{\{specStatus\}\}/);
  assert.match(DEFAULT_ASSEMBLY_USER_TEMPLATE, /\{\{rulesText\}\}/);
  const prompt = buildAssemblyPrompt({
    issueBrief: "系统提示词缺失导致角色错乱",
    traceId: "tr-1",
    stepLabel: "步骤 2",
    breakdown,
    structure,
  });
  assert.match(prompt.user, /系统提示词缺失/);
  assert.match(prompt.user, /暂无装配规范/);
  assert.match(prompt.user, /open_app/);
  assert.equal(prompt.system.includes("{{issueBrief}}"), false);
});

test("合法结果可灌入；askUser 时不改总问", () => {
  const parsed = parseAssemblyResult(
    JSON.stringify({
      version: 1,
      assembly: "unknown",
      confidence: "medium",
      checks: {
        complete: { ok: true, note: "四块都在" },
        accurate: { ok: null, note: "无源版本" },
        structure: { ok: null, note: "暂无规范" },
      },
      evidence: [{ part: "spec", ref: "", point: "暂无装配规范" }],
      reason: "暂无规范，建议证据不足",
      askUser: null,
      notes: "",
    }),
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.assembly, "unknown");
  const form = applyAssemblyAssistToForm(parsed.value);
  assert.equal(form.applied, true);
  assert.equal(form.draft, "unknown");
  assert.match(form.note, /证据不足|暂无规范/);

  const ask = parseAssemblyResult({
    version: 1,
    assembly: "unknown",
    confidence: "low",
    checks: {},
    evidence: [],
    reason: "",
    askUser: "规范文档在哪？",
    notes: "",
  });
  assert.equal(ask.ok, true);
  const skipped = applyAssemblyAssistToForm(ask.value);
  assert.equal(skipped.applied, false);
  assert.match(skipped.note, /规范文档/);
});

test("非法 assembly / 缺 reason 会失败", () => {
  assert.equal(parseAssemblyResult({ assembly: "maybe", reason: "x" }).ok, false);
  assert.equal(
    parseAssemblyResult({
      assembly: "yes",
      confidence: "high",
      reason: "",
      askUser: null,
    }).ok,
    false,
  );
});
