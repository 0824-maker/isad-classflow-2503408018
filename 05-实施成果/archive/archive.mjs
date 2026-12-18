/**
 * ClassFlow 过程化课堂数据入仓脚本
 * 用途：把课堂产生的名单/弹幕/题目/答卷/统计以 JSON/CSV 文本写入仓库 data/ 目录
 * 对应：D4 §1.3 入仓文件结构、D3 §5.2 数据契约、FR-01~FR-04、加分项"课堂数据完整入仓"
 * 运行：node 05-实施成果/archive/archive.mjs
 * 注意：本脚本只用本地 mock 数据演示，绝不连接线上云端（考试红线：禁止写线上生产数据）
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");   // 仓库根
const ROOM = "ISAD";
const STAMP = "20261211-1930";

// 学号脱敏：保留前4后2，中间 ****（FR-04）
export function maskId(sid) {
  const s = String(sid || "");
  return s.length >= 6 ? s.slice(0, 4) + "****" + s.slice(-2) : s.slice(0, 2) + "****";
}

// 从原始数据构造归档（含去重与正确率）
export function buildArchive(raw) {
  const roster = raw.roster.map((s, i) => ({
    序号: i + 1,
    学号: maskId(s.学号),
    姓名: s.姓名,
    专业: s.专业 || "未填写",
    状态: s.状态 || "正常",
    备注: s.备注 || "",
    更新时间: raw.created_at
  }));
  const seen = {};
  const answers = raw.answers.map((a) => {
    const dup = !!seen[a.display_name];
    seen[a.display_name] = true;
    return { ...a, duplicate_flag: dup };
  });
  const valid = answers.filter((a) => !a.duplicate_flag);
  const questions = raw.questions;
  const stats = questions.map((q) => {
    const counts = [0, 0, 0, 0];
    valid.filter((a) => String(a.question_id) === String(q.id)).forEach((a) => {
      if (a.choice >= 0 && a.choice < 4) counts[a.choice]++;
    });
    const total = valid.filter((a) => String(a.question_id) === String(q.id)).length;
    const correct = total ? counts[q.answer_index] : 0;
    return {
      qid: q.id, stem: q.stem, A: counts[0], B: counts[1], C: counts[2], D: counts[3],
      正确率: total ? Math.round(correct * 100 / total) + "%" : "0%", 作答数: total
    };
  });
  return { roster, danmaku: raw.danmaku, questions, answers, stats };
}

function toCsv(rows) {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  const esc = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
  return "\uFEFF" + [headers.join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))].join("\r\n");
}

// 主流程：读取 mock → 构造归档 → 写入仓库 data/ 目录
const raw = JSON.parse(
  (await import("node:fs")).readFileSync(join(__dirname, "mock-classroom.json"), "utf8")
);
const arc = buildArchive(raw);
const outDir = join(REPO_ROOT, "data", `classroom-${ROOM}`, STAMP);
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "roster.json"), JSON.stringify(arc.roster, null, 2) + "\n");
writeFileSync(join(outDir, "danmaku.json"), JSON.stringify(arc.danmaku, null, 2) + "\n");
writeFileSync(join(outDir, "questions.json"), JSON.stringify(arc.questions, null, 2) + "\n");
writeFileSync(join(outDir, "answers.json"), JSON.stringify(arc.answers, null, 2) + "\n");
writeFileSync(join(outDir, "stats.csv"), toCsv(arc.stats));
console.log("入仓完成:", outDir);
console.log("  名单", arc.roster.length, "条 / 弹幕", arc.danmaku.length, "条 / 题目", arc.questions.length, "道 / 答卷", arc.answers.length, "份（重复标记", arc.answers.filter((a) => a.duplicate_flag).length, "份）");
