# CHANGELOG · ClassFlow 增量优化

> 记录 Week 15 实施阶段的全部改动，四要素齐全：改动文件 / 改动原因 / 验证命令 / 验证结果。
> 契约基线：D3 §五冻结（编号 P/G/UC/US/FR/NFR/TC、数据字段、接口签名不变）。

## 变更摘要

| 日期 | 改进项 | 覆盖方向 | 对应需求 |
| --- | --- | --- | --- |
| 2026-12-11 | A3 教师身份改进 | 方向 2（安全公平） | FR-05、FR-06 |
| 2026-12-11 | A4 答题统计增强 | 方向 2（公平智能） | FR-07、FR-09、FR-10 |
| 2026-12-11 | A2 云端互动可靠性 | 方向 2（互动体验） | FR-08、NFR-06 |
| 2026-12-11 | A5 课堂数据入仓 | 方向 1（数据入仓） | FR-01～FR-04 |

---

## [2026-12-11] A3 教师身份改进

- **改动文件**：`05-实施成果/classflow-cloud.js`（CFG、checkTeacherCode、新增 sha256/checkOneTimeCode）、`05-实施成果/classflow.js`（enterLive、教师进入 UI）
- **改动原因**：原 `teacherCode` 明文口令（课程公开演示值）写在源码第 17 行，`checkTeacherCode()` 明文比对，任何访客查看源码即得教师身份（痛点 P2）。改为 SHA-256 哈希校验 + 一次性课堂码，源码与控制台不出现明文。
- **验证命令**：
  ```
  grep -n '课程公开演示口令(明文已脱敏)\|teacherCode' 05-实施成果/classflow-cloud.js
  node --check 05-实施成果/classflow-cloud.js
  ```
- **验证结果**：grep 命中数 0（无明文口令）；语法检查通过；教师进入改为异步哈希校验，一次性课堂码需 6–12 位字母数字。

## [2026-12-11] A4 答题统计增强

- **改动文件**：`05-实施成果/classflow-cloud.js`（fetchQuestions 补 answer_index）、`05-实施成果/classflow.js`（showStats、新增 buildStatsCsv/csvCell/downloadText）
- **改动原因**：原 `fetchQuestions()` 的 select 不含 `answer_index`，无法计算正确率（痛点 P5）；原统计无 CSV 导出、无空状态。补齐统计所需字段并增强。
- **验证命令**：
  ```
  node 05-实施成果/tests/verify.mjs
  ```
- **验证结果**：6 项测试全通过——正确率按有效作答计算（2 份有效 1 对 1 错 = 50%）、空作答显示空状态不报错、重复作答被标记不计入；CSV 含各选项人数/占比/正确率。

## [2026-12-11] A2 云端互动可靠性

- **改动文件**：`05-实施成果/classflow-cloud.js`（poll 函数）、`05-实施成果/classflow.js`（startLiveSync 两处 poll 调用）
- **改动原因**：原 `poll()` 用 `catch(function(){})` 静默吞错，无失败计数、无降级提示、无可见性补拉；`inFlight` 缺失可能导致定时器叠加。
- **验证命令**：`node --check 05-实施成果/classflow-cloud.js && node --check 05-实施成果/classflow.js`
- **验证结果**：poll 增加连续失败 3 次降级提示并停止空转、窗口重新可见补拉一次、inFlight 防叠加；`fetchDanmaku`/`fetchQuestions` 用 `gt(lastId)` 去重保持。

## [2026-12-11] A5 过程化课堂数据入仓

- **改动文件**：新增 `05-实施成果/archive/archive.mjs`、`05-实施成果/archive/mock-classroom.json`、`data/classroom-ISAD/20261211-1930/`（5 个归档文件）
- **改动原因**：原考勤状态仅存 localStorage（P1），课堂数据未纳入仓库管理（方向 1）。新增入仓脚本把名单/弹幕/题目/答卷/统计以 JSON/CSV 文本写入仓库。
- **验证命令**：
  ```
  node 05-实施成果/archive/archive.mjs
  grep -oE '[0-9]{8,12}' data/classroom-ISAD/20261211-1930/roster.json
  ```
- **验证结果**：生成 5 个归档文件；学号脱敏为 `2503****18`（grep 完整学号命中数 0）；重复答卷标记 `duplicate_flag=true`；专业缺省填「未填写」；正确率 50%。

---

## 数据入仓说明（对应评分点 C）

| 项目 | 说明 |
| --- | --- |
| 路径 | `data/classroom-<课堂号>/<YYYYMMDD-HHmm>/` |
| 格式 | 名单/弹幕/题目/答卷为 JSON，统计为 CSV |
| 字段 | 见 D4 §1.3 字段规范表（与 D3 §5.2 冻结契约一致） |
| 提交频率 | 课堂结束手动触发一次；可每 5 分钟增量快照；append-only 不覆盖历史 |
| 隐私处理 | 学号保留前 4 后 2 中间 `****`；`answer_index` 仅教师版归档保留 |

> 注：本脚本仅用本地 mock 数据演示，**不连接线上云端、不写生产数据**（考试红线 1.2 第 3 条）。真实课堂接入时替换 `mock-classroom.json` 数据源即可。


---

## [2026-12-18] Week 16 测试与部署交付

- **改动文件**：新增 `06-测试报告.md`、`07-部署交付.md`；更新 `README.md`、`08-AI交互过程证明.md`（A5/A6 续表）。
- **改动原因**：完成阶段六（系统测试 12 分）与阶段七（部署交付 8 分）交付物，补齐三周生命周期最后一周，形成 D1–D8 完整闭环。
- **验证命令**：
  ```
  node --check 05-实施成果/classflow.js
  node --check 05-实施成果/classflow-cloud.js
  node 05-实施成果/tests/verify.mjs
  ```
- **验证结果**：双文件语法检查 PASS；6 项自动化测试全通过；11 条用例执行全通过；2 个真实缺陷已记录；6 项回归检查通过；成果网址 HTTP 200。

## [2026-12-18] 演示页练习入口修复（缺陷修复）

- **改动文件**：`demo.html`（根目录）、`05-实施成果/demo.html`。
- **改动原因**：原练习入口链接指向未上传的 `html教材/chXX.html`，点击 404（D6 缺陷 1）。
- **验证命令**：无头浏览器 DOM 检查 `data-chapter` 命中 6。
- **验证结果**：练习入口改为内嵌弹窗，点击章节在页内展示，不再跳转外部页面。
