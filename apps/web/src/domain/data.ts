type PhaseNumber = 1 | 2 | 3 | 4 | 5 | 6;
export type Verdict = '' | 'yes' | 'no' | 'unknown';
export type Answer = Exclude<Verdict, ''> | 'na';
export type Criterion = 'complete' | 'precise' | 'consistent';
interface ObjectDef { id: string; name: string; definition: string; purpose: string; course: string; group?: boolean }
export const objects: ObjectDef[] = [
  {id:'system', name:'智能体系统', definition:'由模型、组织与执行机制及运行环境共同构成的任务系统。', purpose:'把用户请求转化为可执行的任务，并根据执行反馈完成交付。',course:'runtime',group:true},
  {id:'model',name:'模型',definition:'根据实际收到的上下文，生成判断、回答或动作建议的模型。',purpose:'理解任务、选择下一步，并组织输出。',course:'model-selection',group:true},
  {id:'selection',name:'选型与替换',definition:'在统一任务和约束下比较候选模型。',purpose:'找到基础能力、响应速度和部署成本合适的模型。',course:'model-selection'},
  {id:'training',name:'训练与能力提升',definition:'通过训练调整模型参数，适配任务能力或业务判断习惯。',purpose:'在基础能力已确认的前提下，改善特定任务表现。',course:'model-training'},
  {id:'quantization',name:'量化压缩',definition:'通过降低数值精度或压缩模型降低推理资源需求。',purpose:'在可接受的效果范围内改善速度、内存和部署成本。',course:'model-selection'},
  {id:'harness',name:'Harness',definition:'围绕模型组织信息、调度动作并管理任务状态的机制。',purpose:'准备输入、校验和执行动作，把结果反馈给后续调用。',course:'harness-overview',group:true},
  {id:'prompt',name:'Prompt',definition:'为当前任务提供的角色、规则、约束和指令。',purpose:'让模型清楚任务要求及行为边界。',course:'harness-context'},
  {id:'skill',name:'Skill',definition:'具有适用条件、操作步骤和所需资源的任务说明。',purpose:'把业务流程组织成可以选择和执行的工作方法。',course:'harness-tools'},
  {id:'tool',name:'工具',definition:'供智能体调用的接口、函数或执行能力。',purpose:'查询信息、执行操作，并返回可核对的结果或错误。',course:'harness-tools'},
  {id:'memory',name:'记忆',definition:'管理可在后续交互中使用的信息的机制。',purpose:'保存和取回任务历史、关键信息或偏好，为后续任务提供所需信息。',course:'harness-context'},
  {id:'architecture',name:'架构设计',definition:'组件之间的信息组织、状态传递和执行控制方式。',purpose:'协调上下文组装、任务编排、重试与结束条件。',course:'harness-overview'},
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

// Source observations stay unchanged; loops and phase assignments are a separate reading map.
export interface Observation { id:string; traceId:string; parentObservationId:string|null; type:string; name:string; startTime:string; endTime:string|null; level:string; input:unknown; output:unknown; model?:string; statusMessage?:string|null; metadata:Record<string,unknown>; [key:string]:unknown }
export interface Loop {id:string;index:number;title:string;summary:string;phaseRecords:Partial<Record<PhaseNumber,string[]>>;anchorId?:string;owner?:string;modelIds?:string[];startTime?:string;endTime?:string|null}

// 诊断路由表/问题标签：与后端编排共用 packages/shared/decision-route.mjs 的单一实现。
export {
  gateQuestionTitle,
  decisionNodes,
  decisionBranches,
  decisionSideJudgment,
  decisionQuestionLabel,
  decisionQuestionShortLabel,
  decisionQuestionIndex,
  decisionQuestionLabelWrapped,
  gateFromVerdicts,
  decisionTarget,
  deriveDecision,
} from "@agent-optimize/shared/decision-route.mjs";
export type {
  DecisionNode,
  DecisionSideJudgment,
  DeriveOptions,
  DeriveResult,
} from "@agent-optimize/shared/decision-route.mjs";

export interface Investigation {sourceVersion?:string;sourceFingerprint?:string;/** 证据来源范围（数据源+项目查询串）；旧记录可缺省 */sourceScope?:string;/** 证据形态：single 原始单条 / round 整轮组合 */evidenceKind?:'single'|'round';modelObservationId?:string;mappingConfirmed?:boolean;mappingOverrides?:Record<string,{loop:number;phase:PhaseNumber}|null>;manualLoops?:Loop[];references?:{observationId:string;field:string;path:string}[];id:string;traceId:string;contrastIds:string[];createdAt:string;updatedAt:string;stage:number;loop:number;phase:PhaseNumber;observationId?:string;method:'keyword'|'status'|'compare';keyword:string;/** @deprecated 迁移用；权威字段为 issueBrief */symptom:string;/** @deprecated 迁移用；权威字段为 issueBrief */expected:string;/** 问题与预期（全流程权威） */issueBrief:string;/** 总问：能 yes / 不能 no / 证据不足 unknown */gateAnswer?:Verdict;checks:Record<string,{verdict:Verdict;note:string}>;verdicts:Record<Criterion,Verdict>;notes:Record<Criterion,string>;answers:Record<string,Answer>;/** @deprecated H3/HT 拆分后不再写入；仅兼容旧存档 */selectionFault?:Partial<Record<string,'skill'|'tool'>>;decisionNotes:Record<string,string>;pending:string;candidateLoops:number[];reviewRequired:boolean;noIssue:boolean;history:string[]}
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
