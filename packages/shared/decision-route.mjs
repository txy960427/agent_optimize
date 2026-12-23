// 诊断路由表与问题标签：前后端共用的单一事实源。
// 原样自 apps/web/src/domain/data.ts 迁出；服务端级联编排与前端决策台/决策图共用这一份。

/** 总问 D1：不在 decisionNodes 循环里，但图与台子共用此标题。 */
export const gateQuestionTitle = '本步模型输入是否齐全、精准、一致？';

export const decisionNodes = [
 {id:'H1',title:'历史相关信息是否正确取回？',description:'本步依赖的历史对话、记忆/检索与任务相关状态，取回侧是否取对：漏取、错取、过期都算否。只判取回不判装入——取回对了但没进输入属装配问题，本题仍算通过，留给下一题。不依赖历史且材料为空也算通过。否 → 下一题核是否已发起取回。',yes:'H2',no:'H1A'},
 {id:'H1A',title:'本步是否已发起历史取回？',description:'上游已判定依赖历史但结果不对/缺失。本题只核有没有发起取回类调用：已发起 → 记忆；未见发起 → 模型判断。不再重判要不要历史。',yes:'@memory',no:'D2'},
 {id:'H2',title:'Prompt 装配是否按规范？',description:'角色与规则、任务约束及 Skill/工具说明是否按规范装入（装配≠源文写得好不好）。',yes:'H3',no:'@prompt'},
 {id:'H3',title:'Skill 选用及顺序是否合理？',description:'对照 Skill 约束核对选用及顺序；含 Skill 点名的工具链是否按约束使用。无 Skill 场景不算问题，判是；该用 Skill 却没用判否。否 → Skill。',yes:'H4',no:'@skill'},
 {id:'H4',title:'直连工具选用、顺序与执行是否合理？',description:'核对直连工具（不经 Skill 编排）的选用与顺序，以及入参/返回/能力缺口。无直连工具调用且不算问题也判是。否 → 下一题核工具运行条件。不复审 Skill 选用；前序若已判定模型决策正确，不以「模型本可选别的」再否。',yes:'@architecture',no:'H4E'},
 {id:'H4E',title:'工具的运行条件是否支撑本次调用？',description:'上游工具侧已否。只判失败迹象更像运行条件不支撑，还是条件够仍属工具侧：是 → 工具；否 → 环境。',yes:'@tool',no:'@environment'},
 {id:'D2',title:'本步模型做出的决策是否正确？',description:'运行条件已过关、输入默认足够。只看本步发言与选用及参数对不对；否 → 模型；是 → 若涉及工具调用，再核工具侧（H4）。不因工具执行失败判否。可接受「依赖历史但未见取回」前提。',yes:'H4',no:'@model'},
 {id:'E1',title:'运行条件能否支撑本步执行？',description:'执行请求与返回/报错、相关运行状态。未见权限、依赖、网络、超时、沙箱、资源等运行类报错即通过；有报错迹象才判否。也可承接工具侧否后的本次调用运行条件复核。',yes:'D2',no:'@environment'},
];

export const decisionBranches = [
  { id: 'D1', yes: 'E1', no: 'H1' },
  ...decisionNodes,
];

/** 旁挂节点：不在 decisionBranches、不占题号、无出口；模型判断答否后默认多跑一次，主因归属不变。 */
export const decisionSideJudgment = {
  id: 'D2S',
  trigger: '模型判断答否（主因落模型）',
  title: '动手改模型前，harness 侧是否还有低成本改进可试？',
  description:
    '旁挂判断，不改主因归属（主因仍是模型）。判是须三条全过：① 锚定本次错误——改动对着模型这次错的方式，泛泛的「输入还能更好」不算；② 说得出具体改动——一句话说不出「改什么、为什么可能管用」→ 否，默认否、宁可漏报不误报；③ 只算文本/配置级——重排、精简、补示例、改说明措辞、调取回触发；造新工具、新 Skill、改流程不算。判是记一个次优化对象；否/证据不足不记。单次不级联，最多一个次对象。',
  objects: [
    { id: 'prompt', name: 'Prompt' },
    { id: 'skill', name: 'Skill' },
    { id: 'tool', name: '工具' },
    { id: 'memory', name: '记忆' },
  ],
};

// data.ts 中 objectById 的展示名（用于未知节点标签兜底，保持与前端原行为一致）。
const OBJECT_NAMES = {
  system: '智能体系统',
  model: '模型',
  selection: '选型与替换',
  training: '训练与能力提升',
  quantization: '量化压缩',
  harness: 'Harness',
  prompt: 'Prompt',
  skill: 'Skill',
  tool: '工具',
  memory: '记忆',
  architecture: '架构设计',
  environment: '运行环境与安全监测',
  sandbox: '仿真与沙箱',
  monitoring: '运行状态观测',
  safety: '安全监督',
  support: '跨对象改进与支撑',
  collaboration: '协同优化',
  personalization: '个性化与自进化',
  evaluation: '测评与数据飞轮',
};
const objectName = (id) => OBJECT_NAMES[id] ?? OBJECT_NAMES.system;

/** 路线图/台子节点短问：单一事实源，禁止图上另写一套文案。 */
export function decisionQuestionLabel(id) {
  if (id === 'D1') return gateQuestionTitle;
  if (id === decisionSideJudgment.id) return decisionSideJudgment.title;
  const node = decisionNodes.find((item) => item.id === id);
  if (node) return node.title;
  return objectName(id);
}

/** 列表/徽章用的短名：禁止对用户露出 D1/H1 等内部编号。 */
export function decisionQuestionShortLabel(id) {
  const shorts = {
    D1: '模型输入',
    H1: '历史相关',
    H1A: '历史取回发起',
    H2: 'Prompt 装配',
    H3: 'Skill 选用',
    H4: '工具侧',
    H4E: '工具运行条件',
    D2: '模型判断',
    D2S: 'harness是否有优化空间',
    E1: '环境',
  };
  if (shorts[id]) return shorts[id];
  const full = decisionQuestionLabel(id);
  return full.endsWith('？') ? full.slice(0, -1) : full;
}

/** 路线图与右侧列表共用序号，便于左右对齐。 */
export function decisionQuestionIndex(id) {
  const order = {
    D1: 1,
    H1: 2,
    H1A: 3,
    H2: 4,
    H3: 5,
    H4: 6,
    H4E: 7,
    E1: 8,
    D2: 9,
  };
  return order[id] ?? null;
}

/** 图上换行：固定两行断点（仅 \n，不靠自动拆字）；列表/台子仍用无换行标题。 */
export function decisionQuestionLabelWrapped(id) {
  const wraps = {
    D1: '本步模型输入是否齐全、\n精准、一致？',
    H1: '历史相关信息是否\n正确取回？',
    H1A: '本步是否已发起\n历史取回？',
    H2: 'Prompt 装配\n是否按规范？',
    H3: 'Skill 选用及顺序\n是否合理？',
    H4: '直连工具选用、顺序\n与执行是否合理？',
    H4E: '工具的运行条件\n是否支撑本次调用？',
    E1: '运行条件能否\n支撑本步执行？',
    D2: '本步模型做出的决策\n是否正确？',
    D2S: 'harness是否有优化空间',
    environment: '运行环境与\n安全监测',
  };
  if (wraps[id]) return wraps[id];
  return decisionQuestionLabel(id);
}

/** 兼容旧三标准 → 总问三态。 */
export function gateFromVerdicts(verdicts) {
  const values = [verdicts.complete, verdicts.precise, verdicts.consistent];
  if (values.includes('no')) return 'no';
  if (values.every((value) => value === 'yes')) return 'yes';
  return 'unknown';
}

export function decisionTarget(id, answer) {
  const node = decisionBranches.find((item) => item.id === id);
  if (!node) return null;
  if (answer === 'yes') return node.yes;
  if (answer === 'no') return node.no;
  // 旧档兼容：拆掉「不适用」前它本就与「是」同路，一律按是路由
  if (answer === 'na') return node.na ?? node.yes;
  return null;
}

function resolveNext(id, answer) {
  return decisionTarget(id, answer);
}

export function deriveDecision(verdicts, answers, entry = 'D1', options) {
  const gate =
    options?.gate === 'yes' || options?.gate === 'no' || options?.gate === 'unknown'
      ? options.gate
      : gateFromVerdicts(verdicts);
  const input = (gate === 'yes' || gate === 'no' || gate === 'unknown' ? gate : 'unknown');
  const path = entry === 'D1' ? [{ id: 'D1', answer: input }] : [];
  if (entry === 'D1' && input === 'unknown') return { path, current: null, candidate: null, pending: true };
  let current = entry === 'H4' ? 'H4' : resolveNext('D1', input);
  for (let i = 0; i < 16; i++) {
    if (current.startsWith('@')) return { path, current: null, candidate: current.slice(1), pending: false };
    const answer = answers[current];
    if (!answer) return { path, current, candidate: null, pending: false };
    path.push({ id: current, answer });
    if (answer === 'unknown') return { path, current: null, candidate: null, pending: true };
    const next = resolveNext(current, answer);
    if (!next) return { path, current: null, candidate: null, pending: true };
    current = next;
  }
  return { path, current: null, candidate: null, pending: true };
}
