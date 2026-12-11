export type PhaseNumber = 1 | 2 | 3 | 4 | 5 | 6;
export type Verdict = '' | 'yes' | 'no' | 'unknown';
export type Answer = Exclude<Verdict, ''> | 'na';
export type Criterion = 'complete' | 'precise' | 'consistent';
export type Message = { role: string; content: string };
export interface ObjectDef { id: string; name: string; definition: string; purpose: string; course: string; group?: boolean }
export const objects: ObjectDef[] = [
  {id:'system', name:'智能体系统', definition:'由模型、组织与执行机制及运行环境共同构成的任务系统。', purpose:'把用户请求转化为可执行的任务，并根据执行反馈完成交付。',course:'runtime',group:true},
  {id:'model',name:'模型',definition:'根据实际收到的上下文，生成判断、回答或动作建议的模型。',purpose:'理解任务、选择下一步，并组织输出。',course:'model',group:true},
  {id:'selection',name:'选型与替换',definition:'在统一任务和约束下比较候选模型。',purpose:'找到基础能力、响应速度和部署成本合适的模型。',course:'model'},
  {id:'training',name:'训练与能力提升',definition:'通过训练调整模型参数，适配任务能力或业务判断习惯。',purpose:'在基础能力已确认的前提下，改善特定任务表现。',course:'model'},
  {id:'quantization',name:'量化压缩',definition:'通过降低数值精度或压缩模型降低推理资源需求。',purpose:'在可接受的效果范围内改善速度、内存和部署成本。',course:'model'},
  {id:'harness',name:'Harness',definition:'围绕模型组织信息、调度动作并管理任务状态的机制。',purpose:'准备输入、校验和执行动作，把结果反馈给后续调用。',course:'context',group:true},
  {id:'prompt',name:'Prompt',definition:'为当前任务提供的角色、规则、约束和指令。',purpose:'让模型清楚任务要求及行为边界。',course:'context'},
  {id:'skill',name:'Skill',definition:'具有适用条件、操作步骤和所需资源的任务说明。',purpose:'把业务流程组织成可以选择和执行的工作方法。',course:'decisions'},
  {id:'tool',name:'工具',definition:'供智能体调用的接口、函数或执行能力。',purpose:'查询信息、执行操作，并返回可核对的结果或错误。',course:'locate'},
  {id:'memory',name:'记忆',definition:'管理可在后续交互中使用的信息的机制。',purpose:'保存和取回任务历史、关键信息或偏好，为后续任务提供所需信息。',course:'context'},
  {id:'architecture',name:'架构设计',definition:'组件之间的信息组织、状态传递和执行控制方式。',purpose:'协调上下文组装、任务编排、重试与结束条件。',course:'runtime'},
  {id:'environment',name:'运行环境与安全监测',definition:'任务执行所依赖的资源、环境和监测机制。',purpose:'提供执行条件，观察异常，并在需要时预警或拦截。',course:'decisions',group:true},
  {id:'sandbox',name:'仿真与沙箱',definition:'可控制条件的运行与验证环境。',purpose:'隔离影响、复现行为，检验资源与配置。',course:'verify'},
  {id:'monitoring',name:'运行状态观测',definition:'对执行过程、资源和异常状态的记录与展示。',purpose:'让过程可见、异常可追溯。',course:'runtime'},
  {id:'safety',name:'安全监督',definition:'针对风险行为的监测、校验、预警与拦截机制。',purpose:'使高风险动作遵守既定边界并留下可查记录。',course:'decisions'},
  {id:'support',name:'跨对象改进与支撑',definition:'位于智能体系统之外，为模型与Harness协同、反馈适配及整体测评提供支撑的机制。',purpose:'将验证与反馈回流到具体对象，持续改善整体任务效果；不代表同时自动修改全部组件。',course:'verify',group:true},
  {id:'collaboration',name:'协同优化',definition:'对多个组件配合方式进行有计划的联合调整。',purpose:'在单侧优化遇到瓶颈后，验证协同改进的收益。',course:'verify'},
  {id:'personalization',name:'个性化与自进化',definition:'利用用户偏好、纠正和任务反馈，持续适配模型行为、Prompt与记忆等机制。',purpose:'形成可验证的改进候选；涉及模型参数或机制更新时需另行验证，环境仍是执行与测试条件。',course:'personalization'},
  {id:'evaluation',name:'测评与数据飞轮',definition:'在明确任务、指标和环境条件下，验证整套智能体系统效果并积累反馈数据的体系。',purpose:'比较具体改动对完整任务的影响，回流样本与判据，为下一轮归因和优化提供依据。',course:'evaluation'},
];
export const objectById = (id: string) => objects.find(o=>o.id===id) ?? objects[0];
export const phaseNames: Record<PhaseNumber,string> = {1:'请求接收与任务状态读取',2:'上下文准备与组装',3:'模型调用与返回',4:'动作校验、调度与执行',5:'结果处理与状态更新',6:'输出处理与交付'};
export const numerals: Record<PhaseNumber,string> = {1:'①',2:'②',3:'③',4:'④',5:'⑤',6:'⑥'};

// Source observations stay unchanged; loops and phase assignments are a separate reading map.
export interface Observation { id:string; traceId:string; parentObservationId:string|null; type:string; name:string; startTime:string; endTime:string|null; level:string; input:unknown; output:unknown; model?:string; statusMessage?:string|null; metadata:Record<string,unknown>; [key:string]:unknown }
export interface Loop {id:string;index:number;title:string;summary:string;phaseRecords:Partial<Record<PhaseNumber,string[]>>;anchorId?:string;owner?:string;modelIds?:string[];startTime?:string;endTime?:string|null}

export interface DecisionNode {id:string;title:string;description:string;yes:string;no:string;na?:string}
/** 总问 D1：不在 decisionNodes 循环里，但图与台子共用此标题。 */
export const gateQuestionTitle = '本步模型输入是否齐全、精准、一致？';
export const decisionNodes:DecisionNode[]=[
 {id:'H1',title:'历史相关信息是否正确取回？',description:'本步依赖的历史对话、记忆/检索与任务相关状态，取回侧是否取对：漏取、错取、过期都算否。只判取回不判装入——取回对了但没进输入属装配问题，本题仍算通过，留给下一题。不依赖历史且材料为空也算通过。否 → 下一题核是否已发起取回。',yes:'H2',no:'H1A'},
 {id:'H1A',title:'本步是否已发起历史取回？',description:'上游已判定依赖历史但结果不对/缺失。本题只核有没有发起取回类调用：已发起 → 记忆；未见发起 → 模型判断。不再重判要不要历史。',yes:'@memory',no:'D2'},
 {id:'H2',title:'Prompt 装配是否按规范？',description:'角色与规则、任务约束及 Skill/工具说明是否按规范装入（装配≠源文写得好不好）。',yes:'H3',no:'@prompt'},
 {id:'H3',title:'Skill 选用及顺序是否合理？',description:'对照 Skill 约束核对选用及顺序；含 Skill 点名的工具链是否按约束使用。无 Skill 场景不算问题，判是；该用 Skill 却没用判否。否 → Skill。',yes:'H4',no:'@skill'},
 {id:'H4',title:'直连工具选用、顺序与执行是否合理？',description:'核对直连工具（不经 Skill 编排）的选用与顺序，以及入参/返回/能力缺口。无直连工具调用且不算问题也判是。否 → 下一题核工具运行条件。不复审 Skill 选用；前序若已判定模型决策正确，不以「模型本可选别的」再否。',yes:'@architecture',no:'H4E'},
 {id:'H4E',title:'工具的运行条件是否支撑本次调用？',description:'上游工具侧已否。只判失败迹象更像运行条件不支撑，还是条件够仍属工具侧：是 → 工具；否 → 环境。',yes:'@tool',no:'@environment'},
 {id:'D2',title:'本步模型做出的决策是否正确？',description:'运行条件已过关、输入默认足够。只看本步发言与选用及参数对不对；否 → 模型；是 → 若涉及工具调用，再核工具侧（H4）。不因工具执行失败判否。可接受「依赖历史但未见取回」前提。',yes:'H4',no:'@model'},
 {id:'E1',title:'运行条件能否支撑本步执行？',description:'执行请求与返回/报错、相关运行状态。未见权限、依赖、网络、超时、沙箱、资源等运行类报错即通过；有报错迹象才判否。也可承接工具侧否后的本次调用运行条件复核。',yes:'D2',no:'@environment'},
];
export const decisionBranches: Pick<DecisionNode, 'id' | 'yes' | 'no' | 'na'>[] = [
  { id: 'D1', yes: 'E1', no: 'H1' },
  ...decisionNodes,
];

/** 旁挂节点：不在 decisionBranches、不占题号、无出口；模型判断答否后默认多跑一次，主因归属不变。 */
export type DecisionSideJudgment = {
  id: 'D2S';
  trigger: string;
  title: string;
  description: string;
  objects: { id: 'prompt' | 'skill' | 'tool' | 'memory'; name: string }[];
};
export const decisionSideJudgment: DecisionSideJudgment = {
  id: 'D2S',
  trigger: '模型判断答否（主因落模型）',
  title: '动手改模型前，harness 侧是否还有低成本改进可试？',
  description:
    '旁挂判断，不改主因归属（主因仍是模型）。判是须三条全过：① 锚定本次错误——改动对着模型这次错的方式，泛泛的「输入还能更好」不算；② 说得出具体改动——一句话说不出「改什么、为什么可能管用」→ 否，默认否、宁可漏报不误报；③ 只算文本/配置级——重排、精简、补示例、改说明措辞、调取回触发；造新工具、新 Skill、改流程不算。判是记一个次优化对象；否/证据不足不记。单次不级联，最多一个次对象。',
  objects: (['prompt', 'skill', 'tool', 'memory'] as const).map((id) => ({
    id,
    name: objectById(id).name,
  })),
};

/** 路线图/台子节点短问：单一事实源，禁止图上另写一套文案。 */
export function decisionQuestionLabel(id: string): string {
  if (id === 'D1') return gateQuestionTitle;
  if (id === decisionSideJudgment.id) return decisionSideJudgment.title;
  const node = decisionNodes.find((item) => item.id === id);
  if (node) return node.title;
  return objectById(id).name;
}

/** 列表/徽章用的短名：禁止对用户露出 D1/H1 等内部编号。 */
export function decisionQuestionShortLabel(id: string): string {
  const shorts: Record<string, string> = {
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
export function decisionQuestionIndex(id: string): number | null {
  const order: Record<string, number> = {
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
export function decisionQuestionLabelWrapped(id: string): string {
  const wraps: Record<string, string> = {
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

export type DeriveOptions = {
  /** 总问：能 yes / 不能 no / 证据不足 unknown；优先于三标准聚合 */
  gate?: Verdict;
  /** @deprecated H3/HT 拆分后不再用于路由；仅兼容旧存档展示 */
  selectionFault?: Partial<Record<string, 'skill' | 'tool'>>;
};

/** 兼容旧三标准 → 总问三态。 */
export function gateFromVerdicts(verdicts: Record<Criterion, Verdict>): Verdict {
  const values = [verdicts.complete, verdicts.precise, verdicts.consistent];
  if (values.includes('no')) return 'no';
  if (values.every((value) => value === 'yes')) return 'yes';
  return 'unknown';
}

export function decisionTarget(id: string, answer: Answer): string | null {
  const node = decisionBranches.find(item => item.id === id);
  if (!node) return null;
  if (answer === 'yes') return node.yes;
  if (answer === 'no') return node.no;
  // 旧档兼容：拆掉「不适用」前它本就与「是」同路，一律按是路由
  if (answer === 'na') return node.na ?? node.yes;
  return null;
}

function resolveNext(id: string, answer: Answer): string | null {
  return decisionTarget(id, answer);
}

export function deriveDecision(
  verdicts: Record<Criterion, Verdict>,
  answers: Record<string, Answer>,
  entry: 'D1' | 'H4' = 'D1',
  options?: DeriveOptions,
) {
  const gate =
    options?.gate === 'yes' || options?.gate === 'no' || options?.gate === 'unknown'
      ? options.gate
      : gateFromVerdicts(verdicts);
  const input = (gate === 'yes' || gate === 'no' || gate === 'unknown' ? gate : 'unknown') as Answer;
  const path: { id: string; answer: Answer }[] = entry === 'D1' ? [{ id: 'D1', answer: input }] : [];
  if (entry === 'D1' && input === 'unknown') return { path, current: null, candidate: null, pending: true };
  let current = entry === 'H4' ? 'H4' : resolveNext('D1', input)!;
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

export interface Investigation {sourceVersion?:string;sourceFingerprint?:string;modelObservationId?:string;mappingConfirmed?:boolean;mappingOverrides?:Record<string,{loop:number;phase:PhaseNumber}|null>;manualLoops?:Loop[];references?:{observationId:string;field:string;path:string}[];id:string;traceId:string;contrastIds:string[];createdAt:string;updatedAt:string;stage:number;loop:number;phase:PhaseNumber;observationId?:string;method:'keyword'|'status'|'compare';keyword:string;/** @deprecated 迁移用；权威字段为 issueBrief */symptom:string;/** @deprecated 迁移用；权威字段为 issueBrief */expected:string;/** 问题与预期（全流程权威） */issueBrief:string;/** 总问：能 yes / 不能 no / 证据不足 unknown */gateAnswer?:Verdict;checks:Record<string,{verdict:Verdict;note:string}>;verdicts:Record<Criterion,Verdict>;notes:Record<Criterion,string>;answers:Record<string,Answer>;/** @deprecated H3/HT 拆分后不再写入；仅兼容旧存档 */selectionFault?:Partial<Record<string,'skill'|'tool'>>;decisionNotes:Record<string,string>;pending:string;candidateLoops:number[];reviewRequired:boolean;noIssue:boolean;history:string[]}
export type StepCheck={expected:string;verdict:Verdict;note:string;missing:string};
export type PracticeState={pane:'inspect'|'expected'|'judge'|'confirm';scope:'all'|'step';stepChecks:Record<string,StepCheck>;rootSubmitted?:boolean;drafts?:Record<string,Answer>;draftNotes?:Record<string,string>;criteriaDraft?:Record<Criterion,Verdict>;criteriaNotes?:Record<Criterion,string>;gateDraft?:Verdict;gateNote?:string;/** @deprecated 界面已取消「可选线索」；保留字段仅兼容旧本地草稿 */gateHint?:''|'missing'|'incorrect';/** 进入决策台后的核对方式：人工 / 自动打开已有 LLM 辅助 */reviewMode?:'manual'|'llm';/** 已自动生成排查记录的级联结论指纹；重跑结论变了才再次生成 */cascadeAppliedKey?:string;/** @deprecated 仅兼容旧草稿 */selectionFaultDrafts?:Partial<Record<string,'skill'|'tool'>>;timeline?:TimelineState};
export interface Investigation {practice?:PracticeState;assistCitations?:import('./assist-source-storage').CitationArchive}
export interface Investigation {location?:{key:string;label:string;entry:'D1'|'H4'}}
/** 旁挂判定落库：模型判断答否后 harness是否有优化空间判是时记一个次优化对象；主因归属不变 */
export interface Investigation {secondary?:{object:'prompt'|'skill'|'tool'|'memory';note:string}}
export interface TimelineState {selected?:string;scopePath?:{id:string;callerKey:string|null;returnSelected:string}[];checking?:string;checkingScope?:{id:string;callerKey:string|null;returnSelected:string}[];searchScope?:'execution'|'full';modelChoices?:Record<string,string>}

/** 问题与预期：去空白，多段用中文分号连接。 */
export function normalizeIssueBrief(...parts:(string|null|undefined)[]):string{
  return parts.map((part)=>String(part??'').trim()).filter(Boolean).join('；');
}

/** 读取权威「问题与预期」：issueBrief → expected → symptom。 */
export function issueBriefOf(inv:Pick<Investigation,'issueBrief'|'expected'|'symptom'>|Record<string,unknown>):string{
  const record=inv as Partial<Investigation>;
  return normalizeIssueBrief(record.issueBrief)||normalizeIssueBrief(record.expected)||normalizeIssueBrief(record.symptom);
}

/** 旧排查记录补 issueBrief；已有则不覆盖。 */
export function migrateIssueBrief<T extends Partial<Investigation>>(inv:T):T & {issueBrief:string}{
  const brief=normalizeIssueBrief(inv.issueBrief)||issueBriefOf(inv);
  return {...inv,issueBrief:brief};
}

// crypto.randomUUID 仅在安全上下文（https/localhost）可用；内网IP走http时用 getRandomValues 兜底。
function investigationId():string{
 if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
 const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&0x0f)|0x40;bytes[8]=(bytes[8]&0x3f)|0x80;
 const hex=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
 return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
export function newInvestigation(traceId:string,contrastIds:string[],symptom:string,expected:string):Investigation {
 const issueBrief=normalizeIssueBrief(expected)||normalizeIssueBrief(symptom);
 const now=new Date().toISOString();return {id:`inv-${investigationId()}`,traceId,contrastIds,createdAt:now,updatedAt:now,stage:0,loop:1,phase:3,method:'keyword',keyword:'',symptom,expected,issueBrief,gateAnswer:'',checks:{},verdicts:{complete:'',precise:'',consistent:''},notes:{complete:'',precise:'',consistent:''},answers:{},selectionFault:{},decisionNotes:{},pending:'',candidateLoops:[],reviewRequired:false,noIssue:false,history:[]};
}
