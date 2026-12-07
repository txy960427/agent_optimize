# LLM 辅助节点合同

日期：2026-12-07  
范围：判断台七个节点 D1 / H1 / H2 / H3 / H4 / D2 / E1（不含 Session 定位 Trace、Trace 定位步骤）。  
本文规格：**公用提示词骨架、占位符、情境/邻 Trace 设计、公用输出 JSON**。  
本阶段**不做 evidence**；输出与提示词均不要求证据字段。  
§A–§D 为目标合同；§E 起对照今日代码差距，改代码时对齐本文，不反过来改合同迁就旧实现。

---

## A. 公用提示词组成

每次调用两条消息：

| 角色 | 来源 | 作用 |
| --- | --- | --- |
| `system` | 仓库默认，或本机提示词覆盖 | **本节点 SOP / 方法论** + 边界 + 材料怎么读 + 输出合同 |
| `user` | `userTemplate` + 占位符 | 本题实例：问题与预期、情境、标准短文、上游、本节点材料 |

`system` / `user` 都用同一套标题层级：`##` 大段、`###` 子段（与今日各 `DEFAULT_*_SYSTEM` 写法对齐，合同骨架也要写全，不能只列四句口号）。

### A.1 `system` 骨架（目标）

```text
你是「判断节点 · <本节点短名>」辅助助手。…
（一句话：唯一总问是什么；不是最终归因 / 不评别的节点）

## 排查 SOP

### 唯一结论
<总问原文>
- yes = …
- no = …
- unknown = …
- na = …（本节点若不允许则删掉本行）

### 判定口径 / 思考顺序
1. …
2. …
（如 D1：齐全 → 精准 → 一致；细则写在这里）
口诀：…（可选，宜短）

### 本节点边界（必守）
属于本节点（可因此判 no）：
- …
不属于本节点（不要因此判 no）：
- …

### 材料怎么读
1. <与界面同名的块>：…
2. …
另附：问题与预期；情境只作位置参考，禁止用 Trace 最终回复倒推本步。
只依据 user 里真实出现的信息；禁止编造。

### 步骤
1. 读问题与预期与情境索引。
2. 按判定口径核对材料。
3. 选定 decision。
4. 写 reason；（H3 且 no 时写 selectionFault）
5. 拿不准：unknown，或 askUser 一句。

### 示例
（1 个短例即可；标明「示意，非本题事实」）

## 输出约束
- 只输出一个 JSON；不要 Markdown 围栏
- 字段见合同 §C（无 evidence / checks / confidence / notes）
- JSON 形状：

{
  "version": 2,
  "decision": "yes",
  "reason": "…",
  "selectionFault": null,
  "askUser": null
}
```

要点：

- **核心 SOP / 方法论放在 `## 排查 SOP` 下**，用 `###` 拆开；不要只在合同里写「四段」却漏掉方法论。  
- 判定口径只指导思考，**不要**再输出成 `checks`。  
- user 里的 `{{criteriaText}}` 是界面短标准原文，**不是** SOP 正文；SOP 以 system 为准，避免两套长文打架。

### A.2 `user` 骨架（目标）

```text
## 问题与预期
{{issueBrief}}

## 情境（轻量；正文在下方材料区）
### 索引
- sessionId：{{sessionId}}
- traceId：{{traceId}}
- stepLabel：{{stepLabel}}
- stepIndex / stepCount：{{stepIndex}} / {{stepCount}}
- observationName：{{observationName}}

### 本 Trace 步骤一览
{{traceStepsJson}}

### 同 Session 邻 Trace（结构名册，无正文）
{{sessionNeighborsJson}}

## 判断标准（界面原文）
{{criteriaText}}

## 上游已判定（只读；级联时才有）
{{cascadePriorJson}}

## <本节点材料区：本提示词的主体积，见 §B.3>
…
```

原则：**情境只回答「我在哪」；材料区才回答「评什么」。** 不得把邻 Trace / 本 Trace 最终回复等大段正文塞进情境，冲淡当前节点材料。

### A.3 请求

- 连接：`.env` 的 `ASSIST_LLM_*`（七节点同一套）。  
- Body：`{ model, temperature: 0, messages: [system, user] }`。

### A.4 材料进模型：硬要求（拍板）

**禁止截断、禁止摘要；用「整段取舍」控制体积。**

| 允许 | 禁止 |
| --- | --- |
| 某字段**整段纳入**或**整段不放** | `clip` / `SUMMARY_LIMIT` / `slice(0, N)` 预览 |
| 结构名册（id、步序、时间、步数） | 把长文压成「摘要句」再喂模型 |
| 当前节点材料区：**同源全文** | 情境里再贴一份与材料重复的逐步正文 |

- 组包函数可仍叫 `summarize*`，行为必须是「选字段 + 原文字段直出」，不是摘要。  
- 代码今日有 clip；**以后端对齐本文，不改本合同放宽。**

---

## B. 占位符与情境设计

### B.1 问题与预期 / 标准 / 上游

| 占位符 | 含义 | 规则 |
| --- | --- | --- |
| `{{issueBrief}}` | 问题与预期 | 用户填写，全文（主输入之一） |
| `{{criteriaText}}` | 本节点判断标准 | 默认短文；**不要**再把上游结论塞进这里 |
| `{{cascadePriorJson}}` | 上游已判定列表 | 见 §D；非级联时 `[]`；仅 decision+reason，体积小 |

### B.2 情境：取舍设计（冻结）

旧「定位」只有 ID → 价值低。  
上一版「三层全塞全文」→ **会弱化当前节点材料，否决。**

正确取舍：**情境 = 轻量结构；正文只出现在本节点材料区（+ 问题与预期）。**

| 层 | 放什么 | 不放什么 | 为何 |
| --- | --- | --- | --- |
| **索引** | session / trace / 步序 / 观测名 | 任何长文 | 只做核对 |
| **本 Trace 步骤一览** | 步序号、显示名、是否当前步 | 逐步发言/工具/返回正文；**不放**本 Trace 最终回复全文 | 知道「共几步、评的是哪步」即可；正文在材料区已有 |
| **邻 Trace 名册** | 邻条 id、时间、前后关系、步数 | **不放**邻条 request/output 正文 | 只提示「前后还有别的 Trace」；正文会抢主材料，且易误判 |

**明确不进判断节点提示词的字段（整段不放，不是摘要掉）：**

- `traceOutput`（本 Trace 最终回复）— 易倒推本步对错；且与材料职责重叠  
- 邻 Trace 的 `request` / `output` 全文 — 体积大、冲淡本节点  
- 本 Trace `request` 全文 — **默认不放进情境**；任务入口若已在 D1「任务与反馈」等材料里出现则不重复。若某节点材料完全不含任务入口、经评审确认缺口，再**整段**加 `{{traceRequest}}`，不得先塞摘要

#### B.2.1 索引（必有）

| 占位符 | 含义 |
| --- | --- |
| `{{sessionId}}` | 会话 ID |
| `{{traceId}}` | 当前 Trace ID |
| `{{stepLabel}}` | 当前步骤显示名 |
| `{{stepIndex}}` / `{{stepCount}}` | 第几步 / 共几步 |
| `{{observationName}}` | 观测/模型名 |

#### B.2.2 本 Trace 步骤一览（必有）

```json
[
  {
    "index": 1,
    "label": "步骤显示名",
    "agentName": "可选",
    "isCurrent": true
  }
]
```

- 只含结构；`isCurrent` 标出正在评判的步。  
- 逐步正文只在各节点材料区（如 D1 `taskFeedback`）。

#### B.2.3 同 Session 邻 Trace 名册（必有区块；可为空数组）

| 占位符 | 含义 |
| --- | --- |
| `{{sessionNeighborsJson}}` | 邻 Trace **结构名册**（无正文） |

**取数规则：**

1. 源：已加载的同 Session Trace 列表（与界面同源）。  
2. 按时间升序；去掉当前 `traceId`。  
3. 当前条**之前最多 2 + 之后最多 2**（≤4）；不足则有几条算几条。  
4. 仅一条 → `[]`。

**每条只允许这些字段（整段取舍后的形状）：**

```json
[
  {
    "traceId": "…",
    "time": "ISO 或界面时间",
    "relative": "before" | "after",
    "stepCount": 3
  }
]
```

禁止在名册里加 `request` / `output` / 任何预览句。若产品以后要「展开邻 Trace 全文再判」，应做成**显式用户动作或另一次调用**，不默认塞进七节点每次判断。

**system 约束：**

- 邻 Trace 名册只用于知道 Session 里前后还有任务；**不得**仅因邻条存在或步数异常就判本步 no。  
- 本节点结论只依据：**问题与预期 + 当前节点材料 +（级联时）上游结论**。  
- 禁止编造名册中未出现的 Trace。

**实现要点：**

- 前端必须传入真实 `sessionNeighborsJson`（可为空数组），禁止空管道写成模糊「（无）」长摘要。  
- 删除 `sessionNeighborsSummary`、`traceRequestPreview`、`traceOutputPreview` 方案。

### B.3 各节点材料区占位符

| 节点 | 材料区占位符 | 界面 |
| --- | --- | --- |
| D1 | `{{taskFeedbackJson}}` `{{rulesText}}` `{{historyRelatedJson}}` `{{toolsCatalogJson}}` | 四 Tab |
| H1 | `{{historyJson}}` `{{knowledgeJson}}` `{{taskStateJson}}` | 三 Tab |
| H2 | `{{assemblyStructureJson}}` `{{specStatus}}` + 与 D1 同名材料块 | 装配结构 + 材料 |
| H3 | `{{sceneText}}` `{{selectionOrderCsv}}` `{{selectionJson}}` `{{stepUsedToolsCsv}}` `{{toolsCatalogJson}}` | 选用 + 目录 |
| H4 | `{{executionSummary}}` `{{executionCallsJson}}` `{{orphanResultsJson}}` | 执行配对 |
| D2 | `{{decisionJson}}` `{{stepUsedToolsCsv}}` `{{toolsCatalogJson}}` | 本步决策 + 目录 |
| E1 | `{{environmentJson}}` | 环境列表 |

命名以「全文 JSON/文本」为准；实施时可兼容旧占位符名一个版本，但合同以本表为准。所有材料字段遵守 §A.4。

---

## C. 公用输出格式（本阶段冻结）

模型只输出一个 JSON 对象；不要 Markdown 围栏。

```json
{
  "version": 2,
  "decision": "yes | no | unknown | na",
  "reason": "一句话判断依据（建议 ≤160 字）",
  "selectionFault": null,
  "askUser": null
}
```

| 字段 | 必填 | 含义 | 产品 |
| --- | --- | --- | --- |
| `decision` | 是 | 结论 | 路线前进、灌入表单 |
| `reason` | 无 `askUser` 时是 | 一句话依据 | 列表、结案、级联 handoff |
| `selectionFault` | 仅 H3 且 `decision=no` | `"skill"` \| `"tool"` | 落叶；其它节点省略或 `null` |
| `askUser` | 否 | 一句澄清 | 有值则不自动改选项 |

**本阶段明确删除、提示词与解析都不要再要求：**

- `evidence`（整段设计搁置，不写进 JSON、不做呈现合同）  
- `checks`、`confidence`、`notes`  
- 方言结论名：`gate`、`assembly`（兼容期解析可双读，对内归一 `decision`）

### C.1 各节点 `decision` 含义

| 节点 | `decision=yes` 表示 |
| --- | --- |
| D1 | 本步模型输入齐全、精准、一致 |
| H1 | 历史已正确取回或不需要历史 |
| H2 | Prompt 装配按规范、无硬伤 |
| H3 | 能力选用与顺序合理 |
| H4 | 工具按约定执行并返回 |
| D2 | 本步模型决策正确 |
| E1 | 环境正常；无材料 → `unknown`，不得默认 yes |

### C.2 今日代码对照（待删/待统一）

| 节点 | 现状结论字段 | 现状仍要求但界面不用 |
| --- | --- | --- |
| D1 | `gate` | checks / confidence / notes / **evidence** |
| H2 | `assembly` | 同上 |
| 其余 | `decision` | 同上 |

界面灌入仍是：**decision + reason**（H3 + selectionFault）。对齐时提示词与 parse 按 §C 收敛。

---

## D. 级联 handoff

```ts
type CascadePriorItem = {
  nodeId: "D1" | "H1" | "H2" | "H3" | "H4" | "D2" | "E1";
  label: string;
  decision: "yes" | "no" | "unknown" | "na";
  reason: string; // 建议 ≤160
  selectionFault?: "skill" | "tool";
};
```

- 下游用 `{{cascadePriorJson}}`；只传 decision + reason（H3 可加 selectionFault）。  
- 不传 checks / evidence / raw。  
- 今日仍塞进 `criteriaText` → 对齐时改为独立区块。

---

## E. 落地顺序（本阶段）

1. ~~冻结本文~~（已冻结）  
2. ~~共享 `parseAssistVerdict`~~ → `shared/assist-verdict.mjs`  
3. ~~组包去 clip + 轻量情境~~  
4. ~~七节点 system/user/mock 对齐 §C~~  
5. ~~级联 `cascadePriorJson` + 前端接线~~  
6. 再做配置页（未做）

**刻意不做（本阶段）：** evidence；邻 Trace 正文默认入提示词；本 Trace 最终回复入情境；统一配置页。

---

## F. 开放问题

1. D1 / D2 是否允许 `na`？  
2. `reason` 是否在解析层硬限 160 字？（材料不截断；reason 是输出短句）  
3. 邻 Trace 名册条数：维持前后各 2，还是 Session 内全部其它 Trace（仍无正文）？  
4. 是否有节点必须**整段**加 `{{traceRequest}}`（仅当材料区确认缺任务入口时）？  
5. 旧版 localStorage 自定义提示词：提示恢复默认，还是按 version 作废？

---

## 附录：取舍结论（本次修订）

- **对**：情境 + 邻 Trace **不能**全部塞全文，否则当前节点材料被弱化。  
- **做法**：整段取舍，不是摘要——索引 + 步骤一览 + 邻 Trace 结构名册进情境；request/output 正文默认不进情境；材料区全文直出。  
- evidence 仍整段不做。
