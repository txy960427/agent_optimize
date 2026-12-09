import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  ASSIST_CAPABILITIES,
  ASSIST_COMMON_MODULES,
  defaultAssistSettings,
  validateAssistSettings,
  compileAssistSettingsPrompt,
} from "../../packages/shared/assist-settings.mjs";

test("全局公共提示词只包含所有辅助能力一致复用的四个System模块", () => {
  const s = defaultAssistSettings();
  assert.equal(s.version, 3);
  assert.deepEqual(
    ASSIST_COMMON_MODULES.map((m) => m.key),
    ["role", "evidenceRules", "insufficientRules", "citationRules"],
  );
  assert.ok(
    ASSIST_COMMON_MODULES.every(
      (m) => m.scope === "all" && m.message === "System",
    ),
  );
  assert.ok(!Object.hasOwn(s.common, "contextTemplate"));
  for (const c of ASSIST_CAPABILITIES) {
    const p = compileAssistSettingsPrompt(s, c.id);
    assert.ok(p.composition.user.every((b) => b.source === "node"));
    assert.equal(p.userTemplate, s.nodes[c.id].userTemplate.trim());
  }
});
test("旧V2配置迁移后各节点User逐字不变，公共定制和节点定制都不丢失", () => {
  const { settings, userByNode } = JSON.parse(
    fs.readFileSync(
      new URL("./fixtures/assist-settings-v2.json", import.meta.url),
      "utf8",
    ),
  );
  const migrated = validateAssistSettings(settings);
  assert.equal(migrated.version, 3);
  for (const c of ASSIST_CAPABILITIES)
    assert.equal(
      compileAssistSettingsPrompt(migrated, c.id).userTemplate,
      userByNode[c.id],
      c.id,
    );
  assert.ok(!Object.hasOwn(migrated.common, "priorTemplate"));
  assert.match(migrated.nodes.H1.userTemplate, /CUSTOM_PRIOR/);
  assert.match(migrated.nodes.H1.userTemplate, /CUSTOM_BACKGROUND/);
  assert.match(migrated.nodes.H1.userTemplate, /CUSTOM_NODE/);
});
test("节点User差异只影响本节点；公共System修改覆盖所有节点", () => {
  const s = defaultAssistSettings();
  const before = Object.fromEntries(
    ASSIST_CAPABILITIES.map((c) => [
      c.id,
      compileAssistSettingsPrompt(s, c.id).userTemplate,
    ]),
  );
  s.nodes.H1.userTemplate += "\nONLY_H1";
  s.common.evidenceRules += " GLOBAL_RULE";
  for (const c of ASSIST_CAPABILITIES) {
    const p = compileAssistSettingsPrompt(s, c.id);
    assert.match(p.system, /GLOBAL_RULE/);
    if (c.id === "H1") assert.match(p.userTemplate, /ONLY_H1/);
    else assert.equal(p.userTemplate, before[c.id]);
  }
});
