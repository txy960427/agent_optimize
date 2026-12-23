# 验证记录（归档补录）

- 归档日期：2026-12-23（变更完成于 2026-12-17，本次补写验证记录并归档）。
- 变更当时验收（见 `change.md`）：apps/web 内与仓库根 `npm run test:unit` 均 527 绿（526 基线 + 新增 1 条清单断言）；`npx tsc --noEmit` 0 错；`scripts/` 仅剩 `dev-split.mjs`、`pages/layout-audit.mjs`，package.json 引用无断链。

## 本次归档前复核（2026-12-23）

| 检查 | 结果 |
| --- | --- |
| `npm run test:unit`（仓库根，纯委托 apps/web） | **561 通过，0 失败**（较 12-17 的 527 增加 34 项，来自后续变更） |
| `npx tsc --noEmit`（apps/web） | 退出码 0，0 错 |
| `scripts/` 内容 | 仅 `dev-split.mjs`、`pages/layout-audit.mjs` |
| 结构断言（`tests/structure/spec-structure.test.mjs`，在 test:unit 内） | 根 `test:unit` 纯委托 apps/web、8 个测试文件并入清单等断言全部通过 |

## 归档说明

- 本变更的 9 个一次性度量审计工具随变更目录一并归档到 `tools/`（原 `specs/changes/2026-12-17-repo-hygiene/tools/`）。
- 无 delta、无模块规格变更；不改项见 `change.md`。
