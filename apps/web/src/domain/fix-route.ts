// 修复路由：S4 候选对象 → DEBUG 控制台可修性映射（计划 §2 决策表）。
// 可修 = Harness 层载体（prompt/skill/tool 描述），给「开始进行 debug」入口；
// 不可修 = 超出 DEBUG 责任边界，不给死入口（模型/记忆/环境/架构）。

export type FixKind = 'prompt' | 'skill' | 'tool';

export interface FixRoute {
  /** 归一后的候选 id（无 @ 前缀），与 deriveDecision().candidate 一致。 */
  candidateId: string;
  /** 是否给「在 DEBUG 中修复」入口。 */
  fixable: boolean;
  /** fixable 时的修复对象类型。 */
  kind?: FixKind;
  /** DEBUG 侧实际载体说明（摘要话术用）。 */
  artifact: string;
  /** 不可修时的边界提示文案。 */
  boundary?: string;
  /** 章节指引（/learn/<chapter>）。 */
  chapter?: string;
}

const ROUTES: Record<string, FixRoute> = {
  prompt: {
    candidateId: 'prompt',
    fixable: true,
    kind: 'prompt',
    artifact: 'mode 的 system_prompt（modes/<mode>/agent.yaml）',
  },
  skill: {
    candidateId: 'skill',
    fixable: true,
    kind: 'skill',
    artifact: 'SKILL.md overlay（发布写入 /debug/skills/）',
  },
  tool: {
    candidateId: 'tool',
    fixable: true,
    kind: 'tool',
    artifact: '工具描述（仅描述文本，不改工具实现）',
  },
  memory: {
    candidateId: 'memory',
    fixable: false,
    artifact: '',
    boundary: 'DEBUG 无记忆直接编辑入口；记忆取回经 mode/skill 间接影响，主路径见「上下文与记忆」。',
    chapter: 'context',
  },
  model: {
    candidateId: 'model',
    fixable: false,
    artifact: '',
    boundary: '模型侧判断错误不在 DEBUG 修复范围（选型/业务训练/量化）。',
    chapter: 'model',
  },
  environment: {
    candidateId: 'environment',
    fixable: false,
    artifact: '',
    boundary: '运行条件不支撑属环境/部署侧，DEBUG 只覆盖 Harness 层。',
    chapter: 'runtime',
  },
  architecture: {
    candidateId: 'architecture',
    fixable: false,
    artifact: '',
    boundary: '架构设计属代码层/工程侧，DEBUG 只覆盖 Harness 层。',
    chapter: 'runtime',
  },
};

/** 候选 id 兼容决策表标识（@prompt）与 deriveDecision 结果（prompt）；未知返回 null。 */
export function fixRouteForCandidate(candidateId: string | null | undefined): FixRoute | null {
  const normalized = String(candidateId ?? '').trim().replace(/^@/, '');
  return ROUTES[normalized] ?? null;
}
