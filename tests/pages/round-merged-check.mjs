// 正式页面回归（隔离环境，不访问真实 Langfuse）：
// 191 整轮合并视图在会话详情/预览/拆解/成员反查/排查身份隔离中的表现。
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../apps/web/node_modules/@playwright/test/index.mjs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { createLangfuseStore } from "../../services/api/langfuse-store.mjs";
import { fakeClient } from "../data/round-fixture.mjs";

const NOW = new Date("2026-12-27T00:00:00.000Z").getTime();
const webRoot = fileURLToPath(new URL("../../apps/web/", import.meta.url));
const out = new URL("../../apps/web/test-results/round-merged/", import.meta.url);
await fs.mkdir(out, { recursive: true });
const dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "round-merged-cases-"));
const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "round-merged-vite-"));

const store = createLangfuseStore({
  client: fakeClient(),
  dataDirectory,
  config: { roundView: { enabled: true } },
  now: () => NOW,
});

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

const api = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/api/local-data/sources") {
      return json(res, 200, {
        default: "live",
        available: ["live"],
        defaultProject: "p5",
        projects: [{ id: "p5", name: "10.8.167.191" }],
      });
    }
    if (url.pathname === "/api/debug-console/healthz") {
      return json(res, 200, { status: "ok", baseUrl: "", testtoolUrl: "", chatUrl: "" });
    }
    if (url.pathname === "/api/assist/status") {
      return json(res, 200, { configured: false, mode: "off", revision: "test" });
    }
    if (url.pathname === "/api/local-data/sessions") {
      const query = new URLSearchParams(url.searchParams);
      query.delete("source");
      query.delete("project");
      return json(res, 200, await store.sessions(query));
    }
    if (/^\/api\/local-data\/sessions\/[^/]+$/.test(url.pathname)) {
      const id = decodeURIComponent(url.pathname.split("/").at(-1));
      const session = await store.session(id);
      return session
        ? json(res, 200, session)
        : json(res, 404, { error: "当前数据范围内没有这个Session。" });
    }
    if (/^\/api\/local-data\/traces\/[^/]+(?:\/raw)?$/.test(url.pathname)) {
      const raw = url.pathname.endsWith("/raw");
      const id = decodeURIComponent(url.pathname.split("/")[4].split("?")[0]);
      const result = raw ? await store.raw(id) : await store.detail(id);
      return result
        ? json(res, 200, result)
        : json(res, 404, { error: "当前数据范围内没有这条Trace。请重新查询或核对数据来源。" });
    }
    return json(res, 404, { error: "没有这个接口。" });
  } catch (error) {
    return json(res, 503, { error: error instanceof Error ? error.message : String(error) });
  }
});

const apiPort = await new Promise((resolve) => {
  api.listen(0, "127.0.0.1", () => resolve(api.address().port));
});
const apiBase = `http://127.0.0.1:${apiPort}`;
process.env.VITE_USE_API_PLUGIN = "0";
process.env.VITE_API_PROXY = apiBase;
const webPort = await freePort();
const vite = await createServer({
  root: webRoot,
  cacheDir,
  configFile: path.join(webRoot, "vite.config.ts"),
  server: { host: "127.0.0.1", port: webPort, strictPort: true },
  logLevel: "error",
});
await vite.listen();
const base = `http://127.0.0.1:${webPort}`;
const { newInvestigation } = await vite.ssrLoadModule("/src/domain/data.ts");

const browser = await chromium.launch({ channel: "msedge", headless: true });
const results = [];
const errors = [];

async function newPage(init, arg) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  await context.addInitScript(() => {
    localStorage.setItem("agent-tuning-data-source", "live");
    localStorage.setItem("agent-tuning-live-project", "p5");
    localStorage.removeItem("agent-tuning-settle-records-v1");
    localStorage.removeItem("agent-tuning-settle-records-v2");
  });
  if (init) await context.addInitScript(init, arg);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  return { context, page };
}

async function waitPreview(page, text) {
  await page.waitForFunction(
    (needle) => (document.querySelector(".pt-preview-body")?.textContent ?? "").includes(needle),
    text,
    { timeout: 30000 },
  );
}

try {
  // 一、会话详情与拆解：1 轮 = 1 条；成员 ID 可反查选中；拆解完整含异常。
  {
    const { context, page } = await newPage();
    await page.goto(`${base}/#/cases?session=s1`);
    await page.waitForSelector(".pt-turn", { timeout: 30000 });
    await waitPreview(page, "33 个任务");
    const view = await page.evaluate(() => ({
      turns: document.querySelectorAll(".pt-turn").length,
      frags: document.querySelectorAll(".pt-frag").length,
      body: document.body.innerText,
      row: document.querySelector(".pt-turn")?.textContent ?? "",
      previewHead: document.querySelector(".pt-preview-head h2")?.textContent ?? "",
      previewBody: document.querySelector(".pt-preview-body")?.textContent ?? "",
      overview: document.querySelector(".pt-rail-line")?.textContent ?? "",
    }));
    assert.equal(view.turns, 1);
    assert.equal(view.frags, 0);
    assert.equal(view.body.includes("续跑"), false);
    assert.equal(view.body.includes("碎片"), false);
    assert.match(view.row, /我现在有多少个任务/);
    assert.match(view.previewHead, /Trace 1 \/ 1/);
    assert.match(view.previewBody, /33 个任务/);
    assert.match(view.overview, /1 条/);

    // 直接带成员 Trace ID 进入：应反查到轮头并选中同一运行。
    await page.goto(`${base}/#/cases?session=s1&trace=tf2`);
    await page.waitForSelector(".pt-turn.selected", { timeout: 30000 });
    await waitPreview(page, "33 个任务");
    assert.equal(await page.locator(".pt-turn.selected").count(), 1);
    assert.match(await page.locator(".pt-preview-head h2").innerText(), /Trace 1 \/ 1/);

    // 拆解这条 Trace：3 步时间线、异常可见、无续跑概念。
    await page.getByRole("button", { name: "拆解这条 Trace", exact: true }).click();
    await page.waitForSelector(".tw", { timeout: 30000 });
    await page.waitForSelector(".tw-step", { timeout: 30000 });
    const timeline = await page.evaluate(() => ({
      steps: document.querySelectorAll(".tw-step").length,
      alert: document.querySelectorAll(".tw-alert").length,
      workspace: document.querySelectorAll(".tw-workspace").length,
      stepCodes: [...document.querySelectorAll(".tw-step code")].map((node) => node.textContent.trim()),
      body: document.body.innerText,
      hash: location.hash,
    }));
    assert.equal(timeline.steps, 3);
    assert.equal(timeline.stepCodes.length, 3);
    assert.ok(timeline.stepCodes.every((code) => code.includes("mcp__job__query_jobs")));
    assert.ok(timeline.alert >= 1);
    assert.ok(timeline.workspace >= 1);
    assert.equal(timeline.body.includes("续跑"), false);
    assert.match(timeline.hash, /^#\/work\//);
    await page.screenshot({ path: fileURLToPath(new URL("merged-timeline.png", out)), fullPage: true });
    await context.close();
    results.push({ name: "合并视图：会话详情/成员反查/拆解", passed: true });
  }

  // 二、旧单条排查与其他项目记录：旧链接只读待复核，不静默改绑；拆解不复用、不覆盖旧键值。
  {
    const legacy = {
      id: "inv-old",
      traceId: "th",
      stage: 3,
      updatedAt: "2026-12-21T08:00:00.000Z",
      createdAt: "2026-12-21T08:00:00.000Z",
      issueBrief: "旧单条排查",
      gateAnswer: "no",
      answers: { H4: "no", H4E: "yes" },
      decisionNotes: { H4: "能力缺口", H4E: "归工具" },
      sourceFingerprint: "legacy-single-fp",
    };
    const otherProject = {
      ...legacy,
      id: "inv-other",
      issueBrief: "其他项目整轮排查",
      sourceScope: "source=live&project=p2",
      evidenceKind: "round",
      sourceFingerprint: "other-project-fp",
    };
    let v1Before = "";
    let v2Before = "";
    const init = ({ legacy, otherProject }) => {
      localStorage.setItem(
        "agent-tuning-settle-records-v1",
        JSON.stringify({ version: 1, records: { th: legacy } }),
      );
      localStorage.setItem(
        "agent-tuning-settle-records-v2",
        JSON.stringify({
          version: 2,
          records: {
            [JSON.stringify(["source=live&project=p2", "round", "th", "other-project-fp"])]:
              otherProject,
          },
        }),
      );
    };
    const { context, page } = await newPage(init, { legacy, otherProject });
    await page.goto(`${base}/#/cases?session=s1`);
    await page.waitForSelector(".pt-turn", { timeout: 30000 });
    const before = await page.evaluate(() => ({
      v1: localStorage.getItem("agent-tuning-settle-records-v1"),
      v2: localStorage.getItem("agent-tuning-settle-records-v2"),
    }));
    v1Before = before.v1;
    v2Before = before.v2;

    // 旧链接进入：旧单条记录在整轮视图下提示待复核，不自动改绑、不写回。
    await page.goto(`${base}/#/work/inv-old`);
    await page.waitForSelector(".tw", { timeout: 30000 });
    await page.waitForSelector(".notice-warning", { timeout: 30000 });
    const staleView = await page.evaluate(() => ({
      notice: document.querySelector(".notice-warning")?.textContent ?? "",
      workspace: document.querySelectorAll(".tw-workspace").length,
      inv: window.__AGENT_TUNING_INVESTIGATIONS__?.find((x) => x.id === "inv-old"),
    }));
    assert.match(staleView.notice, /旧记录缺少必要的证据范围/);
    assert.equal(staleView.workspace, 0);
    assert.equal(staleView.inv.traceId, "th");
    assert.equal(staleView.inv.sourceFingerprint, "legacy-single-fp");
    const afterOld = await page.evaluate(() => ({
      v1: localStorage.getItem("agent-tuning-settle-records-v1"),
      v2: localStorage.getItem("agent-tuning-settle-records-v2"),
    }));
    assert.equal(afterOld.v1, v1Before);
    assert.equal(afterOld.v2, v2Before);

    // 回到会话点拆解：不复用旧单条/其他项目记录，新建整轮排查且带范围身份。
    await page.goto(`${base}/#/cases?session=s1`);
    await page.waitForSelector(".pt-turn", { timeout: 30000 });
    await page.getByRole("button", { name: "拆解这条 Trace", exact: true }).click();
    await page.waitForSelector(".tw", { timeout: 30000 });
    const created = await page.evaluate(() =>
      (window.__AGENT_TUNING_INVESTIGATIONS__ ?? []).slice(),
    );
    const fresh = created.find((x) => !["inv-old", "inv-other"].includes(x.id));
    assert.ok(fresh, "应新建排查而不是复用旧记录");
    assert.equal(fresh.traceId, "th");
    assert.equal(fresh.evidenceKind, "round");
    assert.equal(fresh.sourceScope, "source=live&project=p5");
    assert.ok(fresh.sourceFingerprint && fresh.sourceFingerprint !== "legacy-single-fp");
    const afterStart = await page.evaluate(() => ({
      v1: localStorage.getItem("agent-tuning-settle-records-v1"),
      v2: localStorage.getItem("agent-tuning-settle-records-v2"),
    }));
    assert.equal(afterStart.v1, v1Before);
    assert.equal(afterStart.v2, v2Before);
    await context.close();
    results.push({ name: "排查身份隔离：旧记录待复核/不复用/旧键值不变", passed: true });
  }

  // 三、范围与材料一致的整轮排查可恢复复用。
  {
    const detail = await fetch(
      `${apiBase}/api/local-data/traces/th?source=live&project=p5`,
    ).then((response) => response.json());
    assert.ok(detail.source?.fingerprint);
    const invRound = newInvestigation("th", [], "", "");
    invRound.id = "inv-round";
    invRound.sourceScope = "source=live&project=p5";
    invRound.evidenceKind = "round";
    invRound.sourceVersion = detail.source.version;
    invRound.sourceFingerprint = detail.source.fingerprint;
    const { context, page } = await newPage((inv) => {
      window.__AGENT_TUNING_SEED_INVESTIGATIONS__ = [inv];
    }, invRound);
    await page.goto(`${base}/#/cases?session=s1`);
    await page.waitForSelector(".pt-turn", { timeout: 30000 });
    await page.getByRole("button", { name: "拆解这条 Trace", exact: true }).click();
    await page.waitForSelector(".tw", { timeout: 30000 });
    assert.match(await page.evaluate(() => location.hash), /#\/work\/inv-round$/);
    await context.close();
    results.push({ name: "排查身份隔离：材料一致时恢复原整轮排查", passed: true });
  }

  // 四、已有排查记录已进入路线图时，点「拆解这条 Trace」仍先回到运行拆解与定位，不直接落在路线图。
  {
    const detail = await fetch(
      `${apiBase}/api/local-data/traces/th?source=live&project=p5`,
    ).then((response) => response.json());
    const invRoundDeep = newInvestigation("th", [], "", "之前的问题与预期");
    invRoundDeep.id = "inv-round-deep";
    invRoundDeep.sourceScope = "source=live&project=p5";
    invRoundDeep.evidenceKind = "round";
    invRoundDeep.sourceVersion = detail.source.version;
    invRoundDeep.sourceFingerprint = detail.source.fingerprint;
    invRoundDeep.stage = 2;
    invRoundDeep.loop = 1;
    invRoundDeep.location = { key: "step:1", label: "步骤 1", entry: "D1" };
    invRoundDeep.practice = { pane: "judge", scope: "all", stepChecks: {} };
    const { context, page } = await newPage((inv) => {
      window.__AGENT_TUNING_SEED_INVESTIGATIONS__ = [inv];
    }, invRoundDeep);
    await page.goto(`${base}/#/cases?session=s1`);
    await page.waitForSelector(".pt-turn", { timeout: 30000 });
    await page.getByRole("button", { name: "拆解这条 Trace", exact: true }).click();
    await page.waitForSelector(".tw", { timeout: 30000 });
    assert.match(await page.evaluate(() => location.hash), /#\/work\/inv-round-deep$/);
    const reused = await page.evaluate(() => {
      const inv = (window.__AGENT_TUNING_INVESTIGATIONS__ ?? []).find(
        (x) => x.id === "inv-round-deep",
      );
      return {
        count: (window.__AGENT_TUNING_INVESTIGATIONS__ ?? []).length,
        stage: inv?.stage,
        issueBrief: inv?.issueBrief,
        locationKey: inv?.location?.key,
        mapCount: document.querySelectorAll(".pt-cascade-map").length,
      };
    });
    assert.equal(reused.count, 1, "不应新建空白排查");
    assert.equal(reused.stage, 1, "复用的旧记录应先回到运行拆解与定位");
    assert.equal(reused.issueBrief, "之前的问题与预期");
    assert.equal(reused.locationKey, "step:1");
    assert.equal(reused.mapCount, 0, "拆解入口不应直接落在路线图");
    await page.getByRole("button", { name: "优化方向排查" }).click();
    await page.waitForSelector(".pt-cascade-map", { timeout: 30000 });
    assert.match(await page.evaluate(() => location.hash), /#\/work\/inv-round-deep$/);
    await context.close();
    results.push({ name: "拆解入口复用旧记录时先回到运行拆解与定位", passed: true });
  }

  assert.deepEqual(errors, [], "页面不应抛出未捕获异常");
  await browser.close();
  console.log(JSON.stringify({ passed: true, results }, null, 2));
} finally {
  await browser.close().catch(() => {});
  await vite.close().catch(() => {});
  await new Promise((resolve) => api.close(resolve));
  await fs.rm(dataDirectory, { recursive: true, force: true }).catch(() => {});
  await fs.rm(cacheDir, { recursive: true, force: true }).catch(() => {});
}
