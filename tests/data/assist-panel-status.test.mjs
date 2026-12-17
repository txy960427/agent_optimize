// 审查修复 #5 的合同测试：定位面板与判断面板不再各自请求 /api/assist/status——
// 10 个判断面板 + 2 个定位面板同屏时曾发出最多 12 个相同 GET（status GET 虽
// 豁免限流，纯冗余）。状态统一走 useAssistRuntime 单例（ensureAssistRuntime
// 按 pending 去重，同屏只发一次）。级联台保留自己的取数：挂载失败要上报错误、
// 起跑前要新鲜度检查，语义与面板不同。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("定位/判断面板不各自请求 status，统一走 runtime 单例", async () => {
  for (const file of [
    "apps/web/src/components/AssistLocatePanel.tsx",
    "apps/web/src/pages/work/AssistJudgePanel.tsx",
  ]) {
    const source = await fs.readFile(path.join(root, file), "utf8");
    assert.doesNotMatch(
      source,
      /fetchAssistStatus/,
      `${file} 不应再直接请求 status（走 runtime 单例）`,
    );
    assert.match(source, /useAssistRuntime/, `${file} 应使用 useAssistRuntime`);
  }
});
