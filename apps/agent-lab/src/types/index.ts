// ============ 基础类型 ============

export type NodeKind =
  | 'io'        // 用户输入 / 最终输出
  | 'guard'     // 安全护栏
  | 'context'   // 上下文组装
  | 'llm'       // LLM 推理
  | 'decide'    // 决策路由
  | 'tool'      // 工具执行
  | 'observe'   // 观察/结果解析
  | 'memory'    // 记忆读写
  | 'reflect'   // 反思
  | 'agent'     // 子智能体
  | 'gateway'   // MCP 工具网关
  | 'skill'     // Skill 库

export interface NodeDef {
  id: string
  label: string
  sub: string          // 英文/小字标注
  kind: NodeKind
  x: number            // viewBox 中心坐标
  y: number
  /** 需要哪个配置开启才出现 */
  requires?: 'inputGuard' | 'outputGuard' | 'memory' | 'mcpGateway' | 'skills'
  desc: string         // 职责
  io: string           // 输入 → 输出
  failure: string      // 典型失败模式
}

export interface EdgeDef {
  id: string
  from: string
  to: string
  label?: string
  dashed?: boolean
  /** 条件边：仅配置开启时存在 */
  requires?: 'inputGuard' | 'outputGuard' | 'memory' | 'mcpGateway' | 'skills'
  /** 反向绕行（回边走外侧曲线） */
  bend?: number
}

export interface ArchDef {
  id: string
  name: string
  en: string
  tagline: string
  principle: string
  pros: string[]
  cons: string[]
  bestFor: string
  nodes: NodeDef[]
  edges: EdgeDef[]
}

// ============ 配置 ============

export interface AgentConfig {
  model: 'small' | 'medium' | 'large'
  temperature: number
  memory: boolean
  tools: { search: boolean; calculator: boolean; code: boolean }
  mcpGateway: boolean
  skills: boolean
  inputGuard: boolean
  outputGuard: boolean
  maxIterations: number
}

// ============ 任务场景 ============

export interface Scenario {
  id: string
  name: string
  tag: string
  userMessage: string
  desc: string
  difficulty: 1 | 2 | 3
  needsTools: Array<'search' | 'calculator' | 'code'>
  needsMemory: boolean
  needsPlanning: boolean
  attack: boolean
  steps: number
}

// ============ 模拟结果 ============

export type StepKind =
  | 'info' | 'llm' | 'tool' | 'guard' | 'mem' | 'plan' | 'skill'
  | 'retry' | 'error' | 'block' | 'success'

export interface TraceStep {
  nodeId: string
  edgeId?: string        // 本步数据流经哪条边
  kind: StepKind
  message: string
  tokens?: number
  latency?: number
}

export interface Outcome {
  status: 'success' | 'partial' | 'failed' | 'blocked' | 'breached'
  quality: number        // 0-100
  totalTokens: number
  totalLatency: number
  toolCalls: number
  iterations: number
  summary: string
}

export interface SimResult {
  steps: TraceStep[]
  outcome: Outcome
}

export interface RunRecord {
  id: number
  archName: string
  scenarioName: string
  configSummary: string
  outcome: Outcome
}
