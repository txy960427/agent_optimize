import test from 'node:test';
import assert from 'node:assert/strict';
import { exportInvestigationBundle, parseInvestigationBundle, sanitizeInvestigation } from '@agent-optimize/shared/investigation-transfer.mjs';

const sample = {
  id: 'inv-1',
  traceId: 'trace-1',
  sourceFingerprint: 'abc',
  issueBrief: '答非所问',
  expected: '应调用检索',
  answers: { H1: 'no' },
  notes: { H1: '没有检索' },
  candidateLoops: [1],
  observations: [{ id: 'obs', input: '全文' }],
  rawInput: { secret: 'do-not-keep' },
  apiKey: 'sk-test',
  fixAction: { kind: 'tool', version: 'v0003', note: '改了描述' },
  verificationResult: '对照验证：标记串已出现',
  verification: '固定任务只改一个候选对象',
};

test('导出排查 JSON 保留结论和指纹，去掉原文与密钥', () => {
  const bundle = exportInvestigationBundle([sample]);
  assert.equal(bundle.schemaVersion, 1);
  assert.equal(bundle.investigations.length, 1);
  const item = bundle.investigations[0];
  assert.equal(item.traceId, 'trace-1');
  assert.equal(item.sourceFingerprint, 'abc');
  assert.equal(item.issueBrief, '答非所问');
  assert.equal(item.answers.H1, 'no');
  assert.equal(item.observations, undefined);
  assert.equal(item.rawInput, undefined);
  assert.equal(item.apiKey, undefined);
  const text = JSON.stringify(bundle);
  assert.doesNotMatch(text, /sk-test|do-not-keep|全文/);
});

test('导出与净化都丢弃修复/验证字段：排查记录只保留排查结论', () => {
  const bundle = exportInvestigationBundle([sample]);
  const item = bundle.investigations[0];
  assert.equal(item.fixAction, undefined);
  assert.equal(item.verificationResult, undefined);
  assert.equal(item.verification, undefined);
  const clean = sanitizeInvestigation(sample);
  assert.equal(clean.fixAction, undefined);
  assert.equal(clean.verificationResult, undefined);
  assert.equal(clean.verification, undefined);
});

test('导入后仍无原文，指纹保留给打开 Trace 时复核', () => {
  const raw = JSON.stringify({
    schemaVersion: 1,
    investigations: [sample],
  });
  const parsed = parseInvestigationBundle(raw);
  assert.equal(parsed.droppedEmbeddedTrace, true);
  assert.equal(parsed.investigations[0].sourceFingerprint, 'abc');
  assert.equal(parsed.investigations[0].observations, undefined);
  assert.throws(() => parseInvestigationBundle('{"schemaVersion":1}'), /investigations/);
});

test('sanitizeInvestigation 单条净化：保留结论，去掉原文与密钥', () => {
  const clean = sanitizeInvestigation(sample);
  assert.equal(clean.traceId, 'trace-1');
  assert.equal(clean.sourceFingerprint, 'abc');
  assert.equal(clean.answers.H1, 'no');
  assert.equal(clean.observations, undefined);
  assert.equal(clean.rawInput, undefined);
  assert.equal(clean.apiKey, undefined);
  assert.throws(() => sanitizeInvestigation(null), /对象/);
  assert.throws(() => sanitizeInvestigation([sample]), /对象/);
});
