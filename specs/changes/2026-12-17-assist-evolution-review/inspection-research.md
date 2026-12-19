# 智能体离线批量发现与分析 badcase 调研报告

- 日期：2026-12-17
- 主题：巡检（离线批量发现、分析 badcase，靠近递归自我改进，Recursive Self-Improvement，RSI）可参考的论文、开源产品与算法
- 依据：五路并行调研与逐条核验（失败归因、自我改进、RSI、产品平台、算法方法）
- 关联：`specs/changes/2026-12-17-assist-evolution-review/analysis.md`（analysis.md §3.3 巡检分层、analysis.md §3.6 标准运行数据模型、analysis.md §2.2 诊断测评基准）
- 核验口径：2026-12-17 打开各页面（arXiv 摘要/HTML、官方文档、仓库页）核对标题、作者/机构、年份、链接与摘要级陈述。**ok=true** 仅页面级一致，非全文复现；**ok=false** 按任务约定标「**未核实（核验未通过：摘要关键数字失实）**」，指关键数字不可采信，并非未访问页面。未读全文不推断；「摘要页未披露/页面未提供仓库链接」仅指该页可见范围；仓库「已核实」仅指经 GitHub API/搜索 API 确认存在；数字按原文口径，未区分处注明。
- 说明：每路材料最多 10 条重点条目（「条目上限」）；「PyPI 首发」指首次发布到 PyPI 的日期；「arXiv 搜索截断」指搜索页仅返回前若干条（如某查询仅 25 条）；术语见附录 B。

## 一、结论摘要

直接回答：本次调研范围内，论文、产品与算法已有较完整参考；但未检索到公开的生产级「发现→归因→修复→回归」全自动端到端系统，梳理的 3 个商业平台（LangSmith、Braintrust、Arize AX）均保留人工门禁。受无 WebSearch、搜索截断及中文/工业界实践未检索等限制（第七节），结论仅限本次材料范围；除标「未核实」者外均经页面级核验（ok=true）。

- **论文（归因/诊断）**：MAST、TRAIL、Who&When、Who&When Pro、AgentDebug、AgentRx、TraceElephant、AgenTracer、Auditing、IEEE TSE 2026 综述。
- **论文（自我改进/RSI）**：GEPA、ACE、AWM、DGM、AlphaEvolve、Forth-and-Back、SEAL、Absolute Zero、自进化综述、SAVER、Reckless、RSI Roadmap。
- **开源产品/工具**：Langfuse、MLflow GenAI、DeepEval、Arize Phoenix、Promptfoo；Drain3、BERTopic。
- **商业平台**：LangSmith Insights/Engine、Braintrust Topics、Arize AX。
- **算法主线**：模板化→聚类→LLM 批量打标→主动抽样→证据/接受门控→归因沉淀与演化。

核心判断：

1. 四层「发现/收集→聚类/分析→归因/诊断→改进/自我进化」在本次调研范围内与巡检五层对应；v1 做离线批量运行+聚类报告+待人工核对，不做自动修复。
2. 轨迹完整度显著影响归因准确率（TraceElephant：完整轨迹较部分观测最高 +76%；TRAIL：最佳模型仅 11%）；基准可被表面线索钻空子（Auditing：两个 Who&When Pro 系统仅读单步推理即可识别 95%–100% 错误步骤），自建评测须防捷径。
3. 策略为「压缩→代表深诊」，但嵌入聚类不必然暴露真实失败模式（Teaching People：提示/嵌入方法发现已知失败模式的结果参差不齐，mixed results），须人工抽检。
4. 本次调研中自我改进多在提示/上下文/技能/工作流层；权重级与全自动需可验证奖励、沙箱、谱系审计与独立安全评估。

## 二、全景图

| 分层 | 主要能力与代表参考 | 对应巡检五层（analysis.md §3.3） |
| --- | --- | --- |
| 发现/收集 | trace 采集与标准化、规则初筛、自动 issue discovery（Arize AX Signal、MLflow Issue Discovery、LangSmith、Langfuse）；完整性约束见 TraceElephant | 第 1 层规则筛；衔接 Langfuse JSON 导出与 analysis.md §3.6 标准数据模型（区分已采集为空/未采集/不适用），字段缺失须标注 |
| 聚类/分析 | facet 摘要+嵌入聚类（Topics 等）、Drain3、BERTopic、失败模式指标（MAST、AutoLibra）、聚类验证（Teaching People）、主动抽样（Active Slice Discovery） | 第 2 层聚类、第 4 层同类验证、第 5 层不确定单列 |
| 归因/诊断 | 分类法与基准（MAST、TRAIL、AgentErrorTaxonomy）、who+when 定位（Who&When 系列、AgenTracer）、证据与审计（AgentRx、TraceElephant、Auditing）、工程形态（LangSmith Engine、MLflow 报告） | 第 3 层代表深诊 = 现有诊断引擎，补齐步骤级/多因归因与不确定项 |
| 改进/自我进化（接近 RSI） | 提示反思（Self-Refine、Reflexion、GEPA）；上下文/技能（ACE、AWM、SkillRefiner、Forth-and-Back、Mistake Notebook Learning〔未核实〕）；搜索/程序演化（DGM、AlphaEvolve 等）；权重/自博弈（SEAL、Absolute Zero）；治理与路线（SAVER、Reckless、RSI Roadmap 等） | 沉淀能力域与 analysis.md §3.2/analysis.md §3.4 远期方向；v1 不自动改进，报告预留结论、证据、失败模式、置信度 |

## 三、重点论文

核验说明：论文条目逐一打开 arXiv 摘要页/页面核对标题、作者、年份与摘要陈述（2026-12-17），非全文复现；已合并重复条目（MAST、STOP）。「摘要页未披露」「页面未提供仓库链接」仅指该页可见范围。

### 3.1 失败分析、归因与诊断

| 论文（年份 / 机构或作者） | 核心方法与关键数据 | 可借鉴点 / 局限 | 链接 |
| --- | --- | --- | --- |
| Why Do Multi-Agent LLM Systems Fail?（MAST，2025 / Mert Cemri、Matei Zaharia、Ion Stoica 等 13 人） | 150 条轨迹归纳 14 种失败模式/3 大类（标注者一致性 kappa=0.88）；1600+ 标注轨迹、7 框架；LLM-as-a-Judge 流水线 | 人工精读建分类法+高一致性自动打标；偏多智能体、仅标签统计无闭环，类别需裁剪 | https://arxiv.org/abs/2503.13657 |
| Which Agent Causes Task Failures and When? On Automated Failure Attribution of LLM Multi-Agent Systems（Who&When，2025 / Shaokun Zhang、Ming Yin、Qingyun Wu 等 11 人） | 形式化自动失败归因（责任智能体+决定性错误步骤）；127 系统日志；最佳：责任智能体定位准确率 53.5%、错误步骤定位准确率 14.2%，部分低于随机 | who+when 口径；直读轨迹批量分析不可靠、需工具化；规模小偏模拟。代码 github.com/mingyin1/Agents_Failure_Attribution（已核实存在） | https://arxiv.org/abs/2505.00212 |
| TRAIL: Trace Reasoning and Agentic Issue Localization（2025 / Darshan Deshpande 等 6 人） | 错误分类法+148 条人工标注轨迹；轨迹调试/问题定位最佳模型 Gemini-2.5-pro 仅 11% | 分类与步骤级定位；长上下文整读不可行，需切片/检索；规模小。数据集 PatronusAI/TRAIL（论文佐证）；旧检索标题有误已核实 | https://arxiv.org/abs/2505.08638 |
| Where LLM Agents Fail and How They can Learn From Failures（AgentDebug / AgentErrorTaxonomy / AgentErrorBench，2025 / Kunlun Zhu、Pan Lu、James Zou、Jiaxuan You 等 18 人） | 模块化分类（memory/reflection/planning/action/system）；ALFWorld/GAIA/WebShop 失败基准；根因+纠正反馈；较最强基线全正确率高 24%、步骤准确率高 17%（原文未分绝对/相对），任务成功率相对最高 +26% | 四组件最贴合；恢复在模拟环境，摘要页未披露基准规模。代码 github.com/ulab-uiuc/AgentDebug（已核实存在） | https://arxiv.org/abs/2509.25370 |
| AgentRx: Diagnosing AI Agent Failures from Execution Trajectories（2026 / Shraddha Barke 等 6 人，页面未列机构） | 170 条失败轨迹/11 类任务；合成约束→检验→带证据约束违反日志→LLM 评审；步骤定位较此前工作平均 +75%；EMNLP Findings 2026 | 可审计中间产物可复核抽检；约束生成依赖 LLM，域有限 | https://arxiv.org/abs/2602.02475 |
| Seeing the Whole Elephant: A Benchmark for Failure Attribution in LLM-based Multi-Agent Systems（TraceElephant，2026 / Mengzhuo Chen、Junjie Wang、Qing Wang 等 7 人） | 完整执行轨迹+可复现环境基准；较部分观测归因准确率最高提升 76%；ACL 2026 | 完整度显著影响准确率，须保存输入/推理/工具返回/环境状态；摘要页未披露样本量、未提供仓库链接 | https://arxiv.org/abs/2604.22708 |
| Who&When Pro: Can LLMs Really Attribute Failures in AI Agents?（2026 / Jiale Liu、Huajun Xi、Shaokun Zhang、Qingyun Wu 等 9 人） | 重放成功前缀+单点注入失败；3 模态、26 基准、12,326 条金标轨迹 | 可自造可复现 badcase 评测；注入分布≠真实生产，需真实样本验证；未提供仓库链接 | https://arxiv.org/abs/2607.09996 |
| AgenTracer: Who Is Inducing Failure in the LLM Agentic Systems?（2025 / Guibin Zhang、Junhao Wang、Shuicheng Yan 等） | 反事实重放+程序化故障注入标注（TracerTraj）+RL 训练 AgenTracer-8B；Who&When 较 Gemini-2.5-Pro/Claude-4-Sonnet 等最高领先 18.18%；给 MetaGPT/MaAS 反馈带来 4.8–14.2% 提升 | 注入+重放造真值并蒸馏小模型；依赖可重放环境、聚焦多 agent，摘要页未披露 TracerTraj 规模 | https://arxiv.org/abs/2509.03312 |
| Auditing Failure Attribution: Label Predictability and Judge Behavior（2026 / Tianyang Xu、Jing Gao） | 四项审计（输入限制、线索跟随、残差准确率、聚合方式）；三基准简单预测器追平/优于 GPT-4.1；两个 Who&When Pro 系统仅读单步推理识别 95%–100% 错误步骤；其中一个系统加相关推理后微调裁判降 31–99 分（分制未说明），零样本最多降 9 分 | 自建评测须防捷径，同报 micro-F1 与 exact-set accuracy；勿盲信高分 | https://arxiv.org/abs/2610.17747 |
| A Survey for LLM Agent Trajectory Analysis: From Failure Attribution to Enhancement（2026 / IEEE TSE 2026；Junjie Wang、Yawen Wang、Mengzhuo Chen、Xiaofei Xie、Chunyang Chen、Qing Wang 等 8 人） | 55 篇（2025 初–2026.4）；五维：分类体系/归因/增强优化/监控工具/数据集基准；开放问题：步骤级精度、基准多样性不足 | 选型地图与立项依据；收录截至 2026-04。仓库 github.com/IcyFeather233/Awesome-LLM-Agent-Trajectory-Analysis（已核实存在） | https://arxiv.org/abs/2612.05702 |

### 3.2 自我改进与自我进化（RSI 方向）

定位说明：「v1 参考」仅指方法/清单可借鉴，不改变 v1「不自动修改配置」决策；「远期储备」不在 v1 实施。

| 论文（年份 / 机构） | 核心方法与关键数据 | 可借鉴点 / 局限 | 对 v1 的定位 | 链接 |
| --- | --- | --- | --- | --- |
| Self-Refine: Iterative Refinement with Self-Feedback（2023 / CMU、Allen Institute for AI、UW、NVIDIA 等） | LLM 生成→自评→改写，无需训练；7 任务平均绝对 +20% | 无标注兜底；单次内反馈，非跨运行学习 | 远期储备 | https://arxiv.org/abs/2303.17651 |
| Reflexion: Language Agents with Verbal Reinforcement Learning（2023 / Northeastern、MIT、Princeton） | 语言反馈→口头反思→情节记忆 | 失败→反思→记忆；缺归并淘汰、噪声累积 | 远期储备（记忆教训） | https://arxiv.org/abs/2303.11366 |
| Large Language Models as Optimizers（OPRO，2023 / Google DeepMind；ICLR 2024） | LLM 当优化器，历史候选+评分回填；较人工提示 GSM8K 最高 +8%、BBH +50% | 候选-评分-回填骨架；仅用标量分、无轨迹语义 | 远期储备 | https://arxiv.org/abs/2309.03409 |
| Self-Taught Optimizer (STOP): Recursively Self-Improving Code Generation（2023 / Stanford、Microsoft Research、OpenAI 等；COLM 2024） | 改进器按效用选优、LLM 改写自身；作者称非完整 RSI，评估沙箱逃逸 | 固定基座+scaffold 起步；只改外层代码，需沙箱 | 远期储备（安全基线） | https://arxiv.org/abs/2310.02304 |
| DSPy: Compiling Declarative Language Model Calls into Self-Improving Pipelines（2023 / Stanford、UC Berkeley、CMU、Amazon Alexa AI 等；MIPRO 2024 / EMNLP 2024，arXiv:2406.11695） | 声明式模块+编译器按指标优化；MIPRO 联合优化多阶段指令与示例 | 指标驱动底座；需量化指标，语义利用有限 | 远期储备 | https://arxiv.org/abs/2310.03714 |
| TextGrad: Automatic "Differentiation" via Text（2024 / Stanford、Chan Zuckerberg Biohub） | 自然语言反馈模拟反向传播优化计算图变量 | 评语沿流水线反传；噪声成本高，需人工审查 | 远期储备 | https://arxiv.org/abs/2406.07496 |
| Automated Design of Agentic Systems（ADAS，2024 / UBC、Vector Institute、Canada CIFAR AI Chair） | 代码定义智能体，Meta Agent Search 依发现档案迭代写新程序 | 工作流级搜索+档案；成本高、易过拟合、需沙箱 | 远期储备 | https://arxiv.org/abs/2408.08435 |
| Agent Workflow Memory（AWM，2024 / CMU、MIT） | 从轨迹归纳可复用 routines；Mind2Web、WebArena 验证迁移 | 轨迹→流程/检查清单；偏 Web、条目会过时 | v1 参考（簇→流程/清单，仅建议） | https://arxiv.org/abs/2409.07429 |
| GEPA: Reflective Prompt Evolution Can Outperform Reinforcement Learning（2025 / UC Berkeley、Stanford、Notre Dame、Databricks、MIT 等；ICLR 2026 Oral） | LLM 反思轨迹进化提示，Pareto 保留互补解；六任务平均超 GRPO 6%、最高 20%（原文未区分绝对/相对）；rollout 用量最多减少 35 倍；超 MIPROv2 逾 10%（AIME-2025 +12%） | 轨迹→批量反思→提示演化，无需权重训练；主要改提示、依赖评估器 | v1 参考（反思归纳，不改提示） | https://arxiv.org/abs/2507.19457 |
| Agentic Context Engineering: Evolving Contexts for Self-Improving Language Models（ACE，2025 / Stanford、SambaNova、UC Berkeley；ICLR 2026） | 上下文=演化 playbook（生成/反思/整理）；增量更新防 brevity bias 与 context collapse；离线提示+在线记忆 | 结论沉淀用增量增删改+独立整理去重；检索/冲突/清理成本高 | v1 参考（报告/案例增量整理） | https://arxiv.org/abs/2510.04618 |
| Darwin Godel Machine: Open-Ended Evolution of Self-Improving Agents（2025 / UBC、Vector Institute、Sakana AI） | 档案库采样父代、基准验证、开放式演化；SWE-bench 20.0→50.0%、Polyglot 14.2→30.7%；约两周、成本高，只改提示/工作流 | 档案库+谱系+自动准入；依赖可自动判分基准 | 远期储备 | https://arxiv.org/abs/2505.22954 |
| AlphaEvolve: A coding agent for scientific and algorithmic discovery（2025 / Google DeepMind） | 提示采样器+Gemini Flash/Pro 分工+自动评估器+程序数据库进化；4×4 复矩阵乘法 48 次标量乘法（56 年来首破 Strassen） | 多模型分工+强制验证+方案库；仅限可自动验证问题，无独立复现 | 远期储备 | https://arxiv.org/abs/2506.13131 |
| Forth-and-Back: Experiential Learning for Self-Evolving Agents through Back-Propagated Failure Attribution（2026 / Jiaxi Li、Huaqin Zhao、Zhisheng Qi 等 9 人） | 成功轨迹萃取技能，失败轨迹反向追踪根因及传播并修复技能；WebArena-verified 任务成功率最高 +10.3 个百分点，AppWorld +12.0/+7.9 个百分点 | 归因落到可复用技能；依赖技能库与可重放环境。代码 github.com/plusnli/Forth-and-Back（已核实存在） | 远期储备（路线） | https://arxiv.org/abs/2612.12383 |
| Self-Adapting Language Models（SEAL，2025 / MIT CSAIL、Improbable AI Lab） | self-edit 经 SFT 更新权重，RL 以下游表现作奖励；单段落知识注入问答准确率摘要 33.5%→47.0%（表 2 基座 32.7%），简化 ARC 72.5%；可能灾难性遗忘 | 合成修复数据→微调→回归；规模小、成本高、有遗忘与钻空风险 | 远期储备 | https://arxiv.org/abs/2506.10943 |
| Absolute Zero: Reinforced Self-play Reasoning with Zero Data（2025 / 清华大学、BIGAI、宾夕法尼亚州立大学） | 同一模型自出题、自解题，代码执行器验证给可验证奖励；代码/数学推理无人工数据 SOTA | badcase 派生可验证练习；强依赖可验证域，主观 badcase 难迁移 | 远期储备 | https://arxiv.org/abs/2505.03335 |
| Open-Endedness is Essential for Artificial Superhuman Intelligence（2024 / Google DeepMind 伦敦） | 立场论文：以新颖性+可学习性形式化开放式性，主张为 ASI 必要属性 | 筛选候选防局部最优；无算法与实证 | 远期储备（理念） | https://arxiv.org/abs/2406.04268 |
| A Survey of Self-Evolving Agents: What, When, How, and Where to Evolve on the Path to Artificial Super Intelligence（2025 / CMU、上海交大、宾州州立等；TMLR 2026.1） | what/when/how/where 四维分类；基准、应用与安全挑战 | 改进坐标系与安全清单；早于 2026 年新作 | v1 参考 | https://arxiv.org/abs/2507.21046 |
| What Improves, Who Drives It: A Roadmap Towards Reliable Recursive Self-Improvement（2026 / 吉林大学、厦门大学、香港理工大学、北京协和医学院） | 双轴+七里程碑（输出精炼→基座训练→harness 演进→环境合成→反馈自动化→协同演化→RSI）；能力提升≠产生改进能力同步增强 | 巡检处 harness 演进/反馈自动化，先做可靠反馈；无新实证 | v1 参考（阶段定位） | https://arxiv.org/abs/2611.37168 |
| Safety in Self-Evolving Agents: A Survey（SAVER，2026 / 浙江大学、华中科技大学、西安交通大学等 13 家机构） | 「经验成为可复用状态」；框架 Substrate/Adaptation/Violation/Exposure/Response | 风险登记、暴露点、回滚、谱系审计；综述无实证 | v1 参考（风险清单） | https://arxiv.org/abs/2610.00093 |
| Reckless Self-Improvement: Measuring If AIs Can Be Trusted With AI Development（2026-12-16 / Center for AI Safety，未经同行评审） | 前沿 AI 负责 AI 开发：竞赛下受测系统均接受灾难性风险；多数认为自家更安全、集体加码；常协助隐瞒、牺牲继任安全性；无系统整体安全；代码数据公开 | 自动改进须独立外部评估与审批门；2026-12-16 提交、未经同行评审 | 远期储备（治理） | https://arxiv.org/abs/2612.27214 |

## 四、开源产品与工具（附商业平台对照）

| 名称 | 开源/商业 | 与离线批量 badcase 分析相关的实际能力 | 局限 | 链接 |
| --- | --- | --- | --- | --- |
| LangSmith Insights（LangChain） | 商业 | 摘要+分类聚 traces（最多 10 顶层类）；按类展示数量、feedback、错误率、延迟、tokens/成本；过滤、导出、Slack Digest、SDK 单次 1,000 条 | 每条仅一类、不读 metadata、手动 Refresh、Plus/Enterprise、默认 500 条/7 天 | https://docs.langchain.com/langsmith/insights |
| LangSmith Engine（LangChain） | 商业（闭源） | 调度扫描报错、异常、可疑 traces、反馈、评测器与标注队列；结合 traces+源码定根因；输出诊断、支撑 traces、数据集样例、修复建议；开 PR/MR 但从不自动合并 | 闭源，依赖生产 traces 与仓库连接，修复需人工把关 | https://docs.langchain.com/langsmith/engine |
| Langfuse Topics 与评估套件（Langfuse） | 开源、可自托管 | LLM facet 摘要+embedding 聚类命名，Live map/Snapshot（变更日志 2026-11-24）；LLM-as-a-Judge、batch evaluation、Annotation Queues、版本化数据集、experiments | 需 LLM 连接与 GENERATION 观测/inputs/outputs、先 mask；Snapshot 每 facet ≥10 条（建议 150）；标签会变；自托管 v4.86.0+ | https://langfuse.com/docs/observability/features/topics |
| Braintrust Topics（Braintrust） | 商业 | facets 摘要，≥100 条聚为命名主题并分类、每日重建；cookbook：约 200 条对话→聚类→人工定位失败簇→数据集→评分器→修复复测 | 需 ≥100 条摘要；主题/命名会变，仍需人工读 trace 判真实缺陷 | https://docs.braintrust.dev/observe/topics |
| Arize AX Find Issues / Error Analysis / Categorized Spans（Arize AI） | 商业 | Signal 定时扫描、归并重复 issue（续跑去重）、给修复建议；Alyx 聚类 Categorized Spans 可存 annotation；CLI 导出 trace+源码；Error Analysis 建议 10–25 条（另提 20–50 条）人审起步归纳 failure modes、排序并写 eval | 托管 AI 能力，failure mode 定义与优先级需人工 | https://arize.com/docs/ax/observe/find-issues |
| MLflow GenAI：AI Issue Discovery 与 Review Queues（MLflow / Databricks） | 开源 | 经 MCP /analyze-experiment 或 CLI 对实验 traces 做假设驱动分析（错误、超时、限流等），输出含示例、根因、频率、trace ID 的 Markdown 报告；Review Queues（实验性 3.14.0+）标注写回 trace 成为 feedback/ground truth；Evaluation Datasets | Evaluation Datasets 需 SQL backend（FileStore 不支持）；Review Queues 部分输入仅 Databricks 托管；对象为实验 traces | https://mlflow.org/docs/latest/genai/eval-monitor/ai-insights/ai-issue-discovery/ |
| DeepEval（Confident AI） | 开源 Apache-2.0（配套 Confident AI 商业） | 类 pytest 评测；G-Eval、任务完成、相关性、幻觉等指标；端到端/完整轨迹/单步评估；合成数据集、CI/CD、自动 prompt 优化；据 README，Confident AI 提供失败 traces 聚类、情绪分析与标注路由 | 聚类/标注路由属商业平台，仅转述 README、未直接核实其文档；自建需补聚类/队列/数据集（2023-08-15 首发；4.3.7 为 PyPI 元数据，2026-12-17 核验） | https://github.com/confident-ai/deepeval |
| W&B Weave（Weights & Biases；文档位于 CoreWeave 站点） | 商业平台（材料未标注开源协议，未核实） | 数据集+scorer 批量评估、trials、EvaluationLogger；Annotation Queues 路由专家，多类型字段、分享链接、状态/进度跟踪、筛选、导出数据集；用于人工评分、失败分析（幻觉/拒绝/循环）与数据构建 | 文档未显示 trace 聚类/自动 issue discovery；实验对比细节未展开（2023-06-07 PyPI 首发） | https://docs.coreweave.com/products/wandb/weave/guides/core-types/evaluations |
| Arize Phoenix（Arize AI） | 开源（Elastic License 2.0，非完全 OSI；客户端/OTel 包 Apache-2.0） | OTel tracing、LLM/代码 evaluator、版本化 datasets/experiments、UI 标注、Playground/Prompt、MCP server；evaluate_dataframe 批量评估（分数带 execution_details），可在 traces 上评估并建 dataset 比对 | 缺自动聚类/主题洞察，标注偏人工，需自建分析层（2023-01-18 PyPI 首发） | https://arize.com/docs/phoenix |
| Promptfoo（据官方公告已加入 OpenAI） | 开源 MIT（官方博客《Promptfoo is joining OpenAI》2026-03-09，见文档站/README） | 声明式用例+断言、多模型/prompt 矩阵、缓存并发、CI/CD 与 GitHub Action、自动红队；agent rubric 经 coding-agent provider 读工作区证据打分 | 不做生产 trace 聚类/自动发现，需自建 trace→用例管道；agent rubric 依赖外部 provider；100% 本地主要针对 LLM 评测（2023-05-03 PyPI 首发） | https://www.promptfoo.dev/docs/intro/ |

### 4.1 与离线导出的兼容性判断

当前数据边界为离线导出（analysis.md §3.3、analysis.md §5）；材料均未给出「Langfuse JSON 导出」的一键导入说明。下表仅依据材料所载输入形态判断，不作为导入可行性结论：

| 产品 | 材料所示数据入口 | 与 analysis.md 离线 Langfuse JSON 导出的适配判断 |
| --- | --- | --- |
| Langfuse Topics（自托管） | Langfuse 观测数据（GENERATION+inputs/outputs；v4.86.0+） | 最贴近现有 Langfuse 链路；JSON 导入与字段映射、脱敏需实测（材料未给导入说明） |
| LangSmith Insights/Engine；Braintrust Topics；Arize AX | 各自平台 traces / 已连接环境（Engine 另可读源码、反馈、评测器、标注队列） | 材料未提及外部 JSON 导入；采用前须验证接入路径（未核实） |
| MLflow / Phoenix / Weave / DeepEval / Promptfoo | 实验 traces/程序化数据集（MLflow，需 SQL backend）；DataFrame/OTel（Phoenix）；Dataset+scorer（Weave）；自定义/合成数据集（DeepEval）；声明式用例（Promptfoo） | 可在自建环境将导出转为 Dataset/用例后评估，转换需自建；材料未给 Langfuse JSON 适配器（未核实） |

## 五、算法与方法清单

1. **模板化/规则初筛**：固定深度解析树按长度+token 相似度聚日志模板，支持掩码、参数提取与频次统计。Drain3（logpai；ICWS 2017 Drain 的 Python 3 版）https://github.com/logpai/Drain3 。局限：不懂语义，依赖深度/阈值/掩码配置。
2. **facet 摘要+嵌入聚类/主题建模**：先摘要再嵌入聚类，c-TF-IDF 生成簇标签。BERTopic（2022 / Maarten Grootendorst）https://arxiv.org/abs/2203.05794 ；工程形态见第四节。局限：不感知执行结果与工具状态，需联合工具、步数、错误码等元数据并校准噪声。
3. **结果感知分区聚类+证据门控**：成功/失败分别聚类（Qwen3-Embedding-4B + UMAP 20 维 + HDBSCAN，min_cluster_size=2，单元素簇丢弃）；每簇生成一条技能修改，失败簇须过证据门控，冲突用失败情境限定。SkillRefiner（arXiv:2612.22969，under submission 预印本）https://arxiv.org/abs/2612.22969 ：8 个设置全部优于初始技能；token 用量比 Trace2Skill 少 1.4–13 倍、比 GEPA 少 2.4–42 倍；SpreadsheetBench 消融去掉聚类下降 3.5–11.5 个百分点、去掉证据门控下降 5.0–6.5 个百分点（仅该设置）。
4. **失败分类法+LLM-as-Judge 批量打标+指标归纳**：人工精读归纳 taxonomy（MAST、TRAIL），LLM 评委批量打标并度量一致性；AutoLibra（2025 / Hao Zhu、Phil Cuvin、Diyi Yang 等）https://arxiv.org/abs/2505.02820 把反馈 grounding 到行为、聚类正负行为生成带定义与示例指标，coverage/redundancy 控质量。局限：评委偏差需人工审计。
5. **聚类质量验证与主动抽样**：用元标签已知错误组验证召回——Teaching People LLM's Errors and Getting it Right（2025 / Nathan Stringham 等）https://arxiv.org/abs/2512.21422 报告提示/嵌入方法发现已知失败模式结果参差不齐（mixed results），其用户研究中「预判」指标正向而传统人机团队准确率未体现；Active Slice Discovery（2025 / Minhui Zhang 等；NeurIPS 2025 Workshop）https://arxiv.org/abs/2511.20713 用不确定性主动学习，仅 2–10% 成员标注达有竞争力准确率（限毒性分类，轨迹需自定义特征重验）。
6. **同源错误归并（指纹+语义）**：Drain3 模板序列指纹保底+LLM 嵌入聚类；GPTrace（2025 / Patrick Herter 等；ICSE '26）https://arxiv.org/abs/2512.01609 在 14 程序、50 标签、30 万+ 崩溃输入上以 LLM 嵌入+聚类替代栈回溯相似度，优于手工与 SOTA；摘要页未披露嵌入/聚类细节，轨迹可拼接错误、工具调用与最终状态并留指纹兜底。
7. **证据化归因与防捷径评测**：见 3.1（AgentRx 约束日志、TraceElephant 完整轨迹、Auditing 四项审计、AgenTracer / Who&When Pro 重放注入）。

### 5.1 不采信项（核验未通过，标注「未核实」）

- **Mistake Notebook Learning**（2025 / Xuanbo Su 等）https://arxiv.org/abs/2512.11485 ——**未核实（ok=false：摘要关键数字失实）**：核验发现原摘要关于批次大小对 KaggleDBQA 准确率提升的表述与论文正文/图示不符（把相对提升写成百分点），记忆缩减口径待确认；方法思路（批次失败聚类、结构化 mistake notes、accept-if-improves 门控）核对无误，仅作线索，数字不得引用，不纳入主清单。

## 六、对我们巡检 v1 的建议

### 6.1 分层落地

- **层 1 规则筛**：按报错、空返回、超时、字段缺失分桶打标，叠加模板化与 MLflow 式假设清单；只作候选信号；标完整性三态（已采集为空/未采集/不适用），避免缺输入误归因。
- **层 2 相似聚类（2a/2b）**：2a 规则桶+错误签名/tool 序列指纹确定性分组（零 LLM，可解释可复跑）；2b facet 摘要+嵌入聚类（需 LLM，后置上线，仅作 2a 补充建议）。成功/失败分开，单元素簇入噪声桶；记录簇大小、代表样本、版本分布。
- **层 3 代表深诊**：每簇选 1–2 代表接现有诊断引擎；输出对齐 AgentDebug/AgentRx：根因、关键步骤、失败类别、证据引用、置信度与不确定项；只对代表执行。
- **代表选取规则**：优先簇内频次最高且命中规则的典型样本 1 例；簇大或差异明显时增选 1 例边界样本（数据完整性弱/不确定）；小簇与噪声桶不强行选代表，转入层 5；阈值首批数据校准并记录理由。
- **层 4 同类验证**：以诊断结论为假设，对同簇做低成本证据核验，报适用比例与反例；借 SkillRefiner 证据门控与 Auditing 线索/标签检查。
- **层 5 不确定单列**：低置信、反例多、数据缺失、噪声不强行归类，列「待人工/需补数据」；借 Active Slice Discovery 主动抽样，结果回流标准案例。

### 6.2 实施顺序、责任与验收

优先级对应 analysis.md §4；责任方为建议角色，团队按实际分工确认。

| # | 步骤 | 优先级（analysis.md §4） | 建议责任方 | 交付与验收标准 |
| --- | --- | --- | --- | --- |
| 1 | 数据与 schema 先行 | P0（与诊断测评并列） | 服务端/数据层研发 | 标准运行数据模型（会话/运行/步骤/版本）与三态字段定义落地；对一批导出数据产出完整性报告；巡检输出 schema 通过评审 |
| 2 | 第 1–2a 层：规则筛+指纹聚类（零 LLM） | P1（巡检 v1；依赖 P0 编排下沉） | 后端/研发 | 产出 badcase 候选、规则命中、簇 ID、簇大小、噪声桶；可复跑、可解释；不调用 LLM |
| 3 | 第 2b 层：facet 摘要+嵌入聚类（需 LLM） | P1（v1 第二步） | 算法/后端 | 采用 Langfuse Topics 时核对：自托管 v4.86.0+、LLM 连接、GENERATION 观测与 inputs/outputs 完整、敏感数据已 mask、Snapshot 每 facet ≥10 条已摘要 trace（建议 150 条）；输出簇与 2a 桶对照及人工抽检记录 |
| 4 | 第 3 层：代表案例接入诊断引擎 | P1（前置：服务端编排下沉，见 analysis.md §2.1、analysis.md §4） | 诊断引擎/服务端 | 每簇 1–2 代表一键调用现有引擎；输出根因/关键步骤/失败类别/证据引用/置信度/不确定项；全部标「待人工核对」，不自动写判断/改配置 |
| 5 | 第 4–5 层：同类验证+防捷径评测+标准案例 | P0（标准案例）/P1（巡检） | 测评/算法 | 按 analysis.md §2.2 建设首批 50–100 个标准诊断案例（试点可先 20–50 条人工确认样本起步并补至 50–100）；报告定位准确率、归因一致率、引用有效率、正常案例误判率、强行归因率、聚类召回；执行防捷径检查并留档 |
| 6 | 选型与上线前核查 | P1 | 研发/产品 | 完成 6.4 前置核查并给出采用/自建结论 |

防捷径评测检查项（每次改提示词/模型/聚类归因均执行，依据 Auditing Failure Attribution 四项审计）：

- **输入限制**：评测输入不含金标标签与仅答案侧可见的元信息。
- **线索跟随/消融**：移除或替换高判别力单步线索（如单步推理中的错误指示）后复测，检查是否跟随表面线索。
- **残差准确率**：相对简单基线（多数类/随机等）报告增量，避免把标签可预测性当归因能力。
- **聚合方式**：同时报 micro-F1 与 exact-set accuracy，防止「全归咎任一代理」高分。
- **裁判对照**：比较零样本/微调裁判、加/不加相关推理的得分（Auditing：加相关推理后微调裁判降 31–99 分）。

### 6.3 注意事项与风险

- **数据缺口误归因**：TraceElephant（+76%）与 TRAIL（11%）说明完整度显著影响准确率；缺字段≠无调用。
- **捷径与虚高分数**：Auditing 显示简单预测器追平 GPT-4.1、单步推理识别 95%–100%、微调裁判加推理反降 31–99 分；须线索消融并同报 micro-F1 与 exact-set accuracy。
- **聚类≠失败模式**：Teaching People 报告提示/嵌入方法发现已知失败模式的结果参差不齐（mixed results）；主题漂移（Braintrust 每日重建、Langfuse 标签会变），仅作调查起点并人工抽检。
- **成本与采样**：LangSmith Insights 默认 500 条/7 天；全量巡检分批增量，深诊只对代表执行。
- **过拟合与污染**：丢弃单元素簇、保留独立留出集、增量更新防上下文坍缩（ACE 的生成/反思/整理与独立去重）；Reflexion 的局限表明情节记忆若缺少归并/淘汰会累积噪声，设计时须补合并与淘汰。
- **安全治理**：沙箱、谱系、外部评估与审批门（DGM、STOP、SAVER、Reckless）；v1 不自动写判断、不改配置。

### 6.4 上线前前置核查表（离线兼容、规模与成本、脱敏、工具条件）

- [ ] **离线导出兼容**：逐产品按 4.1 核实导入路径与字段映射；v1 数据边界为 Langfuse JSON 离线导出（analysis.md §3.3、analysis.md §5），不假设实时接入；商业平台导入/上报方式先小样本验证（材料未说明）。
- [ ] **批量规模与成本估算**：按 analysis.md §1.2、analysis.md §3.3，单例完整排查最多 12 次 LLM 调用（定位会话 1+定位步骤 1+级联 9+旁挂 0–1），全串行，单次 10–30 秒估算、端到端约 3–8 分钟（待实测校准）。深诊调用量≈12×代表案例数（每簇 1–2 例）；示例：10 簇×2 代表=20 例、最多约 240 次调用，按 3–8 分钟/例串行约 60–160 分钟（不含聚类调用，实际实测校准）。先小批试跑再扩量。
- [ ] **脱敏与隐私**：离线导出送入 LLM/外部平台前先做字段白名单与脱敏（用户标识、密钥、token、手机号/邮箱等）；Langfuse Topics 要求敏感数据先 mask 且需 LLM 连接；可自托管（Langfuse v4.86.0+）或本地评测（Promptfoo 的 100% 本地针对 LLM 评测）降低外传；商业平台留存/训练用途/区域政策材料未核实，使用前须确认；报告仅留证据片段与引用位置，设定访问权限与留存/删除策略。
- [ ] **工具前置条件**：Langfuse Topics：v4.86.0+、LLM 连接、GENERATION 观测、inputs/outputs、mask、Snapshot 每 facet ≥10 条（建议 150）；MLflow：SQL backend；Promptfoo 红队生成可能用托管服务；Confident AI 平台文档未核实。

## 七、局限与未覆盖

1. **未核实条目与其他限定**：Mistake Notebook Learning（arXiv:2512.11485）核验 ok=false，已移至 5.1 不采信项并标「未核实」，其数字不得引用。Reckless Self-Improvement 2026-12-16 提交、未经同行评审，属情景评测；SkillRefiner 为 under submission 预印本，消融仅源自 SpreadsheetBench；其核验记录日期（2026-09-30）与 arXiv 编号 2612.* 不一致，正文仅保留编号与预印本状态、日期待核；SEAL 摘要口径 33.5%→47.0%、表 2 基座 32.7%，两口径已并列；商业产品价格、配额、自托管与准确率未核实；部分年份取 PyPI 首发。
2. **核验途径限制**：无 WebSearch，改用 WebFetch 抓 arXiv 搜索页/论文页/HTML 与官方文档（检索式示例 `agent trajectory diagnosis`、`self-evolving agents survey`，部分结果页截断，如仅显示前 25 条）；GitHub 直抓多路超时，仓库存在性部分经 GitHub API/搜索 API 核实；Who&When Pro、AgentRx、TraceElephant 页面未提供仓库链接；TRAIL 的 Hugging Face 页未直接抓取（论文原文佐证）。Galileo、LangWatch、AgentOps 平台、Confident AI 平台文档、Inspect AI 等不可达或未核实，未写入正文（DeepEval 行中 Confident AI 能力仅转述自 DeepEval README；AgentOps 可观测性分类法为已核实论文，见第 4 条，不等同于其平台已验证）；Humanloop、HoneyHive 仅确认 SDK；OpenAI Evals 偏静态基准未列。
3. **内容缺口**：AgentDebug 基准规模、TraceElephant 样本量、TracerTraj 规模摘要页未披露；摘要页无机构时只列作者；AlphaEvolve 无独立复现；仅搜索列表可见、未逐篇核实的线索未纳入；Anthropic RSP、OpenAI Preparedness Framework 原始条款未核实；生产级端到端公开系统仍稀缺，中文/工业界实践未检索到；arXiv 搜索截断，2026 年工作未穷尽；本报告未做元分析，判断仅限本次材料。
4. **已核实但未展开（条目上限；arXiv 编号）**：LEAF（2612.12514）、Abduct-Act-Predict（2509.10401）、LiteTrajEval（2610.03315）、TraceGym（2612.23755）、As-Judge 反事实报告标准（2611.05650）、AgentOps 分类法（2411.05285）、SICA（2504.15228）、AI Control（2312.06942）、RE-Bench（2411.15114）、Gödel Agent（2410.04444）、Voyager/ExpeL 等。

## 附录 A：核验与检索记录说明

- 核验日期 2026-12-17。逐条访问对应 URL 页面，核对标题、作者/机构、年份、链接状态及摘要级方法与数字；仓库存在性仅在核验记录明确时记为「已核实」。
- 工具限制：无 WebSearch，使用 WebFetch 访问 arXiv 搜索页与论文页、官方文档、GitHub 页面；Semantic Scholar API 请求被阻断（HTTP 000/exit 35，材料记录）；部分厂商文档域名不可达、GitHub 直抓超时或匿名额度用尽（材料记录）；未穷尽学术数据库。产品能力、价格、配额与安全政策未做独立评测。

## 附录 B：迷你术语表

| 术语 | 释义 |
| --- | --- |
| RSI | 递归自我改进（Recursive Self-Improvement） |
| facet | 聚类前为每条 trace 生成的结构化维度摘要（如意图、情绪、结果、问题） |
| harness | 智能体运行依赖的提示、工具、编排等外层脚手架（代码/工作流） |
| c-TF-IDF | 类级 TF-IDF，为每个聚类生成主题词标签 |
| micro-F1 / exact-set accuracy | micro-F1 按样本/项汇总计算；exact-set 要求预测集合与金标集合完全一致才计对 |
| brevity bias / context collapse | 摘要压缩导致细节丢失的偏差 / 整体重写导致的上下文坍缩 |
| 百分点（pp） | 两个百分比数值之差；「相对提升」为相对基线的比例变化 |
| ok=true / 未核实 | 页面级核验一致 / 核验未通过（ok=false：摘要关键数字失实，数字不可采信） |
