# AI 辅助开发规范

## 目标

本规范回答五个问题：

- `specs/` 下的模块、文档、变更和测试如何组织；
- 什么时候复用现有模块，什么时候新建模块；
- 开发前后至少要补哪些文档；
- 测试、验证记录和脚本分别放在哪里；
- AI Agent 执行时优先遵守什么。

目录取自三份仍在维护的规范：模块级的当前行为规格来自 OpenSpec，一次改动上的方案和任务来自 Spec Kit 与 Kiro，变更放在 `specs/` 顶层是因为一次改动可以跨模块。

## 总体结构

```text
specs/
  AI_DEV_SPEC.md                          # 本规范，仓库入口
  docs/                                   # 仓库导读，按需；验收不依赖它
  _shared/                                # 被多个模块链接引用的共同规格，按需
    docs/
    diagrams/
  <module>/                               # 当前仍有效的规格，扁平放置
    spec.md                               # 新建时必有：行为与验收场景
    architecture.md                       # 有长期结构要遵守时才建
    contracts/                            # 有对外契约时才建
    decisions/                            # 一条决策一个文件，按需
    analysis/                             # 以后还要查阅的证据，按需
    diagrams/                             # 图多才建，按需
  changes/
    <YYYY-MM-DD>-<slug>/                  # 进行中的一次改动
      change.md                           # 必有：为什么改、影响哪里
      tasks.md                            # 必有：这次的任务
      delta/                              # 必有：相对 spec.md 的增删改
        <module>.md
      design.md                           # 复杂改动才建：这次怎么改
      verification.md                     # 收尾时必有
      analysis.md                         # 只服务本次的分析，按需
    archive/                              # 已合并的改动，整目录移入
scripts/                                  # 仓库级工具脚本，不是验证层
tests/                                    # 代码树中的可执行测试，不放进 specs/
_analysis/<slug>/                         # 调研工作区：探针、日志、提取产物，收尾删除
```

约定：

- `<module>` 和 `<slug>` 使用稳定的小写短横线命名，例如 `protocol-agent`、`add-retry`。
- 模块目录只放当前真相。一次改动放在 `specs/changes/`，不嵌进模块里面，这样一次改动可以同时点名多个模块。
- `specs/docs/` 放仓库导读，例如模块怎么分工、术语、阅读顺序。模块的验收不依赖这些文件。模块达到 3 个时，这里必须有一份模块分工导读，作为判断复用还是新建的依据。
- `specs/_shared/docs/` 放被至少两个模块链接引用的共同规格，例如统一错误约定、公共对象、跨模块协议。这里一改，引用它的模块一起受影响。配套的图放在 `specs/_shared/diagrams/`。模块引用时在 `spec.md` 里单独一行标注，例如 `引用：_shared/docs/error-convention.md`，便于反查这里一改会影响哪些模块。
- 本规范是入口，放在 `specs/AI_DEV_SPEC.md`。只有出现对应文件时才建目录。
- 文件名使用小写短横线；标题和正文使用中文。
- 不为凑结构创建空文件或空目录。
- 同一份信息只维护一处，其他位置用链接引用。
- 图少时直接写在对应 Markdown 中；图多时放进该模块的 `diagrams/`。

## 信息只写一处

| 信息 | 唯一位置 |
| --- | --- |
| 问题、边界、当前行为、验收场景 | `specs/<module>/spec.md` |
| 当前结构、组件、协作关系 | `specs/<module>/architecture.md` |
| 对外契约、schema | `specs/<module>/contracts/` |
| 仍有效的取舍及理由 | `specs/<module>/decisions/` |
| 以后还要查阅的证据 | `specs/<module>/analysis/` |
| 这次为什么改、影响哪些模块 | `specs/changes/.../change.md` |
| 这次的任务 | `specs/changes/.../tasks.md` |
| 这次对规格的增删改 | `specs/changes/.../delta/<module>.md` |
| 这次怎么实现 | `specs/changes/.../design.md` |
| 这次实际验证过程和结果 | `specs/changes/.../verification.md` |
| 只为决定这次怎么改的分析 | `specs/changes/.../analysis.md` |
| 可执行测试 | 代码树的 `tests/` |

`spec.md` 用编号写出验收场景。场景正文只维护在这一份文件里。

`architecture.md` 写当前仍然要遵守的结构。接口、数据模型和界面先写在这里。某一块长到需要单独评审时，再拆出同目录下的 `interface.md`、`data-model.md` 或 `ui.md`，并从 `architecture.md` 链接过去。对外交换的 schema 放进 `contracts/`。

`design.md` 只解释这一次准备怎么改，包含这次的架构取舍、数据模型和接口做法。收尾时，把要长期遵守的结构写回 `architecture.md`。

## 模块规则

### 先复用现有模块

开发前先判断这次工作是否属于已有模块：

- 同一问题域继续迭代；
- 同一能力域继续扩展；
- 已有模块下的页面、接口、事件流或兼容性增强。

这类情况复用已有模块，不新建模块。

### 什么时候新建模块

只有同时满足以下条件时才新建模块：

- 进入新的长期问题域或能力域；
- 现有模块无法自然承载，硬塞进去会造成职责混乱；
- 后续还会围绕这个主题持续演进，而不是一次性任务。

### 什么时候不要新建模块

- 一次性任务名、迭代名、工单名；
- 单个页面微调、单次重构、单个 Bug 修复；
- 只是当前范围不同，但问题域本质相同。

### 新模块最小落地

新建模块时只创建 `specs/<module>/spec.md`。

有长期结构要遵守时再补 `architecture.md`。进入实现时再建立本次 change，不在模块目录里预建变更或测试目录。

## 变更记录

每次实质性变更建立一个目录。改动可以跨模块，受影响的模块写在 `change.md` 里，每个模块一份 delta。

同一份 `spec.md` 同时只被一个进行中的 change 修改。另一处改动若碰到同一份规格，等当前 change 合并后再写 delta。

开发开始时建立目录，并先写 `change.md` 的意图和 `tasks.md`。

立项前或建模块前的调研也开一个 change：`change.md` 写明这是调研和要回答的问题，产出放该 change 的 `analysis.md`，可以没有 delta。结论是「做」时，收尾把长期有价值的证据沉淀到对应模块的 `analysis/`，取舍写进 `decisions/`；结论是「不做」时，把结论写进 `change.md` 后照常归档，归档目录就是「为什么没走这条路」的证据。

```text
specs/changes/<YYYY-MM-DD>-<slug>/
  change.md
  tasks.md
  delta/
    protocol-agent.md
```

`delta/<module>.md` 只写相对该模块 `spec.md` 的变化，使用这三个标题：

```text
## 新增
## 修改
## 删除
```

`修改` 下面写出替换后的完整场景或条款，便于合并时整段替换。只改文档、不动代码，也同样建一个 change。

复杂改动再增加 `design.md`。要长期被遵守的结构写回模块的 `architecture.md`，要长期被遵守的取舍写进该模块的 `decisions/`。

`decisions/` 下一条决策一个文件，命名为 `<YYYY-MM-DD>-<slug>.md`。文件开头标明「有效」或「已替代」。被替代时写上替代它的决策链接，不删除原文。

收尾时按这个顺序做：

1. 把每份 delta 并入对应的 `spec.md`：新增的追加，修改的替换原条款，删除的从 `spec.md` 移除。
2. 结构有变化时更新 `architecture.md`。有对外契约变化时更新 `contracts/`。
3. 在 `tasks.md` 里标出已完成项。还没做的写进下一次 change，不留在已归档目录里当待办。
4. 写 `verification.md`，记录已经执行的命令或用例和结果。
5. 把整个 change 目录移入 `specs/changes/archive/`。

归档之后，当前行为以 `spec.md` 为准。归档目录保留这次的来由、delta 和验证记录。

## 测试与脚本

验收场景写在 `spec.md` 里，并带编号。可执行测试放在代码树，例如：

```text
tests/
  contract/
  integration/
  unit/
```

只建实际有用例的那一层。用例名或说明写上对应的场景编号。规格是否满足，以 `spec.md` 的验收场景和这些测试为准。

开发、运维、排障辅助脚本放在仓库级 `scripts/`。

- `scripts/` 是工具目录，不是正式验证层。
- 可复用的自动化验证写成测试。

## 调研工作区

调研用的探针脚本、日志、截图和提取产物放在仓库级 `_analysis/`，每次调研一个子目录，目录名用对应 change 的 slug。它们不进 `specs/`。

- 进 `specs/` 的只有结论文档：放对应 change 的 `analysis.md`，过程产物留在工作区。
- 探针脚本是一次性手工工具，不沉淀成正式脚本；确实要反复用的，提炼后放进 `scripts/`。
- 提取产物（解包、克隆、缓存导出）视为可再生：在 `analysis.md` 里记下再生方法，收尾时删除。
- 调研收尾、结论沉淀后，删除该调研的工作区子目录；整个 `_analysis/` 空了就移除。

## 开发流程

### 开发前

1. 先读本规范，再定位目标模块。
2. 判断是复用现有模块还是新建模块。
3. 建立 `specs/changes/<YYYY-MM-DD>-<slug>/`，写好 `change.md` 和 `tasks.md`。
4. 在 `delta/` 里写这次要改的验收场景。
5. 复杂改动先写 `design.md`。形成长期取舍时再写模块的 `decisions/`。

### 开发中

1. 按 delta 里的场景编号补充或修改代码树中的测试。
2. 当前行为以合并前的 `spec.md` 加这次 delta 为准，不把 `change.md` 或 `design.md` 当成第二份规格。
3. 实现过程中规格有变化时，改 delta，不直接改 `spec.md`。

### 开发后

1. 补全 `change.md`。
2. 把 delta 合并进对应模块的 `spec.md`，并更新 `architecture.md` 或 `contracts/`。
3. 写 `verification.md`，只记录已经执行的验证和结果。
4. 把 change 目录移入 `archive/`。

## Agent 执行要求

- 先读本规范，再定位模块。
- 先判断是否需要新建模块，再创建文档或写代码。
- 先写 change 的 delta 和任务，再做实现。
- 区分模块规格、`changes/`、代码树测试和 `scripts/` 的职责。
- 不机械新增同类文档，不为对齐结构创建空目录。
- 同一信息不写两处；要引用时使用链接。
- 所有新增文档的标题和正文使用中文。
- `.gitignore` 只影响 Git 是否跟踪该路径，不阻止在磁盘上创建或覆盖文件。
- 规格文件写在本规范规定的 `specs/` 路径。确认写入时读取目标路径，不以 `git status` 是否列出该文件作为写入是否成功的依据。目录被忽略时，文件仍留在原路径，不移到模块代码目录或其他位置。

## 一句话版本

模块目录只留当前行为规格。一次改动放在 `specs/changes/`，用 delta 修改规格，合并后再归档。可执行测试跟代码走，脚本只做工具。
