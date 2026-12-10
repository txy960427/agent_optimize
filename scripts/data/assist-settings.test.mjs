import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ASSIST_CAPABILITIES,
  defaultAssistSettings,
  validateAssistSettings,
  compileAssistSettingsPrompt,
  assistValueFingerprint,
  assistVariableDescription,
} from "@agent-optimize/shared/assist-settings.mjs";
import { fillAssistTemplate } from "@agent-optimize/shared/assist-template.mjs";
import { createAssistSettingsStore } from "../../services/api/assist-settings-store.mjs";
import {
  parseAssistVerdict,
  buildContextVars,
} from "@agent-optimize/shared/assist-verdict.mjs";

test("配置合同：11项能力按内容块拆分，判断标准确实进入最终System", () => {
  const settings = defaultAssistSettings({ mode: "mock", model: "model-a" });
  assert.equal(ASSIST_CAPABILITIES.length, 11);
  for (const { id } of ASSIST_CAPABILITIES) {
    assert.ok(settings.nodes[id].intro);
    assert.ok(settings.nodes[id].sections.length);
    assert.ok(compileAssistSettingsPrompt(settings, id).system);
  }
  settings.nodes.D1.sections.find((x) => x.title === "怎么判断").text =
    "CRITERIA_SENTINEL";
  const p = compileAssistSettingsPrompt(settings, "D1");
  assert.equal(p.system.split("CRITERIA_SENTINEL").length - 1, 1);
  settings.common.evidenceRules = "COMMON_SENTINEL";
  assert.ok(
    compileAssistSettingsPrompt(settings, "H1").system.includes(
      "COMMON_SENTINEL",
    ),
  );
  assert.equal(validateAssistSettings(settings).version, 3);
});
test("模板：System与User同样替换；未知占位符、缺失值与非法语法必须报错", () => {
  assert.equal(fillAssistTemplate("x {{name}}", { name: "Alice" }), "x Alice");
  assert.throws(() => fillAssistTemplate("{{missing}}", {}), /missing/);
  assert.throws(() => fillAssistTemplate("{{name}}", { name: null }), /name/);
  const settings = defaultAssistSettings();
  settings.nodes.H1.intro += " {{issueBrief}}";
  assert.ok(
    compileAssistSettingsPrompt(settings, "H1").system.includes(
      "{{issueBrief}}",
    ),
  );
  settings.nodes.H1.userTemplate += " {{not_real}}";
  assert.throws(() => validateAssistSettings(settings), /H1.*not_real/);
});
test("模板：普通嵌套 JSON 示例的右花括号不能被误判成占位符", () => {
  assert.equal(
    fillAssistTemplate('示例：{"a":{"b":1}}', {}),
    '示例：{"a":{"b":1}}',
  );
});
test("协议只读：不能通过配置删掉或修改输出协议与节点集合", () => {
  const settings = defaultAssistSettings();
  settings.nodes.D1.sections.push({
    id: "protocol",
    title: "输出格式",
    text: "任意格式",
  });
  assert.throws(() => validateAssistSettings(settings), /D1/);
});
test("变量别名：新名称含义清楚，旧名称仍可读，前序结论不伪造", () => {
  const vars = buildContextVars({
    stepIndex: 1,
    stepCount: 2,
    cascadePriorJson: [],
  });
  assert.equal(vars.tracePositionText, vars.traceStepsJson);
  assert.equal(vars.sessionNeighborsText, vars.sessionNeighborsJson);
  assert.equal(vars.cascadePriorJson, "[]");
});
test("保存与加载：草稿不影响调用，失败保持旧配置，重启恢复已激活版本，密钥不回显", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "assist-settings-"));
  const filePath = path.join(dir, "config.json");
  const config = {
    assist: {
      mode: "mock",
      configured: true,
      model: "model-a",
      apiKey: "PRIVATE_SENTINEL",
    },
  };
  const store = createAssistSettingsStore({ config, filePath });
  const original = store.getSnapshot().revision;
  const draft = store.readPublic().draft;
  draft.global.model = "model-b";
  store.save(draft);
  assert.equal(store.getSnapshot().config.assist.model, "model-a");
  assert.equal(
    createAssistSettingsStore({ config, filePath }).getSnapshot().config.assist
      .model,
    "model-a",
  );
  store.reload();
  assert.equal(store.getSnapshot().config.assist.model, "model-b");
  assert.notEqual(store.getSnapshot().revision, original);
  assert.equal(
    createAssistSettingsStore({ config, filePath }).getSnapshot().config.assist
      .model,
    "model-b",
  );
  assert.ok(!JSON.stringify(store.readPublic()).includes("PRIVATE_SENTINEL"));
  fs.writeFileSync(filePath, '{"broken":true}');
  assert.throws(() => store.reload());
  assert.equal(store.getSnapshot().config.assist.model, "model-b");
});
test("pending：仅改密钥也会提示未加载；保存不改 mode，reload 才把 off 升为 live", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "assist-settings-pending-"));
  const filePath = path.join(dir, "config.json");
  const store = createAssistSettingsStore({
    config: {
      assist: {
        mode: "off",
        baseUrl: "https://example.test/v1",
        model: "model-a",
        apiKey: "KEY_A",
      },
    },
    filePath,
  });
  assert.equal(store.readPublic().pending, false);
  const draft = store.readPublic().draft;
  draft.global.apiKey = "KEY_B";
  store.save(draft);
  assert.equal(store.readPublic().pending, true);
  assert.equal(store.getSnapshot().config.assist.apiKey, "KEY_A");
  assert.equal(store.getSnapshot().config.assist.mode, "off");

  const again = store.readPublic().draft;
  again.global.mode = "off";
  again.global.baseUrl = "https://example.test/v1";
  again.global.model = "model-a";
  again.global.apiKey = "KEY_B";
  store.save(again);
  assert.equal(store.getSnapshot().config.assist.mode, "off");
  store.reload();
  assert.equal(store.getSnapshot().config.assist.mode, "live");
  assert.equal(store.getSnapshot().config.assist.apiKey, "KEY_B");
  assert.equal(store.readPublic().pending, false);
});
test("解析：未知版本和对象reason不能成为已采纳结论", () => {
  assert.equal(
    parseAssistVerdict({ version: 999, decision: "yes", reason: "ok" }).ok,
    false,
  );
  assert.equal(
    parseAssistVerdict({ version: 3, decision: "yes", reason: { text: "ok" } })
      .ok,
    false,
  );
  assert.equal(
    parseAssistVerdict({ version: 2, decision: "yes", reason: "legacy" }).ok,
    true,
  );
});
test("指纹：键排列不影响指纹，材料与规则改动会影响指纹", () => {
  assert.equal(
    assistValueFingerprint({ b: 1, a: 2 }),
    assistValueFingerprint({ a: 2, b: 1 }),
  );
  assert.notEqual(
    assistValueFingerprint({ a: 1 }),
    assistValueFingerprint({ a: 2 }),
  );
});

test("变量目录：每个公开变量都有具体来源说明，不能只用泛化占位文案", () => {
  for (const capability of ASSIST_CAPABILITIES)
    for (const name of capability.variables) {
      assert.doesNotMatch(
        assistVariableDescription(name),
        /^从本节点材料组装|^由本节点材料组装/,
        `${capability.id}.${name}`,
      );
    }
});

test("节点User变量按本节点材料合同校验", () => {
  const settings = defaultAssistSettings();
  settings.nodes.H1.userTemplate += " 问题：{{issueBrief}}";
  assert.doesNotThrow(() => validateAssistSettings(settings));
});
