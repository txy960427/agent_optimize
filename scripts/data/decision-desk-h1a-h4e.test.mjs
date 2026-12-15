import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  server: { middlewareMode: true },
  appType: "custom",
});

try {
  const {
    deskHistoryActionBreakdown,
    deskToolRuntimeBreakdown,
    deskEnvironmentBreakdown,
  } = await server.ssrLoadModule("/src/domain/decision-desk.ts");

  test("H1A breakdown：识别取回类调用并旁证历史是否空", () => {
    const breakdown = deskHistoryActionBreakdown({
      input: [
        { role: "system", content: "rules" },
        { role: "user", content: "当前问题" },
      ],
      output: {
        messages: [
          {
            role: "assistant",
            content: "",
            tool_calls: [
              {
                id: "c1",
                function: {
                  name: "memory_search",
                  arguments: "{\"q\":\"患者\"}",
                },
              },
              {
                id: "c2",
                function: { name: "open_viewer", arguments: "{\"id\":1}" },
              },
            ],
          },
        ],
      },
      stepResults: [
        { id: "r1", name: "memory_search", text: "[]" },
        { id: "r2", name: "open_viewer", text: "ok" },
      ],
    });
    assert.equal(breakdown.historyEmpty, true);
    assert.ok(breakdown.calls.some((call) => call.retrievalLike));
    assert.match(breakdown.summary, /取回|调用/);
  });

  test("H4E breakdown：失败调用 + 运行线索 + priorReason", () => {
    const breakdown = deskToolRuntimeBreakdown(
      {
        input: [],
        output: {
          messages: [
            {
              role: "assistant",
              content: "",
              tool_calls: [
                {
                  id: "c1",
                  function: {
                    name: "open_viewer",
                    arguments: "{\"id\":1}",
                  },
                },
              ],
            },
          ],
        },
        stepResults: [
          {
            id: "r1",
            name: "open_viewer",
            text: "permission denied: sandbox",
          },
        ],
        stepObservations: [
          {
            id: "obs-1",
            name: "tool_run",
            type: "SPAN",
            level: "ERROR",
            statusMessage: "sandbox denied",
            output: "permission denied",
            metadata: {},
          },
        ],
      },
      "工具返回失败",
    );
    assert.match(breakdown.priorReason, /失败/);
    assert.ok(breakdown.calls.length >= 1);
    assert.ok(breakdown.environmentClues.length >= 1);
  });

  test("失败线索关键词只扫输出头部：超长成功返回深处碰巧含关键词不算线索", () => {
    const deep = deskEnvironmentBreakdown({
      stepObservations: [
        {
          id: "obs-big",
          name: "search_patients",
          type: "TOOL",
          level: "DEFAULT",
          statusMessage: "",
          output: `${"A".repeat(2500)} network timeout`,
          metadata: {},
        },
      ],
      traceObservations: [],
    });
    assert.equal(deep.failureHints.length, 0);
    const head = deskEnvironmentBreakdown({
      stepObservations: [
        {
          id: "obs-head",
          name: "search_patients",
          type: "TOOL",
          level: "DEFAULT",
          statusMessage: "",
          output: "network timeout while searching",
          metadata: {},
        },
      ],
      traceObservations: [],
    });
    assert.equal(head.failureHints.length, 1);
  });

  test("H4E：失败线索与配对调用返回同源时不重复带全文", () => {
    const fullText = "connection refused: network down";
    const breakdown = deskToolRuntimeBreakdown({
      input: [],
      output: {
        messages: [
          {
            role: "assistant",
            content: "",
            tool_calls: [
              { id: "c1", function: { name: "search_all", arguments: "{}" } },
            ],
          },
        ],
      },
      stepResults: [{ id: "obs-9", name: "search_all", text: fullText }],
      stepObservations: [
        {
          id: "obs-9",
          name: "search_all",
          type: "TOOL",
          level: "DEFAULT",
          statusMessage: "",
          output: fullText,
          metadata: {},
        },
      ],
    });
    // 配对调用返回保留全文；线索只留命中标记，不再重复带
    assert.equal(breakdown.calls[0].result.text, fullText);
    const clue = breakdown.environmentClues.find((item) => /search_all/.test(item.name));
    assert.ok(clue);
    assert.match(clue.text, /不重复带/);
  });
} finally {
  await server.close();
}
