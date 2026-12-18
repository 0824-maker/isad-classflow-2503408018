/**
 * 自动化测试脚本（加分项）：验证入仓逻辑的脱敏、去重、正确率、空状态
 * 运行：node 05-实施成果/tests/verify.mjs
 */
import assert from "node:assert/strict";
import { buildArchive, maskId } from "../archive/archive.mjs";

let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); console.log("  ✓", name); pass++; }
  catch (e) { console.log("  ✗", name, "-", e.message); fail++; }
}

console.log("=== ClassFlow 入仓逻辑自动化测试 ===");
test("TC-04 学号脱敏：保存前4后2", () => {
  assert.equal(maskId("2503408018"), "2503****18");
  assert.equal(maskId("123456789012"), "1234****12");
});
test("TC-04 短学号安全降级", () => {
  assert.equal(maskId("123"), "12****");
});
const raw = {
  created_at: "2026-12-11T19:30:00+08:00",
  roster: [{ 学号: "2503408018", 姓名: "张三", 专业: "" }],
  danmaku: [],
  questions: [{ id: 1, stem: "Q", options: "[]", answer_index: 0 }],
  answers: [
    { id: 1, question_id: 1, display_name: "A", choice: 0 },
    { id: 2, question_id: 1, display_name: "B", choice: 1 },
    { id: 3, question_id: 1, display_name: "A", choice: 0 }
  ]
};
test("TC-09 重复作答被标记", () => {
  const arc = buildArchive(raw);
  assert.equal(arc.answers.filter(a => a.duplicate_flag).length, 1);
  assert.equal(arc.answers[2].duplicate_flag, true);
});
test("TC-07 正确率按有效作答计算（2份有效，1对1错=50%）", () => {
  const arc = buildArchive(raw);
  assert.equal(arc.stats[0].正确率, "50%");
  assert.equal(arc.stats[0].作答数, 2);
});
test("TC-10 空作答不报错，正确率为0%", () => {
  const arc = buildArchive({ ...raw, answers: [] });
  assert.equal(arc.stats[0].正确率, "0%");
  assert.equal(arc.stats[0].作答数, 0);
});
test("FR-05 专业缺省填未填写", () => {
  const arc = buildArchive(raw);
  assert.equal(arc.roster[0].专业, "未填写");
});
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
