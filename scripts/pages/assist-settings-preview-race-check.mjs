import {
  chromium,
  expect,
} from "../../apps/web/node_modules/@playwright/test/index.mjs";
const origin = process.env.ASSIST_TEST_BASE_URL ?? "http://127.0.0.1:4194";
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1080 },
    reducedMotion: "reduce",
  });
  await page.goto(origin + "/#/assist-settings?node=H1");
  await expect(
    page.getByRole("textbox", { name: "怎么判断", exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    const c = await import("/src/api/assistSettings.ts");
    for (const node of ["H1", "D1"])
      c.registerAssistPreviewContext(node, {
        issueBrief: "RACE_TEST",
        traceId: "race-test",
        materials: {},
      });
  });
  let release, receive;
  const released = new Promise((r) => (release = r)),
    received = new Promise((r) => (receive = r));
  await page.route("**/api/assist/config/preview?**", async (route) => {
    const body = route.request().postDataJSON();
    if (body.nodeId === "H1") {
      receive();
      await released;
    }
    await route.fulfill({
      json: {
        prompt: {
          system: body.nodeId === "H1" ? "OLD_H1_PREVIEW" : "NEW_D1_PREVIEW",
          user: "USER",
          variables: {},
          model: "test",
        },
        draft: true,
      },
    });
  });
  await page.getByRole("button", { name: "预览完整节点", exact: true }).click();
  await received;
  const dialog = page.getByRole("dialog", { name: "模型请求预览" });
  await dialog
    .getByRole("combobox", { name: "预览节点", exact: true })
    .selectOption("D1");
  await expect(
    dialog.getByLabel("完整 System 文本", { exact: true }),
  ).toHaveText("NEW_D1_PREVIEW");
  release();
  await expect(
    dialog.getByLabel("完整 System 文本", { exact: true }),
  ).not.toContainText("OLD_H1_PREVIEW");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  console.log("弹窗切换节点后，旧预览响应不能覆盖新节点文本：通过");
} finally {
  await browser.close();
}
