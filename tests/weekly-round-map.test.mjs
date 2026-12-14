/**
 * tests/weekly-round-map.test.mjs
 *
 * Issue #15（little-growth-workbench）周测轮次修复的纯逻辑单测（零网络、零生产写入）。
 *
 * 测的是**已入仓的源码文本**：从 v6/weekly-exam.js 的
 * `/* @weekly-round-logic:begin *\/ … /* @weekly-round-logic:end *\/` 之间取出纯函数，
 * 用最小桩执行。这样不需要把 IIFE 改成模块，也不会与线上脚本的执行时机产生差异。
 *
 * 断言基线来自生产只读核查（2026-12-15 UTC 16:0x）：
 *   · public.r5_weekly_paper_for_exam(date) =
 *       CASE date WHEN '2026-11-22' THEN '2026-11-15'
 *                 WHEN '2026-11-29' THEN '2026-11-22'
 *                 WHEN '2026-12-06' THEN '2026-11-29'
 *                 ELSE to_char(date - 7,'YYYY-MM-DD') END
 *     实测：exam 2026-12-13 → '2026-12-06'；exam 2026-12-20 → '2026-12-13'
 *   · public.r5_weekly_answer_key_all() 的键只有 '2026-11-15' / '2026-11-22' / '2026-11-29'
 *
 * W1 卷周映射与服务端逐字同规则（含 12/13、12/20 与跨年）
 * W2 正式轮次序号（第 1 次 = 2026-11-22），首轮之前为 null
 * W3 已发布题库集合（12/06 与 12/13 都未发布 → fail-closed）
 * W4 题库分派：三个已发布卷各自唯一，未发布一律 'none'（绝不回落到旧题库）
 * W5 顶部文案用真实考试日期 + 第 N 次，不再出现“11月15日 · 第一周”
 * W6 12/06 不再显示 11月29日（卷周 ≠ 考试日）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(join(here, '..', 'v6', 'weekly-exam.js'), 'utf8');

const BEGIN = '/* @weekly-round-logic:begin */';
const END = '/* @weekly-round-logic:end */';
const b = SRC.indexOf(BEGIN);
const e = SRC.indexOf(END);
assert.ok(b > 0 && e > b, 'weekly-exam.js 必须保留 @weekly-round-logic 标记块');
const code = SRC.slice(b + BEGIN.length, e);

const prelude = `
const FIRST_SUNDAY='2026-11-15',SECOND_SUNDAY='2026-11-22',THIRD_SUNDAY='2026-11-29';
const OFFICIAL_FIRST_DATE='2026-11-22',OFFICIAL_SECOND_DATE='2026-11-29',OFFICIAL_THIRD_DATE='2026-12-06';
const PUBLISHED_WEEKLY_PAPERS=['2026-11-15','2026-11-22','2026-11-29'];
const OFFICIAL_ROUND_ANCHOR=OFFICIAL_FIRST_DATE;
const dayString=d=>d.toISOString().slice(0,10);
const shToday=()=>'2026-12-15';
`;

const R = new Function(`${prelude}${code}
return {paperWeekForExam,roundNoForExam,weeklyPaperPublished,bankOfPaper,monthDayText,examHeaderText};`)();

/* ---------------- W1 卷周映射 = 服务端规则 ---------------- */

test('W1a 三个历史特判与服务端一致（补测顺延）', () => {
  assert.equal(R.paperWeekForExam('2026-11-22'), '2026-11-15');
  assert.equal(R.paperWeekForExam('2026-11-29'), '2026-11-22');
  assert.equal(R.paperWeekForExam('2026-12-06'), '2026-11-29');
});

test('W1b 12/13 及之后的卷周 = 考试日 -7（与服务端 ELSE 分支同口径）', () => {
  assert.equal(R.paperWeekForExam('2026-12-13'), '2026-12-06');
  assert.equal(R.paperWeekForExam('2026-12-20'), '2026-12-13');
  assert.equal(R.paperWeekForExam('2026-12-27'), '2026-12-20');
});

test('W1c 跨年与跨月不偏移', () => {
  assert.equal(R.paperWeekForExam('2027-01-03'), '2026-12-27');
  assert.equal(R.paperWeekForExam('2027-01-10'), '2027-01-03');
});

test('W1d 非法/空输入不抛错，原样返回', () => {
  assert.equal(R.paperWeekForExam(''), '');
  assert.equal(R.paperWeekForExam('not-a-date'), 'not-a-date');
});

/* ---------------- W2 正式轮次序号 ---------------- */

test('W2a 第 1 次 = 2026-11-22，逐周 +1', () => {
  assert.equal(R.roundNoForExam('2026-11-22'), 1);
  assert.equal(R.roundNoForExam('2026-11-29'), 2);
  assert.equal(R.roundNoForExam('2026-12-06'), 3);
  assert.equal(R.roundNoForExam('2026-12-13'), 4);
  assert.equal(R.roundNoForExam('2026-12-20'), 5);
});

test('W2b 首轮之前没有正式序号（不得编造第 0 次）', () => {
  assert.equal(R.roundNoForExam('2026-11-15'), null);
  assert.equal(R.roundNoForExam('2026-12-16'), 4, '非周日按相邻周序仍可算，但入口另有 sunday 校验');
});

/* ---------------- W3 已发布题库集合 ---------------- */

test('W3a 生产只读实测：只有 3 个已发布卷', () => {
  assert.deepEqual(['2026-11-15', '2026-11-22', '2026-11-29'].filter(R.weeklyPaperPublished),
    ['2026-11-15', '2026-11-22', '2026-11-29']);
});

test('W3b 12/06 与 12/13 均未发布 → 必须 fail-closed', () => {
  assert.equal(R.weeklyPaperPublished('2026-12-06'), false);
  assert.equal(R.weeklyPaperPublished('2026-12-13'), false);
  assert.equal(R.weeklyPaperPublished(R.paperWeekForExam('2026-12-13')), false);
});

/* ---------------- W4 题库分派 ---------------- */

test('W4a 三个已发布卷各自唯一分派', () => {
  assert.equal(R.bankOfPaper('2026-11-15'), 'base');
  assert.equal(R.bankOfPaper('2026-11-22'), 'week2');
  assert.equal(R.bankOfPaper('2026-11-29'), 'week3');
});

test('W4b 未发布卷不得回落到旧题库（否则就是“旧题伪装新题”）', () => {
  assert.equal(R.bankOfPaper('2026-12-06'), 'none');
  assert.equal(R.bankOfPaper('2026-12-13'), 'none');
  assert.equal(R.bankOfPaper(''), 'none');
  assert.equal(R.bankOfPaper(null), 'none');
});

/* ---------------- W5/W6 顶部文案 ---------------- */

test('W5a 文案 = 真实考试日期 + 第 N 次正式周测', () => {
  assert.equal(R.examHeaderText('2026-11-22'), '11月22日 · 第 1 次正式周测');
  assert.equal(R.examHeaderText('2026-12-06'), '12月6日 · 第 3 次正式周测');
  assert.equal(R.examHeaderText('2026-12-13'), '12月13日 · 第 4 次正式周测');
});

test('W5b 任何周日的顶部文案都不得再出现“11月15日 · 第一周”', () => {
  const sundays = ['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-06', '2026-12-13', '2026-12-20'];
  for (const d of sundays) {
    const t = R.examHeaderText(d);
    assert.doesNotMatch(t, /第一周|第二周|第三周/, `${d} 仍出现旧周次文案：${t}`);
    // 11-15 本身就是这一天（且首轮之前没有正式序号），只有 11-22 起才禁止冒充 11月15日。
    if (d !== '2026-11-15') assert.doesNotMatch(t, /11月15日/, `${d} 仍冒充 11月15日：${t}`);
    assert.match(t, /^\d{1,2}月\d{1,2}日/, `${d} 文案缺少真实日期：${t}`);
  }
});

test('W6 12/06 的考试不得显示卷周的 11月29日', () => {
  assert.doesNotMatch(R.examHeaderText('2026-12-06'), /11月29日/);
  assert.match(R.examHeaderText('2026-12-06'), /12月6日/);
});

test('W7 非法日期文案安全（不抛错、不出现 undefined）', () => {
  for (const bad of ['', null, undefined, 'x']) {
    const t = R.examHeaderText(bad);
    assert.equal(typeof t, 'string');
    assert.doesNotMatch(t, /undefined/);
  }
});

/* ---------------- W8 换键兼容的静态契约（防止后续改动把旧进度弄丢/重复上报） ---------------- */

test('W8a localRoundOf 只补登记、不删除旧键（旧进度不得静默消失）', () => {
  const body = SRC.slice(SRC.indexOf('function localRoundOf('), SRC.indexOf('function saveExam()'));
  assert.match(body, /s\[paperWeek\]\s*=\s*legacy/, '必须把旧键对象补登记到新键');
  assert.doesNotMatch(body, /delete\s+s\[/, '不得删除旧键上的旧进度');
});

test('W8b 家庭同步按轮次自己的 week 只上报一次（避免同一 attempt 被算两周）', () => {
  const sync = readFileSync(join(here, '..', 'v6', 'family-auto-sync.js'), 'utf8');
  assert.match(sync, /if\(exam\.week&&exam\.week!==week\)return;/, '缺少卷周键别名去重护栏');
});
