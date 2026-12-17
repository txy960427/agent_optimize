// 一次性审查脚本：聚合 jscpd 的克隆报告，按文件对/目录统计重复行数分布。
// 前置：npx jscpd ... --reporters json --output scripts/jscpd-report
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const report = JSON.parse(
  readFileSync(new URL("./jscpd-report/jscpd-report.json", import.meta.url), "utf8"),
);
const dups = report.duplicates;
const norm = (p) =>
  relative(ROOT, resolve(String(p?.name ?? p))).replace(/\\/g, "/");
const totalLines = dups.reduce((s, d) => s + d.lines, 0);
console.log(`克隆块数: ${dups.length}  重复行数: ${totalLines}`);

// 按文件对聚合
const pairs = new Map();
for (const d of dups) {
  const a = norm(d.firstFile);
  const b = norm(d.secondFile);
  const key = a < b ? `${a} <-> ${b}` : `${b} <-> ${a}`;
  pairs.set(key, (pairs.get(key) ?? 0) + d.lines);
}
console.log("\n=== 重复行数 Top 30 文件对 ===");
for (const [k, v] of [...pairs.entries()].sort((x, y) => y[1] - x[1]).slice(0, 30)) {
  console.log(String(v).padStart(5), k);
}

// 按顶层目录聚合（克隆的第一文件所在目录）
const dirs = new Map();
for (const d of dups) {
  const p = norm(d.firstFile);
  const dir = p.split("/").slice(0, 3).join("/");
  dirs.set(dir, (dirs.get(dir) ?? 0) + d.lines);
}
console.log("\n=== 按首文件目录聚合 ===");
for (const [k, v] of [...dirs.entries()].sort((x, y) => y[1] - x[1]).slice(0, 12)) {
  console.log(String(v).padStart(5), k);
}

// 同文件内部自重复
const selfDups = dups.filter((d) => norm(d.firstFile) === norm(d.secondFile));
console.log(
  `\n同文件内部自重复: ${selfDups.length} 块 / ${selfDups.reduce((s, d) => s + d.lines, 0)} 行`,
);
