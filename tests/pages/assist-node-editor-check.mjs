import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  chromium,
  expect,
} from "../../apps/web/node_modules/@playwright/test/index.mjs";
const origin = process.env.ASSIST_TEST_BASE_URL ?? "http://127.0.0.1:4194";
const out = new URL("../../tmp/assist-node-editor/", import.meta.url);
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 1080 },
  reducedMotion: "reduce",
});
const checks = [],
  errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const initial = await page.request
  .get(origin + "/api/assist/config")
  .then((r) => r.json());
assert.equal(initial.active.global.mode, "mock", "使用独立Mock服务验收");
const shot = async (name) =>
  page.screenshot({ path: fileURLToPath(new URL(name, out)) });
try {
  await page.goto(origin + "/#/assist-settings?node=D1");
  await expect(page.locator(".ai-node-workspace")).toBeVisible();
  const tree = page.getByRole("navigation", { name: "节点提示词目录" });
  const segments = page.getByRole("navigation", { name: "节点提示词段落" });
  await expect(
    tree.getByRole("button", { name: "模型输入", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".ai-node-group")).toHaveCount(2);
  await expect(page.locator(".ai-node-family")).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "怎么判断", exact: true }),
  ).toHaveValue(
    initial.draft.nodes.D1.sections.find((s) => s.title === "怎么判断").text,
  );
  await shot("system-desktop.png");
  checks.push("左侧扁平节点列表，右侧段落条 + 正文编辑器");
  await segments.getByRole("button", { name: "User 提示词", exact: true }).click();
  await page
    .getByRole("textbox", { name: "User 提示词", exact: true })
    .fill(initial.draft.nodes.D1.userTemplate + "\nD1_ONLY_EDITOR");
  await tree.getByRole("button", { name: "历史信息取回", exact: true }).click();
  await segments.getByRole("button", { name: "User 提示词", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "User 提示词", exact: true }),
  ).toHaveValue(initial.draft.nodes.H1.userTemplate);
  await page
    .getByRole("textbox", { name: "User 提示词", exact: true })
    .fill(initial.draft.nodes.H1.userTemplate + "\nH1_ONLY_EDITOR");
  await tree.getByRole("button", { name: "模型输入", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "User 提示词", exact: true }),
  ).toHaveValue(initial.draft.nodes.D1.userTemplate + "\nD1_ONLY_EDITOR");
  await page.getByRole("tab", { name: "公共提示词配置", exact: true }).click();
  await page
    .getByRole("tab", { name: "判断节点提示词配置", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "User 提示词", exact: true }),
  ).toHaveValue(initial.draft.nodes.D1.userTemplate + "\nD1_ONLY_EDITOR");
  await page.getByRole("button", { name: "预览完整节点", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "模型请求预览" });
  await dialog.getByRole("tab", { name: "User", exact: true }).click();
  await expect(
    dialog.getByLabel("完整 User 文本", { exact: true }),
  ).toContainText("D1_ONLY_EDITOR");
  await expect(
    dialog.getByLabel("完整 User 文本", { exact: true }),
  ).not.toContainText("H1_ONLY_EDITOR");
  await dialog
    .getByRole("combobox", { name: "预览节点", exact: true })
    .selectOption("H1");
  await expect(
    dialog.getByLabel("完整 User 文本", { exact: true }),
  ).toContainText("H1_ONLY_EDITOR");
  await page.keyboard.press("Escape");
  checks.push("切换节点与文件保留各自草稿；完整消息弹窗对应当前预览节点");
  await tree.getByRole("button", { name: "Prompt 装配", exact: true }).click();
  await segments.getByRole("button", { name: "装配规范", exact: true }).click();
  await page
    .getByRole("textbox", { name: "装配规范", exact: true })
    .fill("SPEC_EDITOR_SENTINEL");
  await segments.getByRole("button", { name: "User 提示词", exact: true }).click();
  await page
    .getByRole("textbox", { name: "User 提示词", exact: true })
    .evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await page.getByRole("button", { name: "插入变量", exact: true }).click();
  await page
    .getByRole("button", { name: "插入 issueBrief", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "User 提示词", exact: true }),
  ).toHaveValue(initial.draft.nodes.H2.userTemplate + "{{issueBrief}}");
  await page
    .getByRole("button", { name: "恢复此段默认值", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "User 提示词", exact: true }),
  ).toHaveValue(initial.draft.nodes.H2.userTemplate);
  await segments.getByRole("button", { name: "装配规范", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "装配规范", exact: true }),
  ).toHaveValue("SPEC_EDITOR_SENTINEL");
  await tree.getByRole("button", { name: "模型输入", exact: true }).click();
  await segments.getByRole("button", { name: "节点职责", exact: true }).click();
  await page
    .getByRole("textbox", { name: "节点职责", exact: true })
    .fill("bad {{UNKNOWN_EDITOR_VAR}}");
  await page.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("UNKNOWN_EDITOR_VAR");
  await page
    .getByRole("button", { name: "恢复此段默认值", exact: true })
    .click();
  await page.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "草稿已保存" }),
  ).toBeVisible();
  let saved = await page.request
    .get(origin + "/api/assist/config")
    .then((r) => r.json());
  assert.ok(saved.draft.nodes.D1.userTemplate.includes("D1_ONLY_EDITOR"));
  assert.ok(!saved.active.nodes.D1.userTemplate.includes("D1_ONLY_EDITOR"));
  assert.equal(saved.draft.nodes.H2.assemblySpecText, "SPEC_EDITOR_SENTINEL");
  assert.deepEqual(saved.draft.nodes.E1, initial.draft.nodes.E1);
  await page.getByRole("button", { name: "重新加载", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "配置已重新加载" }),
  ).toBeVisible();
  checks.push(
    "变量插入、分段恢复、装配规范及保存/加载均保持原行为，节点内容互不覆盖",
  );
  await page.request.put(origin + "/api/assist/config", {
    data: { settings: initial.draft },
  });
  await page.request.post(origin + "/api/assist/config/reload", { data: {} });
  await page.reload();
  await expect(tree).toBeVisible();
  await tree.getByRole("button", { name: "历史信息取回", exact: true }).click();
  await segments.getByRole("button", { name: "User 提示词", exact: true }).click();
  await shot("user-desktop.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".app-sidebar")).toBeHidden();
  await page
    .getByRole("combobox", { name: "配置节点", exact: true })
    .selectOption("H2");
  await page
    .getByRole("combobox", { name: "节点提示词内容", exact: true })
    .selectOption("assemblySpecText");
  await expect(
    page.getByRole("textbox", { name: "装配规范", exact: true }),
  ).toBeVisible();
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    ),
    false,
  );
  await shot("mobile.png");
  checks.push("390px 下用下拉切换节点与段落，无横向溢出");
  assert.deepEqual(errors, []);
  await fs.writeFile(
    new URL("report.json", out),
    JSON.stringify({ checks, errors }, null, 2),
  );
  console.log(JSON.stringify({ checks, errors }, null, 2));
} finally {
  await browser.close();
}
