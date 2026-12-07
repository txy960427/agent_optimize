import {
  chromium,
  expect,
} from "../../apps/web/node_modules/@playwright/test/index.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
const root = "http://127.0.0.1:4173",
  out = "test-results/practice-integration";
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 1000 },
  reducedMotion: "reduce",
  acceptDownloads: true,
  permissions: ["clipboard-read", "clipboard-write"],
});
page.setDefaultTimeout(15000);
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
const requests = [];
page.on("request", (request) => requests.push(request.url()));
const trace = "57c4084a5554aa917049a6be681df62a",
  session = "f4344da8-b0c3-4bd3-81b4-0d6443a0e010";
// 端到端流程使用本地离线导出（固定夹具数据）；实时链路另有 test:live 验收。
const useExport = async () => {
  const radio = page.getByRole("radio", { name: "本地导出", exact: true });
  if ((await radio.getAttribute("aria-checked")) !== "true") await radio.click();
};
const shot = (name) =>
  page.screenshot({ path: out + "/" + name + ".png", fullPage: true });
const go = async (route) => {
  await page.goto(root + "/#" + route);
  await page.waitForLoadState("networkidle");
};
const overflow = async (label) =>
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 2,
    ),
    label + " overflow",
  );
const input = (label) => page.getByLabel(label, { exact: true });
try {
  await go("/cases");
  await useExport();
  await go("/cases");
  await expect(page.locator(".pt-session-row").first()).toBeVisible();
  // 列表关键列：用户ID、累计耗时直接可见，不必点进详情。
  const columns = page.locator(".pt-session-columns");
  await expect(columns).toContainText("用户 ID");
  await expect(columns).toContainText("耗时");
  await expect(
    page.locator(".pt-session-row .pt-row-user").first(),
  ).toContainText(/\d|未记录/);
  await expect(
    page.locator(".pt-session-row .pt-row-duration").first(),
  ).toContainText("s");
  // 品牌与指南一致；右上角数据源开关可见且当前为本地导出。
  await expect(page.locator(".site-header .brand")).toContainText(
    "AIC智能体优化技术指南",
  );
  await expect(
    page.getByRole("radio", { name: "本地导出", exact: true }),
  ).toHaveAttribute("aria-checked", "true");
  // 实操页目录固定展示（桌面宽度），不再是抽屉。
  assert.equal(
    await page
      .locator(".app-sidebar")
      .evaluate((el) => getComputedStyle(el).visibility),
    "visible",
  );
  await shot("01-sessions");
  await overflow("sessions");
  // 异常口径：列表徽标=存在ERROR的Trace条数（不是ERROR埋点总数）。
  await page.getByLabel("执行状态", { exact: true }).selectOption("error");
  await page.getByRole("button", { name: "查询", exact: true }).click();
  await expect(page.locator(".pt-session-row").first()).toBeVisible();
  const errBadge = page.locator(".pt-session-row .pt-row-error").first();
  const errText = await errBadge.innerText();
  assert(
    /^\d+ 条异常$/.test(errText.trim()),
    "列表异常徽标应为「N 条异常」口径：" + errText,
  );
  await page.getByLabel("执行状态", { exact: true }).selectOption("");
  await page.getByRole("button", { name: "查询", exact: true }).click();
  await expect(page.locator(".pt-session-row").first()).toBeVisible();
  // 组合筛选：Session ID 精确匹配 + 案例参数仍兼容。
  await page.getByLabel("Session ID", { exact: true }).fill(session);
  await page.getByRole("button", { name: "查询", exact: true }).click();
  await expect(page.locator(".pt-session-row")).toHaveCount(1);
  await page.locator(".pt-session-row").click();
  await expect(page.locator(".pt-turn")).toHaveCount(5);
  // 会话ID完整可见（不截断），且可一键复制。
  const crumbId = page.locator(".pt-breadcrumb .pt-session-id");
  await expect(crumbId).toContainText(session);
  await crumbId.getByRole("button", { name: "复制会话ID" }).click();
  await expect(page.getByRole("status").filter({ hasText: "已复制" })).toBeVisible();
  // 左侧列表固定约5条高度、内部滚动，不把页面无限撑长。
  const turnsBox = await page.locator(".pt-turns > div").boundingBox();
  const turnsScroll = await page
    .locator(".pt-turns > div")
    .evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
  assert(turnsBox.height <= 600, "会话列表应固定高度，实际 " + turnsBox.height);
  assert(
    turnsScroll.scroll <= turnsScroll.client + 2,
    "5条运行不应出现内部滚动",
  );
  // 埋点口径统一：左侧行与预览头同为完整埋点数（数量常驻预览头基础信息行）。
  const factsText = await page.locator(".pt-trace-facts").innerText();
  const countMatch = factsText.match(/(\d+) 个埋点/);
  assert(countMatch, "预览头应显示埋点总数：" + factsText);
  await expect(page.locator(".pt-turn.selected small")).toContainText(
    countMatch[1] + " 个埋点",
  );
  // Trace内异常口径：叫"N 个埋点异常"，不叫"N 条ERROR"。
  await go("/cases?trace=0dbbf9c9d9be193cbaa723a81a6f9a80");
  await expect(page.locator(".pt-trace-preview header .badge-red")).toContainText(
    "个埋点异常",
  );
  // 左侧运行列表：有ERROR的Trace行内标记，不用点进去才知道。
  await go("/cases?session=01a20756-104e-721a-aa51-fc7bd942bc2f");
  await expect(page.locator(".pt-turn .pt-turn-error").first()).toContainText(
    "异常",
  );
  await go("/cases?session=" + session + "&trace=" + trace);
  // 等新会话真正渲染完（旧会话DOM可能短暂残留），再断言无异常标记。
  await expect(page.locator(".pt-preview-body")).toContainText(
    "打开当前选中患者",
  );
  await expect(page.locator(".pt-turn").first()).toContainText(
    "帮我打开当前选中患者的扫描",
  );
  assert.equal(
    await page.locator(".pt-turn .pt-turn-error").count(),
    0,
    "无ERROR的会话不应出现异常标记",
  );
  // 埋点构成收进原始数据弹窗，预览正文不再展示。
  assert.equal(
    await page.locator(".pt-preview-body .pt-obs-breakdown").count(),
    0,
    "埋点构成不应出现在预览正文",
  );
  // 教学解释与来源明细不再占预览正文；来源收进页脚小字。
  const previewBody = await page.locator(".pt-preview-body").innerText();
  assert(!previewBody.includes("观测记录与步骤有什么区别"), "教学折叠不应在预览正文");
  assert(!previewBody.includes("来源与查询范围"), "来源折叠不应在预览正文");
  await expect(page.locator(".pt-trace-preview > footer")).toContainText(
    "来源：",
  );
  // 原始数据速览弹窗：基础信息 + 埋点构成 + ERROR明细 + 原始Langfuse结构时间线 + 原始JSON下载。
  await page
    .getByRole("button", { name: "原始数据速览", exact: true })
    .click();
  const rawDialog = page.locator(".dialog-content");
  await expect(rawDialog).toBeVisible();
  const sectionTitles = await rawDialog
    .locator(".pt-raw-section > h4")
    .allInnerTexts();
  assert.equal(sectionTitles.length, 4, "弹窗应有四段");
  assert(sectionTitles[0].includes("基础信息"), "第1段应为基础信息");
  assert(sectionTitles[1].includes("埋点构成"), "第2段应为埋点构成");
  assert(sectionTitles[2].includes("ERROR 明细"), "第3段应为ERROR明细");
  assert(
    sectionTitles[3].includes("原始 Langfuse 结构时间线"),
    "第4段应为结构时间线",
  );
  await expect(rawDialog.locator(".pt-raw-meta")).toContainText("Session");
  await expect(rawDialog.locator(".pt-raw-meta")).toContainText(session);
  await expect(rawDialog.locator(".pt-raw-meta")).toContainText(trace);
  // 弹窗内埋点构成：人话类别 + 数量条；各类数量之和=埋点总数，不露英文类型名。
  const breakdown = rawDialog.locator(".pt-obs-breakdown");
  await expect(breakdown).toBeVisible();
  await expect(breakdown).toContainText("模型调用");
  await expect(breakdown).toContainText("框架处理");
  const bdRows = breakdown.locator(".pt-obs-row");
  const bdCounts = await bdRows.locator(".pt-obs-count").allInnerTexts();
  const bdTotal = bdCounts.reduce((n, t) => n + parseInt(t, 10), 0);
  assert.equal(
    bdTotal,
    parseInt(countMatch[1], 10),
    "构成各类之和应等于埋点总数",
  );
  const bdText = await breakdown.innerText();
  assert(!/\bGENERATION\b|\bCHAIN\b/.test(bdText), "构成不应露英文类型名");
  // 结构时间线：每条原始记录一行，条数=埋点总数；类型用中文口径。
  const timeline = rawDialog.locator(".pt-obs-timeline");
  await expect(timeline).toBeVisible();
  assert.equal(
    await timeline.locator(".pt-obs-node").count(),
    parseInt(countMatch[1], 10),
    "时间线行数应等于埋点总数（父子嵌套不丢条）",
  );
  const tlText = await timeline.innerText();
  assert(!/\bGENERATION\b|\bSPAN\b/.test(tlText), "时间线类型不应露英文");
  const downloadLink = rawDialog.getByRole("link", { name: /下载原始 JSON/ });
  await expect(downloadLink).toHaveAttribute(
    "href",
    /\/api\/local-data\/traces\/57c4084a5554aa917049a6be681df62a\/raw/,
  );
  await shot("03-raw-dialog");
  await rawDialog.getByRole("button", { name: "关闭" }).click();
  await expect(rawDialog).toBeHidden();
  // 预览头只放身份：第几条 + 异常状态 + 规模。请求原文不进头部。
  const previewHeader = page.locator(".pt-trace-preview > header");
  await expect(previewHeader.locator("h2")).toHaveText("Trace 1 / 5");
  await expect(previewHeader.locator(".badge")).toHaveCount(1);
  const requestText = (
    await page.locator(".pt-preview-body > p").first().innerText()
  ).trim();
  assert(
    requestText.length > 4 &&
      !(await previewHeader.innerText()).includes(requestText.slice(0, 12)),
    "头部不应重复用户请求",
  );
  // 请求与回复之间有虚线分隔。
  const replyRule = await page
    .locator(".pt-reply-heading")
    .evaluate((el) => getComputedStyle(el).borderTopStyle);
  assert.equal(replyRule, "dashed", "最终回复上方应为虚线");
  // 拆解是读完回复后的出口：钉在始终可见的页脚，不挤进身份行。
  assert.equal(
    await previewHeader.getByRole("button", { name: "拆解这条 Trace" }).count(),
    0,
    "身份行不应放拆解按钮",
  );
  await expect(
    page.locator(".pt-trace-preview > footer").getByRole("button", {
      name: "拆解这条 Trace",
    }),
  ).toBeVisible();
  const facts = previewHeader.locator(".pt-trace-facts");
  // ID 展示截短，但 title 与复制按钮保留完整值。
  const idCode = facts.locator(".pt-fact-id code");
  await expect(idCode).toHaveAttribute("title", trace);
  const copyBtn = facts.getByRole("button", { name: "复制Trace ID" });
  await expect(copyBtn).toBeVisible();
  await copyBtn.click();
  await expect(
    facts.getByRole("status").filter({ hasText: "已复制" }),
  ).toBeVisible();
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    trace,
    "复制的应是完整Trace ID",
  );
  await expect(facts).toContainText("耗时");
  await expect(facts).toContainText(countMatch[1] + " 个埋点");
  await expect(facts).toContainText("模型调用");
  await expect(facts).toContainText("用户");
  const headBox = await previewHeader.boundingBox();
  assert(headBox.height <= 110, "预览头应为标题+信息两行，实际 " + headBox.height);
  await go("/cases?session=" + session + "&trace=" + trace);
  await expect(page.locator(".pt-preview-body")).toContainText(
    "打开当前选中患者",
  );
  // 定高工作台：页面不被长回复撑出纵向滚动，正文在预览内部滚动。
  assert(
    await page.evaluate(
      () => document.documentElement.scrollHeight <= innerHeight + 2,
    ),
    "会话详情应锁定一屏高度，页面不应纵向滚动",
  );
  await shot("02-session-traces");
  assert.deepEqual(errors, []);
  console.log("PASS session detail: full copyable session id, unified record counts, fixed-height scrolling turns list, lean preview.");
} catch (error) {
  await shot("failure");
  throw error;
} finally {
  await browser.close();
}
