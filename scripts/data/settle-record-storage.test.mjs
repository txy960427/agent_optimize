import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
const server = await createServer({
  root: new URL("../../apps/web", import.meta.url).pathname.replace(
    /^\/([A-Z]:)/i,
    "$1",
  ),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
const storage = await server.ssrLoadModule(
  "/src/domain/settle-record-storage.ts",
);
await server.close();

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

const record = (over = {}) => ({
  id: "inv-1",
  traceId: "trace-1",
  stage: 3,
  updatedAt: "2026-12-11T10:00:00.000Z",
  issueBrief: "答非所问",
  gateAnswer: "no",
  answers: { H4: "no", H4E: "yes" },
  decisionNotes: { H4: "能力缺口", H4E: "归工具" },
  ...over,
});

test("空缓存读取返回空数组与空记录", () => {
  const memory = memoryStorage();
  assert.deepEqual(storage.readTraceRecords(memory), []);
  assert.equal(storage.readTraceRecord("trace-1", memory), null);
});

test("保存已生成记录后按 Trace 读回，结论字段完整", () => {
  const memory = memoryStorage();
  assert.equal(storage.saveTraceRecord(record(), memory), true);
  const saved = storage.readTraceRecord("trace-1", memory);
  assert.equal(saved.id, "inv-1");
  assert.equal(saved.stage, 3);
  assert.equal(saved.gateAnswer, "no");
  assert.equal(saved.answers.H4E, "yes");
  assert.equal(saved.decisionNotes.H4, "能力缺口");
});

test("修复/验证字段不进缓存：排查记录只保留排查结论", () => {
  const memory = memoryStorage();
  storage.saveTraceRecord(
    record({
      fixAction: { kind: "tool", artifact: "工具描述", version: "v0003", note: "", at: "2026-12-11T11:00:00.000Z" },
      verificationResult: "对照验证：标记串已出现在 after 模型输入",
      verification: "固定任务只改一个候选对象",
    }),
    memory,
  );
  const saved = storage.readTraceRecord("trace-1", memory);
  assert.equal(saved.fixAction, undefined);
  assert.equal(saved.verificationResult, undefined);
  assert.equal(saved.verification, undefined);
  assert.equal(saved.answers.H4E, "yes");
});

test("同 Trace 再次生成覆盖，只留最新一次", () => {
  const memory = memoryStorage();
  storage.saveTraceRecord(record(), memory);
  storage.saveTraceRecord(
    record({ id: "inv-2", updatedAt: "2026-12-11T12:00:00.000Z" }),
    memory,
  );
  const saved = storage.readTraceRecord("trace-1", memory);
  assert.equal(saved.id, "inv-2");
  assert.equal(storage.readTraceRecords(memory).length, 1);
});

test("未生成（stage<3）不写入，也不覆盖已有记录", () => {
  const memory = memoryStorage();
  assert.equal(storage.saveTraceRecord(record({ stage: 2 }), memory), false);
  assert.equal(storage.readTraceRecord("trace-1", memory), null);
  storage.saveTraceRecord(record(), memory);
  storage.saveTraceRecord(record({ id: "inv-draft", stage: 1 }), memory);
  assert.equal(storage.readTraceRecord("trace-1", memory).id, "inv-1");
});

test("缓存副本去掉原文与密钥字段", () => {
  const memory = memoryStorage();
  storage.saveTraceRecord(
    record({
      observations: [{ id: "obs", input: "全文" }],
      rawInput: { secret: "do-not-keep" },
      apiKey: "sk-test",
    }),
    memory,
  );
  const saved = storage.readTraceRecord("trace-1", memory);
  assert.equal(saved.observations, undefined);
  assert.equal(saved.rawInput, undefined);
  assert.equal(saved.apiKey, undefined);
  assert.equal(saved.answers.H4E, "yes");
  assert.doesNotMatch(JSON.stringify(saved), /sk-test|do-not-keep|全文/);
});

test("坏 JSON 或版本不符按空缓存处理", () => {
  const memory = memoryStorage();
  memory.setItem(storage.SETTLE_RECORD_STORAGE_KEY, "not-json");
  assert.deepEqual(storage.readTraceRecords(memory), []);
  memory.setItem(
    storage.SETTLE_RECORD_STORAGE_KEY,
    JSON.stringify({ version: 99, records: { "trace-1": record() } }),
  );
  assert.deepEqual(storage.readTraceRecords(memory), []);
});

test("removeTraceRecord 清除对应 Trace，未存在时不报错", () => {
  const memory = memoryStorage();
  storage.saveTraceRecord(record(), memory);
  storage.removeTraceRecord("trace-none", memory);
  assert.equal(storage.readTraceRecord("trace-1", memory).id, "inv-1");
  storage.removeTraceRecord("trace-1", memory);
  assert.equal(storage.readTraceRecord("trace-1", memory), null);
});

test("不同 Trace 各自保留最新一次", () => {
  const memory = memoryStorage();
  storage.saveTraceRecord(record({ traceId: "trace-a", id: "inv-a1" }), memory);
  storage.saveTraceRecord(record({ traceId: "trace-b", id: "inv-b1" }), memory);
  storage.saveTraceRecord(record({ traceId: "trace-a", id: "inv-a2" }), memory);
  assert.equal(storage.readTraceRecords(memory).length, 2);
  assert.equal(storage.readTraceRecord("trace-a", memory).id, "inv-a2");
  assert.equal(storage.readTraceRecord("trace-b", memory).id, "inv-b1");
});
