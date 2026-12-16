// services/api/assist-locate-mocks.mjs —— mock 完成函数族（等级 4 · 阶段 2 文件 4）。
// 从 assist-locate.mjs 原样搬出：ASSIST_LLM_MODE=mock 时各节点的确定性联调结果。
// 只移动不改写；唯一新增：9 个原内部函数补 export 前缀（mockLocateCompletion 原已导出）。
import { summarizeStepsForAssist } from '@agent-optimize/shared/assist-locate-step.mjs';

export function mockLocateCompletion({ issue = '', traces = [] }) {
  const firstErrorIndex = traces.findIndex((trace) => Number(trace.errorCount ?? 0) > 0);
  const index = firstErrorIndex >= 0 ? firstErrorIndex : Math.max(0, traces.length - 1);
  const row = traces[index];
  if (!row) {
    return JSON.stringify({
      version: 1,
      tasks: [],
      selectedTaskId: null,
      candidates: [],
      focus: null,
      askUser: '当前会话没有可定位的 Trace。',
      notes: '',
    });
  }
  const traceIndex = index + 1;
  return JSON.stringify({
    version: 1,
    tasks: [
      {
        id: 'T1',
        title: '用户描述的相关任务',
        traceIndexes: traces.map((_, i) => i + 1),
        summary: String(issue || '按会话顺序排查'),
      },
    ],
    selectedTaskId: 'T1',
    candidates: [
      {
        rank: 1,
        traceIndex,
        traceId: row.id,
        role: 'first_unexpected',
        confidence: firstErrorIndex >= 0 ? 'medium' : 'low',
        reason:
          firstErrorIndex >= 0
            ? '按时间顺序，这是第一条带异常埋点的 Trace（mock）。'
            : '会话内没有 ERROR 埋点，mock 回落到较后一条供联调。',
        evidence: [
          `input: ${String(row.input ?? '')}`,
          `errorCount: ${Number(row.errorCount ?? 0)}`,
        ],
      },
    ],
    focus: { traceIndex, traceId: row.id, action: 'select_and_scroll' },
    askUser: null,
    notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
  });
}

export function mockLocateStepCompletion({ issue = '', steps = [] }) {
  const rows = summarizeStepsForAssist(steps);
  const firstErrorIndex = rows.findIndex((step) => Number(step.errorCount ?? 0) > 0);
  const backgroundIndex = rows.findIndex((step) =>
    /background|后台/i.test(`${step.name} ${step.toolNames.join(' ')} ${step.textPreview}`),
  );
  const index =
    backgroundIndex >= 0 ? backgroundIndex : firstErrorIndex >= 0 ? firstErrorIndex : Math.max(0, rows.length - 1);
  const row = rows[index];
  if (!row) {
    return JSON.stringify({
      version: 1,
      entryUsed: 'compare',
      candidates: [],
      focus: null,
      askUser: '当前 Trace 没有可定位的步骤。',
      notes: '',
    });
  }
  return JSON.stringify({
    version: 1,
    entryUsed: backgroundIndex >= 0 ? 'keyword' : firstErrorIndex >= 0 ? 'status' : 'compare',
    candidates: [
      {
        rank: 1,
        stepIndex: row.index,
        positionKey: row.positionKey,
        role: 'first_fault',
        confidence: 'medium',
        reason:
          backgroundIndex >= 0
            ? 'mock：命中后台打开相关步骤，作为联调推荐。'
            : firstErrorIndex >= 0
              ? 'mock：按异常状态入口，推荐首条带异常埋点的步骤。'
              : 'mock：无异常锚点，回落到较后步骤供联调。',
        evidence: [
          `name: ${row.name}`,
          `errorCount: ${row.errorCount}`,
          `issue: ${String(issue || '').slice(0, 60)}`,
        ],
      },
    ],
    focus: {
      stepIndex: row.index,
      positionKey: row.positionKey,
      action: 'select_and_scroll',
    },
    askUser: null,
    notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
  });
}

export function mockGateCompletion({ issueBrief = '', materials = null } = {}) {
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    reason: 'mock：材料摘要看起来齐全，建议选「是」；请人工核对。',
    selectionFault: null,
    askUser: null,
  });
}


export function mockDecisionCompletion({ issueBrief = '', materials = null } = {}) {
  const calls = materials?.decision?.calls ?? [];
  const used = materials?.stepUsedTools ?? [];
  const names = calls.map((call) => call.name).filter(Boolean);
  const looksBackground = [...names, ...used].some((name) => /background|后台/i.test(String(name)));
  const wantsForeground = /前台|打开/.test(String(issueBrief));
  // mock 启发：问题简述直指本步决策/选型不当（真实数据没有 background 类调用可触发上一分支）→ 否
  const saysWrongDecision = /决策不对|决策错误|选错|判错|误判|本步不对/.test(String(issueBrief));
  if (saysWrongDecision) {
    return JSON.stringify({
      version: 4,
      checks: [
        { id: 'decision', verdict: 'no', note: 'mock：问题简述指向本步决策不当' },
        { id: 'toolChoice', verdict: 'yes', note: 'mock：选型本身未见异常' },
      ],
      reason: 'mock：问题简述指向本步决策不当，建议选「否」。',
      selectionFault: null,
      askUser: null,
    });
  }
  if (wantsForeground && looksBackground) {
    return JSON.stringify({
      version: 4,
      checks: [
        { id: 'decision', verdict: 'yes', note: 'mock：发言与调用意图对得上' },
        { id: 'toolChoice', verdict: 'no', note: 'mock：调用了后台打开类工具，与「应前台打开」不符' },
      ],
      reason: 'mock：调用了后台打开类工具，与「应前台打开」不符，建议选「否」。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 4,
    checks: [
      { id: 'decision', verdict: 'yes', note: 'mock：发言与调用意图对得上' },
      { id: 'toolChoice', verdict: 'yes', note: 'mock：选型看起来合理' },
    ],
    reason: 'mock：本步决策看起来合理，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export function mockHarnessSpaceCompletion({ issueBrief = '', materials = null } = {}) {
  const text = String(issueBrief || '');
  // mock 启发：问题与预期指向「长/漏/没看到/找不到」类输入坑 → 是 + prompt（先精简/置顶关键约束）；默认否
  const hintsPit = /长|漏|没看到|找不到|淹没|缺失/.test(text);
  if (hintsPit) {
    return JSON.stringify({
      version: 3,
      decision: 'yes',
      secondary: 'prompt',
      reason: 'mock：问题指向约束被淹没/漏看/缺失，先精简或置顶关键约束可能避免这次错。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 3,
    decision: 'no',
    secondary: null,
    reason: 'mock：未见锚定本次错误的文本/配置级改动点，先改模型。',
    selectionFault: null,
    askUser: null,
  });
}

export function mockAssemblyCompletion({ issueBrief = '', materials = null } = {}) {
  const slots = materials?.assembly?.slots ?? [];
  const missing = slots.filter((slot) => slot && slot.filled === false);
  if (materials?.assembly?.specPending || missing.length) {
    return JSON.stringify({
      version: 4,
      checks: [
        { id: 'completeness', verdict: 'unknown', note: 'mock：必选块证据不足' },
        { id: 'accuracy', verdict: 'yes', note: 'mock：未见装错版迹象' },
        { id: 'structure', verdict: 'yes', note: 'mock：未见结构硬伤' },
      ],
      reason: 'mock：装配规范或必选块证据不足，建议选「不清楚」。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 4,
    checks: [
      { id: 'completeness', verdict: 'yes', note: 'mock：常见装配块已装' },
      { id: 'accuracy', verdict: 'yes', note: 'mock：未见装错版/改坏' },
      { id: 'structure', verdict: 'yes', note: 'mock：未见结构硬伤' },
    ],
    reason: 'mock：装配块可见且未见硬伤，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export function mockSelectionCompletion({ issueBrief = '', materials = null } = {}) {
  const used = materials?.stepUsedTools ?? [];
  const catalog = (materials?.tools ?? []).map((item) => item.label).filter(Boolean);
  const unknown = used.filter((name) => catalog.length && !catalog.includes(name));
  if (unknown.length || (used.length > 1 && /前台|打开/.test(String(issueBrief)))) {
    return JSON.stringify({
      version: 4,
      checks: [
        { id: 'intent', verdict: 'no', note: 'mock：Skill 侧选用或点名工具链可疑' },
        { id: 'source', verdict: 'yes', note: 'mock：未见 Skill 源文写错迹象' },
      ],
      reason: 'mock：Skill 侧选用或点名工具链可疑，建议选「否」。',
      selectionFault: null,
      askUser: null,
    });
  }
  if (materials?.selection && materials.selection.hasSkill === false) {
    return JSON.stringify({
      version: 4,
      checks: [
        { id: 'intent', verdict: 'yes', note: 'mock：无 Skill 场景，不算问题' },
        { id: 'source', verdict: 'na', note: 'mock：无 Skill 源文可核' },
      ],
      reason: 'mock：未见 Skill 说明，无 Skill 场景不算问题，建议选「是」。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 4,
    checks: [
      { id: 'intent', verdict: 'yes', note: 'mock：选用及顺序对准预期' },
      { id: 'source', verdict: 'yes', note: 'mock：未见 Skill 源文写错迹象' },
    ],
    reason: 'mock：选用看起来合理，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export function mockExecutionCompletion({ issueBrief = '', materials = null } = {}) {
  return JSON.stringify({
    version: 4,
    checks: [
      { id: 'selection', verdict: 'yes', note: 'mock：直连选用合理' },
      { id: 'contract', verdict: 'yes', note: 'mock：入参与返回在约定内' },
      { id: 'execution', verdict: 'yes', note: 'mock：按意图执行' },
      { id: 'usability', verdict: 'yes', note: 'mock：返回可供下游使用' },
      { id: 'capability', verdict: 'yes', note: 'mock：任务所需能力具备' },
    ],
    reason: 'mock：执行返回可见，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export function mockHistoryCompletion({ issueBrief = '', materials = null } = {}) {
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    reason: 'mock：历史材料可对照或本步可不依赖历史，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export function mockEnvironmentCompletion({ issueBrief = '', materials = null } = {}) {
  // mock 启发：对齐口径「无报错即通过；材料为空同样算 yes」——材料与问题简述里找运行类报错迹象，有迹象判否，无迹象默认通过
  const items = materials?.items ?? [];
  const texts = [...items.map((item) => `${item.name ?? ''} ${item.text ?? ''}`), String(issueBrief || '')];
  const hasErrorSign = texts.some((text) => /error|异常|报错|失败|超时|timeout|denied|refused|不可达|权限|依赖缺失|沙箱|资源耗尽|安全拦截/i.test(text));
  if (hasErrorSign) {
    return JSON.stringify({
      version: 2,
      decision: 'no',
      reason: 'mock：材料含运行类报错迹象，运行条件先于模型决策核对；请人工核对。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    reason: 'mock：材料未见运行类报错迹象，按口径默认通过；请人工核对。',
    selectionFault: null,
    askUser: null,
  });
}


