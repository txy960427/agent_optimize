import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import { transformWithOxc } from '../../apps/web/node_modules/vite/dist/node/index.js';

// 修复路由：候选对象 → DEBUG 可修性映射（生效徽标已随对照验证下线）。
// TDD 依据 docs/product/DEBUG-CONSOLE-INTEGRATION-PLAN.md §2 与 Step 2/3。

const source = await fs.readFile(new URL('../../apps/web/src/domain/fix-route.ts', import.meta.url), 'utf8');
const { code: compiled } = await transformWithOxc(source, 'fix-route.ts');
const { fixRouteForCandidate } = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled).toString('base64')
);

test('可修候选：prompt/skill/tool 给出修复入口与对象说明', () => {
  for (const [candidate, kind] of [['prompt', 'prompt'], ['skill', 'skill'], ['tool', 'tool']]) {
    const route = fixRouteForCandidate(candidate);
    assert.equal(route.candidateId, candidate);
    assert.equal(route.fixable, true);
    assert.equal(route.kind, kind);
    assert.ok(route.artifact.length > 0, `${candidate} 应有修复对象说明`);
  }
  // 带 @ 前缀的决策表标识归一为同一候选。
  assert.deepEqual(fixRouteForCandidate('@prompt'), fixRouteForCandidate('prompt'));
});

test('修复对象说明对应 DEBUG 侧实际载体', () => {
  assert.match(fixRouteForCandidate('prompt').artifact, /system_prompt|agent\.yaml/);
  assert.match(fixRouteForCandidate('skill').artifact, /SKILL\.md|skills/);
  assert.match(fixRouteForCandidate('tool').artifact, /工具描述/);
});

test('不可修候选：边界提示 + 章节指引，无修复入口', () => {
  const expectations = [
    ['memory', 'context'],
    ['model', 'model'],
    ['environment', 'runtime'],
    ['architecture', 'runtime'],
  ];
  for (const [candidate, chapter] of expectations) {
    const route = fixRouteForCandidate(candidate);
    assert.equal(route.fixable, false, `${candidate} 不应给修复入口`);
    assert.equal(route.kind, undefined);
    assert.ok(route.boundary && route.boundary.length > 0, `${candidate} 应有边界提示`);
    assert.equal(route.chapter, chapter);
  }
  // memory 是「间接可影响」，提示里要点明经 mode/skill 间接影响。
  assert.match(fixRouteForCandidate('memory').boundary, /间接/);
});

test('未知或空候选返回 null，不误给入口', () => {
  assert.equal(fixRouteForCandidate(null), null);
  assert.equal(fixRouteForCandidate(undefined), null);
  assert.equal(fixRouteForCandidate(''), null);
  assert.equal(fixRouteForCandidate('nope'), null);
});
