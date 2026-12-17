import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  chromium,
  expect,
} from "../../apps/web/node_modules/@playwright/test/index.mjs";
const origin = process.env.ASSIST_TEST_BASE_URL ?? "http://127.0.0.1:4194";
const out = new URL("../../tmp/assist-preview-v3/", import.meta.url);
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 1080 },
  reducedMotion: "reduce",
});
const errors = [],
  checks = [];
page.on("pageerror", (e) => errors.push(e.message));
const initial = await page.request
  .get(origin + "/api/assist/config")
  .then((r) => r.json());
assert.equal(initial.active.global.mode, "mock");
const seeded = structuredClone(initial.draft);
seeded.nodes.H1.intro += " NODE_H1_ONLY";
seeded.nodes.H1.userTemplate += "\nUSER_H1_ONLY";
const shot = async (name) =>
  page.screenshot({ path: fileURLToPath(new URL(name, out)) });
try {
  await page.request.put(origin + "/api/assist/config", {
    data: { settings: seeded },
  });
  await page.goto(origin + "/#/assist-settings");
  await expect(
    page.getByRole("textbox", { name: "辅助角色与任务", exact: true }),
  ).toBeVisible();
  const tree = page.getByRole("navigation", { name: "公共提示词目录" });
  const segments = page.getByRole("navigation", { name: "公共提示词段落" });
  await expect(tree.getByRole("button")).toHaveCount(2);
  await expect(
    tree.getByRole("button", { name: "判断节点", exact: true }),
  ).toBeVisible();
  await expect(
    tree.getByRole("button", { name: "定位辅助", exact: true }),
  ).toBeVisible();
  await expect(segments.getByRole("button")).toHaveCount(4);
  await expect(
    page.getByRole("combobox", { name: "预览节点", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "前序核对记录", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("textbox", { name: "辅助角色与任务", exact: true })
    .fill("GLOBAL_ONLY_SENTINEL");
  await segments
    .getByRole("button", { name: "证据使用要求", exact: true })
    .click();
  await tree.getByRole("button", { name: "定位辅助", exact: true }).click();
  await segments
    .getByRole("button", { name: "辅助角色与任务", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "辅助角色与任务", exact: true }),
  ).toHaveValue("GLOBAL_ONLY_SENTINEL");
  await shot("common-desktop.png");
  checks.push("公共页左选应用侧、右选System段落，与节点页布局对齐");
  await page.getByRole("button", { name: "预览完整节点", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "模型请求预览" });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("combobox", { name: "预览节点", exact: true })
    .selectOption("H1");
  const expectedSettings = structuredClone(seeded);
  expectedSettings.common.role = "GLOBAL_ONLY_SENTINEL";
  const expected = await page.request
    .post(origin + "/api/assist/config/preview", {
      data: {
        nodeId: "H1",
        settings: expectedSettings,
        previewMode: "template",
      },
    })
    .then((r) => r.json());
  const system = dialog.getByLabel("完整 System 文本", { exact: true });
  await expect(system).toHaveText(expected.prompt.system);
  await expect(system).toContainText("NODE_H1_ONLY");
  assert.equal(await system.locator("[data-source]").count(), 0);
  await shot("system-modal-desktop.png");
  await dialog.getByRole("tab", { name: "User", exact: true }).click();
  const user = dialog.getByLabel("完整 User 文本", { exact: true });
  await expect(user).toHaveText(expected.prompt.user);
  await expect(user).toContainText("USER_H1_ONLY");
  const responsePromise = page.waitForResponse(
    (r) =>
      r.url().includes("/api/assist/config/preview") &&
      r.request().postDataJSON()?.nodeId === "H1",
  );
  await page.evaluate(async () => {
    const c = await import("/src/api/assistSettings.ts");
    c.registerAssistPreviewContext("H1", {
      issueBrief: "REAL_INPUT_SENTINEL",
      traceId: "modal-trace",
      materials: {
        history: [{ text: "REAL_HISTORY" }],
        knowledge: [],
        taskState: [],
      },
    });
  });
  const response = await responsePromise;
  const actual = await response.json();
  await expect(user).toHaveText(actual.prompt.user);
  await expect(user).toContainText("REAL_INPUT_SENTINEL");
  await expect(user).not.toContainText("{{historyJson}}");
  await shot("user-modal-desktop.png");
  checks.push(
    "弹窗逐字展示最终System/User，包含公共、节点专属与协议，真实变量可替换",
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "预览完整节点", exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole("textbox", { name: "辅助角色与任务", exact: true }),
  ).toHaveValue("GLOBAL_ONLY_SENTINEL");
  await page.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "草稿已保存" }),
  ).toBeVisible();
  const saved = await page.request
    .get(origin + "/api/assist/config")
    .then((r) => r.json());
  assert.notEqual(saved.active.common.role, saved.draft.common.role);
  await page.getByRole("button", { name: "重新加载", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "配置已重新加载" }),
  ).toBeVisible();
  await page
    .getByRole("tab", { name: "判断节点提示词配置", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "节点提示词目录" })
    .getByRole("button", { name: "历史信息取回", exact: true })
    .click();
  await page.getByRole("button", { name: "User 提示词", exact: true }).click();
  await expect(page.getByRole("textbox", { name: /^User 提示词/ })).toHaveValue(
    seeded.nodes.H1.userTemplate,
  );
  checks.push("节点User独立可编辑；保存/加载语义与预览选择互不影响");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".app-sidebar")).toBeHidden();
  await page.getByRole("button", { name: "预览完整节点", exact: true }).click();
  await expect(dialog).toBeVisible();
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    ),
    false,
  );
  await shot("modal-mobile.png");
  assert.deepEqual(errors, []);
  checks.push("弹窗可键盘关闭并恢复焦点，390px无溢出或运行错误");
  await fs.writeFile(
    new URL("report.json", out),
    JSON.stringify({ checks, errors }, null, 2),
  );
  console.log(JSON.stringify({ checks, errors }, null, 2));
} catch (e) {
  await shot("failure.png").catch(() => {});
  throw e;
} finally {
  await page.request.put(origin + "/api/assist/config", {
    data: { settings: initial.draft },
  });
  await page.request.post(origin + "/api/assist/config/reload", { data: {} });
  await browser.close();
}
