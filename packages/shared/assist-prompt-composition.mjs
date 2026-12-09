import { sourceReferenceInstructions } from "./assist-sources.mjs";

export const ASSIST_COMMON_MODULES = [
  {
    key: "role",
    title: "辅助角色与任务",
    message: "System",
    scope: "all",
    description: "说明辅助模型的共同职责；当前具体问题仍由节点定义。",
  },
  {
    key: "evidenceRules",
    title: "证据使用要求",
    message: "System",
    scope: "all",
    description: "区分排查描述、运行原文与前序判断，约束事实和推测的使用。",
  },
  {
    key: "insufficientRules",
    title: "证据不足与澄清",
    message: "System",
    scope: "all",
    description: "统一材料不足时的处理；保留定位与判断的输出差异。",
  },
  {
    key: "citationRules",
    title: "材料引用要求",
    message: "System",
    scope: "all",
    description: "引用的选择、原文要求；字段结构由只读协议生成。",
  },
];
export function commonModuleApplies(key) {
  return ASSIST_COMMON_MODULES.some((m) => m.key === key);
}
export function stripCommonRole(text) {
  return text.replace(/^你是协助用户(?:核对|排查)的助手[。：:]\s*/, "").trim();
}
function userChunks(text) {
  const headings = [...text.matchAll(/^## (.+)$/gm)];
  if (!headings.length) return [{ title: "", text }];
  const result = [];
  if (headings[0].index)
    result.push({ title: "", text: text.slice(0, headings[0].index) });
  for (let i = 0; i < headings.length; i++)
    result.push({
      title: headings[i][1],
      text: text
        .slice(headings[i].index, headings[i + 1]?.index ?? text.length)
        .trim(),
    });
  return result;
}
function commonKind(title) {
  if (title === "问题与预期") return "issue";
  if (title.startsWith("情境")) return "context";
  if (/^(上游已判定|前序核对)/.test(title)) return "prior";
  if (title.startsWith("本步背景")) return "background";
  return null;
}
function canonical(text) {
  return text
    .replaceAll("{{traceStepsJson}}", "{{tracePositionText}}")
    .replaceAll("{{sessionNeighborsJson}}", "{{sessionNeighborsText}}")
    .replace(/^##[^\n]+\n/, "")
    .replace(/\s+/g, " ")
    .trim();
}
export function extractNodeUserTemplate(text, id, baseline) {
  if (id.startsWith("locate-")) return text;
  const standard = userChunks(baseline ?? text);
  return userChunks(text)
    .flatMap((chunk) => {
      const kind = commonKind(chunk.title);
      if (!kind) return [chunk.text];
      const original = standard.find((c) => commonKind(c.title) === kind);
      if (
        baseline &&
        original &&
        canonical(chunk.text) !== canonical(original.text)
      )
        return [
          `## 迁移保留：${chunk.title}\n${chunk.text.replace(/^##[^\n]+\n/, "")}`,
        ];
      return [];
    })
    .filter(Boolean)
    .join("\n\n")
    .trim();
}
export function defaultContextTemplate(gateUser) {
  return userChunks(gateUser)
    .filter((c) => ["issue", "context"].includes(commonKind(c.title)))
    .map((c) => c.text)
    .join("\n\n")
    .replaceAll("{{traceStepsJson}}", "{{tracePositionText}}")
    .replaceAll("{{sessionNeighborsJson}}", "{{sessionNeighborsText}}");
}
// V1/V2 carried judgment-only input templates in common. Preserve their exact
// assembled text while moving ownership into each node's editable User prompt.
export function assembleLegacyNodeUser(common, userTemplate, id) {
  const parts = [];
  if (!id.startsWith("locate-")) {
    parts.push(common.contextTemplate, common.priorTemplate);
    if (id !== "D1")
      parts.push(
        `## 本步背景（运行记录，只读）\n${common.backgroundNote}\n{{stepBackgroundJson}}`,
      );
  }
  parts.push(userTemplate);
  return parts
    .filter((v) => typeof v === "string" && v.trim())
    .map((v) => v.trim())
    .join("\n\n");
}
export function composeAssistPrompt(
  settings,
  capability,
  protocol,
  { referenceMode = settings.common.referenceMode } = {},
) {
  const id = capability.id,
    node = settings.nodes[id];
  const block = (key, title, source, text, configPath, editable = true) => ({
    id: key,
    title,
    source,
    text: text.trim(),
    configPath,
    editable,
  });
  const system = [
    block(
      "common-role",
      "辅助角色与任务",
      "common",
      settings.common.role,
      "common.role",
    ),
    block(
      "common-evidence",
      "证据使用要求",
      "common",
      `# 公共证据要求\n${settings.common.evidenceRules}`,
      "common.evidenceRules",
    ),
    block(
      "common-insufficient",
      "证据不足与澄清",
      "common",
      `# 证据不足与澄清\n${settings.common.insufficientRules}`,
      "common.insufficientRules",
    ),
    block(
      "node-intro",
      "节点任务与前提",
      "node",
      node.intro,
      `nodes.${id}.intro`,
    ),
    ...node.sections
      .filter((s) => s.text.trim())
      .map((s) =>
        block(
          `node-${s.id}`,
          s.title,
          "node",
          `# ${s.title}\n${s.text}`,
          `nodes.${id}.sections.${s.id}`,
        ),
      ),
    ...(referenceMode !== "off"
      ? [
          block(
            "common-citation",
            "材料引用要求",
            "common",
            `# 公共引用要求\n${settings.common.citationRules}`,
            "common.citationRules",
          ),
        ]
      : []),
    block(
      "output-protocol",
      "节点输出协议",
      "protocol",
      protocol,
      undefined,
      false,
    ),
    ...(referenceMode !== "off"
      ? [
          block(
            "source-protocol",
            "来源引用协议",
            "protocol",
            sourceReferenceInstructions(id, referenceMode, {
              includeGuidance: false,
            }),
            undefined,
            false,
          ),
        ]
      : []),
  ];
  const user = [
    block(
      "node-materials",
      id.startsWith("locate-") ? "定位 User 提示词" : "节点 User 提示词",
      "node",
      node.userTemplate,
      `nodes.${id}.userTemplate`,
    ),
  ];
  return {
    system: system.map((b) => b.text).join("\n\n"),
    userTemplate: user.map((b) => b.text).join("\n\n"),
    composition: { system, user },
  };
}
