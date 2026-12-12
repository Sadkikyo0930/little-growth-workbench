import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * 「按真实每日课程核对四科覆盖 + 语文不足 10 题补足」回归闸门（AGO-WB-REAL-002 P0-2）
 *
 * 只断言**不变量**（覆盖一一对应、语文课上恒 10 题），不断言缺陷存在：
 *   · 排课表 v6/november-subject-schedule.js 的每个「排课日 × 科目」都有对应日卷；
 *   · 语文 17 个排课日，课件原题 + chinese-daily-questions.js 补足后恒为 10 题、题干不重复、3 选项且答案合法。
 * 内容同源类问题（语文日卷题干是否等于当天课件题）由审计脚本
 * `db/isolated/run-subject-coverage-audit.mjs` 单列，不在这里断言「它坏了」。
 * 用 `--invariants-only`：只有不变量失败才会让退出码非零。
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AUDIT = path.join(ROOT, 'db/isolated/run-subject-coverage-audit.mjs');

function runAudit() {
  const r = spawnSync(process.execPath, [AUDIT, '--json', '--invariants-only'], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 8 << 20,
  });
  let report = null;
  try { report = JSON.parse(r.stdout); } catch (e) { /* 交给下面的断言报错 */ }
  return { status: r.status, report, stderr: r.stderr };
}

const { status, report } = runAudit();

test('SC-1 审计可运行且输出结构化报告（--json）', () => {
  assert.ok(report, 'stdout 必须是纯 JSON：' + String(report));
  assert.ok(Array.isArray(report.checks) && report.checks.length >= 20, 'checks 数量: ' + report.checks?.length);
});

test('SC-2 不变量全过（覆盖一一对应 + 语文恒 10 题）', () => {
  assert.equal(status, 0, 'invariants-only 退出码应为 0，实际 ' + status + '；fails=' + JSON.stringify(report?.fails));
});

test('SC-3 四科覆盖：语文 17 / 数学 17 / 科学 9 天排课，日卷逐日一一对应，英语不建日卷', () => {
  const byId = new Map(report.checks.map((c) => [c.id, c]));
  for (const id of ['COV-cn', 'COV-ma', 'COV-sc', 'COV-en', 'COV-total']) {
    assert.ok(byId.has(id), '缺少检查项 ' + id);
    assert.equal(byId.get(id).ok, true, id + ' 未通过: ' + JSON.stringify(byId.get(id).extra));
  }
  assert.deepEqual(report.schedule_counts, { 英语: 17, 科学: 9, 语文: 17, 数学: 17 });
});

test('SC-4 语文 17 个排课日全部补足到 10 题（题干不重复、3 选项、答案合法）', () => {
  const cn = report.checks.filter((c) => /^CN-\d+$/.test(c.id));
  assert.equal(cn.length, 17, '语文排课日数应为 17，实际 ' + cn.length);
  const bad = cn.filter((c) => !c.ok);
  assert.equal(bad.length, 0, '未补足到 10 题的日: ' + JSON.stringify(bad.map((c) => [c.id, c.extra])));
  for (const c of cn) {
    assert.equal(c.extra.total, 10, c.id + ' 补足后题量应为 10');
    assert.equal(c.extra.uniq, 10, c.id + ' 题干应不重复');
  }
});
