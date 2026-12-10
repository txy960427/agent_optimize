import {
  decisionBranches,
  decisionQuestionIndex,
  decisionTarget,
  deriveDecision,
  objectById,
} from "../src/domain/data.ts";

const expectedQuestions = [
  "D1",
  "H1",
  "H1A",
  "H2",
  "H3",
  "H4",
  "H4E",
  "E1",
  "D2",
] as const;
const outcomes = [
  "memory",
  "prompt",
  "skill",
  "tool",
  "model",
  "environment",
  "architecture",
] as const;

const expected: Record<string, Partial<Record<"yes" | "no" | "na", string>>> = {
  D1: { yes: "E1", no: "H1" },
  H1: { yes: "H2", no: "H1A" },
  H1A: { yes: "@memory", no: "D2" },
  H2: { yes: "H3", no: "@prompt" },
  H3: { yes: "H4", no: "@skill", na: "H4" },
  H4: { yes: "@architecture", no: "H4E", na: "@architecture" },
  H4E: { yes: "@tool", no: "@environment" },
  E1: { yes: "D2", no: "@environment" },
  D2: { yes: "H4", no: "@model" },
};

let failed = 0;
function check(ok: boolean, msg: string) {
  console.log(ok ? "OK  " : "FAIL", msg);
  if (!ok) failed += 1;
}

console.log("=== 1. 节点 ===");
const questions = decisionBranches.map((b) => b.id);
for (const id of expectedQuestions) {
  check(questions.includes(id), `问题节点 ${id}`);
  check(decisionQuestionIndex(id) != null, `序号 ${id}=${decisionQuestionIndex(id)}`);
}
for (const id of outcomes) {
  const obj = objectById(id);
  check(obj.id === id, `候选 ${id} => ${obj.name}`);
}

console.log("\n=== 2. 分支决策表 ===");
for (const [id, routes] of Object.entries(expected)) {
  for (const [ans, want] of Object.entries(routes)) {
    const got = decisionTarget(id, ans as "yes" | "no" | "na");
    check(got === want, `${id} ${ans} => ${got}${got === want ? "" : ` (期望 ${want})`}`);
  }
}

console.log("\n=== 3. 图上 yes/no 边覆盖 ===");
const drawn = new Set<string>();
for (const node of decisionBranches) {
  for (const answer of ["yes", "no"] as const) {
    const target = node[answer]!.replace(/^@/, "");
    drawn.add(`${node.id}|${answer}|${target}`);
  }
}
for (const [id, routes] of Object.entries(expected)) {
  for (const ans of ["yes", "no"] as const) {
    const want = routes[ans]!.replace(/^@/, "");
    check(drawn.has(`${id}|${ans}|${want}`), `图边 ${id} ${ans}→${want}`);
  }
}

console.log("\n=== 4. deriveDecision 路径 ===");
const emptyV = { complete: "" as const, precise: "" as const, consistent: "" as const };
const samples: {
  name: string;
  gate: "yes" | "no";
  answers: Record<string, "yes" | "no" | "na">;
  want: string;
}[] = [
  { name: "D1是→E1是→D2否→模型", gate: "yes", answers: { E1: "yes", D2: "no" }, want: "model" },
  { name: "D1是→E1否→环境", gate: "yes", answers: { E1: "no" }, want: "environment" },
  {
    name: "D1否→H1否→H1A是→记忆",
    gate: "no",
    answers: { H1: "no", H1A: "yes" },
    want: "memory",
  },
  {
    name: "D1否→H1否→H1A否→D2否→模型",
    gate: "no",
    answers: { H1: "no", H1A: "no", D2: "no" },
    want: "model",
  },
  {
    name: "D1否→H1是→H2否→Prompt",
    gate: "no",
    answers: { H1: "yes", H2: "no" },
    want: "prompt",
  },
  {
    name: "D1否→…→H3否→Skill",
    gate: "no",
    answers: { H1: "yes", H2: "yes", H3: "no" },
    want: "skill",
  },
  {
    name: "D1否→…→H3不适用→H4是→架构",
    gate: "no",
    answers: { H1: "yes", H2: "yes", H3: "na", H4: "yes" },
    want: "architecture",
  },
  {
    name: "D1否→…→H4否→H4E是→工具",
    gate: "no",
    answers: { H1: "yes", H2: "yes", H3: "yes", H4: "no", H4E: "yes" },
    want: "tool",
  },
  {
    name: "D1否→…→H4否→H4E否→环境",
    gate: "no",
    answers: { H1: "yes", H2: "yes", H3: "yes", H4: "no", H4E: "no" },
    want: "environment",
  },
  {
    name: "D1是→…→D2是→H4否→H4E否→环境",
    gate: "yes",
    answers: { E1: "yes", D2: "yes", H4: "no", H4E: "no" },
    want: "environment",
  },
  {
    name: "D1是→…→D2是→H4是→架构",
    gate: "yes",
    answers: { E1: "yes", D2: "yes", H4: "yes" },
    want: "architecture",
  },
  {
    name: "D1是→…→D2是→H4否→H4E是→工具",
    gate: "yes",
    answers: { E1: "yes", D2: "yes", H4: "no", H4E: "yes" },
    want: "tool",
  },
];

for (const s of samples) {
  const r = deriveDecision(emptyV, s.answers, "D1", { gate: s.gate });
  check(
    r.candidate === s.want,
    `${s.name} => ${r.candidate ?? "null"} [${r.path.map((p) => `${p.id}:${p.answer}`).join("→")}]`,
  );
}

console.log(`\n合计失败: ${failed}`);
process.exit(failed ? 1 : 0);
