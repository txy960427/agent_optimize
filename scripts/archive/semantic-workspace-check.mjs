// B2 端到端：嵌套子agent / 内嵌workflow / skill+重试+并行 夹具经真实HTTP链路进入工作台，
// 验证步骤隔离、子运行下钻、流程模式与语义标注。运行前需 npm run build && npm run preview。
import { chromium, expect } from "../../apps/web/node_modules/@playwright/test/index.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  nestedSubagentA, agentWithWorkflow, skillRetryParallel, pureWorkflow, asObservations,
} from "../data/semantic-fixtures.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const fixtureDir = path.join(repoRoot, "data", "fixtures", "semantic");
const out = "test-results/semantic-integration";
await fs.mkdir(out, { recursive: true });
await fs.mkdir(fixtureDir, { recursive: true });

// 写夹具导出文件（真实数据目录的 fixtures 子目录不被 store 扫描，需要临时并入）。
// 这里直接把夹具写入 data/ 根（以 zfixture- 前缀），测试结束后删除。
const fixtureFiles = [];
for (const [name, make] of [
  ["nestA", nestedSubagentA], ["agentwf", agentWithWorkflow],
  ["skillrp", skillRetryParallel], ["purewf", pureWorkflow],
]) {
  const rows = asObservations(make());
  const rootRow = rows.find((r) => r.isRootObservation);
  const file = path.join(repoRoot, "data", `zfixture-${name}.json`);
  await fs.writeFile(file, JSON.stringify({
    traces: [{
      id: name, name: rootRow.name, sessionId: "s-" + name,
      timestamp: rootRow.startTime, latency: rootRow.latency ?? 30,
      input: rootRow.input, output: rootRow.output, observations: rows,
    }],
  }));
  fixtureFiles.push(file);
}

const root = "http://127.0.0.1:4173";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
page.setDefaultTimeout(15000);
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
const shot = (name) => page.screenshot({ path: out + "/" + name + ".png", fullPage: true });
const go = async (route) => { await page.goto(root + "/#" + route); await page.waitForLoadState("networkidle"); };

try {
  await go("/cases");
  const radio = page.getByRole("radio", { name: "本地导出", exact: true });
  if ((await radio.getAttribute("aria-checked")) !== "true") await radio.click();

  // —— 场景A：嵌套子agent ——
  await go("/cases?trace=nestA");
  await page.getByRole("button", { name: "拆解这条 Trace", exact: true }).click();
  await expect(page.locator(".pt-step-select")).toHaveCount(2);
  // 派发步骤标注 + 子运行入口
  await expect(page.locator(".pt-step-select").first()).toContainText("planning-subagent");
  await expect(page.locator(".pt-child-segments button")).toHaveCount(1);
  await shot("b2-01-nested-tree");
  // 下钻子agent：独立步骤视图，不改变父步骤定位
  await page.locator(".pt-child-segments button").first().click();
  await expect(page.locator(".pt-step-reader h2")).toContainText("planning-subagent");
  await expect(page.locator(".pt-segment-view")).toContainText("子Agent运行");
  await expect(page.locator(".pt-segment-view > details")).toHaveCount(2);
  await shot("b2-02-subagent-drill");
  await page.getByRole("button", { name: "返回父步骤", exact: true }).click();
  await expect(page.locator(".pt-step-reader h2")).toContainText("步骤 1");

  // —— 场景B：agent内嵌workflow ——
  await go("/cases?trace=agentwf");
  await page.getByRole("button", { name: "拆解这条 Trace", exact: true }).click();
  await expect(page.locator(".pt-step-select")).toHaveCount(2);
  await page.locator(".pt-child-segments button").first().click();
  await expect(page.locator(".pt-step-reader h2")).toContainText("ct-protocol-workflow");
  await expect(page.locator(".pt-segment-view")).toContainText("代码流程");
  await expect(page.locator(".pt-segment-view")).toContainText("流程节点");
  await shot("b2-03-workflow-drill");

  // —— 场景C：skill + 重试 + 并行标注 ——
  await go("/cases?trace=skillrp");
  await page.getByRole("button", { name: "拆解这条 Trace", exact: true }).click();
  await expect(page.locator(".pt-step-select")).toHaveCount(4);
  await expect(page.locator(".pt-step-select").nth(1)).toContainText("skill · intelligent-perception");
  await expect(page.locator(".pt-step-select").nth(1)).toContainText("并行动作");
  await expect(page.locator(".pt-step-select").nth(2)).toContainText("疑似重试步骤 2");
  await shot("b2-04-skill-annotations");

  // —— 场景D：纯workflow trace ——
  await go("/cases?trace=purewf");
  await page.getByRole("button", { name: "拆解这条 Trace", exact: true }).click();
  // 无agent步骤：左树只有边界与总览，不伪造步骤
  await expect(page.locator(".pt-step-select")).toHaveCount(0);
  await expect(page.locator(".pt-trace-overview")).toBeVisible();
  await shot("b2-05-pure-workflow");

  assert.deepEqual(errors, [], "页面无运行时错误");
  console.log("PASS semantic workspace: nested subagent drill, workflow mode, skill/retry/parallel annotations, pure workflow.");
} finally {
  await browser.close();
  for (const file of fixtureFiles) await fs.rm(file, { force: true });
}
