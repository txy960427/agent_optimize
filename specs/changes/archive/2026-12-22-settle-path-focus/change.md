# 排查记录弹窗判定路径聚焦

## 为什么改

排查记录弹窗的「判定路径」把说明图例写成一整段文字，并让每个判否步都整段展开理由、其余判是步逐行平铺，关键信息（源头步、落到待优化对象的那一步）淹没在长段落里。另外部分样式写在 `.practice-shell` 作用域下，弹窗经 portal 挂到 body 后不生效，理由段落按默认正文 15px 呈现，标题与理由缺乏层级。

## 影响哪里

- `apps/web/src/pages/work/SettleRecordModal.tsx`：判定路径渲染。
- `apps/web/src/styles/practice.css`：排查记录弹窗样式。
- `specs/practice/spec.md`：第 6 条结果页与排查记录的展示约定。
