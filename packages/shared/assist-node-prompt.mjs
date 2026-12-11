import { readGatePromptConfig } from "./assist-gate.mjs";
import { readHistoryPromptConfig } from "./assist-history.mjs";
import { readHistoryActionPromptConfig } from "./assist-history-action.mjs";
import { readAssemblyPromptConfig } from "./assist-assembly.mjs";
import { readSelectionPromptConfig } from "./assist-selection.mjs";
import { readExecutionPromptConfig } from "./assist-execution.mjs";
import { readToolRuntimePromptConfig } from "./assist-tool-runtime.mjs";
import { readDecisionPromptConfig } from "./assist-decision.mjs";
import { readEnvironmentPromptConfig } from "./assist-environment.mjs";
import { readHarnessSpacePromptConfig } from "./assist-harness-space.mjs";

const readers = {
  D1: readGatePromptConfig,
  H1: readHistoryPromptConfig,
  H1A: readHistoryActionPromptConfig,
  H2: readAssemblyPromptConfig,
  H3: readSelectionPromptConfig,
  H4: readExecutionPromptConfig,
  H4E: readToolRuntimePromptConfig,
  D2: readDecisionPromptConfig,
  D2S: readHarnessSpacePromptConfig,
  E1: readEnvironmentPromptConfig,
};

/** 级联沿用单点判断的本机提示词；默认配置交给服务端处理。 */
export function readNodePromptOverride(storage, nodeId) {
  if (!Object.hasOwn(readers, nodeId)) return undefined;
  const prompt = readers[nodeId](storage);
  return prompt.source === "local"
    ? { system: prompt.system, userTemplate: prompt.userTemplate }
    : undefined;
}
