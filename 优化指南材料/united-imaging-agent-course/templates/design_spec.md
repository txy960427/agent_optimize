---
deck_id: united-imaging-agent-course
kind: deck
category: brand
summary: 联影智能体调优系列课程（每讲一份课件）的内部培训与技术分享，用图示讲清机制与方法；深青封面、目录/章节导航、白底内容页的联影课程视觉。
keywords: [联影, 智能体调优, 系列课程, 技术培训, 内部分享]
primary_color: "#00485E"
canvas_format: ppt169
canvas_width: 1280
canvas_height: 720
canvas_viewbox: "0 0 1280 720"
source_canvas_width: 1280
source_canvas_height: 720
source_viewbox: "0 0 1280 720"
replication_mode: standard
native_structure_mode: structured
page_count: 9
placeholders:
  01_cover: ["{{TITLE}}", "{{AUTHOR}}"]
  02_toc: ["{{TOC_ITEM_1_TITLE}}", "{{TOC_ITEM_1_DESC}}", "{{COURSE_NAME}}"]
  03_chapter: ["{{CHAPTER_LABEL}}", "{{CHAPTER_TITLE}}", "{{CHAPTER_DESC}}", "{{COURSE_NAME}}"]
  04a_content_inline: ["{{PAGE_TITLE}}", "{{KEY_MESSAGE}}", "{{CONTENT_AREA}}"]
  04b_content_message: ["{{PAGE_TITLE}}", "{{KEY_MESSAGE}}", "{{CONTENT_AREA}}"]
  04c_content_two_col: ["{{PAGE_TITLE}}", "{{KEY_MESSAGE}}", "{{CONTENT_POINTS}}", "{{CONTENT_AREA}}"]
  04d_content_table: ["{{PAGE_TITLE}}", "{{KEY_MESSAGE}}"]
  04e_content_figure: ["{{PAGE_TITLE}}", "{{KEY_MESSAGE}}", "{{SOURCE}}"]
  05_ending: []
---

# 联影智能体调优系列课程 — Design Specification

## I. Template Overview

| Application context | Definition |
| --- | --- |
| Recurring presentation family | 联影“智能体调优”系列课程，每一讲一份课件（如《第一讲：智能体调优技术总览》），也适用于同风格的内部技术分享 |
| Intended audiences and outcomes | 有 agent 开发基础的内部开发者；理解机制与方法，能在自己的任务里定位问题、选对调优对象 |
| Delivery and reading assumptions | 现场讲解为主，会后传阅；细节放演讲者备注，页面只留结论、图示和关键数字 |
| Representative narrative/page roles | 封面 → 目录（5 章左右）→ 每章一个过渡页 → 以机制图解为主的内容页 → 联影品牌收尾页 |

- 来源：`第一讲：智能体调优技术总览-模板.pptx`（11 页）。源稿的 2 个 Master、27 个 Layout 多为未使用的 Office 默认版式，本模板重建为 1 个 Master、9 个 Layout。
- 两种深青并存：内容页与封面用 #00485E；目录页、章节页用偏绿的 #07565A。两者不要混用到同一类元素上。

## II. Color Scheme

| Role | Color | Application |
| --- | --- | --- |
| Primary teal | #00485E | 封面底色、内容页标题、标题横线、深色标签块/模型核心块、主连线 |
| Course green | #07565A | 目录/章节页的标题、编号、标签底块、页脚课程名与页脚细线 |
| Chapter subtitle | #497F7D | 章节页副标题 |
| Pale green | #DCEAE5 | 章节页大号编号、目录页进度条 |
| Nav inactive | #ADCBC3 / #D7E8E3 | 章节页非当前章节的编号 / 进度条 |
| Separator | #BEDBD3 | 目录行分隔线 |
| Subtitle grey | #536E76 | 内容页标题旁/下方的关键信息行 |
| Body ink | #223B44 | 图中正文、说明 |
| Connector | #407482 | 流程小箭头、次要连线、注释行 |
| Card fill / line | #F4F7F8 / #B8CCD4 | 流程框、卡片底色与描边 |
| Card emphasis | #DFEBEF | 流程链最后一个（结果）框、高亮卡片 |
| White | #FFFFFF | 内容页背景、深色块上的文字 |

## III. Typography

| Role | Font stack | Application |
| --- | --- | --- |
| 全部中文与数字 | `"Microsoft YaHei", "微软雅黑", sans-serif` | 源稿 99% 文字为微软雅黑 |
| 收尾英文标语 | `Arial, "Microsoft YaHei", sans-serif` | “PASSION FOR CHANGE” |

字号（px，1280×720）：封面标题 42.7 粗；封面作者行 32 粗；目录“目录”60 粗、CONTENTS 45.3 粗、条目编号 40 粗、条目标题 36.7 粗、页码范围 16；章节标签 39.3 粗、章节标题 90 粗、章节副标题 43.3、大号编号 266.7 粗；内容页标题 32 粗、关键信息 19.3；图中框内标签 18–19 粗、卡片标题 21.6 粗、说明 15–17.6；页脚课程名 21.3 粗。图中文字不小于 15px。

## IV. Signature Design Elements

- 内容页页眉：标题左对齐 x=70、基线 y≈70；其下 #00485E 横线 (54.9, 89, 1159.9×4.8)。关键信息行两种放法：紧跟在标题后同一行的灰色小字（04a/04c/04d/04e），或横线下方单独一行（04b）。
- 内容页页脚：只有右下角深色联影 logo（Master 固定层，1077.6,665.2,150.8×29.3），无页码。
- 目录页、章节页页脚：左侧课程名（占位符 `{{COURSE_NAME}}`）+ 中间 #07565A 细线 (264→1069, y=675.2) + 右侧 logo。
- 章节导航：01–05 编号，下方 4.5px 进度条。目录页全部同色；章节页当前章节 #07565A + 深色进度条，其他为 #ADCBC3 + #D7E8E3。导航是页面内容，按实际章节数增删并移动高亮。
- 图示语言（源 P8/P10）：#F4F7F8 底 + #B8CCD4 描边的直角流程框，框间 #407482 小箭头；结果框 #DFEBEF；关键节点用 #00485E 实底白字块；粗主箭头 #00485E；分组卡片 #F0F5F6 底 + #AEC4CD 描边，标题旁 Lucide 线性图标（描边 #00485E）；条目间用 #B8CDD6 细分隔线。
- 封面：#00485E 满版，标题与作者行左对齐于 x=400，中间白色 6.4px 横线从 x=396.8 延伸到右边缘；右下白色 logo。不显示 Master 的深色 logo。
- 收尾：中部全宽厂房照片带 #00485E 88% 蒙版，中间 48.5px 白色断口把色带分成左右两段；左段大号白色 logo，右段“用心改变 / PASSION FOR CHANGE”。

## V. Page Roster

| File | Master | Layout key | PowerPoint picker name | Visual character | Reusable slots |
| --- | --- | --- | --- | --- | --- |
| `01_cover.svg` | United Imaging Course | cover | Cover | 深青满版，白色长横线，白色 logo | 标题 title (400,262,876×82, 42.7px)、作者/团队 body idx1 (400,380,876×117, 32px) |
| `02_toc.svg` | United Imaging Course | toc | Contents | 左“目录”深绿块 + CONTENTS，右 5 行编号目录与页码范围，底部导航与页脚 | “目录” title (59,236.6,185×91 居中)、课程名 footer idx10 (41,657,223×34)；目录行为页面内容，行距 100.67px，最多约 6 行 |
| `03_chapter.svg` | United Imaging Course | chapter | Section Header | “第X章”标签块、超大标题、右上浅色大号编号、导航与页脚 | 大号编号 body idx1 (818.7,24,373.3×346.7 居中)、章节标签 body idx2 (51,173,182×62 居中)、章节标题 title (56,276,1000×113, 90px，约 11 字)、章节副标题 subtitle idx3 (61,387,1080×67)、课程名 footer idx10 |
| `04a_content_inline.svg` | United Imaging Course | content_inline | Title and Content | 标题与灰色关键信息同行，下面整块内容区 | 标题（含关键信息 tspan）title (70,28,1140×58)、内容 object idx1 (64,120,1150×520) |
| `04b_content_message.svg` | United Imaging Course | content_message | Title, Message and Content | 标题在上，关键信息在横线下单独一行，适合流程/机制大图 | 标题 title (70,28,1140×58)、关键信息 subtitle idx1 (64,108,1150×38)、图示 object idx2 (64,160,1150×480) |
| `04c_content_two_col.svg` | United Imaging Course | content_two_col | Title and Two Content | 同行页眉，左要点右图示，中间浅色竖线 | 标题 title、要点 body idx1 (64,120,552×520, 20px 左上起排)、图示 object idx2 (664,120,550×520) |
| `04d_content_table.svg` | United Imaging Course | content_table | Title and Table | 同行页眉 + 原生表格，深青表头、浅灰网格 | 标题 title、表格 table idx1 (70.4,124,1139.2×504，原生 a:tbl，17.6px) |
| `04e_content_figure.svg` | United Imaging Course | content_figure | Title and Figure | 同行页眉 + 居中大图 + 左下来源行 | 标题 title、图片 picture idx1 (224,124,832×480)、来源 footer idx2 (64,616,960×26, 16px) |
| `05_ending.svg` | United Imaging Course | closing | Closing | 双段照片色带，左 logo 右标语，固定品牌收尾 | 中文标语 title (690,250,570×90)、英文标语 subtitle idx1 (690,340,570×60)，默认保留原文 |

通用 body / object slot 从左上角起排；“目录”、章节编号、章节标签属于短焦点内容，居中。

## VI. Assets

| File | Intended usage |
| --- | --- |
| ui_logo_dark.png | 内容页/目录/章节页右下角 logo（Master 固定层） |
| ui_logo_white.png | 封面右下角白色 logo |
| ui_logo_white_large.png | 收尾页左段大号白色 logo |
| ending_factory_photo.jpg | 收尾页色带底图（已按色带比例裁切） |
| figure_placeholder.png | 04e 图片 slot 的预览占位，生成时替换 |

源稿 P8/P10 中的示例图标属于示例内容，未收录；生成时使用 ppt-master 自带的 Lucide 图标。

## VII. Placeholder Overrides

- `{{COURSE_NAME}}`：目录页、章节页左下课程名（每一讲填本讲名称，如“智能体调优技术总览”）。
- `{{CHAPTER_LABEL}}`：章节页“第一章”类标签。
- `{{KEY_MESSAGE}}` 在 04a/04c/04d/04e 中是标题文本框里的第二段灰色 run，不是独立占位符。
- 目录条目用 `{{TOC_ITEM_N_TITLE}}`（章节名）与 `{{TOC_ITEM_N_DESC}}`（页码范围，如 P1—P8）。
