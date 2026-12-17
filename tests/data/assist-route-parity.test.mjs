// 2-2 路由表驱动化的特征测试：把 12 个 POST 路由（10 判断 + 2 定位）的行为逐路由钉死——
// 成功信封字段序、错误码映射（disabled→503 / bad_request→400 / not_found→404）、
// 配置版本守卫（409）、以及每路由「body 字段 → 函数入参」的专属映射（哨兵字符串必须进提示词）。
// 先对现行代码全绿，再做路由表迁移；迁移后本文件必须保持全绿——这是「改结构不改行为」的路由级合同。
import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../../services/api/config.mjs";
import { localDataPlugin } from "../../services/api/plugin.mjs";

const credentials = {
  DATA_SOURCE: "export",
  ASSIST_LLM_MODE: "mock",
  ASSIST_LLM_MODEL: "mock-model",
};

const sessionTraces = [
  {
    id: "t-a",
    input: "查选中检查",
    output: "当前没有选中",
    errorCount: 0,
    startTime: "2026-12-01T03:13:44Z",
    duration: 1.1,
    observationCount: 8,
  },
  {
    id: "t-b",
    input: "查选中检查",
    output: "选中了错误的检查",
    errorCount: 1,
    startTime: "2026-12-01T03:14:10Z",
    duration: 2.2,
    observationCount: 14,
  },
];

const assistSteps = [
  {
    index: 1,
    name: "打开 Viewer",
    toolNames: ["viewer"],
    textPreview: "已在后台打开",
    handoffPreview: "viewer: 已在后台打开",
  },
];

const store = {
  load: async () => ({ manifest: { mode: "export" }, records: new Map(), cases: [] }),
  list: async () => ({ items: [], total: 0 }),
  sessions: async () => ({ items: [], total: 0 }),
  session: async (id) =>
    id === "s1"
      ? { id: "s1", traces: sessionTraces }
      : id === "s-empty"
        ? { id: "s-empty", traces: [] }
        : null,
  detail: async () => null,
  guideExample: async () => null,
};

function harness(plugin) {
  let handler;
  plugin.configureServer({ middlewares: { use: (fn) => { handler = fn; } } });
  return async (path, { method = "GET", body } = {}) => {
    const res = {
      statusCode: 200,
      headers: {},
      body: "",
      setHeader(k, v) {
        this.headers[k] = v;
      },
      end(payload) {
        if (payload != null) this.body = String(payload);
      },
    };
    let passed = false;
    const payload =
      body == null ? null : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    const req = {
      url: path,
      method,
      async *[Symbol.asyncIterator]() {
        if (payload) yield payload;
      },
    };
    await handler(req, res, () => {
      passed = true;
    });
    let json = null;
    try {
      json = JSON.parse(res.body);
    } catch {
      /* 非 JSON */
    }
    return { status: res.statusCode, json, passed, body: res.body };
  };
}

function makeCall(config) {
  return harness(localDataPlugin({ store, config }));
}

const SUCCESS_KEYS = ["ok", "mode", "model", "result", "raw", "prompt", "citationContext", "timings", "usage"];

// 10 个判断路由：界面名 → { path, 专属 body 字段（哨兵材料）, 结果形状键, 必须进提示词的哨兵 }
const judgeRoutes = {
  模型输入: {
    path: "judge-gate",
    body: { breakdown: { task: { label: "本轮任务", text: "SENTINEL_GATE" }, priorSteps: [] } },
    resultKeys: ["gate"],
    sentinels: ["SENTINEL_GATE"],
  },
  历史信息取回: {
    path: "judge-history",
    body: {
      historyBreakdown: {
        history: [{ empty: false, label: "会话历史", text: "SENTINEL_HISTORY", sourcePath: "m1" }],
        knowledge: [],
        taskState: [],
      },
      historyActionBreakdown: {
        calls: [{ name: "memory_search", argsText: "q=SENTINEL_HA", retrievalLike: true, status: "returned" }],
        historySide: { history: [], knowledge: [], taskState: [] },
      },
    },
    resultKeys: ["decision"],
    sentinels: ["SENTINEL_HISTORY", "SENTINEL_HA"],
  },
  历史取回发起: {
    path: "judge-history-action",
    body: {
      historyActionBreakdown: {
        calls: [{ name: "memory_search", argsText: "q=SENTINEL_HA", retrievalLike: true, status: "returned" }],
        results: [{ label: "memory_search", text: "[]", empty: false }],
        historyEmpty: true,
      },
    },
    resultKeys: ["decision"],
    sentinels: ["SENTINEL_HA"],
  },
  "Prompt 装配": {
    path: "judge-assembly",
    body: {
      breakdown: {
        task: { label: "本轮任务", text: "SENTINEL_ASSEMBLY", empty: false },
        priorSteps: [],
        earlierTurns: [],
        rules: [],
        tools: [],
      },
      structure: [],
    },
    resultKeys: ["assembly"],
    sentinels: ["SENTINEL_ASSEMBLY"],
  },
  "Skill 选用": {
    path: "judge-selection",
    body: {
      selectionBreakdown: {
        scene: "SENTINEL_SELECTION 未见 Skill 说明，按直连工具选用核对",
        hasSkill: false,
        calls: [{ index: 1, name: "pa_query_study", argsText: "q=1" }],
        empty: false,
      },
    },
    resultKeys: ["decision", "selectionFault"],
    sentinels: ["SENTINEL_SELECTION"],
  },
  工具侧: {
    path: "judge-execution",
    body: {
      executionBreakdown: {
        calls: [
          {
            name: "open_viewer_background",
            argsText: "uid=1",
            catalog: { text: "SENTINEL_EXECUTION" },
            result: { text: "{}" },
            status: "returned",
          },
        ],
        orphanResults: [],
      },
    },
    resultKeys: ["decision"],
    sentinels: ["SENTINEL_EXECUTION"],
  },
  工具运行条件: {
    path: "judge-tool-runtime",
    body: {
      toolRuntimeBreakdown: {
        priorReason: "SENTINEL_TR 工具返回失败",
        calls: [{ name: "open_viewer", argsText: "id=1", resultText: "permission denied", status: "returned" }],
        environmentClues: [],
      },
    },
    resultKeys: ["decision"],
    sentinels: ["SENTINEL_TR"],
  },
  运行条件: {
    path: "judge-environment",
    body: {
      environmentRecords: [{ id: "obs-1", name: "本步异常 · ERROR · tool_run", text: "SENTINEL_ENV" }],
    },
    resultKeys: ["decision"],
    sentinels: ["SENTINEL_ENV"],
  },
  模型判断: {
    path: "judge-decision",
    body: {
      decisionBreakdown: {
        reply: [{ empty: false, text: "SENTINEL_DECISION" }],
        calls: [],
        tools: [],
        stepUsedTools: [],
      },
    },
    resultKeys: ["decision"],
    sentinels: ["SENTINEL_DECISION"],
  },
  "harness 优化空间": {
    path: "judge-harness-space",
    body: {
      decisionBreakdown: {
        reply: [{ empty: false, text: "SENTINEL_HARNESS" }],
        calls: [],
        tools: [],
        stepUsedTools: [],
      },
      inputBreakdown: { task: { text: "SENTINEL_HARNESS_INPUT" }, priorSteps: [], earlierTurns: [] },
    },
    resultKeys: ["decision", "secondary"],
    sentinels: ["SENTINEL_HARNESS", "SENTINEL_HARNESS_INPUT"],
  },
};

// 两个定位路由：路径 + 最小可用 body
const locateRoutes = {
  "定位·会话": { path: "locate-trace" },
  "定位·步骤": { path: "locate-step" },
};

const allRoutes = {
  ...Object.fromEntries(
    Object.entries(judgeRoutes).map(([label, spec]) => [label, spec.path]),
  ),
  ...Object.fromEntries(
    Object.entries(locateRoutes).map(([label, spec]) => [label, spec.path]),
  ),
};

test("10 个判断路由：mock 走通，信封字段序一致，issue 回退与专属字段映射都进提示词", async () => {
  const call = makeCall(loadConfig(credentials));
  for (const [label, { path, body, resultKeys, sentinels }] of Object.entries(judgeRoutes)) {
    const response = await call(`/api/assist/${path}`, {
      method: "POST",
      body: { issue: "SENTINEL_ISSUE 打开 Viewer 应前台打开", traceId: "t-1", source: "export", ...body },
    });
    assert.equal(response.status, 200, `${label} 应 200`);
    assert.equal(response.json.ok, true, `${label} 应 ok`);
    assert.deepEqual(Object.keys(response.json), SUCCESS_KEYS, `${label} 信封字段序`);
    for (const key of resultKeys) {
      assert.ok(key in response.json.result, `${label} result 应含 ${key}`);
    }
    assert.match(response.json.prompt.user, /SENTINEL_ISSUE/, `${label} body.issue 应回退到 issueBrief`);
    for (const sentinel of sentinels) {
      assert.match(response.json.prompt.user, new RegExp(sentinel), `${label} 专属字段 ${sentinel} 应进提示词`);
    }
  }
});

test("定位·会话：mock 走通，symptom/expected 兜底与取数都进提示词", async () => {
  const call = makeCall(loadConfig(credentials));
  const response = await call("/api/assist/locate-trace", {
    method: "POST",
    body: {
      sessionId: "s1",
      symptom: "SENTINEL_SYM 打开 Viewer 没有前台出现",
      expected: "SENTINEL_EXP 应前台打开",
      source: "export",
    },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.ok, true);
  assert.deepEqual(Object.keys(response.json), SUCCESS_KEYS);
  assert.ok("focus" in response.json.result);
  assert.ok("candidates" in response.json.result);
  assert.match(response.json.prompt.user, /SENTINEL_SYM/, "symptom 应兜底成要查的问题");
  assert.match(response.json.prompt.user, /SENTINEL_EXP/, "expected 应兜底成要查的问题");
});

test("定位·步骤：mock 走通，steps/requestPreview/outputPreview 映射都进提示词", async () => {
  const call = makeCall(loadConfig(credentials));
  const response = await call("/api/assist/locate-step", {
    method: "POST",
    body: {
      traceId: "t-1",
      issue: "SENTINEL_ISSUE 打开 Viewer 没有出现在前台",
      steps: assistSteps,
      requestPreview: "SENTINEL_REQ 打开 Viewer",
      outputPreview: "SENTINEL_OUT 已在后台打开",
      source: "export",
    },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.ok, true);
  assert.deepEqual(Object.keys(response.json), SUCCESS_KEYS);
  assert.ok("candidates" in response.json.result);
  assert.match(response.json.prompt.user, /SENTINEL_ISSUE/, "issue 应进提示词");
  assert.match(response.json.prompt.user, /已在后台打开/, "steps 摘要应进提示词");
  assert.match(response.json.prompt.user, /SENTINEL_REQ/, "requestPreview 应进提示词");
  assert.match(response.json.prompt.user, /SENTINEL_OUT/, "outputPreview 应进提示词");
});

test("12 个路由：未配置时一律 503 disabled", async () => {
  const call = makeCall(loadConfig({ DATA_SOURCE: "export" }));
  for (const [label, path] of Object.entries(allRoutes)) {
    const response = await call(`/api/assist/${path}`, {
      method: "POST",
      body: { traceId: "t-1", sessionId: "s1", issue: "不对", steps: assistSteps },
    });
    assert.equal(response.status, 503, `${label} 应 503`);
    assert.equal(response.json.ok, false, `${label} 应 ok:false`);
    assert.equal(response.json.code, "disabled", `${label} 应 disabled`);
  }
});

test("12 个路由：缺参时一律 400 bad_request，文案按节点区分", async () => {
  const call = makeCall(loadConfig(credentials));
  for (const [label, path] of Object.entries(allRoutes)) {
    const response = await call(`/api/assist/${path}`, {
      method: "POST",
      body: { issue: "打开 Viewer 应前台打开" },
    });
    assert.equal(response.status, 400, `${label} 应 400`);
    assert.equal(response.json.ok, false, `${label} 应 ok:false`);
    assert.equal(response.json.code, "bad_request", `${label} 应 bad_request`);
    const expected = path === "locate-trace" ? "缺少 sessionId。" : "缺少 traceId。";
    assert.equal(response.json.error, expected, `${label} 缺参文案`);
  }
});

test("12 个路由：配置版本过期时一律 409 config_changed", async () => {
  const call = makeCall(loadConfig(credentials));
  for (const [label, path] of Object.entries(allRoutes)) {
    const response = await call(`/api/assist/${path}`, {
      method: "POST",
      body: { configRevision: "stale", traceId: "t-1", sessionId: "s1", issue: "不对", steps: assistSteps },
    });
    assert.equal(response.status, 409, `${label} 应 409`);
    assert.equal(response.json.ok, false, `${label} 应 ok:false`);
    assert.equal(response.json.code, "config_changed", `${label} 应 config_changed`);
    assert.equal(response.json.error, "配置已重新加载，请重新开始本次核对。", `${label} 409 文案`);
  }
});

test("定位两路由：空材料时 404 not_found，文案按节点区分", async () => {
  const call = makeCall(loadConfig(credentials));
  const emptySession = await call("/api/assist/locate-trace", {
    method: "POST",
    body: { sessionId: "s-empty", issue: "不对", source: "export" },
  });
  assert.equal(emptySession.status, 404);
  assert.equal(emptySession.json.code, "not_found");
  assert.equal(emptySession.json.error, "当前会话没有可定位的 Trace。");

  const emptySteps = await call("/api/assist/locate-step", {
    method: "POST",
    body: { traceId: "t-1", issue: "不对", steps: [] },
  });
  assert.equal(emptySteps.status, 404);
  assert.equal(emptySteps.json.code, "not_found");
  assert.equal(emptySteps.json.error, "当前 Trace 没有可定位的步骤。");
});
