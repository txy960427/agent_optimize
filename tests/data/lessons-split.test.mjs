import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 文件 1：课程内容按章拆分（domain/lessons.ts → domain/lessons/ 目录）。
// 三组断言：内容不变量（拆前后都须过）、拆分结构（拆后须过）、引用方零改动。

const server = await createServer({
  root: new URL("../../apps/web", import.meta.url).pathname.replace(
    /^\/([A-Z]:)/i,
    "$1",
  ),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
const mod = await server.ssrLoadModule("/src/domain/lessons");
await server.close();
const lessons = mod.lessons;

const dirUrl = new URL("../../apps/web/src/domain/lessons/", import.meta.url);
const oldFileUrl = new URL("../../apps/web/src/domain/lessons.ts", import.meta.url);
const indexUrl = new URL("../../apps/web/src/domain/lessons/index.ts", import.meta.url);
const typesUrl = new URL("../../apps/web/src/domain/lessons/types.ts", import.meta.url);

const chapterIds = [
  "runtime",
  "locate",
  "context",
  "decisions",
  "verify",
  "case",
  "harness-overview",
  "harness-context",
  "harness-tools",
  "model-selection",
  "model-training",
  "model-rl",
  "environment",
  "observation",
  "supervision",
  "personalization",
  "personalization-platform",
  "evaluation",
  "benchmark",
  "evaluation-loop",
  "conclusion",
];

test("课程内容不变量：章节数量、顺序、每章结构完整（拆分前后都必须成立）", () => {
  assert.ok(Array.isArray(lessons), "lessons 必须是数组");
  assert.equal(lessons.length, chapterIds.length, "章节数量");
  assert.deepEqual(
    lessons.map((lesson) => lesson.id),
    chapterIds,
    "章节顺序与登记表一致",
  );
  assert.equal(new Set(lessons.map((l) => l.id)).size, lessons.length, "章节 id 不重复");
  for (const lesson of lessons) {
    assert.equal(typeof lesson.title, "string", `${lesson.id} title`);
    assert.ok(lesson.title.length > 0, `${lesson.id} title 非空`);
    assert.equal(typeof lesson.intro, "string", `${lesson.id} intro`);
    assert.ok(Array.isArray(lesson.sections) && lesson.sections.length > 0, `${lesson.id} sections`);
    for (const section of lesson.sections) {
      assert.equal(typeof section.id, "string", `${lesson.id}/${section.id} id`);
      assert.equal(typeof section.title, "string", `${lesson.id}/${section.id} title`);
      assert.ok(
        Array.isArray(section.paragraphs) && section.paragraphs.length > 0,
        `${lesson.id}/${section.id} paragraphs`,
      );
    }
    assert.ok(Array.isArray(lesson.quiz.options) && lesson.quiz.options.length >= 2, `${lesson.id} quiz options`);
    assert.ok(
      Number.isInteger(lesson.quiz.correct) &&
        lesson.quiz.correct >= 0 &&
        lesson.quiz.correct < lesson.quiz.options.length,
      `${lesson.id} quiz correct 在范围内`,
    );
    assert.equal(typeof lesson.quiz.explanation, "string", `${lesson.id} quiz explanation`);
  }
});

test("拆分结构：domain/lessons/ 目录按章成文件，旧单文件删除，产物全部 <800 行", () => {
  assert.equal(existsSync(oldFileUrl), false, "旧 domain/lessons.ts 必须删除");
  assert.equal(existsSync(indexUrl), true, "domain/lessons/index.ts 必须存在");
  assert.equal(existsSync(typesUrl), true, "domain/lessons/types.ts 必须存在");
  const typesText = readFileSync(typesUrl, "utf8");
  assert.match(typesText, /export type Section/, "types.ts 导出 Section");
  assert.match(typesText, /export type Lesson/, "types.ts 导出 Lesson");

  const files = readdirSync(dirUrl).filter((name) => name.endsWith(".ts"));
  const chapterFiles = files.filter((name) => name !== "index.ts" && name !== "types.ts");
  assert.equal(
    chapterFiles.length,
    chapterIds.length,
    `章文件数量应等于章节数（实际目录：${files.join(", ")}）`,
  );
  for (const name of chapterFiles) {
    const text = readFileSync(new URL(`./${name}`, dirUrl), "utf8");
    const lineCount = text.split("\n").length;
    assert.ok(lineCount < 800, `${name} 行数 ${lineCount} 应 <800`);
    assert.ok(!text.includes("function "), `${name} 应为纯数据（无函数）`);
    assert.match(text, /: Lesson = \{/, `${name} 应为 Lesson 类型常量`);
    const idMatch = text.match(/^    id: "([^"]+)",$/m);
    assert.ok(idMatch, `${name} 应含章节 id`);
    const matches = lessons.filter((lesson) => lesson.id === idMatch[1]);
    assert.equal(matches.length, 1, `${name} 的 id 必须恰好对应装配后的一章`);
  }
  const loadedIds = new Set(lessons.map((lesson) => lesson.id));
  const fileIds = new Set(
    chapterFiles.map((name) =>
      readFileSync(new URL(`./${name}`, dirUrl), "utf8").match(/^    id: "([^"]+)",$/m)[1],
    ),
  );
  assert.deepEqual([...fileIds].sort(), [...loadedIds].sort(), "章文件与装配数组一一对应，无孤儿无遗漏");

  const indexText = readFileSync(indexUrl, "utf8");
  assert.match(indexText, /export const lessons: Lesson\[\]/, "index.ts 装配 lessons 数组");
  for (const name of chapterFiles) {
    assert.match(indexText, new RegExp(`from "\\./${name.replace(/\.ts$/, "")}"`), `index.ts 应导入 ${name}`);
  }
});

test("引用方零改动：三个消费方仍按目录路径导入，无人显式引用 index 或旧文件", () => {
  const importers = [
    "../../apps/web/src/app/Sidebar.tsx",
    "../../apps/web/src/app/GuideTools.tsx",
    "../../apps/web/src/pages/learn/Course.tsx",
  ];
  for (const importer of importers) {
    const text = readFileSync(new URL(importer, import.meta.url), "utf8");
    assert.match(text, /from ["'][^"']*domain\/lessons["']/, `${importer} 应按目录路径导入`);
  }
  const srcRoot = new URL("../../apps/web/src/", import.meta.url);
  const walk = (url) =>
    readdirSync(url, { withFileTypes: true }).flatMap((entry) => {
      const child = new URL(`./${entry.name}/`, url);
      return entry.isDirectory() ? walk(child) : [new URL(`./${entry.name}`, url)];
    });
  for (const fileUrl of walk(srcRoot)) {
    const text = readFileSync(fileUrl, "utf8");
    assert.ok(
      !text.includes("domain/lessons.ts") && !text.includes("domain/lessons/index"),
      `${fileUrl.pathname} 不应显式引用旧文件或 index`,
    );
  }
});
