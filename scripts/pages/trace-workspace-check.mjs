import {
  chromium,
  expect,
} from "../../apps/web/node_modules/@playwright/test/index.mjs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { deriveSemanticTree } from "../../services/api/derive-semantic-tree.mjs";
import {
  nestedSubagentA,
  agentWithWorkflow,
  pureWorkflow,
  skillRetryParallel,
  asObservations,
} from "../data/semantic-fixtures.mjs";
import { projectTrace } from '@agent-optimize/shared/trace-workspace.mjs';
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const root = process.env.WEB_ORIGIN || "http://127.0.0.1:4173",
  storeKey = "agent-tuning-real-export-v1";
const out = new URL("../../apps/web/test-results/trace-workspace/", import.meta.url);
await fs.mkdir(out, { recursive: true });
const loader = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(
    /^\/([A-Z]:)/i,
    "$1",
  ),
  cacheDir: new URL(
    "../../apps/web/test-results/trace-workspace/vite-cache/",
    import.meta.url,
  ).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
const { newInvestigation } = await loader.ssrLoadModule("/src/domain/data.ts");
await loader.close();
const browser = await chromium.launch({ channel: "msedge", headless: true });
const results = [];
function fixture(make) {
  const observations = asObservations(make()),
    tree = deriveSemanticTree(observations);
  return {
    id: tree.traceId,
    name: tree.name,
    sessionId: "",
    input: "结构测试夹具（仅测试页）",
    output: "测试输出",
    startTime: tree.startTime,
    duration: 1,
    observations,
    loops: [],
    semanticTree: tree,
    rawInput: {},
    rawOutput: {},
    mapping: {
      requestIds: tree.boundaryIn.recordIds,
      deliveryIds: tree.boundaryOut.recordIds,
      containerIds: [],
      unclassifiedIds: [],
      warnings: [],
    },
    source: {
      version: "test",
      fingerprint: "test-" + tree.traceId,
      origins: [],
    },
    sources: ["隔离结构夹具"],
    related: [],
    caseReferences: [],
  };
}
async function open(
  trace,
  viewport = { width: 1440, height: 900 },
  mock = false,
) {
  const context = await browser.newContext({
      viewport,
      reducedMotion: "reduce",
    }),
    page = await context.newPage();
  const errors = [],
    diagnostics = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("requestfailed", (request) =>
    diagnostics.push({ url: request.url(), failure: request.failure() }),
  );
  page.on("console", (message) => {
    if (message.type() === "error") diagnostics.push(message.text());
  });
  if (mock)
    await page.route("**/api/local-data/traces/**", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(trace),
      }),
    );
  const inv = newInvestigation(trace.id, [], "", "");
  inv.id = "inv-test-" + trace.id;
  inv.sourceVersion = trace.source.version;
  inv.sourceFingerprint = trace.source.fingerprint;
  await context.addInitScript(
    ({ inv }) => {
      window.__AGENT_TUNING_SEED_INVESTIGATIONS__ = [inv];
      localStorage.setItem("agent-tuning-data-source", "export");
    },
    { inv },
  );
  await page.goto(root + "/#/work/" + inv.id);
  try {
    await expect(page.locator(".tw")).toBeVisible({ timeout: 30000 });
  } catch (error) {
    console.error(
      JSON.stringify({
        errors,
        diagnostics,
        body: (await page.locator("body").innerText()).slice(0, 700),
      }),
    );
    await page.screenshot({
      path: new URL("load-failure.png", out).pathname.slice(1),
    });
    throw error;
  }
  await expect(page.locator(".tw-phase>header>h3")).toHaveText([
    "输入",
    "执行",
    "输出",
  ]);
  return { page, context, errors, inv };
}
async function close(test, name) {
  assert.deepEqual(test.errors, []);
  assert.equal(
    await test.page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    ),
    false,
  );
  await test.page.screenshot({
    path: new URL(name + ".png", out).pathname.slice(1),
    fullPage: true,
  });
  await test.context.close();
  results.push({ name, passed: true });
}
async function deviation(
  page,
  expected = "应产生约定结果",
  note = "实际结果与约定不一致（测试输入）",
) {
  await page
    .getByRole("button", { name: "从此处开始核对", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "预期结果", exact: true })
    .fill(expected);
  await page.getByRole("radio", { name: "存在偏差", exact: true }).check();
  await page.getByRole("textbox", { name: "实际偏差", exact: true }).fill(note);
}
try {
  if (!process.argv.includes("--semantic")) {
    const fresh = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
      }),
      entry = await fresh.newPage();
    await entry.goto(root + "/#/cases?trace=cd5c0f884399faff1f8d73bad9b6b95f");
    // 数据源能力随服务端配置变化：配置了内网凭据时实时可用，未配置时禁用。
    const sources = await (
      await fetch(root + "/api/local-data/sources")
    ).json();
    const liveAvailable = sources.available.includes("live");
    const preferred = liveAvailable ? "live" : "export";
    await entry
      .getByRole("radio", {
        name: preferred === "live" ? "实时数据" : "本地导出",
        exact: true,
      })
      .click();
    await expect(
      entry.getByRole("radio", {
        name: preferred === "live" ? "实时数据" : "本地导出",
        exact: true,
      }),
    ).toHaveAttribute("aria-checked", "true");
    if (!liveAvailable)
      await expect(
        entry.getByRole("radio", { name: "实时数据", exact: true }),
      ).toBeDisabled();
    await entry
      .getByRole("button", { name: "拆解这条 Trace", exact: true })
      .click();
    await expect(entry.locator(".tw")).toBeVisible();
    const created = await entry.evaluate(
      () => window.__AGENT_TUNING_INVESTIGATIONS__?.[0],
    );
    assert.ok(created?.sourceFingerprint);
    await fresh.close();
    results.push({ name: "cases-entry-and-export-capability", passed: true });
    for (const [id, count] of [
      ["cd5c0f884399faff1f8d73bad9b6b95f", 4],
      ["d12ce3de0f69fd32a672e9ed5495f01e", 23],
    ]) {
      const response = await fetch(
        root + "/api/local-data/traces/" + id + "?source=export",
      );
      assert.ok(response.ok);
      const trace = await response.json();
      const t = await open(trace);
      const { page } = t;
      await expect(page.locator(".tw-step")).toHaveCount(count);
      if (count === 4) {
        await expect(page.locator(".tw-input-counts")).toContainText(
          "工具定义 31 项",
        );
        await page
          .getByRole("button", { name: "完整上下文 ↗", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toContainText(
          "原始输入 JSON · 输入数组 33 项",
        );
        await page.keyboard.press("Escape");
        // The tool list must scroll inside the height-capped dialog instead of
        // stretching both columns past the clip and blocking the wheel.
        await page
          .getByRole("button", { name: "查看更多", exact: true })
          .first()
          .click();
        const toolList = page.locator(".tw-tool-browser-list");
        await expect(toolList).toBeVisible();
        const toolGeometry = await toolList.evaluate((el) => ({
          clientHeight: el.clientHeight,
          scrollHeight: el.scrollHeight,
        }));
        assert.ok(
          toolGeometry.scrollHeight > toolGeometry.clientHeight,
          "Tool list fixture must overflow the dialog",
        );
        const toolBox = await toolList.boundingBox();
        await page.mouse.move(
          toolBox.x + toolBox.width / 2,
          toolBox.y + Math.min(60, toolBox.height / 2),
        );
        await page.mouse.wheel(0, 600);
        await expect
          .poll(() => toolList.evaluate((el) => el.scrollTop))
          .toBeGreaterThan(0);
        await page.keyboard.press("Escape");
        await page.locator(".tw-step").nth(1).click();
        await deviation(page);
        await page.locator(".tw-step").nth(2).click();
        await expect(page.locator(".tw-reading-note")).toContainText("步骤 2");
        await page.locator(".tw-reading-note button").click();
        await expect(
          page.getByRole("textbox", { name: "预期结果", exact: true }),
        ).toHaveValue("应产生约定结果");
        const model = projectTrace(trace).mainSteps[1].models[0];
        await page
          .getByRole("combobox", { name: "关联模型调用" })
          .selectOption(model.id);
        await page
          .getByRole("button", { name: "确认候选位置", exact: true })
          .click();
        await expect(page.locator(".pt-decision")).toBeVisible();
        const stored = await page.evaluate(
          () => window.__AGENT_TUNING_INVESTIGATIONS__?.[0],
        );
        assert.equal(stored.modelObservationId, model.id);
        assert.equal(stored.location.entry, "D1");
        await page
          .getByRole("button", { name: "回看定位步骤", exact: true })
          .click();
        await expect(page.locator(".tw")).toBeVisible();
        await expect(
          page.getByRole("textbox", { name: "实际偏差", exact: true }),
        ).toHaveValue("实际结果与约定不一致（测试输入）");
        // 关键词搜索常驻运行结构面板顶部，无需先切换定位入口。
        await page
          .getByRole("textbox", { name: "关键词", exact: true })
          .fill("open_app");
        await page.getByRole("button", { name: "查找", exact: true }).click();
        await expect(page.locator(".tw-hits")).toContainText("步骤 3");
      } else {
        assert.ok(
          await page
            .locator(".tw-list-scroll")
            .evaluate((node) => node.scrollHeight > node.clientHeight),
        );
        await page.locator(".tw-step").last().click();
        await expect(page.locator(".tw-detail h2")).toHaveText("步骤 23");
      }
      await close(t, "real-" + count);
      const mobile = await open(trace, { width: 390, height: 844 });
      await mobile.page.locator(".tw-step").last().click();
      await expect(mobile.page.locator(".tw-detail h2")).toHaveText(
        "步骤 " + count,
      );
      await close(mobile, "mobile-" + count);
    }
  }
  for (const [name, make] of [
    ["nested", nestedSubagentA],
    ["agent-workflow", agentWithWorkflow],
    ["workflow", pureWorkflow],
    ["skill-parallel", skillRetryParallel],
  ]) {
    const trace = fixture(make),
      t = await open(trace, undefined, true),
      { page } = t;
    if (name === "nested") {
      await page
        .getByRole("button", { name: "从此处开始核对", exact: true })
        .click();
      await page
        .getByRole("textbox", { name: "预期结果", exact: true })
        .fill("父步骤草稿");
      await page.locator(".tw-list .tw-scope-link").first().click();
      await expect(page.locator(".tw-list>header h2")).toContainText(
        "planning-subagent",
      );
      await expect(page.locator(".tw-step")).toHaveCount(2);
      await expect(page.locator(".tw-reading-note")).toContainText(
        "host-agent / 步骤 1",
      );
      await page.locator(".tw-list>header button").click();
      await expect(
        page.getByRole("textbox", { name: "预期结果", exact: true }),
      ).toHaveValue("父步骤草稿");
      await page.locator(".tw-list .tw-scope-link").first().click();
      await deviation(page, "子步骤预期", "子步骤实际偏差");
      await page
        .getByRole("button", { name: "确认候选位置", exact: true })
        .click();
      await expect(page.locator(".pt-decision")).toBeVisible();
      const stored = await page.evaluate(
        () => window.__AGENT_TUNING_INVESTIGATIONS__?.[0],
      );
      assert.equal(stored.modelObservationId, "k1-g");
    }
    if (name === "agent-workflow") {
      await page.locator(".tw-list .tw-scope-link").first().click();
      await expect(page.locator(".tw-list>header h2")).toContainText(
        "Workflow",
      );
      await expect(page.locator(".tw-phase>header>h3")).toHaveText([
        "输入",
        "执行",
        "输出",
      ]);
      await page.locator(".tw-list>header button").click();
    }
    if (name === "workflow") {
      await expect(page.locator(".tw-step")).toHaveCount(3);
      await deviation(page);
      await expect(
        page.getByRole("combobox", { name: "关联模型调用" }),
      ).toHaveCount(0);
      await page
        .getByRole("button", { name: "确认候选位置", exact: true })
        .click();
      await expect(page.locator(".pt-decision")).toBeVisible();
      const stored = await page.evaluate(
        () => window.__AGENT_TUNING_INVESTIGATIONS__?.[0],
      );
      assert.equal(stored.location.entry, "H4");
      assert.deepEqual(stored.verdicts, {
        complete: "",
        precise: "",
        consistent: "",
      });
      await expect(page.locator(".pt-decision")).toContainText(
        "工具执行过程和返回结果符合约定吗",
      );
    }
    if (name === "skill-parallel") {
      await expect(page.locator(".tw-list .tw-skill")).toContainText(
        "intelligent-perception",
      );
      await page.locator(".tw-step").nth(1).click();
      await expect(page.locator(".tw-execution")).toHaveCount(2);
      await expect(page.locator(".tw-unmatched")).toHaveCount(0);
    }
    await close(t, "semantic-" + name);
  }
  await fs.writeFile(
    new URL("checks.json", out),
    JSON.stringify(results, null, 2),
  );
  console.log(JSON.stringify(results));
} finally {
  await browser.close();
}
