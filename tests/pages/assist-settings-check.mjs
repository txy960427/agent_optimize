import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  chromium,
  expect,
} from "../../apps/web/node_modules/@playwright/test/index.mjs";
const origin = process.env.ASSIST_TEST_BASE_URL ?? "http://127.0.0.1:4194";
const directory = new URL(
  "../../tmp/assist-settings-v2-acceptance/",
  import.meta.url,
);
await fs.mkdir(directory, { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
const checks = [],
  errors = [];
const page = await browser.newPage({ viewport: { width: 1440, height: 1080 } });
page.on("pageerror", (e) => errors.push(e.message));
const config = await page.request
  .get(origin + "/api/assist/config")
  .then((r) => r.json());
assert.equal(
  config.active.global.mode,
  "mock",
  "浏览器验收必须使用隔离 Mock 服务",
);
const save = async () => {
  await page.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "草稿已保存" }),
  ).toBeVisible();
};
const reload = async () => {
  await page.getByRole("button", { name: "重新加载", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "配置已重新加载" }),
  ).toBeVisible();
};
const shot = async (name) => {
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: fileURLToPath(new URL(name, directory)) });
};
try {
  await page.goto(origin + "/#/assist-settings?node=D1");
  await expect(
    page.getByRole("textbox", { name: "怎么判断", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".ai-config-heading")).toHaveCount(0);
  assert.deepEqual(
    await page
      .getByRole("tablist", { name: "AI 配置分类" })
      .getByRole("tab")
      .allTextContents(),
    ["公共提示词配置", "判断节点提示词配置", "全局模型配置"],
  );
  await expect(
    page.locator(".pt-source-bar > .pt-ai-config-entry"),
  ).toHaveCount(1);
  await expect(
    page.getByRole("radiogroup", { name: "数据来源" }).getByRole("radio"),
  ).toHaveCount(2);
  checks.push("数据源同层入口、实操台 TAB 与无材料模板预览正常");
  await page.getByRole("tab", { name: "全局模型配置", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: /^模型服务地址/ }),
  ).toHaveValue(config.modelDefaults.baseUrl);
  await expect(page.getByRole("textbox", { name: /^模型名称/ })).toHaveValue(
    config.modelDefaults.model,
  );
  await expect(
    page.getByRole("combobox", { name: "运行模式", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("来源引用", { exact: true })).toHaveCount(0);
  const changedModel = "settings-v2-browser-" + Date.now();
  await page.getByRole("textbox", { name: /^模型名称/ }).fill(changedModel);
  await save();
  const before = await page.request
    .get(origin + "/api/assist/status")
    .then((r) => r.json());
  assert.notEqual(before.model, changedModel);
  await reload();
  const after = await page.request
    .get(origin + "/api/assist/status")
    .then((r) => r.json());
  assert.equal(after.model, changedModel);
  checks.push("连接参数读取服务端默认；保存不生效，重新加载后才切换配置");
  await page
    .getByRole("tab", { name: "判断节点提示词配置", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "怎么判断", exact: true })
    .fill("BROWSER_CRITERIA_SENTINEL：按实际输入核对。");
  await save();
  await reload();
  await page.evaluate(async () => {
    const client = await import("/src/api/assistSettings.ts");
    client.registerAssistPreviewContext("D1", {
      issueBrief: "应保存配置",
      traceId: "test-trace",
      sessionId: "test-session",
      stepIndex: 1,
      materials: {
        taskFeedback: { task: { text: "TASK_BROWSER_SENTINEL" } },
        rules: ["测试规则"],
        tools: [],
        historyRelated: [],
      },
    });
  });
  await page.getByRole("button", { name: "预览完整节点", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("tab", { name: "System", exact: true })
    .click();
  await expect(page.locator(".ai-final-code")).toContainText(
    "BROWSER_CRITERIA_SENTINEL",
  );
  await page.getByRole("tab", { name: "User", exact: true }).click();
  await expect(page.locator(".ai-final-code")).toContainText(
    "TASK_BROWSER_SENTINEL",
  );
  assert.equal(
    await page
      .locator(".ai-final-code")
      .textContent()
      .then((t) => t.includes("{{taskFeedbackJson}}")),
    false,
  );
  checks.push(
    "真实材料预览替换运行值，当前节点规则进入 System，预览不调用模型",
  );
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "节点职责", exact: true }).click();
  await page
    .getByRole("textbox", { name: "节点职责", exact: true })
    .fill("请检查 {{unknown_variable}}");
  await page.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("unknown_variable");
  checks.push("未知占位符阻止保存并指出错误");
  await page
    .getByRole("button", { name: "恢复此段默认值", exact: true })
    .click();
  // Restoring only this segment can return to the saved value, leaving no draft change.
  if (
    await page
      .getByRole("button", { name: "保存配置", exact: true })
      .isEnabled()
  ) {
    await save();
    await reload();
  }
  // Use the actual judgment component and its result cache against the isolated service.
  await page.evaluate(async () => {
    const resources = performance
      .getEntriesByType("resource")
      .map((e) => e.name);
    const reactUrl = resources.find((url) => /\/react\.js(?:\?|$)/.test(url));
    const clientUrl = resources.find((url) =>
      /\/react-dom_client\.js(?:\?|$)/.test(url),
    );
    if (!reactUrl || !clientUrl)
      throw new Error("未找到页面实际加载的 React 依赖");
    const rm = await import(reactUrl),
      React = rm.default ?? rm;
    const cm = await import(clientUrl),
      createRoot = cm.createRoot ?? cm.default.createRoot;
    const { AssistJudgePanel } = await import(
      "/src/pages/work/AssistJudgePanel.tsx"
    );
    const { assistJudgeSpecs } = await import(
      "/src/pages/work/assist-judge-specs.ts"
    );
    const host = document.createElement("div");
    host.id = "settings-panel-test";
    document.body.prepend(host);
    createRoot(host).render(
      React.createElement(AssistJudgePanel, {
        spec: assistJudgeSpecs.D1,
        enabled: true,
        issueBrief: "保存配置",
        traceId: "test-cache-trace",
        sessionId: "test-session",
        stepLabel: "测试步骤",
        stepKey: "test-cache-step",
        stepIndex: 1,
        deps: {
          inputBreakdown: {
            task: { text: "测试请求", empty: false },
            rules: [],
            tools: [],
            earlierTurns: [],
            priorSteps: [],
          },
          stepOutput: { text: "已保存", empty: false, decisions: [] },
          stepResults: [],
          historyBreakdown: {},
          historyActionBreakdown: {},
          skillSelectionBreakdown: {},
          decisionBreakdown: {},
          executionBreakdown: {},
          toolRuntimeBreakdown: {},
          environmentRecords: [],
          assemblyStructure: {},
        },
        onApplyGate: () => {},
      }),
    );
  });
  const panel = page.locator("#settings-panel-test");
  await panel
    .getByRole("button", { name: /AI.*辅助判断/ })
    .first()
    .click();
  await expect(panel.locator(".pt-gate-assist-verdict")).toBeVisible({
    timeout: 15000,
  });
  const cached = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("agent-tuning-assist-results-v1") ?? "{}"),
  );
  const entry = Object.values(cached).find(
    (x) => x.traceId === "test-cache-trace",
  );
  assert.ok(entry?.nodes.D1.prompt.configRevision);
  await page.evaluate(async () => {
    const c = await import("/src/api/assistSettings.ts");
    const d = await c.settingsRequest();
    d.draft.global.model += "-changed";
    await c.settingsRequest("", "PUT", { settings: d.draft });
    await c.settingsRequest("/reload", "POST", {});
    await c.ensureAssistRuntime(true);
  });
  await expect(panel.locator(".pt-gate-assist-verdict")).toBeVisible();
  await expect(
    panel.getByText("已有结果需重新核对", { exact: true }),
  ).toHaveCount(0);
  checks.push("实际辅助判断使用统一配置；配置变化后旧结果直接回填，无重核提示");
  await page.request.put(origin + "/api/assist/config", {
    data: { settings: config.draft },
  });
  await page.request.post(origin + "/api/assist/config/reload", { data: {} });
  await page.reload();
  await page
    .getByRole("tab", { name: "判断节点提示词配置", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "怎么判断", exact: true }),
  ).toBeVisible();
  await shot("nodes-desktop.png");
  await page.getByRole("tab", { name: "全局模型配置", exact: true }).click();
  await shot("model-desktop.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".app-sidebar")).toBeHidden();
  await shot("model-mobile.png");
  await page.getByRole("tab", { name: "公共提示词配置", exact: true }).click();
  await shot("common-mobile.png");
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    ),
    false,
    "手机宽度不得横向溢出",
  );
  assert.deepEqual(errors, []);
  checks.push("1440px／390px 布局通过，无横向溢出与浏览器运行错误");
  await fs.writeFile(
    new URL("report.json", directory),
    JSON.stringify({ origin, checks, errors }, null, 2),
  );
  console.log(JSON.stringify({ checks, errors }, null, 2));
} catch (e) {
  await fs.writeFile(new URL("failure.txt", directory), e.stack ?? String(e));
  await shot("failure.png").catch(() => {});
  throw e;
} finally {
  await page.request
    .put(origin + "/api/assist/config", { data: { settings: config.draft } })
    .catch(() => {});
  await page.request
    .post(origin + "/api/assist/config/reload", { data: {} })
    .catch(() => {});
  await browser.close();
}
