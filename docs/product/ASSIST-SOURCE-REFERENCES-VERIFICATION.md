# LLM 辅助来源引用实施与验收记录

日期：2026-12-07

依据：[改造计划](ASSIST-SOURCE-REFERENCES-PLAN.md)。功能实施、本地自动回归和启动验收已完成；真实模型的判断质量与端到端等待增量尚未验收，因为当前环境没有配置真实模型。

## 1 已交付行为

覆盖 D1、H1、H2、H3、H4、D2、E1 七个判断节点，以及 Session 定位 Trace、Trace 定位步骤两个入口。单点、级联和候选卡片共用来源协议与展示组件。

- 程序在原有输入材料中登记编号，模型在同一次调用中返回判断、理由和 `references`。不为引用另发一次模型请求，也不自动让模型修复错误引用。
- 判断结果使用 v3，定位结果使用候选级 v2；引用上下文独立使用 v1。旧结果和 v2 自定义判断提示词继续可读，服务端额外附加来源协议。
- 短引用可展开当时提供的完整对应条目，并高亮原文；有真实原始路径且数据指纹一致时，可打开原始记录字段。摘要明确标为摘要，不冒充模型读过全文。
- 引用编号无效、原文不匹配、部分无效或缺少引用时，不自动填写或推进；允许用户人工核对后采用。`unknown`、`askUser` 保持待补材料流程。
- 同名材料、同一工具多次调用和跨请求编号分别处理。切换步骤、材料或数据源后，迟到响应不能写入当前结果。
- 采用结果后异步保存被引用材料及必要父级。IndexedDB 保存正文，调查的 localStorage 只保存来源索引；支持刷新回看、索引/完整材料包导出及导入。保存失败明确可见，不能用最新同名材料顶替旧快照。
- 服务端提供 `short_quote`、`source_only`、`off` 三种模式；前两种分别用于短原文引用、仅材料身份引用，关闭后保留历史依据可回看。

引用技术校验只确认“来自哪份输入、片段是否存在”。`ready` 不代表已经证明理由充分、结论正确；这部分仍需人工核对和真实模型评测。

## 2 TDD 实施记录

按公共模块 → D2/H4 纵向接入 → 全入口 → 保存/恢复 → 启动回归推进。每类缺口先添加失败用例，再补实现；以下红灯均在实现修复前实际出现。

| 先失败的行为 | 修复与绿灯依据 |
| --- | --- |
| 公共来源模块不存在，API 没有材料编号 | 来源登记、匹配与校验单测；D2/H4 API 单次调用和引用测试 |
| 两个定位入口缺少候选级引用 | 定位合同与 API 测试；两个真实浏览器入口分别展开依据 |
| 错误引用仍使级联推进 | 引用状态加入自动采纳条件；级联与旧 API 缺上下文测试 |
| 来源元数据被节点摘要过程丢弃 | 各节点保留原始路径、Observation 和字段对应关系；API 来源路径回归 |
| 跨快照材料编号相同 | 编号加入快照命名空间；旧编号不能绑定到新请求 |
| 新版缺 `references` 被当成旧协议 | 缺字段、空数组、畸形数组和旧版结果分别处理 |
| 相同快照标识能覆盖不同引用内容 | 不可变快照校验；真实浏览器 IndexedDB 冲突及刷新读取测试 |
| 导入残缺索引、额外大字段未被拒绝/清理 | 导入格式校验与字段白名单；导入时重新匹配原文，不信任文件自报状态 |
| API 缺少耗时信息 | 返回准备、模型调用、校验、总耗时及上游用量字段 |

原有测试中失效的合同版本、自定义 system 精确相等、E1 路径夹具和版心宽度断言已同步到当前实际约定；没有通过放宽引用正确性断言隐藏失败。

## 3 自动化验收结果

下列日志、JSON 报告和截图是本机验收输出，位于被 Git 忽略的 `web/test-results/`，不随代码推送；按第 4 节命令可重新生成。

| 验证 | 结果 | 记录 |
| --- | --- | --- |
| 完整单元、合同、API、组件及结构回归 | 261 通过，0 失败、0 跳过 | [完整日志](../../apps/web/test-results/assist-sources-full-unit.log) |
| TypeScript 类型检查与生产构建 | 通过 | [构建日志](../../apps/web/test-results/assist-sources-build.log) |
| 实际启动后的浏览器回归 | 15 场景通过，无页面异常 | [浏览器报告](../../apps/web/test-results/assist-sources/report.json) |
| 真实浏览器 IndexedDB 不可变快照及重读 | 通过 | [存储报告](../../apps/web/test-results/assist-sources/storage-report.json) |
| 公共来源处理性能夹具 | 通过本地校验 p95 ≤ 100 ms 目标 | [性能结果](../../apps/web/test-results/assist-sources/performance.json) |
| 差异空白检查 | `git diff --check` 通过 | 无新增空白错误 |

浏览器覆盖：六种窗口宽度下的默认路线图可见及无横向溢出、七个单点节点、短引用高亮及原材料位置、刷新与完整材料包导入、两个定位入口、错误引用阻止自动采纳且可人工采用、切换位置后的迟到响应不写入、级联在缺少环境材料时暂停、390px 窄屏无横向溢出。E1 缺材料时结果为 `pending`，这是通过场景的预期行为。

普通节点通过已启动服务的 mock API 验证；精确短引用与错误来源场景注入确定返回，并继续经过真实服务端解析/校验和前端流程。这些测试验证程序行为，不是对真实模型能力的评估。浏览器报告中的 `ERR_ABORTED` 是场景切换和主动取消旧请求的诊断记录。

部分展示证据：[短引用及记录](../../apps/web/test-results/assist-sources/saved-references.png)、[原材料位置](../../apps/web/test-results/assist-sources/original-source-location.png)、[错误引用人工兜底](../../apps/web/test-results/assist-sources/invalid-source-manual-fallback.png)、[手机宽度](../../apps/web/test-results/assist-sources/mobile-references.png)。

构建有现有第三方包指令和 bundle 体积提示，不影响构建通过。已补齐本机缺失的声明依赖，未更改依赖锁文件。Vite 应用缓存与测试 SSR 缓存分离，修复同时运行测试时页面出现过期依赖 504 的问题。

## 4 启动与复现

本次验收地址：[http://127.0.0.1:4182/](http://127.0.0.1:4182/)，使用本地实际导出数据和 mock 辅助模式；未修改 `.env`。

在 `web/` 目录执行：

```powershell
$env:DATA_SOURCE='export'
$env:ASSIST_LLM_MODE='mock'
$env:ASSIST_REFERENCE_MODE='short_quote'
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4182 --strictPort
```

另开终端，在 `web/` 执行：

```powershell
npm run test:unit
npm run build
npm run test:assist:sources:browser
npm run test:assist:sources:storage
npm run test:assist:sources:perf
```

仅运行本功能相关单测可使用 `npm run test:assist:sources`。浏览器脚本默认访问 4182，可通过 `ASSIST_TEST_BASE_URL` 指向另一已启动实例。

需要降级时，在启动服务前设置 `ASSIST_REFERENCE_MODE=source_only` 或 `off`，再重启服务。该设置由服务端控制，客户端请求不能覆盖。关闭引用不删除已经保存的调查、引用快照及自定义提示词。

## 5 性能结果与待完成部分

本机 Node v24.18.0、Windows、AMD Ryzen 5 7520U；夹具为 1000 条记录、88,890 个原始材料字符，预热后每模式测量 30 次。这是公共处理函数测试，不包含网络、模型推理、浏览器渲染或 IndexedDB 写入耗时。

| 模式 | 准备 p50 / p95 | 校验 p50 / p95 | 输入字符数 |
| --- | --- | --- | --- |
| off | 3.30 / 4.80 ms | 0.03 / 0.06 ms | 135,415 |
| short_quote | 16.42 / 20.90 ms | 0.51 / 1.60 ms | 173,725 |
| source_only | 12.02 / 15.65 ms | 0.40 / 1.01 ms | 173,726 |

该压力夹具由大量短条目组成，编号和协议使输入字符约增加 28%；没有重复附送整份正文。`source_only` 主要减少输出引用文字，不能据本表宣称减少输入或已经降低真实模型等待。

真实模型配置完成后仍须按计划补测：同模型、同材料和同路径配对调用，至少每组 30 次成功请求并单列失败/超时；比较输入输出 token、单节点及级联端到端 p50/p95、引用成功率、理由与引用的实质关联和判断质量。计划中的用户等待增量目标目前未给出通过结论。

## 6 主要代码入口

- [公共协议与校验](../../packages/shared/assist-sources.mjs)、[结果合同](../../packages/shared/assist-verdict.mjs)。
- [九入口服务](../../services/api/assist-locate.mjs)、[API 接线](../../services/api/plugin.mjs)、[服务配置](../../services/api/config.mjs)。
- [公共引用组件](../../apps/web/src/components/AssistReferences.tsx)、[原记录定位](../../apps/web/src/domain/assist-source-location.ts)、[请求隔离](../../apps/web/src/components/useAssistRequestScope.ts)。
- [快照存储及导入导出](../../apps/web/src/domain/assist-source-storage.ts)、[调查引用归档](../../apps/web/src/components/useCitationArchive.ts)、[结案回看入口](../../apps/web/src/pages/work/SettleRecordModal.tsx)。
- [浏览器验收脚本](../../scripts/pages/assist-sources-check.mjs)、[存储验收脚本](../../scripts/pages/assist-source-storage-check.mjs)、[性能脚本](../../scripts/data/assist-source-performance.mjs)。

既有 PPT、图片、PDF 和模板材料未纳入本次功能提交；实现、测试脚本和本文随功能代码提交，运行生成的验收输出留在本机。

## 7 响应式路线图修复补验

2026-12-07 根据实际截图补验：960px 及以下窗口的路线图被基础 `height: 100%` 覆盖，自动高度网格中的画布实际仅有 2px。先增加默认路线图高度与节点断言并观察失败，再调整窄屏规则顺序，给堆叠布局确定的画布高度。

进一步增加所有节点必须位于画布内的断言，复现 1024px 下右侧环境节点被裁切。原因是对外部节点计算边界时缺少实际测量尺寸，使左上对齐误以为有足够余量；改用当前 React Flow 实例的 `getNodesBounds` 读取内部测量尺寸。1440、1024、960、900、760、390px 六种宽度均验证画布高度、14 个节点完整可见和页面无横向溢出；15 项浏览器场景及生产构建通过。

[900px 待开始状态截图](../../apps/web/test-results/assist-sources/cascade-idle-900.png)。
