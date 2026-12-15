export type Chapter = {
  id: string;
  number: number;
  title: string;
  navTitle: string;
  description: string;
  topics: string[];
  href?: string;
  status: 'available' | 'intro' | 'planned';
};

export const chapters: Chapter[] = [
  {id:'preface',number:0,title:'前言',navTitle:'前言',description:'明确指南背景、目标、范围、职责与使用路径，建立团队的调优共识。',topics:['背景与目标','范围与职责','使用路径'],href:'/preface',status:'available'},
  {id:'outline',number:1,title:'Agent 调优技术总纲',navTitle:'调优技术总纲',description:'用三层职责与运行记录明确异常位置、归因依据和责任边界，再决定优化方向。',topics:['三层归因','定位方法','决策框架'],href:'/guide',status:'available'},
  {id:'harness',number:2,title:'Harness 调优技术',navTitle:'Harness 调优',description:'用任务状态、阶段编排与执行控制建立整体框架，再展开上下文优化十六问与工具/Skill 的分层契约治理。',topics:['编排与护栏','上下文与记忆','工具与Skill'],href:'/learn/harness-overview',status:'available'},
  {id:'model',number:3,title:'模型调优技术',navTitle:'模型调优',description:'先按硬条件与任务场景圈定候选、用业务测评数据完成取舍，再沿 SFT 到强化学习的路线补强能力缺口，并以错例回流持续迭代。',topics:['模型选型','业务训练','强化学习与迭代'],href:'/learn/model-selection',status:'available'},
  {id:'environment',number:4,title:'运行环境优化技术',navTitle:'运行环境优化',description:'用沙箱与环境框架搭建边界可信、可复现、全过程留痕的运行环境，配合运行状态观测与旁路安全监测，守住闭环运行。',topics:['沙箱与环境构建','运行状态观测','安全监测'],href:'/learn/environment',status:'available'},
  {id:'personalization',number:5,title:'个性化与自进化技术',navTitle:'个性化与自进化',description:'辨析个性化、自进化与递归自我改进，用受约束的个性化自进化与个性化平台，在安全可控的前提下贴合本地合理差异。',topics:['概念与边界','个性化平台'],href:'/learn/personalization',status:'available'},
  {id:'evaluation',number:6,title:'智能体测评技术',navTitle:'测评技术',description:'把测评建成判断机制：四类对象、三层 Benchmark 与指标金字塔，三方协同六阶段推进，用数据飞轮让有效经验持续复用。',topics:['测评理念与对象','Benchmark与指标','协同与数据飞轮'],href:'/learn/evaluation',status:'available'},
  {id:'conclusion',number:7,title:'总结',navTitle:'总结',description:'复盘技术与业务之间的鸿沟，沉淀五条思考：调优对象是任务系统，测评是判断机制，资产决定上限，自进化以安全为界。',topics:['复盘与鸿沟','五条思考','结语'],href:'/learn/conclusion',status:'available'},
];

type PrefaceSection = {id:string;title:string;children?:{id:string;title:string}[]};
export const prefaceSections:PrefaceSection[] = [
  {id:'background',title:'编写背景',children:[
    {id:'industry',title:'行业背景'},
    {id:'medical',title:'医疗场景的特殊性'},
    {id:'internal',title:'内部现状'},
    {id:'gaps',title:'四个不统一'},
  ]},
  {id:'principles',title:'编写目标与核心章节',children:[
    {id:'goals',title:'编写目标'},
    {id:'chapter-guide',title:'指南结构与章节导读'},
  ]},
  {id:'scope',title:'适用范围与使用方式',children:[
    {id:'applicability',title:'适用范围'},
    {id:'role-map',title:'分角色阅读地图'},
    {id:'reading',title:'三种使用路径'},
    {id:'collaboration',title:'内部协作 SOP（建议）'},
  ]},
  {id:'maintenance',title:'编写、评审与维护机制'},
  {id:'references',title:'引用'},
];

export function chapterForPath(pathname:string){
  if(pathname.startsWith('/preface'))return 'preface';
  if(pathname==='/learn/harness-overview'||pathname==='/learn/harness-context'||pathname==='/learn/harness-tools')return 'harness';
  if(pathname==='/learn/model-selection'||pathname==='/learn/model-training'||pathname==='/learn/model-rl')return 'model';
  if(pathname==='/learn/environment'||pathname==='/learn/observation'||pathname==='/learn/supervision')return 'environment';
  if(pathname==='/learn/personalization'||pathname==='/learn/personalization-platform')return 'personalization';
  if(pathname==='/learn/evaluation'||pathname==='/learn/benchmark'||pathname==='/learn/evaluation-loop')return 'evaluation';
  if(pathname==='/learn/conclusion')return 'conclusion';
  if(pathname==='/guide'||pathname.startsWith('/learn/'))return 'outline';
  return null;
}
