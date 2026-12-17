// 共享层手写 .d.mts 对账：.mjs 实际运行时导出 ↔ .d.mts 运行时声明，双向 diff。
// 背景：声明同步靠人，上轮清理发生过两起事故——漏删声明（.d.mts 谎报已删常量）、
// 计算属性消费误判（mod[`DEFAULT_...`] 取导出，静态扫描盲区）。本测试堵第一类；
// 第二类仍由提示词快照兜底（measure-node-inputs --dump 逐字节对比）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SHARED = path.resolve(import.meta.dirname, "../../packages/shared");

// .d.mts 只认运行时声明（const/function/class 与 re-export 列表、default）；
// type/interface 是纯类型，JS 运行时无从对照，跳过。
function declaredRuntimeNames(text) {
  const names = new Set();
  for (const m of text.matchAll(/^[ \t]*export\s+(?:declare\s+)?(?:async\s+)?(?:const|function|class)\s+([A-Za-z_$][\w$]*)/gm)) {
    names.add(m[1]);
  }
  for (const m of text.matchAll(/^[ \t]*export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(",")) {
      const seg = part.trim().split(/\s+as\s+/);
      const exported = seg[seg.length - 1].trim();
      if (exported) names.add(exported);
    }
  }
  if (/^[ \t]*export\s+default\b/m.test(text)) names.add("default");
  return names;
}

const pairs = readdirSync(SHARED)
  .filter((f) => f.endsWith(".mjs"))
  .filter((f) => existsSync(path.join(SHARED, f.replace(/\.mjs$/, ".d.mts"))));

assert.ok(pairs.length >= 20, `共享层 .mjs↔.d.mts 配对数异常：${pairs.length}（预期 23 对左右）`);

for (const file of pairs) {
  test(`${file} ↔ .d.mts 声明对账`, async () => {
    const mod = await import(pathToFileURL(path.join(SHARED, file)).href);
    const actual = new Set(Object.keys(mod));
    const declared = declaredRuntimeNames(
      readFileSync(path.join(SHARED, file.replace(/\.mjs$/, ".d.mts")), "utf8"),
    );
    const missing = [...actual].filter((n) => !declared.has(n));
    const stale = [...declared].filter((n) => !actual.has(n));
    assert.deepEqual(
      missing,
      [],
      `${file} 有运行时导出未声明：${missing.join(", ")}（.d.mts 漏声明 → TS 侧看不到该导出）`,
    );
    assert.deepEqual(
      stale,
      [],
      `${file} 的 .d.mts 有多余声明：${stale.join(", ")}（声明谎报已删除的导出）`,
    );
  });
}
