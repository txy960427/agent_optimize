import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import { transformWithOxc } from '../../apps/web/node_modules/vite/dist/node/index.js';

// Use the web build's transformer, including on supported Node 20.
const source = await fs.readFile(new URL('../../apps/web/src/domain/data.ts', import.meta.url), 'utf8');
const { code: compiled } = await transformWithOxc(source, 'data.ts');
const { deriveDecision, decisionTarget, decisionBranches } = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled).toString('base64')
);
const complete = { complete: 'yes', precise: 'yes', consistent: 'yes' };
const incomplete = { ...complete, complete: 'no' };

test('三项输入都明确满足才进入模型分支', () => {
  for (const input of [{}, { complete: 'yes', precise: 'yes' }, { ...complete, consistent: '' }]) {
    const result = deriveDecision(input, { D2: 'no' });
    assert.equal(result.candidate, null);
    assert.equal(result.pending, true);
  }
  assert.equal(deriveDecision(complete, {}).current, 'E1');
  assert.equal(deriveDecision({ ...complete, extra: 'no' }, {}).current, 'E1');
});

test('任一不满足可核对Harness，同时保留未决项', () => {
  const result = deriveDecision({ complete: 'no', precise: '', consistent: 'unknown' }, {});
  assert.equal(result.current, 'H1');
  assert.equal(result.candidate, null);
});

test('终点路线遵循同一份分支规则（含 H1A/H4E）', () => {
  const cases = [
    [incomplete, { H1: 'no', H1A: 'yes' }, 'memory'],
    [incomplete, { H1: 'yes', H2: 'no' }, 'prompt'],
    [incomplete, { H1: 'yes', H2: 'yes', H3: 'no' }, 'skill'],
    [incomplete, { H1: 'yes', H2: 'yes', H3: 'yes', H4: 'no', H4E: 'yes' }, 'tool'],
    [incomplete, { H1: 'yes', H2: 'yes', H3: 'yes', H4: 'no', H4E: 'no' }, 'environment'],
    [incomplete, { H1: 'yes', H2: 'yes', H3: 'yes', H4: 'yes' }, 'architecture'],
    [complete, { E1: 'yes', D2: 'no' }, 'model'],
    [complete, { E1: 'no' }, 'environment'],
    // D2 是 → 回核工具执行（H4）；H4 是 → 架构
    [complete, { E1: 'yes', D2: 'yes', H4: 'yes' }, 'architecture'],
    // 历史否且未见取回 → 模型判断
    [incomplete, { H1: 'no', H1A: 'no', D2: 'no' }, 'model'],
  ];
  for (const [input, answers, candidate] of cases) {
    const result = deriveDecision(input, answers);
    assert.equal(result.candidate, candidate);
    for (let index = 0; index < result.path.length; index++) {
      const item = result.path[index];
      const expected = result.path[index + 1]?.id ?? '@' + candidate;
      assert.equal(decisionTarget(item.id, item.answer), expected);
    }
  }
  // D1 + 8 decisionNodes；每节点 yes/no 各一条
  assert.equal(decisionBranches.length * 2, 18);
});

test('证据不足停止，旧分支答案不改变当前路线', () => {
  const result = deriveDecision(complete, { E1: 'yes', D2: 'unknown', H1: 'no' });
  assert.equal(result.pending, true);
  assert.equal(result.candidate, null);
  assert.deepEqual(result.path.map(item => item.id), ['D1', 'E1', 'D2']);
});

test('旧档「不适用」一律按「是」路由', () => {
  assert.equal(
    deriveDecision(incomplete, {
      H1: 'yes',
      H2: 'yes',
      H3: 'na',
      H4: 'no',
      H4E: 'yes',
    }).candidate,
    'tool',
  );
  // H1 旧档 na 按是 → 停在 H2 待答
  const h1na = deriveDecision(incomplete, { H1: 'na' });
  assert.equal(h1na.candidate, null);
  assert.equal(h1na.pending, false);
  assert.equal(h1na.current, 'H2');
  assert.deepEqual(h1na.path.map(item => item.id), ['D1', 'H1']);
  // D2 旧档 na 按是 → 停在 H4 待答
  const d2na = deriveDecision(complete, { D2: 'na', E1: 'yes' });
  assert.equal(d2na.candidate, null);
  assert.equal(d2na.pending, false);
  assert.equal(d2na.current, 'H4');
  assert.deepEqual(d2na.path.map(item => item.id), ['D1', 'E1', 'D2']);
  assert.equal(decisionTarget('missing', 'yes'), null);
});
