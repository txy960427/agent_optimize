import assert from "node:assert/strict";
import test from "node:test";
import {
  ASSIST_CHECKS_SCHEMA_VERSION,
  NODE_CHECKS,
  aggregateChecks,
  parseAssistVerdict,
  readVersionedPromptConfig,
} from '@agent-optimize/shared/assist-verdict.mjs';
import {
  ASSIST_EXECUTION_SCHEMA_VERSION,
  ASSIST_EXECUTION_PROMPT_KEY,
  DEFAULT_EXECUTION_SYSTEM,
  applyExecutionAssistToForm,
  parseExecutionResult,
  readExecutionPromptConfig,
} from '@agent-optimize/shared/assist-execution.mjs';
import {
  ASSIST_ASSEMBLY_SCHEMA_VERSION,
  DEFAULT_ASSEMBLY_SYSTEM,
  parseAssemblyResult,
} from '@agent-optimize/shared/assist-assembly.mjs';
import {
  ASSIST_SELECTION_SCHEMA_VERSION,
  DEFAULT_SELECTION_SYSTEM,
  parseSelectionResult,
} from '@agent-optimize/shared/assist-selection.mjs';
import {
  ASSIST_DECISION_SCHEMA_VERSION,
  DEFAULT_DECISION_SYSTEM,
  parseDecisionResult,
} from '@agent-optimize/shared/assist-decision.mjs';

function checksInput(nodeId, verdicts, reason = "汇总一句") {
  const defs = NODE_CHECKS[nodeId];
  return {
    version: ASSIST_CHECKS_SCHEMA_VERSION,
    checks: defs.map((def, i) => ({
      id: def.id,
      verdict: verdicts[i],
      note: `第${i + 1}条依据`,
    })),
    reason,
    selectionFault: null,
    askUser: null,
  };
}

test("NODE_CHECKS：四个多检查节点的检查项清单", () => {
  assert.deepEqual(NODE_CHECKS.H2, [
    { id: "completeness", label: "齐全" },
    { id: "accuracy", label: "准确" },
    { id: "structure", label: "结构" },
  ]);
  assert.deepEqual(NODE_CHECKS.H3, [
    { id: "intent", label: "意图" },
    { id: "source", label: "来源" },
  ]);
  assert.deepEqual(NODE_CHECKS.H4, [
    { id: "selection", label: "选用" },
    { id: "contract", label: "约定" },
    { id: "execution", label: "执行" },
    { id: "usability", label: "可用性" },
    { id: "capability", label: "能力" },
  ]);
  assert.deepEqual(NODE_CHECKS.D2, [
    { id: "decision", label: "决策" },
    { id: "toolChoice", label: "选型" },
  ]);
});

test("aggregateChecks：任一否即否；否则证据不足优先；全不适用才是不适用", () => {
  assert.equal(aggregateChecks([{ verdict: "no" }, { verdict: "yes" }]), "no");
  assert.equal(aggregateChecks([{ verdict: "no" }, { verdict: "unknown" }]), "no");
  assert.equal(aggregateChecks([{ verdict: "unknown" }, { verdict: "yes" }]), "unknown");
  assert.equal(aggregateChecks([{ verdict: "yes" }, { verdict: "yes" }]), "yes");
  assert.equal(aggregateChecks([{ verdict: "yes" }, { verdict: "na" }]), "yes");
  assert.equal(aggregateChecks([{ verdict: "na" }, { verdict: "na" }]), "na");
  assert.equal(aggregateChecks([]), "unknown");
});

test("parseAssistVerdict：checks 齐全时按汇总定 decision，并带回标签", () => {
  const parsed = parseAssistVerdict(
    { ...checksInput("H4", ["yes", "no", "yes", "yes", "yes"]), decision: "yes" },
    { nodeId: "H4", allowNa: false },
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.decision, "no");
  assert.equal(parsed.value.checks.length, 5);
  assert.equal(parsed.value.checks[1].label, "约定");
  assert.equal(parsed.value.checks[1].verdict, "no");
});

test("parseAssistVerdict：全 yes 汇总为 yes；unknown 压过 yes", () => {
  const yes = parseAssistVerdict(checksInput("H2", ["yes", "yes", "yes"]), { nodeId: "H2" });
  assert.equal(yes.ok, true);
  assert.equal(yes.value.decision, "yes");

  const unknown = parseAssistVerdict(checksInput("H2", ["yes", "unknown", "yes"]), { nodeId: "H2" });
  assert.equal(unknown.ok, true);
  assert.equal(unknown.value.decision, "unknown");
});

test("parseAssistVerdict：checks 乱序回传仍按清单顺序归位", () => {
  const input = checksInput("D2", ["yes", "yes"]);
  input.checks.reverse();
  const parsed = parseAssistVerdict(input, { nodeId: "D2" });
  assert.equal(parsed.ok, true);
  assert.deepEqual(
    parsed.value.checks.map((c) => c.id),
    ["decision", "toolChoice"],
  );
});

test("parseAssistVerdict：缺一条 / 多一条 / 重复 / verdict 无效 / note 为空都要报错", () => {
  const missing = checksInput("H4", ["yes", "yes", "yes", "yes", "yes"]);
  missing.checks.pop();
  const missParsed = parseAssistVerdict(missing, { nodeId: "H4" });
  assert.equal(missParsed.ok, false);
  assert.match(missParsed.error, /能力/);

  const extra = checksInput("H4", ["yes", "yes", "yes", "yes", "yes"]);
  extra.checks.push({ id: "mystery", verdict: "yes", note: "x" });
  assert.equal(parseAssistVerdict(extra, { nodeId: "H4" }).ok, false);

  const dup = checksInput("H3", ["yes", "yes"]);
  dup.checks.push({ ...dup.checks[0] });
  assert.equal(parseAssistVerdict(dup, { nodeId: "H3" }).ok, false);

  const badVerdict = checksInput("H3", ["maybe", "yes"]);
  assert.equal(parseAssistVerdict(badVerdict, { nodeId: "H3" }).ok, false);

  const noNote = checksInput("H3", ["yes", ""]);
  noNote.checks[1].note = "  ";
  const noteParsed = parseAssistVerdict(noNote, { nodeId: "H3" });
  assert.equal(noteParsed.ok, false);
  assert.match(noteParsed.error, /来源/);
});

test("parseAssistVerdict：无 checks 清单的节点收到 checks 要报错", () => {
  const parsed = parseAssistVerdict(checksInput("H2", ["yes", "yes", "yes"]), { nodeId: "H1" });
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /checks/);
});

test("parseAssistVerdict：allowNa=false 时全 na 汇总被拒，yes+na 混合放行", () => {
  const allNa = parseAssistVerdict(checksInput("H4", ["na", "na", "na", "na", "na"]), {
    nodeId: "H4",
    allowNa: false,
  });
  assert.equal(allNa.ok, false);

  const mixed = parseAssistVerdict(checksInput("H4", ["yes", "na", "na", "na", "na"]), {
    nodeId: "H4",
    allowNa: false,
  });
  assert.equal(mixed.ok, true);
  assert.equal(mixed.value.decision, "yes");
});

test("parseAssistVerdict：不带 checks 的旧输出仍按 decision 解析（兼容）", () => {
  const parsed = parseAssistVerdict(
    { version: 3, decision: "yes", reason: "旧格式", selectionFault: null, askUser: null },
    { nodeId: "H4", allowNa: false },
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.decision, "yes");
  assert.equal(parsed.value.checks, undefined);
});

test("parseAssistVerdict：version 4 受支持，5 拒绝", () => {
  const v4 = parseAssistVerdict(checksInput("H2", ["yes", "yes", "yes"]), { nodeId: "H2" });
  assert.equal(v4.ok, true);
  assert.equal(v4.value.version, 4);

  const v5 = checksInput("H2", ["yes", "yes", "yes"]);
  v5.version = 5;
  assert.equal(parseAssistVerdict(v5, { nodeId: "H2" }).ok, false);
});

test("四个节点 schema 版本升到 checks 版；提示词改为逐条输出", () => {
  assert.equal(ASSIST_EXECUTION_SCHEMA_VERSION, ASSIST_CHECKS_SCHEMA_VERSION);
  assert.equal(ASSIST_ASSEMBLY_SCHEMA_VERSION, ASSIST_CHECKS_SCHEMA_VERSION);
  assert.equal(ASSIST_SELECTION_SCHEMA_VERSION, ASSIST_CHECKS_SCHEMA_VERSION);
  assert.equal(ASSIST_DECISION_SCHEMA_VERSION, ASSIST_CHECKS_SCHEMA_VERSION);

  const systems = [
    ["H4", DEFAULT_EXECUTION_SYSTEM, ["selection", "contract", "execution", "usability", "capability"]],
    ["H2", DEFAULT_ASSEMBLY_SYSTEM, ["completeness", "accuracy", "structure"]],
    ["H3", DEFAULT_SELECTION_SYSTEM, ["intent", "source"]],
    ["D2", DEFAULT_DECISION_SYSTEM, ["decision", "toolChoice"]],
  ];
  for (const [nodeId, system, ids] of systems) {
    assert.match(system, /"checks"/, `${nodeId} 输出格式应含 checks`);
    assert.match(system, new RegExp(`"version": ${ASSIST_CHECKS_SCHEMA_VERSION}`), `${nodeId} 应声明新版本号`);
    assert.doesNotMatch(system, /"decision":/, `${nodeId} JSON 形状不应再含 decision`);
    for (const id of ids) {
      assert.match(system, new RegExp(`"id": "${id}"`), `${nodeId} 应列出检查项 ${id}`);
    }
  }
});

test("工具侧能力条：返回正常但预期没满足时，先问返回里有没有对应字段", () => {
  assert.match(DEFAULT_EXECUTION_SYSTEM, /对应字段/);
  assert.match(DEFAULT_EXECUTION_SYSTEM, /返回正常或为空/);
});

test("四个节点 parse 包装：checks 输出汇总进 decision，apply 仍可用", () => {
  const execution = parseExecutionResult(checksInput("H4", ["yes", "yes", "no", "yes", "yes"]));
  assert.equal(execution.ok, true);
  assert.equal(execution.value.decision, "no");
  const form = applyExecutionAssistToForm(execution.value);
  assert.equal(form.applied, true);
  assert.equal(form.draft, "no");

  const assembly = parseAssemblyResult(checksInput("H2", ["no", "yes", "yes"]));
  assert.equal(assembly.ok, true);
  assert.equal(assembly.value.decision, "no");

  const selection = parseSelectionResult(checksInput("H3", ["yes", "no"]));
  assert.equal(selection.ok, true);
  assert.equal(selection.value.decision, "no");

  const decision = parseDecisionResult(checksInput("D2", ["yes", "unknown"]));
  assert.equal(decision.ok, true);
  assert.equal(decision.value.decision, "unknown");
});

test("旧版本地提示词（无 checks 格式）回退默认，不再沿用", () => {
  const storage = {
    store: {},
    getItem(key) {
      return this.store[key] ?? null;
    },
    setItem(key, value) {
      this.store[key] = value;
    },
    removeItem(key) {
      delete this.store[key];
    },
  };
  storage.setItem(
    ASSIST_EXECUTION_PROMPT_KEY,
    JSON.stringify({
      version: 3,
      system: "旧提示词",
      userTemplate: "旧模板",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  const config = readExecutionPromptConfig(storage);
  assert.equal(config.source, "default");
  assert.equal(config.system, DEFAULT_EXECUTION_SYSTEM);

  // 共享函数：单判定节点（schema 3）存 v3 仍沿用
  const shared = readVersionedPromptConfig(
    storage,
    "single-node-key",
    { system: "默认", userTemplate: "默认模板", schemaVersion: 3 },
  );
  assert.equal(shared.source, "default"); // 未存过 → 默认
  storage.setItem(
    "single-node-key",
    JSON.stringify({ version: 3, system: "自编", userTemplate: "自编模板" }),
  );
  const kept = readVersionedPromptConfig(
    storage,
    "single-node-key",
    { system: "默认", userTemplate: "默认模板", schemaVersion: 3 },
  );
  assert.equal(kept.source, "local");
  assert.equal(kept.system, "自编");
});
