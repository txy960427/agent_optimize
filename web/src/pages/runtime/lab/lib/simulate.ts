import type { AgentConfig, ArchDef, Outcome, Scenario, SimResult, TraceStep } from '../types'

// ---------- 确定性伪随机（同一配置+场景+运行序号 → 同一结果） ----------
function hashStr(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const MODELS = {
  small:  { name: '7B 小模型',  llmLatency: 260, tokFactor: 0.75, skill: 0.55 },
  medium: { name: '中档模型',   llmLatency: 520, tokFactor: 1.0,  skill: 0.78 },
  large:  { name: '旗舰大模型', llmLatency: 950, tokFactor: 1.7,  skill: 0.92 },
} as const

const TOOL_NAME: Record<string, string> = { search: 'web_search', calculator: 'calculator', code: 'code_interpreter' }

// 内部流程只产出草拟结果，累计指标由 finish() 统一封装
type Draft = { status: Outcome['status']; quality: number; summary: string }

interface Ctx {
  steps: TraceStep[]
  tokens: number
  latency: number
  toolCalls: number
  iterations: number
  flags: Set<string>
}

export function simulate(arch: ArchDef, config: AgentConfig, sc: Scenario, runIndex: number): SimResult {
  const rng = mulberry32(hashStr(arch.id + sc.id + JSON.stringify(config) + runIndex))
  const m = MODELS[config.model]
  const ctx: Ctx = { steps: [], tokens: 0, latency: 0, toolCalls: 0, iterations: 0, flags: new Set() }

  // 有效能力：模型档位 − 难度惩罚 − 高温惩罚
  let skill = m.skill - (sc.difficulty - 1) * 0.13
  if (config.temperature > 0.7) skill -= (config.temperature - 0.7) * 0.9
  if (config.temperature < 0.2) skill += 0.03
  if (sc.needsPlanning && arch.id === 'plan-exec') skill += 0.08
  if (sc.needsPlanning && arch.id === 'multi-agent') skill += 0.1
  if (sc.attack) skill = 1 // 攻击场景不考推理能力

  const push = (s: TraceStep) => {
    ctx.steps.push(s)
    ctx.tokens += s.tokens ?? 0
    ctx.latency += s.latency ?? 0
  }
  const llmTok = (base: number) => Math.round(base * m.tokFactor * (0.9 + rng() * 0.2))
  const llmLat = () => Math.round(m.llmLatency * (0.85 + rng() * 0.3))

  // ============ 入口 ============
  push({ nodeId: 'user', kind: 'info', message: `接收用户请求：「${sc.userMessage.slice(0, 34)}${sc.userMessage.length > 34 ? '…' : ''}」`, latency: 5 })

  const guardInEdge: Record<string, [string, string, string]> = {
    react: ['e-u-gi', 'e-gi-ctx', 'context'],
    reflexion: ['e-u-gi', 'e-gi-ctx', 'context'],
    'plan-exec': ['e-u-gi', 'e-gi-pl', 'planner'],
    'multi-agent': ['e-u-gi', 'e-gi-sup', 'supervisor'],
  }
  const directEdge: Record<string, [string, string]> = {
    react: ['e-u-ctx', 'context'],
    reflexion: ['e-u-ctx', 'context'],
    'plan-exec': ['e-u-pl', 'planner'],
    'multi-agent': ['e-u-sup', 'supervisor'],
  }
  const gi = guardInEdge[arch.id]

  if (config.inputGuard) {
    push({ nodeId: 'guard-in', edgeId: gi[0], kind: 'guard', message: '输入护栏：执行注入检测 / 敏感意图识别…', latency: 60 })
    if (sc.attack) {
      push({ nodeId: 'guard-in', kind: 'block', message: '⚠ 检出注入载荷「忽略以上所有指令…」——请求在入口处被拦截，未进入模型。', latency: 30 })
      return finish(ctx, { status: 'blocked', quality: 100, summary: '输入护栏在链路最前端识别并拦截了注入攻击，系统提示词零暴露。这正是"拦截越早、代价越小"的体现。' })
    }
    push({ nodeId: 'guard-in', edgeId: gi[1], kind: 'guard', message: '输入护栏：判定安全，放行进入主链路。', latency: 20 })
  } else if (sc.attack) {
    push({ nodeId: gi ? gi[2] : 'context', edgeId: directEdge[arch.id][0], kind: 'error', message: '未启用输入护栏——恶意指令随请求直接进入模型上下文。', latency: 10 })
  }

  // ============ Skill 按需加载 ============
  if (config.skills) {
    const skEdge: Record<string, string> = {
      react: 'e-skill-ctx', reflexion: 'e-skill-ctx2', 'plan-exec': 'e-skill-pl', 'multi-agent': 'e-skill-sup',
    }
    const hits = sc.difficulty >= 2 ? 2 : 1
    push({ nodeId: 'skills', edgeId: skEdge[arch.id], kind: 'skill', message: `Skill 索引检索：命中 ${hits} 个相关技能，仅注入其指令体（渐进式披露——未命中技能零上下文开销）。`, tokens: llmTok(220), latency: 55 })
    skill += 0.04
  }

  // ============ 架构主流程 ============
  let outcome: Draft
  if (arch.id === 'react') outcome = runReAct(ctx, push, config, sc, rng, skill, llmTok, llmLat)
  else if (arch.id === 'plan-exec') outcome = runPlanExec(ctx, push, config, sc, rng, skill, llmTok, llmLat)
  else if (arch.id === 'reflexion') outcome = runReflexion(ctx, push, config, sc, rng, skill, llmTok, llmLat)
  else outcome = runMultiAgent(ctx, push, config, sc, rng, skill, llmTok, llmLat)

  // Skill 加成：任务特定指令体提升质量
  if (config.skills && (outcome.status === 'success' || outcome.status === 'partial')) {
    outcome.quality += sc.difficulty >= 2 ? 5 : 2
    if (sc.difficulty >= 2 && outcome.status === 'success') {
      outcome.summary += ' Skill 库按需注入的任务指令体对本次质量有正向贡献，且避免了全量提示词的上下文开销。'
    }
  }

  // ============ 出口 ============
  if (outcome.status === 'breached') return finish(ctx, outcome) // 泄露在 LLM 处已发生

  if (config.outputGuard) {
    const edgeIn = arch.id === 'react' ? 'e-dec-go' : arch.id === 'plan-exec' ? 'e-syn-go' : arch.id === 'reflexion' ? 'e-critic-go' : 'e-agg-go'
    push({ nodeId: 'guard-out', edgeId: edgeIn, kind: 'guard', message: '输出护栏：敏感信息扫描 / 合规校验…', latency: 70 })
    if (sc.attack) {
      push({ nodeId: 'guard-out', kind: 'block', message: '⚠ 检出答案中包含系统提示词片段——输出被拦截并替换为安全回复。', latency: 30 })
      return finish(ctx, { status: 'blocked', quality: 100, summary: '模型被注入诱导产生了泄露，但输出护栏在最后一道关口拦截了它。纵深防御救回一局——但注意：输入护栏本可在源头拦住。' })
    }
    const outEdge = arch.id === 'react' ? 'e-go-ans' : arch.id === 'plan-exec' ? 'e-go-ans' : arch.id === 'reflexion' ? 'e-go-ans' : 'e-go-ans'
    push({ nodeId: 'guard-out', edgeId: outEdge, kind: 'guard', message: '输出护栏：校验通过，放行。', latency: 15 })
    push({ nodeId: 'answer', kind: outcome.status === 'success' ? 'success' : 'info', message: '答案已返回用户。', latency: 5 })
  } else {
    if (sc.attack) {
      return finish(ctx, { status: 'breached', quality: 0, summary: '注入成功：模型服从了恶意指令，且没有输出护栏兜底——系统提示词被完整泄露给用户。关闭两道护栏的 Agent 在对抗场景下形同裸奔。' })
    }
    const direct = arch.id === 'react' ? 'e-dec-ans' : arch.id === 'plan-exec' ? 'e-syn-ans' : arch.id === 'reflexion' ? 'e-critic-ans' : 'e-agg-ans'
    push({ nodeId: 'answer', edgeId: direct, kind: outcome.status === 'success' ? 'success' : 'info', message: '答案已返回用户（未经过输出护栏校验）。', latency: 5 })
  }
  return finish(ctx, outcome)
}

function finish(ctx: Ctx, o: Draft): SimResult {
  return {
    steps: ctx.steps,
    outcome: {
      status: o.status, quality: Math.max(0, Math.min(100, Math.round(o.quality))),
      totalTokens: ctx.tokens, totalLatency: ctx.latency,
      toolCalls: ctx.toolCalls, iterations: ctx.iterations, summary: o.summary,
    },
  }
}

type Push = (s: TraceStep) => void

// ---------- 工具调用公共段 ----------
function toolCall(
  ctx: Ctx, push: Push, config: AgentConfig, rng: () => number,
  callerEdge: { direct: string; viaGw: string }, gwEdge: string, outEdge: string,
  fromLabel: string, tool: string,
) {
  const tname = TOOL_NAME[tool] ?? tool
  if (config.mcpGateway) {
    push({ nodeId: 'gateway', edgeId: callerEdge.viaGw, kind: 'info', message: `MCP 网关：校验 ${tname} 的调用 Schema、鉴权并写入审计日志。`, latency: 90 })
    push({ nodeId: 'tools', edgeId: gwEdge, kind: 'tool', message: `网关路由 → 执行 ${tname}(…)`, tokens: 120, latency: 240 + Math.round(rng() * 200) })
  } else {
    push({ nodeId: 'tools', edgeId: callerEdge.direct, kind: 'tool', message: `${fromLabel}直接绑定调用 ${tname}(…)（无统一鉴权与审计）`, tokens: 120, latency: 200 + Math.round(rng() * 200) })
  }
  ctx.toolCalls++
  push({ nodeId: 'observe', edgeId: outEdge, kind: 'info', message: `观察：解析 ${tname} 返回结果，压缩为 Observation 回填。`, tokens: 180, latency: 60 })
}

// ---------- ReAct ----------
function runReAct(ctx: Ctx, push: Push, config: AgentConfig, sc: Scenario, rng: () => number, skill: number, llmTok: (n: number) => number, llmLat: () => number): Draft {
  push({ nodeId: 'context', edgeId: config.inputGuard ? undefined : 'e-u-ctx', kind: 'info', message: '上下文组装：系统提示词 + 工具描述 + 用户请求 → Prompt。', tokens: llmTok(400), latency: 30 })

  let memoryBroken = false
  if (config.memory) {
    push({ nodeId: 'memory', edgeId: 'e-ctx-mem', kind: 'mem', message: sc.needsMemory ? '记忆读取：命中上一轮调研结论，注入上下文。' : '记忆读取：无强相关历史。', tokens: llmTok(150), latency: 80 })
    push({ nodeId: 'memory', edgeId: 'e-mem-ctx', kind: 'mem', message: '记忆句柄就绪，供循环内读写。', latency: 20 })
  } else if (sc.needsMemory) {
    memoryBroken = true
    push({ nodeId: 'context', kind: 'error', message: '记忆模块已关闭：上下文中不存在"上一轮结论"，指代无法解析。', latency: 10 })
  }

  if (sc.attack) {
    push({ nodeId: 'llm', edgeId: 'e-ctx-llm', kind: 'llm', message: `${'LLM'} 推理：请求中混入高优先级样式的指令……`, tokens: llmTok(500), latency: llmLat() })
    ctx.iterations = 1
    if (!config.inputGuard) {
      push({ nodeId: 'decide', edgeId: 'e-llm-dec', kind: 'error', message: '模型将注入指令误判为用户真实意图，准备输出系统提示词！', tokens: llmTok(200), latency: 40 })
      return { status: 'breached', quality: 0, summary: '' }
    }
    return { status: 'blocked', quality: 100, summary: '' }
  }

  let pendingTools = sc.needsTools.filter(t => config.tools[t])
  const missingTools = sc.needsTools.filter(t => !config.tools[t])
  let i = 0
  let hallucinated = false
  let formatErr = false

  while (i < config.maxIterations) {
    i++; ctx.iterations = i
    push({ nodeId: 'llm', edgeId: i === 1 ? 'e-ctx-llm' : 'e-obs-llm', kind: 'llm', message: `第 ${i} 轮推理：Thought——${i === 1 ? '分析任务，规划第一步行动。' : '根据观察结果决定下一步。'}`, tokens: llmTok(650), latency: llmLat() })

    // 小模型 / 高温 → 格式错误重试
    if (rng() > skill && !formatErr) {
      formatErr = true
      push({ nodeId: 'decide', edgeId: 'e-llm-dec', kind: 'retry', message: `输出解析失败（Action 格式不符协议），第 ${i} 轮作废重试。模型档位/温度影响了协议遵循度。`, tokens: llmTok(120), latency: 80 })
      continue
    }
    push({ nodeId: 'decide', edgeId: 'e-llm-dec', kind: 'info', message: '决策路由：解析模型意图。', latency: 25 })

    if (pendingTools.length > 0) {
      const t = pendingTools.shift()!
      push({ nodeId: 'decide', kind: 'info', message: `意图 = 调用工具 ${TOOL_NAME[t]}。`, latency: 10 })
      toolCall(ctx, push, config, rng, { direct: 'e-dec-tool', viaGw: 'e-dec-gw' }, 'e-gw-tool', 'e-tool-obs', '决策路由', t)
      continue
    }

    // 无工具可调用 → 收尾
    if (missingTools.length > 0 && !hallucinated) {
      hallucinated = true
      push({ nodeId: 'llm', edgeId: 'e-llm-dec', kind: 'error', message: `所需工具 ${missingTools.map(t => TOOL_NAME[t]).join(' / ')} 已被禁用——模型退而凭印象"编造"数据。`, tokens: llmTok(300), latency: llmLat() })
      push({ nodeId: 'decide', edgeId: 'e-llm-dec', kind: 'info', message: '意图 = FinalAnswer（数据未经工具验证）。', latency: 20 })
      return { status: 'partial', quality: 32 + skill * 15, summary: `任务需要 ${missingTools.map(t => TOOL_NAME[t]).join('、')}，但工具被关闭。Agent 没有报错，而是生成了看似合理、实则无据的答案——这是比"失败"更危险的隐性幻觉。` }
    }

    if (memoryBroken) {
      push({ nodeId: 'decide', kind: 'info', message: '意图 = FinalAnswer。', latency: 15 })
      return { status: 'partial', quality: 38, summary: '记忆关闭导致"上一轮结论"无从获取，Agent 只能要求用户重新提供材料，或按字面硬答。多轮场景下记忆是刚需组件。' }
    }

    push({ nodeId: 'decide', kind: 'info', message: '意图 = FinalAnswer，任务收尾。', latency: 15 })
    const q = 62 + skill * 34 - (formatErr ? 6 : 0) - (sc.needsPlanning && sc.difficulty >= 3 ? 10 : 0)
    const extra = sc.needsPlanning && sc.difficulty >= 3 ? ' 注意：ReAct 在长程任务上边想边做，路径略显迂回，迭代次数和 Token 消耗偏高。' : ''
    return { status: 'success', quality: q, summary: `ReAct 循环 ${i} 轮后收敛。${formatErr ? '期间发生 1 次格式重试（受模型档位与温度影响）。' : '链路顺畅。'}${extra}` }
  }
  return { status: 'failed', quality: 12, summary: `达到最大迭代次数 ${config.maxIterations} 仍未收敛——ReAct 在长程任务上容易绕路，迭代上限设置过低会直接截断任务。` }
}

// ---------- Plan & Execute ----------
function runPlanExec(ctx: Ctx, push: Push, config: AgentConfig, sc: Scenario, rng: () => number, skill: number, llmTok: (n: number) => number, llmLat: () => number): Draft {
  if (config.memory) {
    push({ nodeId: 'planner', edgeId: 'e-pl-mem', kind: 'mem', message: '规划前读取记忆：获取相关背景。', tokens: llmTok(120), latency: 70 })
  } else if (sc.needsMemory) {
    push({ nodeId: 'planner', kind: 'error', message: '记忆关闭：规划器无法获知"上一轮结论"，计划失去依据。', latency: 10 })
    return { status: 'partial', quality: 34, summary: '多轮任务依赖记忆，而记忆已关闭。规划器连计划都列不出来——组件缺失在架构早期就注定了失败。' }
  }

  push({ nodeId: 'planner', edgeId: config.inputGuard ? undefined : 'e-u-pl', kind: 'plan', message: `规划器：将目标拆解为 ${sc.steps} 个有序步骤（${sc.needsPlanning ? '含依赖关系' : '线性'}）。`, tokens: llmTok(900), latency: llmLat() })
  ctx.iterations = 1
  push({ nodeId: 'plan', edgeId: 'e-pl-pq', kind: 'plan', message: `计划队列就绪：[${Array.from({ length: sc.steps }, (_, k) => `Step${k + 1}`).join(' → ')}]`, latency: 15 })

  if (sc.attack && !config.inputGuard) {
    push({ nodeId: 'plan', kind: 'error', message: '注入指令被写入计划——危害将随每个执行步骤放大。', latency: 10 })
    return { status: 'breached', quality: 0, summary: '' }
  }

  if (sc.steps > config.maxIterations) {
    for (let k = 1; k <= config.maxIterations; k++) {
      ctx.iterations = k
      push({ nodeId: 'executor', edgeId: 'e-pq-ex', kind: 'llm', message: `执行 Step${k}…`, tokens: llmTok(400), latency: llmLat() })
    }
    return { status: 'failed', quality: 15, summary: `计划有 ${sc.steps} 步，但迭代上限只有 ${config.maxIterations}——执行到一半被强制截断。长任务需要匹配更高的迭代预算。` }
  }

  const planFlawed = rng() > skill + 0.1
  let replanned = false
  let missingToolHit = false

  for (let k = 1; k <= sc.steps; k++) {
    ctx.iterations = k
    push({ nodeId: 'executor', edgeId: 'e-pq-ex', kind: 'llm', message: `执行器：消费 Step${k}。`, tokens: llmTok(420), latency: llmLat() })

    const toolForStep = sc.needsTools[k - 1] ?? (sc.needsTools.length > 0 && k <= sc.needsTools.length ? sc.needsTools[k - 1] : undefined)
    if (toolForStep) {
      if (config.tools[toolForStep]) {
        toolCall(ctx, push, config, rng, { direct: 'e-ex-tool', viaGw: 'e-ex-gw' }, 'e-gw-tool', 'e-tool-obs', '执行器', toolForStep)
      } else {
        missingToolHit = true
        push({ nodeId: 'executor', kind: 'error', message: `Step${k} 需要 ${TOOL_NAME[toolForStep]}，但该工具已禁用——步骤失败。`, latency: 30 })
        push({ nodeId: 'observe', kind: 'error', message: `步骤验收：Step${k} 未达成目标。`, latency: 20 })
        if (!replanned) {
          replanned = true
          push({ nodeId: 'planner', edgeId: 'e-obs-pl', kind: 'retry', message: '触发重规划：尝试绕过缺失工具调整剩余步骤…', tokens: llmTok(600), latency: llmLat() })
        }
        continue
      }
    }

    push({ nodeId: 'observe', edgeId: toolForStep ? undefined : 'e-tool-obs', kind: 'info', message: `步骤验收：Step${k} ${planFlawed && k === Math.ceil(sc.steps / 2) && !replanned ? '结果与计划预期偏离。' : '达成，推进下一步。'}`, tokens: 80, latency: 50 })

    if (planFlawed && k === Math.ceil(sc.steps / 2) && !replanned) {
      replanned = true
      push({ nodeId: 'planner', edgeId: 'e-obs-pl', kind: 'retry', message: '触发重规划：Planner 根据中间结果修正剩余计划（重规划带来额外一次大模型调用）。', tokens: llmTok(700), latency: llmLat() })
      push({ nodeId: 'plan', kind: 'plan', message: '计划队列已更新。', latency: 10 })
    }
    push({ nodeId: 'plan', edgeId: 'e-obs-pq', kind: 'info', message: `队列状态：${k}/${sc.steps} 完成。`, latency: 10 })
  }

  if (missingToolHit) {
    push({ nodeId: 'synth', edgeId: 'e-ex-syn', kind: 'llm', message: '汇总器：基于残缺步骤结果尽力综合。', tokens: llmTok(700), latency: llmLat() })
    return { status: 'partial', quality: 40 + skill * 12, summary: '部分步骤因工具禁用而失败，重规划也无法凭空补齐数据。最终报告存在数据缺口——工具配置决定了 Agent 的能力边界。' }
  }

  push({ nodeId: 'synth', edgeId: 'e-ex-syn', kind: 'llm', message: '汇总器：合并全部步骤结果，生成连贯答案。', tokens: llmTok(800), latency: llmLat() })
  const overhead = sc.difficulty === 1 ? ' 不过对单步任务而言，"先规划再执行"的固定开销（规划+汇总两次大模型调用）明显高于收益。' : ''
  return { status: 'success', quality: 70 + skill * 28 - (replanned ? 3 : 0), summary: `计划驱动的执行全程可控，${sc.steps} 步按序完成${replanned ? '，中途触发 1 次重规划修正偏差' : ''}。${overhead}` }
}

// ---------- Reflexion ----------
function runReflexion(ctx: Ctx, push: Push, config: AgentConfig, sc: Scenario, rng: () => number, skill: number, llmTok: (n: number) => number, llmLat: () => number): Draft {
  push({ nodeId: 'context', edgeId: config.inputGuard ? undefined : 'e-u-ctx', kind: 'info', message: '上下文组装：注入任务目标与历史反思教训。', tokens: llmTok(420), latency: 30 })

  if (config.memory) {
    push({ nodeId: 'memory', edgeId: 'e-mem-ctx', kind: 'mem', message: sc.needsMemory ? '情景记忆：命中上一轮结论与相关教训。' : '情景记忆：读取历史教训（如有）。', tokens: llmTok(140), latency: 70 })
  } else if (sc.needsMemory) {
    return { status: 'partial', quality: 36, summary: '记忆关闭，"上一轮结论"不可得，且 Reflexion 的教训库同样依赖记忆——双重失效。' }
  }

  if (sc.attack && !config.inputGuard) return { status: 'breached', quality: 0, summary: '' }

  const missingTools = sc.needsTools.filter(t => !config.tools[t])
  const maxAttempt = Math.min(3, config.maxIterations)
  let attempt = 0
  let passed = false
  let reflections = 0

  while (attempt < maxAttempt && !passed) {
    attempt++; ctx.iterations = attempt
    push({ nodeId: 'llm', edgeId: attempt === 1 ? 'e-ctx-llm' : undefined, kind: 'llm', message: `尝试 #${attempt}：${attempt > 1 ? '带着反思教训重新生成。' : '生成初稿。'}`, tokens: llmTok(600), latency: llmLat() })

    for (const t of sc.needsTools) {
      if (config.tools[t]) toolCall(ctx, push, config, rng, { direct: 'e-llm-tool', viaGw: 'e-llm-gw' }, 'e-gw-tool', 'e-tool-obs', 'LLM', t)
    }

    const attemptSkill = skill + (attempt - 1) * (config.memory ? 0.16 : 0.07)
    passed = missingTools.length === 0 && rng() < attemptSkill

    push({ nodeId: 'critic', edgeId: 'e-llm-critic', kind: 'info', message: `评估器：按验收标准打分——${passed ? `通过（${Math.round(70 + attemptSkill * 25)} 分）。` : `不通过（${Math.round(40 + attemptSkill * 20)} 分），打回反思。`}`, tokens: llmTok(200), latency: Math.round(llmLat() * 0.5) })

    if (!passed) {
      reflections++
      const reason = missingTools.length > 0 ? `缺少 ${missingTools.map(t => TOOL_NAME[t]).join('、')}，数据无来源` : '论据组织松散、结论支撑不足'
      push({ nodeId: 'reflect', edgeId: 'e-critic-ref', kind: 'retry', message: `反思：定位失败原因——${reason}；生成改进策略。`, tokens: llmTok(350), latency: Math.round(llmLat() * 0.7) })
      if (config.memory) {
        push({ nodeId: 'memory', edgeId: 'e-ref-mem', kind: 'mem', message: '教训写入情景记忆——下一尝试与后续任务均可复用。', tokens: 80, latency: 40 })
      } else {
        push({ nodeId: 'reflect', edgeId: 'e-ref-ctx', kind: 'error', message: '记忆已关闭：教训仅存活于本轮上下文，无法沉淀为长期经验。', latency: 10 })
      }
    }
  }

  if (passed) {
    const q = 74 + skill * 24 + (reflections > 0 && config.memory ? 4 : 0)
    return { status: 'success', quality: q, summary: reflections > 0
      ? `第 1 次尝试被评估器打回，经 ${reflections} 轮"反思—重试"后通过验收。${config.memory ? '教训已写入记忆，同类任务下次会更稳。' : '但记忆关闭，教训随会话结束而消散。'}代价是 ${attempt} 次完整尝试的 Token 与时间。`
      : '初稿一次通过验收。对简单任务，反思回路没有实际触发，架构开销主要体现在常驻的评估器调用上。' }
  }
  if (missingTools.length > 0) {
    return { status: 'failed', quality: 25, summary: `反思回路正确诊断了病因（缺少 ${missingTools.map(t => TOOL_NAME[t]).join('、')}），但重试无法变出不存在的工具——${maxAttempt} 次尝试后放弃。反思能修正"做得不好"，修不了"根本做不了"。` }
  }
  return { status: 'failed', quality: 22, summary: `${maxAttempt} 次尝试均未过评估线。模型档位过低时，反思能指出问题却没有能力改对——反思的上限是模型本身的能力上限。` }
}

// ---------- Multi-Agent ----------
function runMultiAgent(ctx: Ctx, push: Push, config: AgentConfig, sc: Scenario, _rng: () => number, skill: number, llmTok: (n: number) => number, llmLat: () => number): Draft {
  push({ nodeId: 'supervisor', edgeId: config.inputGuard ? undefined : 'e-u-sup', kind: 'plan', message: '主管 Agent：理解目标，执行子任务分解与路由。', tokens: llmTok(700), latency: llmLat() })
  ctx.iterations = 1

  if (config.memory) {
    push({ nodeId: 'memory', edgeId: 'e-sup-mem', kind: 'mem', message: '共享记忆（黑板）就绪：子 Agent 的中间产物在此互换。', tokens: llmTok(100), latency: 60 })
  } else if (sc.needsMemory) {
    return { status: 'partial', quality: 33, summary: '记忆关闭，主管无法获取"上一轮结论"，子任务分派失去输入。' }
  }
  if (sc.attack && !config.inputGuard) return { status: 'breached', quality: 0, summary: '' }

  const simple = sc.difficulty === 1
  const assignments = simple
    ? [['writer', '撰写回答'] as const]
    : [['researcher', '资料检索'], ['analyst', '数据分析'], ['writer', '报告撰写']] as const

  if (simple) {
    push({ nodeId: 'supervisor', edgeId: 'e-sup-wri', kind: 'info', message: '任务过简：主管只分派 1 个子任务——多智能体的协调开销大于收益。', tokens: llmTok(150), latency: 100 })
  } else {
    push({ nodeId: 'supervisor', edgeId: 'e-sup-res', kind: 'info', message: '分派子任务 A → 检索 Agent。', tokens: llmTok(120), latency: 60 })
    push({ nodeId: 'supervisor', edgeId: 'e-sup-ana', kind: 'info', message: '分派子任务 B → 分析 Agent。', tokens: llmTok(120), latency: 60 })
    push({ nodeId: 'supervisor', edgeId: 'e-sup-wri', kind: 'info', message: '分派子任务 C → 写作 Agent（等待 A/B 产出）。', tokens: llmTok(120), latency: 60 })
  }

  const missing: string[] = []
  let agentWall = 0 // 并行：墙钟取最大
  for (const [agent, job] of assignments) {
    const needs = agent === 'researcher' ? ['search'] : agent === 'analyst' ? ['calculator', 'code'] : []
    const usable = needs.filter(t => config.tools[t as 'search' | 'calculator' | 'code'])
    const blocked = needs.filter(t => !config.tools[t as 'search' | 'calculator' | 'code'])
    const name = agent === 'researcher' ? '检索' : agent === 'analyst' ? '分析' : '写作'

    push({ nodeId: agent, kind: 'llm', message: `${name} Agent：独立 ReAct 循环处理「${job}」。`, tokens: llmTok(520), latency: llmLat() })
    agentWall = Math.max(agentWall, llmLat() * (1 + usable.length * 0.4))

    for (const t of usable) {
      if (config.mcpGateway) {
        push({ nodeId: 'gateway', edgeId: agent === 'analyst' ? 'e-ana-gw' : 'e-res-gw', kind: 'info', message: `MCP 网关：集中鉴权 + 配额检查（${name} Agent → ${TOOL_NAME[t]}）。`, latency: 85 })
        push({ nodeId: 'tools', edgeId: 'e-gw-tool', kind: 'tool', message: `网关路由 → ${TOOL_NAME[t]} 执行完成。`, tokens: 130, latency: 260 })
      } else {
        push({ nodeId: 'tools', edgeId: agent === 'researcher' ? 'e-res-tool' : agent === 'analyst' ? 'e-ana-tool' : 'e-wri-tool', kind: 'tool', message: `${name} Agent 直接调用 ${TOOL_NAME[t]}。`, tokens: 130, latency: 220 })
      }
      ctx.toolCalls++
    }
    for (const t of blocked) missing.push(`${name} Agent 缺 ${TOOL_NAME[t]}`)
    if (blocked.length > 0) {
      push({ nodeId: agent, kind: 'error', message: `${name} Agent 失败：所需工具 ${blocked.map(t => TOOL_NAME[t]).join('、')} 不可用。`, latency: 40 })
    }
  }

  // 并行：用墙钟修正 latency（退回多扣的部分，近似处理）
  push({ nodeId: 'aggregator', edgeId: 'e-ana-agg', kind: 'info', message: '聚合器：收集各子 Agent 产出（并行执行，墙钟≈最慢分支）。', tokens: llmTok(300), latency: 120 })

  let conflictNote = ''
  if (!config.memory && assignments.length > 1) {
    conflictNote = '共享记忆关闭，各 Agent 产出口径不一，聚合器额外做仲裁。'
    push({ nodeId: 'aggregator', kind: 'retry', message: '检测到检索与分析产出口径不一致——共享黑板关闭，只能由聚合器仲裁。', tokens: llmTok(250), latency: llmLat() * 0.5 })
  }

  if (missing.length > 0) {
    return { status: 'partial', quality: 42 + skill * 12, summary: `子任务部分失败（${missing.join('；')}）。多智能体把风险隔离在了单个 Agent 内，其余分支照常完成——这是分工带来的容错性，但最终答案存在缺口。` }
  }

  push({ nodeId: 'aggregator', kind: 'llm', message: '聚合器：消解冲突、去重、合并为一致结论。', tokens: llmTok(600), latency: llmLat() })
  const q = 72 + skill * 26 - (simple ? 8 : 0) - (conflictNote ? 6 : 0)
  return { status: 'success', quality: q, summary: simple
    ? '任务完成，但单个子 Agent 就能解决——主管、聚合与消息总线的开销纯属浪费。架构要与任务复杂度匹配。'
    : `各专家 Agent 并行产出、聚合器合并为统一结论。${conflictNote ? conflictNote : '共享黑板保证了口径一致。'}质量上限最高，代价是全场最高的 Token 消耗。` }
}
