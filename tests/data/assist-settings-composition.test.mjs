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
} from "@agent-optimize/shared/assist-settings.mjs";
import { createAssistSettingsStore } from "../../services/api/assist-settings-store.mjs";
import { judgeHistoryInput } from "../../services/api/assist-locate.mjs";

test("公共提示词按实际用途归组，模型配置不再混入引用和材料裁剪", () => {
  const s = defaultAssistSettings();
  assert.equal(s.version, 3);
  for (const key of [
    "role",
    "evidenceRules",
    "insufficientRules",
    "citationRules",
  ])
    assert.equal(typeof s.common[key], "string", key);
  assert.ok(!Object.hasOwn(s.global, "referenceMode"));
  assert.ok(!Object.hasOwn(s.global, "stepSummaryLimit"));
  assert.ok(!Object.hasOwn(s.common, "traceSummaryLimit"));
  assert.ok(!Object.hasOwn(s.common, "stepSummaryLimit"));
});
test("System/User组装可追溯到公共、节点和只读协议；定位节点保留自己的输入结构", () => {
  const s = defaultAssistSettings();
  for (const c of ASSIST_CAPABILITIES) {
    const p = compileAssistSettingsPrompt(s, c.id);
    assert.equal(
      p.system,
      p.composition.system.map((b) => b.text).join("\n\n"),
    );
    assert.equal(
      p.userTemplate,
      p.composition.user.map((b) => b.text).join("\n\n"),
    );
    assert.ok(
      p.composition.system.some(
        (b) => b.id === "common-role" && b.source === "common",
      ),
    );
    assert.ok(
      p.composition.system.some((b) => b.source === "protocol" && !b.editable),
    );
    if (!c.id.startsWith("locate-")) {
      assert.ok(p.composition.user.every((b) => b.source === "node"));
      assert.match(s.nodes[c.id].userTemplate, /前序核对/);
    }
  }
});
test("节点User独立维护背景与材料，不依赖公共模板替换", async () => {
  const s = defaultAssistSettings({ mode: "mock", model: "mock" });
  s.nodes.H1.userTemplate += "\nBACKGROUND_MODULE_SENTINEL";
  let captured;
  const result = await judgeHistoryInput({
    config: {
      assist: { configured: true, mode: "mock", model: "mock", settings: s },
    },
    issueBrief: "x",
    traceId: "t1",
    materials: { history: [] },
    chat: async (_c, p) => {
      captured = p;
      return { mock: true };
    },
  });
  assert.equal(result.ok, true);
  assert.match(captured.user, /BACKGROUND_MODULE_SENTINEL/);
  assert.equal(captured.user.split("BACKGROUND_MODULE_SENTINEL").length - 1, 1);
});
test("V1配置升级保留模型、公共自定义文本和节点材料", () => {
  const legacy = JSON.parse(
    fs.readFileSync(
      new URL("./fixtures/assist-settings-v1.json", import.meta.url),
      "utf8",
    ),
  );
  const s = validateAssistSettings(legacy);
  assert.equal(s.version, 3);
  assert.equal(s.global.model, "legacy-model");
  assert.equal(s.common.evidenceRules, "LEGACY_EVIDENCE");
  assert.match(
    compileAssistSettingsPrompt(s, "H1").userTemplate,
    /NODE_MATERIAL_SENTINEL/,
  );
  assert.match(compileAssistSettingsPrompt(s, "D2").system, /LEGACY_STANDARD/);
  assert.equal(legacy.version, 1);
});
test("服务器默认值可见；空覆盖回退默认连接，公开接口不包含密钥", () => {
  const config = {
    assist: {
      mode: "live",
      configured: true,
      baseUrl: "https://configured.local/v1",
      model: "server-model",
      apiKey: "SECRET_DEFAULT",
    },
  };
  const store = createAssistSettingsStore({
    config,
    filePath: path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "model-default-")),
      "config.json",
    ),
  });
  const draft = store.readPublic().draft;
  draft.global.baseUrl = "";
  store.save(draft);
  store.reload();
  const publicState = store.readPublic();
  assert.equal(publicState.modelDefaults.baseUrl, config.assist.baseUrl);
  assert.equal(publicState.active.global.baseUrl, config.assist.baseUrl);
  assert.equal(
    store.getSnapshot().config.assist.baseUrl,
    config.assist.baseUrl,
  );
  assert.ok(!JSON.stringify(publicState).includes("SECRET_DEFAULT"));
});
