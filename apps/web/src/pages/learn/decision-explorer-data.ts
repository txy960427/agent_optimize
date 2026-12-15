import {
  BrainCircuit,
  Database,
  FileText,
  Layers3,
  Search,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { decisionBranches, type Answer } from "../../domain/data";

export const questionIcons: Record<string, typeof BrainCircuit> = {
  D1: FileText,
  H1: Database,
  H1A: Search,
  H2: FileText,
  H3: Layers3,
  H4: Wrench,
  H4E: ShieldCheck,
  D2: BrainCircuit,
  E1: ShieldCheck,
};
export const outcomeIds = [
  "memory",
  "prompt",
  "skill",
  "tool",
  "model",
  "environment",
  "architecture",
];
export const positions: Record<
  string,
  { x: number; y: number; w: number; h: number }
> = {
  // 严格按参考图：左 Harness 一组（主链|分流|候选），大空隙，右环境/模型一组
  // 左候选右缘约 620，右栏从 820 起，中间只走跨栏回边
  D1: { x: 380, y: 0, w: 240, h: 70 },

  H1: { x: 24, y: 130, w: 200, h: 62 },
  H1A: { x: 310, y: 130, w: 200, h: 62 },
  memory: { x: 600, y: 136, w: 118, h: 48 },
  E1: { x: 780, y: 130, w: 180, h: 62 },
  // 下移，便于 7→环境自然上行；标题三行（含副标题）
  environment: { x: 1000, y: 210, w: 128, h: 72 },

  H2: { x: 24, y: 270, w: 200, h: 62 },
  prompt: { x: 300, y: 276, w: 118, h: 48 },
  D2: { x: 780, y: 270, w: 210, h: 62 },
  // 模型挂在 9 正下方，拉长 9→模型
  model: { x: 820, y: 420, w: 130, h: 48 },
  // 旁挂小框：环境候选正下方，避开 9→模型连边与工具核对竖轨（x=680）之间的中段
  D2S: { x: 1010, y: 316, w: 184, h: 48 },

  H3: { x: 24, y: 410, w: 200, h: 62 },
  skill: { x: 300, y: 416, w: 110, h: 48 },

  H4: { x: 24, y: 550, w: 200, h: 62 },
  H4E: { x: 300, y: 550, w: 200, h: 62 },
  tool: { x: 580, y: 556, w: 140, h: 48 },

  architecture: { x: 24, y: 680, w: 200, h: 48 },
};
/** 跨栏专用竖轨（互不共用，左右错开） */
export const RAIL = {
  toD2: 700, // 3→9 横穿后的落点（进 9 顶）
  // 参考图：9→6 走左右栏间隔，在 5 与 6 之间折向 6
  verify: 680,
  // 7→环境：竖轨改走环境右侧（旁挂框在环境正下方），从右口进入，不穿卡
  toEnv: 1220,
};
// Conditions come from the same domain rules as the real workbench.
// Only connection ports belong to this diagram's presentation.
export const pairs: [string, string, string, string, string, string?][] = [
  ...decisionBranches.flatMap((node) =>
    (["yes", "no"] as const).map((answer) => {
      const target = node[answer].replace(/^@/, "");
      const toolVerifyYes = node.id === "D2" && answer === "yes";
      const h1aToD2 = node.id === "H1A" && answer === "no";
      const h4eToEnv = node.id === "H4E" && answer === "no";
      let sourceHandle = answer === "yes" ? "b" : "r";
      let targetHandle = answer === "yes" ? "t" : "l";
      let edgeType = "smoothstep";
      if (node.id === "D1") {
        sourceHandle = answer;
        targetHandle = "t";
        edgeType = "gate";
      } else if (toolVerifyYes) {
        // 参考图：9 左出 → 间隔下行 → 在 5 与 6 之间横折 → 落入 6 顶
        sourceHandle = "sl";
        targetHandle = "t";
        edgeType = "toolVerify";
      } else if (node.id === "H1" && answer === "no") {
        sourceHandle = "r";
        targetHandle = "l";
      } else if (node.id === "H1A" && answer === "yes") {
        sourceHandle = "r";
        targetHandle = "l";
      } else if (h1aToD2) {
        // 3→9：横穿后从顶部落入 9，避免与 9→6 抢左侧
        sourceHandle = "b";
        targetHandle = "t";
        edgeType = "toD2";
      } else if (node.id === "H2" && answer === "no") {
        sourceHandle = "r";
        targetHandle = "l";
        edgeType = "stub";
      } else if (node.id === "H3" && answer === "no") {
        sourceHandle = "r";
        targetHandle = "l";
        edgeType = "stub";
      } else if (node.id === "H4" && answer === "yes") {
        sourceHandle = "b";
        targetHandle = "t";
      } else if (node.id === "H4" && answer === "no") {
        sourceHandle = "r";
        targetHandle = "l";
      } else if (node.id === "H4E" && answer === "yes") {
        sourceHandle = "r";
        targetHandle = "l";
        edgeType = "stub";
      } else if (h4eToEnv) {
        // 7→环境：底出 → 环境右侧竖轨上行 → 右口进入（旁挂框占了环境正下方）
        sourceHandle = "b";
        targetHandle = "rt";
        edgeType = "toEnv";
      } else if (node.id === "E1" && answer === "yes") {
        sourceHandle = "b";
        targetHandle = "t";
      } else if (node.id === "E1" && answer === "no") {
        // 环境已下移：右出后下折再进
        sourceHandle = "r";
        targetHandle = "t";
        edgeType = "smoothstep";
      } else if (node.id === "D2" && answer === "no") {
        // 模型在 9 正下方
        sourceHandle = "b";
        targetHandle = "t";
        edgeType = "smoothstep";
      }
      const label = toolVerifyYes
        ? "是，涉及工具调用时，核对执行"
        : answer === "yes"
          ? "是"
          : "否";
      return [node.id, target, label, sourceHandle, targetHandle, edgeType] as [
        string,
        string,
        string,
        string,
        string,
        string?,
      ];
    }),
  ),
  // 旁挂边：模型判断答否时指向旁挂框；不在 decisionBranches 里，不参与路由
  // 标签留空（触发条件在点击后的说明面板里），从 9 右下角出、左口进
  ["D2", "D2S", "", "br", "l", "side"],
];
export const evidence: Record<string, string[]> = {
  D1: [
    "本次模型调用的完整实际输入，保留角色、顺序与版本。",
    "对照任务要求，逐项核对齐全、精准、一致；历史中存在不等于本次已经收到。",
  ],
  H1: [
    "该步骤需要跨轮次使用哪些历史信息？",
    "核对记忆取回请求、返回原文与实际输入；已取回后丢失，继续查组装与状态传递。",
  ],
  H1A: [
    "上游已判定历史结果不对；本题只核有没有发起取回类调用。",
    "对照 tool_calls / 检索类 SPAN；返回空也算已发起。历史三块仍空仅作旁证。",
  ],
  H2: [
    "核对任务要求、规则、Skill说明原文和适用版本。",
    "说明是否清楚、完整并进入本次输入，不能只看配置页或摘要。",
  ],
  H3: [
    "对照 Skill 适用条件、步骤与实际 Skill 相关调用。",
    "只核 Skill 选用及其点名工具链；无 Skill 场景不算问题，判是。",
  ],
  H4: [
    "对照直连工具目录与实际直连调用顺序；核对选用与顺序。",
    "核对工具请求参数、执行过程、返回与能力缺口；不复审 Skill 选用。",
  ],
  H4E: [
    "上游工具侧已否；本题只区分运行类失败与工具约定内失败。",
    "对照权限/超时/沙箱线索与本次配对返回；是仍归工具，否转环境。",
  ],
  E1: [
    "列执行所需权限、服务、配置与资源；对照请求、返回与报错。",
    "核可用、看影响；状态/错误是否表明条件问题影响了本步执行。",
  ],
  D2: [
    "在运行条件已核对的条件下，对照实际输入、模型回答、选用与调用参数。",
    "观察可重复表现；一次失败不足以决定训练或换模型。",
  ],
  D2S: [
    "锚定本次错误：改动对着模型这次错的方式，泛泛的「输入还能更好」不算。",
    "说得出具体改动：一句话说不出「改什么、为什么可能管用」→ 否，默认否、宁可漏报。",
    "只算文本/配置级：重排、精简、补示例、改措辞、调取回触发；造新工具、新 Skill、改流程不算。",
    "判是只记一个次优化对象（Prompt / Skill / 工具 / 记忆）；主因仍是模型。",
  ],
};
export const names: Record<Answer, string> = {
  yes: "是",
  no: "否",
  unknown: "证据不足",
  na: "不适用",
};
