// 前端级联编排接入契约：客户端三函数存在，级联台走服务端编排并保留本地回退。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const client = readFileSync(
  new URL("../../apps/web/src/api/assistLocate.ts", import.meta.url),
  "utf8",
);
const desk = readFileSync(
  new URL("../../apps/web/src/pages/work/LlmCascadeDesk.tsx", import.meta.url),
  "utf8",
);
const nodes = readFileSync(
  new URL("../../apps/web/src/domain/cascade-judge-nodes.ts", import.meta.url),
  "utf8",
);

test("客户端提供启动/轮询/停止三个级联接口", () => {
  assert.match(client, /export async function startCascadeRun\(/);
  assert.match(client, /export async function fetchCascadeRun\(/);
  assert.match(client, /export async function stopCascadeRunRequest\(/);
  assert.match(client, /\/api\/assist\/cascade\/start/);
  assert.match(client, /\/api\/assist\/cascade\/\$\{encodeURIComponent\(runId\)\}/);
  assert.match(client, /\/stop\?/);
});

test("级联台默认走服务端编排，保留本地循环回退与停止清理", () => {
  assert.match(desk, /async function runCascadeLocal\(/);
  assert.match(desk, /async function runCascade\(/);
  assert.match(desk, /await startCascadeRun\(\{/);
  assert.match(desk, /nodeInputs: buildCascadeNodeInputs\(judgeDeps\)/);
  assert.match(desk, /await fetchCascadeRun\(started\.runId/);
  assert.match(desk, /await stopCascadeRunRequest\(started\.runId\)/);
  assert.match(desk, /return runCascadeLocal\(signal\)/);
});

test("节点材料输入构造含 10 个节点（含旁挂 D2S）", () => {
  for (const id of ["D1", "H1", "H1A", "H2", "H3", "D2", "H4", "H4E", "E1", "D2S"]) {
    assert.match(nodes, new RegExp(`\\n\\s+${id}: \\{`), `缺少节点 ${id}`);
  }
});
