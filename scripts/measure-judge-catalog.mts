// 分析脚本：三个大判断节点（总问/模型判断/旁挂）的工具目录构成。
// 对同一批实操台步骤，量三种目录口径的 JSON 体积：
//   full  = 现状：31 个工具全带完整 JSON Schema
//   slim  = 装配节点同款：本步用到的工具保留 Schema，其余只留名字+描述
//   none  = 全部只留名字+描述（对照下限）
// 用法：npx tsx scripts/measure-judge-catalog.mts [--live]
import { createExportStore } from "../services/api/export-store.mjs";
import { deskInputBreakdown } from "../apps/web/src/domain/decision-desk";
import { stepsFor, stepToolEvidence, associatedModels } from "../apps/web/src/domain/practice";
import { workspaceFor } from "../apps/web/src/domain/workspace";

const LIVE = process.argv.includes("--live");
const BRIEF = "选中检查不对，应返回当前真实选中";
const store: any = createExportStore();

const entries: any[] = [];
if (!LIVE) {
  const page = await store.list(new URLSearchParams({ pageSize: "500" }));
  for (const s of page.items) {
    const detail = await store.detail(s.id);
    if (detail) entries.push({ detail });
  }
} else {
  const window = "fromStartTime=2026-11-12T00:00:00Z&toStartTime=2026-12-13T00:00:00Z";
  const first = await store.sessions(new URLSearchParams(`pageSize=30&${window}`));
  const picked: any[] = [];
  let total = 0;
  for (let p = 1; p <= (first.pages ?? 1) && total < 250; p++) {
    const res = await store.sessions(new URLSearchParams(`pageSize=30&${window}&page=${p}`));
    for (const s of res.items) {
      if (total >= 250) break;
      picked.push(s);
      total += s.traceCount;
    }
  }
  for (const s of picked) {
    const session = await (store.sessionForLocate ?? store.session)(s.id);
    for (const t of session?.traces ?? []) {
      const detail = await store.detail(t.id);
      if (detail) entries.push({ detail });
    }
  }
}

const rows: any[] = [];
for (const { detail: trace } of entries) {
  const inv0: any = { loop: 1, issueBrief: BRIEF, expected: BRIEF, symptom: BRIEF };
  const data = workspaceFor(trace, inv0);
  for (const item of data.mainSteps as any[]) {
    const options = associatedModels(trace, {
      ...inv0,
      loop: item.index || 1,
      location: { key: item.key, label: item.title, entry: "D1" },
    });
    const autoChosen = options.length === 1 ? options[0].model : undefined;
    const inv: any = {
      ...inv0,
      loop: item.index || 1,
      location: { key: item.key, label: item.title, entry: autoChosen ? "D1" : "H4" },
      modelObservationId: autoChosen?.id,
      observationId: autoChosen?.id ?? item.ids[0],
    };
    const model =
      trace.observations.find((o: any) => o.id === inv.modelObservationId) ??
      trace.observations.find((o: any) => o.id === inv.observationId && o.type === "GENERATION");
    if (!model?.input) continue;
    const breakdown: any = deskInputBreakdown(model.input, `observation:${model.id}.input`);
    const tools = (breakdown.tools ?? []).filter((t: any) => t && !t.empty);
    if (!tools.length) continue;
    const withSchema = tools.map((t: any) => ({ ...t, schema: t.schema ?? null }));
    const slim = tools.map((t: any) => {
      const { schema, ...rest } = t;
      return t.usedInRound && schema ? { ...rest, schema } : rest;
    });
    const noSchema = tools.map((t: any) => {
      const { schema, ...rest } = t;
      return rest;
    });
    rows.push({
      catalogCount: tools.length,
      usedCount: tools.filter((t: any) => t.usedInRound).length,
      full: JSON.stringify(withSchema, null, 2).length,
      slim: JSON.stringify(slim, null, 2).length,
      none: JSON.stringify(noSchema, null, 2).length,
    });
  }
}

const stat = (key: string) => {
  const values = rows.map((r) => r[key]).sort((a: number, b: number) => a - b);
  const at = (p: number) => values[Math.min(values.length - 1, Math.floor(values.length * p))];
  return { min: values[0], median: at(0.5), p90: at(0.9), max: values[values.length - 1] };
};
console.log(`样本：${rows.length} 个步骤位置（${LIVE ? "live" : "本地导出"}）`);
console.log(`目录工具数：中位 ${stat("catalogCount").median} / 最大 ${stat("catalogCount").max}；本步用到：中位 ${stat("usedCount").median} / p90 ${stat("usedCount").p90} / 最大 ${stat("usedCount").max}`);
for (const key of ["full", "slim", "none"]) {
  const s = stat(key);
  console.log(`${key.padEnd(4)} 目录 JSON 字符：min ${s.min} / 中位 ${s.median} / p90 ${s.p90} / max ${s.max}`);
}
const fullMedian = stat("full").median;
const slimMedian = stat("slim").median;
console.log(`slim 相对 full：中位省 ${fullMedian - slimMedian} 字符（${Math.round(((fullMedian - slimMedian) / fullMedian) * 100)}%）`);
