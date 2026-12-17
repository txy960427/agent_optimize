// 确定性导出交叉引用审查（只读，不改动任何业务代码）：
// 1) 零引用导出（死代码候选）——非白名单命中时退出码 1，可接 CI
// 2) 仅自身内部使用的导出（export 关键字多余）
// 3) 仅测试引用的导出（生产零引用）
// 4) 从任何 import 都不可达的源文件
// 方法：单遍读入全部代码文件，每文件一次性抽出标识符集合，按名字做跨文件引用分类——
// 同样的输入必然得到同样的输出（取代旧版逐名正则扫描）。
// 白名单（有意保留，勿报）：
// - 计算属性消费：assist-settings.mjs 用 mod[`DEFAULT_${prefix}_USER_TEMPLATE`] 取
//   3 个节点的默认用户模板，标识符从不字面出现（静态扫描盲区，由提示词快照兜底）。
// - 字符串假导出：assist-source-ui.test.mjs 在字符串里构造虚拟模块代码，其中的
//   export 字样不是真导出。
// 运行：node scripts/audit-unused-exports.mjs
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

// ---------- 白名单 ----------
// 计算属性消费的导出：视为生产在用（消费点 assist-settings.mjs 的 mod[`DEFAULT_...`]）。
const COMPUTED_ACCESS_USED = new Set([
  "DEFAULT_ENVIRONMENT_USER_TEMPLATE",
  "DEFAULT_EXECUTION_USER_TEMPLATE",
  "DEFAULT_HISTORY_USER_TEMPLATE",
]);
// 字符串里的假导出：不当作导出扫描。
const FALSE_EXPORTS = new Set(["renderToStaticMarkup"]);

// ---------- 读入与标识符集合 ----------
const codeFiles = []; // { path: 仓库根相对正斜杠路径, text, ids: Set<标识符> }
function walk(absDir) {
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    if (["node_modules", "dist", ".git", ".zcode", ".vscode", "jscpd-report", "audit-baseline"].includes(entry.name)) continue;
    const abs = join(absDir, entry.name);
    if (entry.isDirectory()) walk(abs);
    else if (/\.(mjs|mts|ts|tsx)$/.test(entry.name) && !/\.d\.[cm]?ts$/.test(entry.name)) {
      const text = readFileSync(abs, "utf8");
      codeFiles.push({
        path: relative(ROOT, abs).replace(/\\/g, "/"),
        text,
        ids: new Set(text.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) ?? []),
      });
    }
  }
}
for (const dir of ["apps/web/src", "services", "packages", "scripts", "tests"]) {
  walk(join(ROOT, dir));
}
// vite 配置会 import services/api 的插件，也算引用方
{
  const text = readFileSync(join(ROOT, "apps/web/vite.config.ts"), "utf8");
  codeFiles.push({
    path: "apps/web/vite.config.ts",
    text,
    ids: new Set(text.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) ?? []),
  });
}
const byPath = new Map(codeFiles.map((f) => [f.path, f]));

// ---------- 1. 导出交叉引用 ----------
const EXPORT_RE = /^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z0-9_$]+)/gm;
const EXPORT_LIST_RE = /^export\s*\{([^}]*)\}(?:\s*from\s*["']([^"']+)["'])?/gm;
const targets = codeFiles.filter(
  (f) =>
    /^packages\/shared\/[^/]+\.mjs$/.test(f.path) ||
    /^services\/api\/[^/]+\.mjs$/.test(f.path) ||
    /^apps\/web\/src\/.+\.(ts|tsx)$/.test(f.path),
);
const rows = [];
for (const t of targets) {
  const names = new Set();
  let m;
  EXPORT_RE.lastIndex = 0;
  while ((m = EXPORT_RE.exec(t.text))) names.add(m[1]);
  EXPORT_LIST_RE.lastIndex = 0;
  while ((m = EXPORT_LIST_RE.exec(t.text))) {
    if (m[2]) continue; // re-export from 其他模块：名字属于源模块，不重复计
    for (const part of m[1].split(",")) {
      const name = part.split(/\s+as\s+/).pop().trim();
      if (/^[A-Za-z0-9_$]+$/.test(name)) names.add(name);
    }
  }
  // 自身内部使用判定：去掉所有 export 行后再取标识符（否则定义行本身就含名字）
  const internalIds = new Set(
    t.text.replace(/^export\s+.*$/gm, "").match(/[A-Za-z_$][A-Za-z0-9_$]*/g) ?? [],
  );
  for (const name of names) {
    if (FALSE_EXPORTS.has(name)) continue;
    const refs = [];
    if (COMPUTED_ACCESS_USED.has(name)) {
      refs.push("packages/shared/assist-settings.mjs（计算属性消费）");
    }
    for (const f of codeFiles) {
      if (f.path === t.path) continue;
      if (f.ids.has(name)) refs.push(f.path);
    }
    const prodRefs = refs.filter((p) => !p.startsWith("scripts/") && !p.startsWith("tests/"));
    const testRefs = refs.filter((p) => p.startsWith("scripts/") || p.startsWith("tests/"));
    rows.push({ file: t.path, name, prodRefs, testRefs, internal: internalIds.has(name) });
  }
}
const dead = rows.filter(
  (r) => r.prodRefs.length === 0 && r.testRefs.length === 0 && !r.internal,
);
const exportOnlyInternal = rows.filter(
  (r) => r.prodRefs.length === 0 && r.testRefs.length === 0 && r.internal,
);
const testOnlyInternal = rows.filter(
  (r) => r.prodRefs.length === 0 && r.testRefs.length > 0 && r.internal,
);
const testOnlyDead = rows.filter(
  (r) => r.prodRefs.length === 0 && r.testRefs.length > 0 && !r.internal,
);

// ---------- 2. 不可达文件 ----------
const SPEC_RE = /(?:from\s*|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']/g;
const BARE_IMPORT_RE = /^import\s*["']([^"']+)["']/gm; // 副作用导入：import './contract';
const VITE_SRC_RE = /["'](\/src\/[^"']+\.(?:ts|tsx))["']/g; // ssrLoadModule("/src/domain/x.ts") 等
function resolveSpec(spec, fromPath) {
  let base;
  if (spec.startsWith(".")) base = join(dirname(join(ROOT, fromPath)), spec);
  else if (spec.startsWith("@agent-optimize/shared/"))
    base = join(ROOT, "packages/shared", spec.slice("@agent-optimize/shared/".length));
  else if (spec.startsWith("/src/")) base = join(ROOT, "apps/web", spec);
  else return null;
  const rel = relative(ROOT, base).replace(/\\/g, "/");
  const candidates = [
    rel,
    ...[".ts", ".tsx", ".mjs", ".mts", "/index.ts", "/index.tsx"].map((e) => rel + e),
  ];
  for (const c of candidates) if (byPath.has(c)) return c;
  return null;
}
const edges = new Map();
for (const f of codeFiles) {
  const set = new Set();
  let m;
  SPEC_RE.lastIndex = 0;
  while ((m = SPEC_RE.exec(f.text))) {
    const r = resolveSpec(m[1], f.path);
    if (r && r !== f.path) set.add(r);
  }
  BARE_IMPORT_RE.lastIndex = 0;
  while ((m = BARE_IMPORT_RE.exec(f.text))) {
    const r = resolveSpec(m[1], f.path);
    if (r && r !== f.path) set.add(r);
  }
  VITE_SRC_RE.lastIndex = 0;
  while ((m = VITE_SRC_RE.exec(f.text))) {
    const r = resolveSpec(m[1], f.path);
    if (r && r !== f.path) set.add(r);
  }
  edges.set(f.path, set);
}
const roots = [
  "apps/web/src/main.tsx",
  "apps/web/vite.config.ts",
  "services/api/main.mjs", // 服务端进程入口：node 直接运行，不被任何文件 import
  ...[...edges.keys()].filter((p) => p.startsWith("scripts/") || p.startsWith("tests/")),
];
const reachable = new Set();
const queue = [...roots];
while (queue.length) {
  const p = queue.pop();
  if (reachable.has(p)) continue;
  reachable.add(p);
  for (const n of edges.get(p) ?? []) if (!reachable.has(n)) queue.push(n);
}
const unreachable = [...edges.keys()].filter(
  (p) => !reachable.has(p) && !p.startsWith("scripts/") && !p.startsWith("tests/"),
);

// ---------- 输出 ----------
const fmt = (list, label) => {
  console.log(`\n===== ${label}（${list.length}）=====`);
  for (const r of list) console.log(`${r.file}  ${r.name}`);
};
console.log(`扫描导出总数：${rows.length}（来自 ${targets.length} 个文件）`);
fmt(dead, "零引用导出（死代码候选：全仓无引用、自身文件也不用）");
fmt(exportOnlyInternal, "仅自身内部使用的导出（代码活着，export 关键字多余）");
fmt(testOnlyInternal, "仅内部+测试使用的导出（生产代码活着，export 关键字多余）");
fmt(testOnlyDead, "只有测试引用的导出（生产代码零引用、自身文件也不用）");
console.log(`\n===== 不可达源文件（${unreachable.length}）=====`);
for (const p of unreachable) console.log(p);
if (dead.length > 0) {
  console.error(`\n零引用导出 ${dead.length} 个 → 退出码 1`);
  process.exitCode = 1;
}
