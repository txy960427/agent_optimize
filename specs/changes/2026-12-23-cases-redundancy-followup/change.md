# 会话案例页两处重复实现清理（待拍板）

状态：待用户拍板，未批准实施。承接 `specs/changes/archive/2026-12-16-split-large-pages/` 收尾时移交的未做项（2026-12-23）。

## 来由

阶段 3 页面拆解收尾时列为「待用户拍板（未批准不做）」：会话案例页有两处重复造轮子，删除属于行为变化，需用户确认后单独提交。

## 待拍板内容

1. 右键菜单「在新窗口打开」（约 80 行）：列表行本就是真链接，Ctrl+点击/中键原生已覆盖；范围含 `rowMenu` / `rowMenuRef` 状态、效应、行 `onContextMenu`、菜单 JSX 及仅服务于它的 `rowHref`。
2. 双击输入框填示例 Session ID 的隐藏菜单（约 40 行）：范围含 `sessionIdMenuOpen` / `sessionIdFieldRef` 状态与效应、输入 `onDoubleClick` / `title`、菜单 JSX 及 `session-cases-format.tsx` 里的 `DEMO_SESSION_IDS` 表。
3. 随删清理：`SessionCases.tsx` 的 `useRef` 导入。

## 前期分析

删除清单与行号守卫原在本地生成器脚本 `tmp/drop-cases-redundancy.mjs`（2026-12-23 随 `tmp/` 清理移除）。批准后按当时源码重新定位。

## 验收

批准后另开实施：行为变化单独提交，其余拆分步骤不动。
