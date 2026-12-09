import test from "node:test";
import assert from "node:assert/strict";
import { readChatCompletion } from "../../services/api/assist-locate.mjs";
test("模型参数：指定模型、可省略温度、输出长度和重试次数进入真实请求", async () => {
  const original = globalThis.fetch;
  let count = 0;
  let body;
  try {
    globalThis.fetch = async (_url, options) => {
      count++;
      body = JSON.parse(options.body);
      if (count === 1)
        throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: "ok" } }] }),
      };
    };
    const config = {
      assist: {
        mode: "live",
        baseUrl: "http://local.test",
        apiKey: "test",
        model: "chosen-model",
        settings: {},
        temperature: null,
        maxOutputTokens: 123,
        retryCount: 1,
        timeoutMs: 2000,
      },
    };
    assert.equal(
      (await readChatCompletion(config, { system: "sys", user: "usr" })).text,
      "ok",
    );
    assert.equal(count, 2);
    assert.equal(body.model, "chosen-model");
    assert.equal(body.max_tokens, 123);
    assert.ok(!Object.hasOwn(body, "temperature"));
    count = 0;
    config.assist.retryCount = 0;
    await assert.rejects(() =>
      readChatCompletion(config, { system: "sys", user: "usr" }),
    );
    assert.equal(count, 1);
  } finally {
    globalThis.fetch = original;
  }
});
