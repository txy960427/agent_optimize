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
} finally {
  await server.close();
}
