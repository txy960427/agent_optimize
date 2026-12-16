// 审查修复 #3 的合同测试：设置页「全部 N 项辅助能力共用」的 N 必须取自
// ASSIST_CAPABILITIES.length，不允许硬编码数字——上次新增辅助节点时文案从
// 9 过期（实际 12 项）就是硬编码所致。取自能力清单后加节点文案自动跟上。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ASSIST_CAPABILITIES } from "@agent-optimize/shared/assist-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const page = () =>
  fs.readFile(
    path.join(root, "apps/web/src/pages/settings/AssistSettingsPage.tsx"),
    "utf8",
  );

test("设置页能力计数取自 ASSIST_CAPABILITIES，不再硬编码", async () => {
  const source = await page();
  assert.match(
    source,
    /ASSIST_CAPABILITIES\.length/,
    "应引用 ASSIST_CAPABILITIES.length 派生计数",
  );
  assert.doesNotMatch(
    source,
    /全部 \d+ 项/,
    "不允许硬编码「全部 N 项」（上次因此过期成 9 项）",
  );
});

test("能力清单当前 12 项（防意外增删；增删节点时同步改这里与设置页文案）", () => {
  assert.equal(ASSIST_CAPABILITIES.length, 12);
});
