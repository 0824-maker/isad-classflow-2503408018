# A5 · Week 15 详细设计与实施对话记录

- **工具 / 模型**：WorkBuddy（Tencent Hunyuan Hy）
- **交互时间**：2026-12-18 18:50–19:10 CST
- **记录性质**：本次对话的真实记录整理（提问原文逐字引用，回复要点分条摘录）。本阶段对话发生于 WorkBuddy 网页端，如客户端支持原生「导出对话」，请以原生导出文件替换或补充本文件。

## 提问原文（逐条）

1. > 今天要完成第十五周的任务了，他最后着重强调了要在最后现场给他进行成果展示，你先告诉我最后向他展示的成果大概是什么，是一个在线网址还是智能体或者其他可视化的形式
2. > 网页端、PPT 加载项/插件、桌面工具、小程序或其他形态均可，这是原文里提到的形式，你推荐我用何种形式展示
3. > 好的，现在开始做第十五周的任务吧，这周是不是已经开始搭建这个网址了
4. > 仔细阅读要求，确保交付的文档以及最后展示的成果符合他所提出的要求，不能遗漏，同时这一周的任务最后呈现出的结果我好像没有看到，只看到了一个文档，我可以通过什么方式去检验查看，他的要求不是对数字教材进行改编优化吗？最后应该也是让他看到优化之后的教材或者网址吧，你好像到现在为止只给出了文档，如何进行最后展示网址的配置，请告诉我该如何操作
5. > 现在我要怎么一步步操作

## 回复与执行要点

1. 明确展示形态：推荐**网页端 + 数字教材嵌入**，理由——无需安装、判卷人打开网址即可现场验证，符合「对数字教材改编优化」的要求；弃用 PPT 加载项（无工程基础、超出节奏）。
2. 产出 D4 详细设计 `04-详细设计.md`：ER 图、两张表 DDL（`cf_classroom` / `cf_teacher_audit`）、列级权限、两张时序图、线框 / 状态图、STRIDE 威胁模型、公平机制。
3. 产出 D5 实施成果：
   - `classflow.js`：`enterLive()` 异步校验、`showStats()` 改为 `Promise.all([fetchAnswers, fetchQuestions])`、按 `display_name` 去重、计算正确率、新增 `buildStatsCsv()` / `csvCell()` / `downloadText()`。
   - `classflow-cloud.js`：移除硬编码明文与 publishableKey，改用 `teacherHash` + 异步 SHA-256 校验、`checkOneTimeCode()`、`poll(task, ms, onFail)` 含 `inFlight/degraded/visibilitychange`、`fetchQuestions()` 增选 `answer_index`。
   - `archive/archive.mjs`：脱敏 `maskId(sid)`、`buildArchive(raw)`，输出 roster/danmaku/questions/answers JSON 与 stats.csv。
   - `tests/verify.mjs`：6 项自动化测试。
4. 针对「只看到文档、看不到优化后的教材/网址」的反馈，补建可运行演示：
   - `demo/mock-cloud.js`：实现 `window.ClassFlowCloud` 同接口，localStorage 模拟云端，无网络请求（规避「写生产数据」红线）。
   - `demo/html教材/index.html` + ch01–ch09：教材风格演示页，右下角 ClassFlow 悬浮条。
   - 单文件 `demo.html`：内联 CSS/JS，自包含，上传仓库根目录即可开 GitHub Pages。
5. 给出 GitHub Pages 配置步骤与现场演示脚本（教师一次性码 `ABC123`）。

## 人机分工

| 内容 | 分工 |
| --- | --- |
| 展示形态决策（网页端 vs 加载项） | AI 建议，人工决策采纳网页端 |
| D4 详细设计文档与图表 | AI 起草，人工核对与源码一致性 |
| D5 源码改造建议 | AI 给出改造方案，人工逐行核对、实机运行验证 |
| 线上 Supabase 改本地 mock 云端 | AI 建议，人工采纳（规避写生产数据红线） |
| 仓库上传与 Pages 配置 | 人工独立完成 |

## 采纳 / 修改 / 弃用

- 采纳：网页端 + 数字教材嵌入形态；三项改进（A2 可靠性 / A3 教师身份 / A4 统计增强）+ A5 自拟（数据入仓）。
- 修改：线上 Supabase 云端改为本地 mock-cloud（因红线要求不得向生产数据源写入）；练习入口由外部跳转改为内嵌弹窗（修复点击 404）。
- 弃用：PPT 加载项形态——无加载项工程基础、超出每周 90 分钟节奏。

## 核验记录

- `node --check classflow.js` / `classflow-cloud.js` → PASS。
- `node tests/verify.mjs` → 6 通过 / 0 失败。
- 无头浏览器 DOM 检查 → `cfDock` / `cfToggle` / `data-chapter` 命中，练习入口页内展示不跳转。
- GitHub Pages 网址 → HTTP 200。
