import test from "node:test";
import assert from "node:assert/strict";
import * as service from "../../services/api/assist-locate.mjs";
import { loadConfig } from "../../services/api/config.mjs";
import { summarizeDecisionMaterials } from "@agent-optimize/shared/assist-decision.mjs";
import { summarizeExecutionMaterials } from "@agent-optimize/shared/assist-execution.mjs";

const config = loadConfig({DATA_SOURCE:"export", ASSIST_LLM_MODE:"mock", ASSIST_LLM_MODEL:"source-test"});
test("材料适配保留原始路径，调用的说明与返回各有真实来源", () => {
  const breakdown={tools:[{kind:"tool",label:"open",text:"工具原文",sourcePath:"input.tools[0]"}],calls:[{name:"open",argsText:"{}",sourcePath:"output.calls[0]",catalog:{text:"工具原文",sourcePath:"input.tools[0]"},result:{text:"已打开",sourcePath:"observation:result-1"}}]};
  const decision=summarizeDecisionMaterials(breakdown);
  const execution=summarizeExecutionMaterials(breakdown);
  assert.equal(decision.tools[0].sourcePath,"input.tools[0]");
  assert.equal(decision.decision.calls[0].sourcePath,"output.calls[0]");
  assert.equal(execution.calls[0].fieldOrigins.resultText,"observation:result-1");
});
for (const [name, judge] of [["D2", service.judgeDecisionInput], ["H4", service.judgeExecutionInput]]) {
  test(`${name} 一次调用返回已校验引用，错误引用保留结论并阻止采纳`, async () => {
    let calls = 0;
    for (const invalid of [false, true]) {
      const response = await judge({ config, traceId:"trace-1", issueBrief:"打开配置", materials:{
        tools:[{label:"open_config",text:"只打开配置，不保存。"}],
        decision:{reply:"已打开",calls:[]}, calls:[{name:"open_config",argsText:"{}",catalogText:"只打开配置，不保存。",resultText:"已打开",status:"returned"}],
      }, chat: async (_config, prompt) => {
        calls++;
        const sourceId = /"sourceId":\s*"([^"]+)"/.exec(prompt.user)?.[1];
        assert.ok(sourceId, "模型实际收到材料编号");
        return {mock:false, text:JSON.stringify({version:3,decision:"yes",reason:"调用符合要求",selectionFault:null,askUser:null,references:[{sourceId:invalid?"forged":sourceId,quote:null}]})};
      }});
      assert.equal(response.ok,true);
      assert.equal(response.citationContext?.state,invalid?"needs_review":"ready");
      assert.equal(response.value.references.length,1);
      assert.equal(typeof response.prompt?.system, "string");
      assert.equal(typeof response.prompt?.user, "string");
      assert.match(response.prompt.user, /打开配置/);
      assert.ok(response.timings.prepareMs>=0);
      assert.ok(response.timings.modelMs>=0);
      assert.ok(response.timings.validationMs>=0);
      assert.ok(response.timings.totalMs>=response.timings.modelMs);
    }
    assert.equal(calls,2,"每次判断只调用一次模型，不重试修复引用");
  });
}

for (const [kind, fn, input] of [
  ["Trace", service.locateSessionTrace, {sessionId:"session-1", traces:[{id:"t1",input:"打开配置",output:"失败",errorCount:1}]}],
  ["步骤", service.locateTraceStep, {traceId:"t1", steps:[{index:1,positionKey:"step1",name:"打开配置",textPreview:"操作失败",errorCount:1}]}],
]) {
  test(`定位${kind} 每个候选都有独立来源，来源仅含模型看过的摘要`, async () => {
    const response = await fn({config,issue:"应打开配置",...input});
    assert.equal(response.ok,true);
    assert.ok(response.value.candidates[0].references.length);
    assert.equal(response.citationContext.state,"ready");
    assert.equal(response.citationContext.resolutions[0].candidateIndex,0);
    assert.ok(response.citationContext.sources.some(s => s.coverage === "summary"));
    assert.equal(typeof response.prompt?.system, "string");
    assert.equal(typeof response.prompt?.user, "string");
    assert.match(response.prompt.user, /应打开配置/);
  });
}
