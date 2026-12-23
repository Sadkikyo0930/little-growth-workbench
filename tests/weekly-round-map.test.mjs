/**
 * tests/weekly-round-map.test.mjs
 *
 * Issue #15 / Issue30 指令 7758291176：周测轮次规则单测（零网络、零生产写入）。
 *
 * 2026-12-16 起规则唯一事实源搬到 v6/weekly-paper-rules.js（浏览器与 Node 共用），
 * weekly-exam.js / family-auto-sync.js / family-sync.html 全部委托它校验。
 * 断言基线来自生产只读核查（2026-12-15/16）：
 *   · public.r5_weekly_paper_for_exam(date) =
 *       CASE date WHEN '2026-11-22' THEN '2026-11-15'
 *                 WHEN '2026-11-29' THEN '2026-11-22'
 *                 WHEN '2026-12-06' THEN '2026-11-29'
 *                 ELSE to_char(date - 7,'YYYY-MM-DD') END
 *     实测：exam 2026-12-13 -> '2026-12-06'；exam 2026-12-20 -> '2026-12-13'；exam 2026-12-27 -> '2026-12-20'
 *   · 生产 r5_weekly_answer_key_all() 原为 3 卷（11-15 / 11-22 / 11-29）；
 *     本候选按授权准备第 4 卷 '2026-12-13'（12/20 第 5 次正式周测）的隔离 SQL。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..');
const R = createRequire(import.meta.url)(join(ROOT, 'v6', 'weekly-paper-rules.js'));
const SRC = readFileSync(join(ROOT, 'v6', 'weekly-exam.js'), 'utf8');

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

/* ---------------- W3 已发布题库集合（候选：3 卷 + 新卷 12-13） ---------------- */

test('W3a 候选已发布题库 = 原 3 卷 + 2026-12-13 + 2026-12-20（与服务端 SQL 候选一致）', () => {
  assert.deepEqual(R.PUBLISHED_WEEKLY_PAPERS,
    ['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-13', '2026-12-20']);
  assert.deepEqual(['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-13', '2026-12-20', '2026-12-06'].filter(R.weeklyPaperPublished),
    ['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-13', '2026-12-20']);
});

test('W3b 12/06 仍未发布 -> fail-closed；12/13 与 12/20 为候选新卷，12/27 映射 12/20', () => {
  assert.equal(R.weeklyPaperPublished('2026-12-06'), false);
  assert.equal(R.weeklyPaperPublished(R.paperWeekForExam('2026-12-13')), false);
  assert.equal(R.weeklyPaperPublished('2026-12-13'), true);
  assert.equal(R.weeklyPaperPublished('2026-12-20'), true);
  assert.equal(R.officialExamOk('2026-12-27'), true);
});

/* ---------------- W4 题库分派 ---------------- */

test('W4a 五个已发布卷各自唯一分派', () => {
  assert.equal(R.bankOfPaper('2026-11-15'), 'base');
  assert.equal(R.bankOfPaper('2026-11-22'), 'week2');
  assert.equal(R.bankOfPaper('2026-11-29'), 'week3');
  assert.equal(R.bankOfPaper('2026-12-13'), 'week4');
  assert.equal(R.bankOfPaper('2026-12-20'), 'week5');
});

test('W4b 未发布卷不得回落到旧题库（否则就是“旧题伪装新题”）', () => {
  assert.equal(R.bankOfPaper('2026-12-06'), 'none');
  assert.equal(R.bankOfPaper(''), 'none');
  assert.equal(R.bankOfPaper(null), 'none');
});

/* ---------------- W5/W6 顶部文案 ---------------- */

const monthDayText = date => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  return m ? (Number(m[2]) + '月' + Number(m[3]) + '日') : (String(date || '') || '—');
};
const examHeaderText = examDate => {
  const n = R.roundNoForExam(examDate), d = monthDayText(examDate);
  return n ? (d + ' · 第 ' + n + ' 次正式周测') : d;
};

test('W5a 文案 = 真实考试日期 + 第 N 次正式周测', () => {
  assert.equal(examHeaderText('2026-11-22'), '11月22日 · 第 1 次正式周测');
  assert.equal(examHeaderText('2026-12-06'), '12月6日 · 第 3 次正式周测');
  assert.equal(examHeaderText('2026-12-13'), '12月13日 · 第 4 次正式周测');
  assert.equal(examHeaderText('2026-12-20'), '12月20日 · 第 5 次正式周测');
});

test('W5b 任何周日的顶部文案都不得再出现“11月15日 · 第一周”', () => {
  const sundays = ['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-06', '2026-12-13', '2026-12-20'];
  for (const d of sundays) {
    const t = examHeaderText(d);
    assert.doesNotMatch(t, /第一周|第二周|第三周/, `${d} 仍出现旧周次文案：${t}`);
    if (d !== '2026-11-15') assert.doesNotMatch(t, /11月15日/, `${d} 仍冒充 11月15日：${t}`);
    assert.match(t, /^\d{1,2}月\d{1,2}日/, `${d} 文案缺少真实日期：${t}`);
  }
});

test('W6 12/06 的考试不得显示卷周的 11月29日', () => {
  assert.doesNotMatch(examHeaderText('2026-12-06'), /11月29日/);
  assert.match(examHeaderText('2026-12-06'), /12月6日/);
});

test('W7 非法日期文案安全（不抛错、不出现 undefined）', () => {
  for (const bad of ['', null, undefined, 'x']) {
    const t = examHeaderText(bad);
    assert.equal(typeof t, 'string');
    assert.doesNotMatch(t, /undefined/);
  }
});

/* ---------------- W8 统一身份校验 officialExamOk ---------------- */

test('W8a 正式考试日 + 卷周 + 已发布题库三项全部通过才为 true', () => {
  assert.equal(R.officialExamOk('2026-12-20', '2026-12-13'), true);
  assert.equal(R.officialExamOk('2026-12-20'), true, '缺省卷周时按考试日推导后再校验');
  assert.equal(R.officialExamOk('2026-11-22', '2026-11-15'), true);
});

test('W8b 未发布卷、卷周错配、非周日、首轮之前的日期一律 false', () => {
  assert.equal(R.officialExamOk('2026-12-13', '2026-12-06'), false, '12/06 卷未发布');
  assert.equal(R.officialExamOk('2026-12-20', '2026-12-06'), false, '卷周与考试日不匹配');
  assert.equal(R.officialExamOk('2026-12-20', '2026-12-20'), false, '旧 key() 口径不是卷周');
  assert.equal(R.officialExamOk('2026-12-16', '2026-12-09'), false, '周三不是正式考试日');
  assert.equal(R.officialExamOk('2026-11-15', '2026-11-08'), false, '正式周测首轮之前');
  assert.equal(R.officialExamOk('2026-12-13', '2026-12-13'), false, '旧键 12/13 不是卷周');
  for (const bad of ['', null, undefined, 'x', '2026-13-40']) {
    assert.equal(R.officialExamOk(bad, '2026-12-13'), false, String(bad));
  }
});

test('W8c isSundayDate 严格核验日期格式与真实周日', () => {
  assert.equal(R.isSundayDate('2026-12-20'), true);
  assert.equal(R.isSundayDate('2026-12-19'), false);
  assert.equal(R.isSundayDate('2026-02-30'), false);
  assert.equal(R.isSundayDate(null), false);
});

/* ---------------- W9 静态契约：身份校验保留旧历史，不允许伪造 examDate ---------------- */

test('W9a localRoundOf 必须核验 examDate/卷周/正式卷身份，且不再给旧对象补写 examDate', () => {
  const belongs = SRC.slice(SRC.indexOf('function roundBelongsTo('), SRC.indexOf('function localRoundOf('));
  assert.match(belongs, /round\.examDate\s*!==\s*examDate/, '必须比较 examDate');
  assert.match(belongs, /round\.week\s*!==\s*paperWeek/, '必须比较 round.week');
  assert.match(belongs, /paperWeek\s*!==\s*paperWeekForExam\(examDate\)/, '必须校验卷周');
  assert.match(belongs, /officialExamOk\(examDate,paperWeek\)/, '必须是已发布的正式考试');
  assert.match(belongs, /questionsMatchPaper\(round\.questions,paperWeek\)/, '必须核验题目来自该卷周正式题库');
  const body = SRC.slice(SRC.indexOf('function localRoundOf('), SRC.indexOf('function roundSlotOf('));
  assert.match(body, /roundBelongsTo\(/, '必须通过 roundBelongsTo 核验身份');
  assert.doesNotMatch(SRC, /if\s*\(!legacy\.examDate\)\s*legacy\.examDate\s*=\s*examDate/, '不得给旧轮次伪造 examDate');
  assert.doesNotMatch(body, /delete\s+s\[/, '不得删除旧键上的旧进度');
  assert.match(body, /roundSlotKey\(/, '槽位被其它考试占用时必须分配给日期限定槽');
});

test('W9b 相邻周碰撞时新轮次写入 @ 日期槽，不覆盖旧键；缺 examDate 的未知身份旧槽受保护', () => {
  const body = SRC.slice(SRC.indexOf('function roundSlotOf('), SRC.indexOf('function saveExam()'));
  assert.match(body, /if\(!ed\)return s\[wk\]===exam\?wk:null/, '缺 examDate 的新对象不得覆盖正式槽');
  assert.match(body, /return dk/, '旧槽被其它考试或未知身份对象占用时返回 paperWeek@examDate 槽');
  assert.doesNotMatch(body, /s\[wk\]\.examDate&&s\[wk\]\.examDate!==ed/, '未知身份（缺 examDate）旧槽也必须走日期限定槽');
});

test('W9e 历史读取合并旧卷周桶与日期桶、按实际 examDate+卷周归属并去重，缺 examDate 旧记录保留可查不赋正式身份', () => {
  const hist = SRC.slice(SRC.indexOf('function attemptBelongsToExam('), SRC.indexOf('function weeklyBestLocal('));
  assert.match(hist, /a\.examDate!==examDate/, '旧条目必须按实际 examDate 归属');
  assert.match(hist, /a\.week&&a\.week!==week/, '旧条目卷周不一致不得混入');
  assert.match(hist, /week!==paperWeekForExam\(examDate\)/, '查询卷周必须是该考试日的正式卷周');
  assert.match(hist, /questionsMatchPaper\(a\.questions,week\)/, '同日期错题库/空题/重复题历史条目不得计入正式成绩');
  assert.match(hist, /RULES\.answersCompleteOk\(a\.answers,a\.questions\)/, '历史正式成绩必须核验已完成 24 题回答');
  assert.match(hist, /\[String\(examDate\),String\(week\)\]/, '必须同时读取日期桶与旧卷周桶');
  assert.match(hist, /if\(seen\[aid\]\)return/, 'attempt_id 去重');
  assert.match(hist, /function weeklyAmbiguousAttempts\(/, '缺 examDate/身份不一致旧历史必须有只读查询入口');
  assert.match(hist, /const missing=!a\.examDate/, '缺 examDate 的旧条目必须被识别为身份未知');
  assert.doesNotMatch(hist, /delete\s+h\[/, '不得删除旧历史桶');
  assert.match(SRC, /id='weeklyLegacyNote'/, '缺身份旧记录必须在结果页仅作可查展示');
});

test('W9c 所有周测上传/查询入口必须走统一身份 + 卷题 + 完整作答校验', () => {
  assert.match(SRC, /function weeklyExamUploadable\(exam\)\{[\s\S]*?officialExamOk\(exam\.examDate,exam\.week\)[\s\S]*?return RULES\.weeklyExamValid\(exam\)/);
  const upload = SRC.slice(SRC.indexOf('async function uploadWeeklyExam('), SRC.indexOf('async function refreshWeeklyStatus('));
  assert.match(upload, /if\(!weeklyExamUploadable\(exam\)\)\{/);
  const refresh = SRC.slice(SRC.indexOf('async function refreshWeeklyStatus('), SRC.indexOf('function refreshWeeklySyncUi('));
  assert.match(refresh, /if\(!weeklyExamUploadable\(exam\)\)return;/);
  const retry = SRC.slice(SRC.indexOf('function retryWeekly('), SRC.indexOf('/* ---- 2026-11-22：正式周测云端闭环'));
  assert.match(retry, /if\(!officialExamOk\(current\.examDate,current\.week\)\)return;/);
});

test('W9d 自动同步与手动同步入口统一走共享规则 officialExamOk + weeklyExamValid', () => {
  const sync = readFileSync(join(ROOT, 'v6', 'family-auto-sync.js'), 'utf8');
  assert.match(sync, /wrules\.officialExamOk\(exam\.examDate,exam\.week\)/);
  assert.match(sync, /wrules\.weeklyExamValid\(exam\)/);
  assert.match(sync, /weekly-exam/);
  const html = readFileSync(join(ROOT, 'v6', 'family-sync.html'), 'utf8');
  assert.match(html, /wrules\.officialExamOk\(exam\.examDate,exam\.week\)/);
  assert.match(html, /wrules\.weeklyExamValid\(exam\)/);
  assert.match(html, /<script src="\.\/weekly-paper-rules\.js"><\/script>/);
  const idx = readFileSync(join(ROOT, 'v6', 'index.html'), 'utf8');
  assert.ok(idx.indexOf('weekly-paper-rules.js') > 0 && idx.indexOf('weekly-paper-rules.js') < idx.indexOf('weekly-exam.js?v='), '规则脚本必须先于 weekly-exam.js 加载');
});

/* ---------------- W10 共享规则 UTC getter：跨时区不偏移 ---------------- */

test('W10 paperWeekForExam 在 UTC+14 本地时区（本地 getter 会跳到次日）仍返回 UTC 日期 -7 天', async () => {
  const vm = await import('node:vm');
  const src = readFileSync(join(ROOT, 'v6', 'weekly-paper-rules.js'), 'utf8');
  const RealDate = Date;
  const SHIFT = 14 * 3600000;
  class LocalPlus14Date extends RealDate {
    getFullYear() { return new RealDate(this.getTime() + SHIFT).getUTCFullYear(); }
    getMonth() { return new RealDate(this.getTime() + SHIFT).getUTCMonth(); }
    getDate() { return new RealDate(this.getTime() + SHIFT).getUTCDate(); }
  }
  const sandbox = { Date: LocalPlus14Date };
  const api = vm.runInNewContext(src + ';this.V6WeeklyPaperRules', sandbox);
  // 旧实现用本地 getter：2026-12-13T12:00Z 在 UTC+14 是 12-14 02:00 -> 会错返回 2026-12-14
  assert.equal(api.paperWeekForExam('2026-12-20'), '2026-12-13');
  assert.equal(api.paperWeekForExam('2026-12-13'), '2026-12-06');
  assert.equal(api.paperWeekForExam('2027-01-03'), '2026-12-27');
  assert.equal(api.paperWeekForExam('2026-11-22'), '2026-11-15');
  assert.equal(api.isSundayDate('2026-12-20'), true);
});

/* ---------------- W11 卷题身份 + 已完成 24 题 + 统一上传校验（指令 7761876330） ---------------- */

const IDS = ['cn', 'ma', 'en', 'sc'];
const paperOf = bank => Array.from({ length: 24 }, (_, i) => ({ id: IDS[i % 4], idx: Math.floor(i / 4), bank: bank === 'base' ? '' : bank }));
const basePaper = () => Array.from({ length: 24 }, (_, i) => ({ id: IDS[i % 4], idx: Math.floor(i / 4) * 2, bank: '' }));
const answersOf = qs => Object.fromEntries(qs.map((q, i) => [i, { subject: q.id, selected: 0, correct: true }]));

test('W11a paperIdentityOk 新卷正例：week4 每科 idx 0..5 各一次且顺序与 build 一致', () => {
  assert.equal(R.paperIdentityOk(paperOf('week4'), '2026-12-13'), true);
  assert.equal(R.paperIdentityOk(paperOf('week2'), '2026-11-22'), true);
  assert.equal(R.paperIdentityOk(paperOf('week3'), '2026-11-29'), true);
  assert.equal(R.paperIdentityOk(basePaper(), '2026-11-15'), true, '旧 base 卷按周种子 idx 的历史合法结构保留兼容');
});

test('W11b paperIdentityOk 拒绝错题库/空题/重复题/乱序/越界/未发布卷', () => {
  assert.equal(R.paperIdentityOk([], '2026-12-13'), false, '空题');
  assert.equal(R.paperIdentityOk(null, '2026-12-13'), false);
  assert.equal(R.paperIdentityOk(paperOf('week3'), '2026-12-13'), false, '同日期错题库');
  assert.equal(R.paperIdentityOk(paperOf('week4'), '2026-12-06'), false, '未发布卷');
  assert.equal(R.paperIdentityOk(paperOf('week4').slice(0, 23), '2026-12-13'), false, '少一题');
  const dup = paperOf('week4'); dup[23] = { id: 'sc', idx: 0, bank: 'week4' };
  assert.equal(R.paperIdentityOk(dup, '2026-12-13'), false, '重复题（idx 重复）');
  const dupIdx = paperOf('week4'); dupIdx[20] = { id: 'cn', idx: 1, bank: 'week4' };
  assert.equal(R.paperIdentityOk(dupIdx, '2026-12-13'), false, '每科 idx 非 0..5 各一次');
  const swapped = paperOf('week4'); [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  assert.equal(R.paperIdentityOk(swapped, '2026-12-13'), false, '顺序与 build 不一致');
  const wrongBankTag = paperOf('week4'); wrongBankTag[0] = { id: 'cn', idx: 0, bank: 'week3' };
  assert.equal(R.paperIdentityOk(wrongBankTag, '2026-12-13'), false, 'bank 标记不匹配');
  const baseDup = basePaper(); baseDup[4] = { id: 'cn', idx: 0, bank: '' };
  assert.equal(R.paperIdentityOk(baseDup, '2026-11-15'), false, 'base 重复 idx 也拒绝');
  const baseWrongBank = basePaper(); baseWrongBank[0] = { id: 'cn', idx: 0, bank: 'week2' };
  assert.equal(R.paperIdentityOk(baseWrongBank, '2026-11-15'), false);
});

test('W11c answersCompleteOk 必须 0..23 全部作答且科目与题目位置一致', () => {
  const qs = paperOf('week4');
  assert.equal(R.answersCompleteOk(answersOf(qs), qs), true);
  const short = answersOf(qs); delete short[23];
  assert.equal(R.answersCompleteOk(short, qs), false, '仅 1 题或不足 24 题');
  const wrongSub = answersOf(qs); wrongSub[5].subject = 'sc';
  assert.equal(R.answersCompleteOk(wrongSub, qs), false);
  assert.equal(R.answersCompleteOk({}, qs), false);
  assert.equal(R.answersCompleteOk(null, qs), false);
});

test('W11d weeklyExamValid：真实完整新卷正例通过；错题库/空题/不足 24 题/未发布卷全部拒绝', () => {
  const qs = paperOf('week4');
  const exam = { week: '2026-12-13', examDate: '2026-12-20', finishedAt: '2026-12-20T04:00:00.000Z', questions: qs, answers: answersOf(qs) };
  assert.equal(R.weeklyExamValid(exam), true);
  assert.equal(R.weeklyExamValid({ ...exam, questions: [] }), false);
  assert.equal(R.weeklyExamValid({ ...exam, answers: { 0: { subject: 'cn', selected: 0 } } }), false);
  assert.equal(R.weeklyExamValid({ ...exam, questions: paperOf('week3') }), false);
  assert.equal(R.weeklyExamValid({ ...exam, examDate: '2026-12-13', week: '2026-12-06' }), false, '未发布卷');
  assert.equal(R.weeklyExamValid({ ...exam, finishedAt: null }), false);
  // 旧合法卷兼容：11/29 卷周 11/22 使用 week2 题库 + 完整作答。
  const q2 = paperOf('week2');
  const old = { week: '2026-11-22', examDate: '2026-11-29', finishedAt: '2026-11-29T04:00:00.000Z', questions: q2, answers: answersOf(q2) };
  assert.equal(R.weeklyExamValid(old), true);
});
