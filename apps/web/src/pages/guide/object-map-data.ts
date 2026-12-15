import {
  Activity,
  Boxes,
  BrainCircuit,
  Database,
  FileText,
  FlaskConical,
  Layers3,
  Network,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Workflow,
  Wrench,
} from "lucide-react";

export const icons: Record<string, typeof BrainCircuit> = {
  model: BrainCircuit,
  harness: Workflow,
  memory: Database,
  tool: Wrench,
  prompt: FileText,
  skill: Layers3,
  architecture: Network,
  environment: ShieldCheck,
  selection: SlidersHorizontal,
  training: BrainCircuit,
  quantization: Boxes,
  sandbox: FlaskConical,
  monitoring: Activity,
  safety: ShieldCheck,
  collaboration: Network,
  personalization: Sparkles,
  evaluation: FlaskConical,
};
export const supportRelations: Record<string, string[]> = {
  support: ["system", "model", "harness", "environment"],
  collaboration: ["model", "harness"],
  personalization: ["model", "harness", "prompt", "memory"],
  evaluation: ["system", "model", "harness", "environment"],
};
export const stages = [
  {
    id: "harness",
    title: "准备任务信息",
    detail: "Harness组织上下文、规则与状态，交给模型。",
  },
  {
    id: "model",
    title: "模型理解与判断",
    detail: "模型根据实际输入，给出回答或动作建议。",
  },
  {
    id: "harness",
    title: "校验与调度动作",
    detail: "Harness校验建议，组织工具和后续执行。",
  },
  {
    id: "environment",
    title: "执行与结果反馈",
    detail: "环境承载实际动作，结果与异常回到运行过程。",
  },
  {
    id: "collaboration",
    title: "跨对象协同改进",
    detail: "先分别验证模型与Harness，单侧遇到瓶颈后再评估联合调整。",
  },
  {
    id: "personalization",
    title: "反馈与个性化适配",
    detail: "用户偏好与纠正可关联记忆、Prompt和模型适配。",
  },
  {
    id: "evaluation",
    title: "测评与数据回流",
    detail: "验证整套系统的任务效果，积累样本，为下一轮改进提供依据。",
  },
];
export const specs: {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  parent?: string;
  group?: boolean;
}[] = [
  { id: "system", x: 0, y: 0, w: 684, h: 448, group: true },
  { id: "model", x: 12, y: 46, w: 228, h: 218, group: true },
  { id: "harness", x: 360, y: 46, w: 300, h: 218, group: true },
  { id: "selection", x: 16, y: 54, w: 196, h: 42, parent: "model" },
  { id: "training", x: 16, y: 106, w: 196, h: 42, parent: "model" },
  { id: "quantization", x: 16, y: 158, w: 196, h: 42, parent: "model" },
  { id: "prompt", x: 16, y: 54, w: 126, h: 42, parent: "harness" },
  { id: "skill", x: 158, y: 54, w: 126, h: 42, parent: "harness" },
  { id: "tool", x: 16, y: 106, w: 126, h: 42, parent: "harness" },
  { id: "memory", x: 158, y: 106, w: 126, h: 42, parent: "harness" },
  { id: "architecture", x: 16, y: 158, w: 268, h: 42, parent: "harness" },
  { id: "environment", x: 12, y: 322, w: 648, h: 108, group: true },
  { id: "sandbox", x: 16, y: 50, w: 196, h: 42, parent: "environment" },
  { id: "monitoring", x: 226, y: 50, w: 196, h: 42, parent: "environment" },
  { id: "safety", x: 436, y: 50, w: 196, h: 42, parent: "environment" },
  { id: "support", x: 12, y: 482, w: 648, h: 108, group: true },
  { id: "collaboration", x: 16, y: 50, w: 196, h: 42, parent: "support" },
  { id: "personalization", x: 226, y: 50, w: 196, h: 42, parent: "support" },
  { id: "evaluation", x: 436, y: 50, w: 196, h: 42, parent: "support" },
];
export function toneOf(id: string) {
  if (["model", "selection", "training", "quantization"].includes(id))
    return "violet";
  if (
    ["harness", "prompt", "skill", "tool", "memory", "architecture"].includes(
      id,
    )
  )
    return "blue";
  if (["environment", "sandbox", "monitoring", "safety"].includes(id))
    return "teal";
  return "amber";
}
