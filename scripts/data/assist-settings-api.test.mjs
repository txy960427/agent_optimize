import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { startHttpServer } from "../../services/api/http.mjs";
import { createAssistSettingsStore } from "../../services/api/assist-settings-store.mjs";
const config = {
  dataSource: "export",
  langfuse: { projects: [] },
  assist: {
    mode: "mock",
    configured: true,
    model: "api-original",
    apiKey: "SECRET_API_KEY",
  },
};
const store = {
  session: async () => ({
    traces: [{ id: "t1", input: "request", output: "answer" }],
  }),
};
test("配置API：保存、手动重载、状态、真实预览；不调用外部模型，不暴露密钥", async () => {
  const filePath = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "assist-api-")),
    "settings.json",
  );
  const settingsStore = createAssistSettingsStore({ config, filePath });
  const started = await startHttpServer({
    port: 0,
    gatewayToken: "",
    rateLimit: 100,
    log: () => {},
    pluginOptions: { config, store, settingsStore },
  });
  const call = async (route, method = "GET", body) => {
    const res = await fetch(
      `http://127.0.0.1:${started.port}/api/assist/${route}`,
      {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    );
    return { status: res.status, json: await res.json() };
  };
  try {
    const initial = await call("config");
    assert.equal(initial.status, 200);
    assert.equal(initial.json.capabilities.length, 11);
    assert.ok(!JSON.stringify(initial).includes("SECRET_API_KEY"));
    const draft = initial.json.draft;
    draft.global.model = "api-changed";
    draft.nodes.D1.intro += " API_SENTINEL";
    draft.common.citationRules += " CITATION_SENTINEL";
    assert.equal(
      (await call("config", "PUT", { settings: draft })).status,
      200,
    );
    assert.equal((await call("status")).json.model, "api-original");
    assert.equal((await call("config/reload", "POST", {})).status, 200);
    assert.equal((await call("status")).json.model, "api-changed");
    const template = await call("config/preview", "POST", {
      nodeId: "D1",
      settings: draft,
      previewMode: "template",
    });
    assert.equal(template.status, 200);
    assert.match(template.json.prompt.user, /\{\{taskFeedbackJson\}\}/);
    assert.equal(
      template.json.prompt.system,
      template.json.prompt.composition.system.map((b) => b.text).join("\n\n"),
    );
    const preview = await call("config/preview", "POST", {
      nodeId: "D1",
      context: {
        issueBrief: "需要保存配置",
        traceId: "t1",
        materials: {
          taskFeedback: { task: { text: "RAW_TASK" } },
          rules: [],
          tools: [],
          historyRelated: [],
        },
      },
      settings: draft,
    });
    assert.equal(preview.status, 200);
    assert.match(preview.json.prompt.system, /API_SENTINEL/);
    assert.match(preview.json.prompt.user, /RAW_TASK/);
    assert.equal(
      preview.json.prompt.system,
      preview.json.prompt.composition.system.map((b) => b.text).join("\n\n"),
    );
    assert.equal(
      preview.json.prompt.user,
      preview.json.prompt.composition.user.map((b) => b.text).join("\n\n"),
    );
    assert.equal(
      preview.json.prompt.system.split("CITATION_SENTINEL").length - 1,
      1,
    );
    assert.ok(
      preview.json.prompt.variables.taskFeedbackJson.includes("RAW_TASK"),
    );
    const before = (await call("status")).json.configRevision;
    draft.nodes.D1.userTemplate += " {{bad_variable}}";
    assert.equal(
      (await call("config", "PUT", { settings: draft })).status,
      400,
    );
    assert.equal((await call("status")).json.configRevision, before);
    assert.equal(
      (
        await call("judge-gate", "POST", {
          issueBrief: "x",
          traceId: "t1",
          configRevision: "stale",
          materials: {},
        })
      ).status,
      409,
    );
  } finally {
    await new Promise((resolve) => started.server.close(resolve));
  }
});

test("并发重载：已发出的旧配置请求不能写回新配置下的结果", async () => {
  let receive;
  const received = new Promise((resolve) => {
    receive = resolve;
  });
  let release;
  const model = http.createServer((req, res) => {
    req.resume();
    release = () => {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  version: 3,
                  decision: "yes",
                  reason: "旧配置结果",
                }),
              },
            },
          ],
        }),
      );
    };
    receive();
  });
  await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
  const live = {
    ...config,
    assist: {
      ...config.assist,
      mode: "live",
      baseUrl: `http://127.0.0.1:${model.address().port}/v1`,
      referenceMode: "off",
    },
  };
  const filePath = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "assist-race-")),
    "config.json",
  );
  const settingsStore = createAssistSettingsStore({ config: live, filePath });
  const started = await startHttpServer({
    port: 0,
    gatewayToken: "",
    rateLimit: 100,
    log: () => {},
    pluginOptions: { config: live, store, settingsStore },
  });
  try {
    const pending = fetch(
      `http://127.0.0.1:${started.port}/api/assist/judge-gate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          issueBrief: "并发检查",
          traceId: "t1",
          materials: {},
          configRevision: settingsStore.getSnapshot().revision,
        }),
      },
    );
    await received;
    const draft = settingsStore.readPublic().draft;
    draft.global.model = "reloaded-model";
    settingsStore.save(draft);
    settingsStore.reload();
    release();
    const response = await pending;
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, "config_changed");
  } finally {
    await new Promise((resolve) => started.server.close(resolve));
    await new Promise((resolve) => model.close(resolve));
  }
});
