# ppt-master 模板：联影智能体调优系列课程

模板 ID：`united-imaging-agent-course`
来源：`第一讲：智能体调优技术总览-模板.pptx`
适用：智能体调优系列课程（每讲一份）和同风格的内部技术分享，16:9。

## 一、视觉规则

| 项 | 规则 |
|---|---|
| 字体 | 全部用微软雅黑；只有收尾页的英文标语用 Arial |
| 主色 | 深青 #00485E：封面底色、内容页标题、标题下横线、深色强调块 |
| 课程绿 | #07565A：目录页、章节页的标题、编号、标签块，以及页脚课程名 |
| 辅助色 | 关键信息灰 #536E76；正文 #223B44；连线 #407482；浅绿 #DCEAE5（章节大号编号、进度条） |
| 卡片 | 流程框 #F4F7F8 底 + #B8CCD4 描边，直角；结果框 #DFEBEF；关键节点用 #00485E 实底白字 |
| 内容页页眉 | 标题 32px 粗体，左对齐；下方一条贯通的深青横线；关键信息行放在标题同一行（灰色小字），或放在横线下方 |
| 页脚 | 内容页只在右下角放联影 logo，无页码；目录页和章节页是“课程名 + 细线 + logo” |
| 章节导航 | 目录页、章节页底部有 01–05 编号和进度条，章节页高亮当前章节 |
| 封面 / 收尾 | 封面：深青满版，白色长横线，白色 logo。收尾：厂房照片色带，左边 logo，右边“用心改变 / PASSION FOR CHANGE” |

## 二、页面原型（9 页）

| 文件 | 用途 |
|---|---|
| 01_cover | 封面：标题，作者/团队 |
| 02_toc | 目录：5 章左右，每章带页码范围 |
| 03_chapter | 章节过渡页：第X章、章节标题、副标题、大号编号 |
| 04a_content_inline | 内容页：标题和关键信息在同一行，下面整块内容 |
| 04b_content_message | 内容页：关键信息在横线下方单独一行，适合大幅流程图或机制图 |
| 04c_content_two_col | 左边要点，右边图示 |
| 04d_content_table | 原生表格 |
| 04e_content_figure | 外部引用图，带来源行 |
| 05_ending | 品牌收尾页（固定内容） |

效果预览：`exports/united-imaging-agent-course_template_preview.pptx`

## 三、安装（每人一次）

1. 解压 `united-imaging-agent-course.zip`，把 `united-imaging-agent-course` 文件夹拷贝到：
   `C:\Users\<你的用户名>\.claude\skills\ppt-master\templates\decks\`
   拷贝后的目录结构是 `decks\united-imaging-agent-course\templates\design_spec.md`。
2. 注册到模板索引，ppt-master 只从索引里找模板：
   ```
   cd C:\Users\<你的用户名>\.claude\skills\ppt-master
   python scripts\register_template.py united-imaging-agent-course --kind deck
   ```
   完成后，`templates\decks\decks_index.json` 里会出现 `united-imaging-agent-course`。
3. 也可以不注册，直接告诉 Claude 模板的完整路径（见下面示例 2）。

## 四、提示词怎么写

关键是明确写出“使用模板”和模板 ID（或完整路径）。如果只写“联影风格”，ppt-master 会把它当成风格描述，不会套用这个模板。

示例 1（已注册）：
```
/ppt-master 用 ppt-master 模板 united-imaging-agent-course（联影智能体调优系列课程）
把 <讲稿.md> 做成 PPT。课程名：智能体调优技术总览；作者：张三 HSI-AIC 智能体技术团队。
章节：01 背景与课程定位 / 02 ... ；每章先放章节过渡页，内容页以图示为主，细节放演讲者备注。
```

示例 2（未注册，直接给路径）：
```
/ppt-master 使用模板 C:\Users\<你的用户名>\.claude\skills\ppt-master\templates\decks\united-imaging-agent-course
生成《第二讲：XXX》的课件，素材见 <文件路径>。
```

提示词里建议写上：
- 课程名，会填进目录页、章节页左下角的页脚。
- 章节列表，会生成目录页，并按章节数调整导航。
- 哪些页需要表格或引用图，分别对应 04d 和 04e。

Stage 1 确认时，模板一栏应显示 `united-imaging-agent-course`。如果显示的是“自由设计”，请改选这个模板。
