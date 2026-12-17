/**
 * tests/weekly-dec20-paper.test.mjs
 *
 * Issue30 指令 7773248636：12/27 第 6 次正式周测（卷周 2026-12-20）隔离候选一致性 + 针对性判分/范围回归。
 * 零网络、零生产写入。只读解析 SQL 文本与本地规则/题库。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..');
const R = createRequire(import.meta.url)(join(ROOT, 'v6', 'weekly-paper-rules.js'));
const SRC = readFileSync(join(ROOT, 'v6', 'weekly-exam.js'), 'utf8');
const SQL = readFileSync(join(ROOT, 'db', 'candidates', '20261216_r5_weekly_dec20_paper_20261220.sql'), 'utf8');
const RB = readFileSync(join(ROOT, 'db', 'candidates', '20261216_r5_weekly_dec20_paper_20261220_rollback.sql'), 'utf8');
const OLD_SQL = readFileSync(join(ROOT, 'db', 'candidates', '20261216_r5_weekly_dec_paper_20261213.sql'), 'utf8');
const SW = readFileSync(join(ROOT, 'v6', 'sw.js'), 'utf8');
const SUBJECTS = ['cn', 'ma', 'en', 'sc'];
const OLD_WEEKS = ['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-13'];

function sqlLiteral(text) {
  const m = /SELECT '(.+?)'::jsonb;/.exec(text);
  assert.ok(m, 'SQL 必须包含 SELECT jsonb 字面量');
  assert.ok(!m[1].includes("'"), 'SQL 字面量中不得出现单引号');
  return m[1];
}
function sqlKeys(text) { return JSON.parse(sqlLiteral(text)); }
function clientBank() {
  const b = SRC.indexOf('/* @weekly-dec20-paper:begin */');
  const e = SRC.indexOf('/* @weekly-dec20-paper:end */');
  assert.ok(b > 0 && e > b, 'weekly-exam.js 必须保留 @weekly-dec20-paper 标记块');
  const code = SRC.slice(SRC.indexOf('const WEEK5_QUESTIONS=', b), e) + '\nWEEK5_QUESTIONS;';
  const ctx = {};
  vm.createContext(ctx);
  return JSON.parse(JSON.stringify(vm.runInContext(code, ctx)));
}

/* 服务端 r5_weekly_assessment_upload 判分要点镜像（仅测试用；真实判分在 PostgreSQL 函数内）。 */
function serverGrade(payload, key, today) {
  const dd = s => Date.parse(s + 'T12:00:00Z');
  if (!Number.isFinite(dd(payload.exam_date)) || new Date(dd(payload.exam_date)).getUTCDay() !== 0) return { error: 'R5_WEEKLY_INVALID_EXAM_DATE' };
  if (payload.exam_date > today || payload.exam_date < new Date(dd(today) - 7 * 86400000).toISOString().slice(0, 10)) return { error: 'R5_WEEKLY_INVALID_EXAM_DATE' };
  if (payload.paper_week !== R.paperWeekForExam(payload.exam_date)) return { error: 'R5_WEEKLY_PAPER_DATE_MISMATCH' };
  if (!key) return { error: 'R5_WEEKLY_UNKNOWN_PAPER' };
  if (!Array.isArray(payload.rounds) || payload.rounds.length !== 4) return { error: 'R5_WEEKLY_FOUR_SUBJECTS_REQUIRED' };
  const subjects = { '语文': 'cn', '数学': 'ma', '英语': 'en', '科学': 'sc' };
  const out = { subjects: {}, allCorrect: 0, allTotal: 0 };
  const seen = new Set();
  for (const r of payload.rounds) {
    const code = subjects[r.subject];
    if (!code || seen.has(code)) return { error: 'R5_INVALID_SUBJECT' };
    seen.add(code);
    if (!Array.isArray(r.answers) || r.answers.length !== 6) return { error: 'R5_WEEKLY_SIX_PER_SUBJECT' };
    let correct = 0;
    for (let i = 0; i < 6; i++) {
      const a = r.answers[i];
      if (!a || a.index !== i) return { error: 'R5_WEEKLY_ANSWER_INDEX_GAP' };
      if (!Number.isInteger(a.selected) || a.selected < 0 || a.selected > 2) return { error: 'R5_WEEKLY_SELECTION_REQUIRED' };
      const row = key[code] && key[code][i];
      if (!row) return { error: 'R5_WEEKLY_KEY_MISSING' };
      if (a.question !== row.question) return { error: 'R5_WEEKLY_QUESTION_MISMATCH' };
      if (a.selected === row.answer) correct++;
    }
    out.subjects[code] = { correct, total: 6, passed: correct * 100 >= 80 * 6 };
    out.allCorrect += correct; out.allTotal += 6;
  }
  if (seen.size !== 4) return { error: 'R5_WEEKLY_FOUR_SUBJECTS_REQUIRED' };
  out.accuracy_pct = Math.round(out.allCorrect * 1000 / out.allTotal) / 10;
  out.allPassed = SUBJECTS.every(s => out.subjects[s].passed);
  return out;
}
function buildPayload(bank, key, pickFn) {
  const rounds = SUBJECTS.map((code, si) => ({
    subject: ['语文', '数学', '英语', '科学'][si],
    answers: bank[code].map((row, i) => ({
      index: i,
      selected: pickFn(code, i, row, key),
      question: row[0],
      correct: false,
      answer: row[2],
      chosen: row[1][row[2]]
    }))
  }));
  return { attempt_id: 'test-dec20-01', exam_date: '2026-12-27', paper_week: '2026-12-20', at: '2026-12-27T04:00:00Z', device_id: 'dev00000000000001', rounds };
}

test('D1 SQL 候选只替换 r5_weekly_answer_key_all；原 4 卷逐字节保留，新增键 2026-12-20', () => {
  assert.equal((SQL.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 1);
  assert.match(SQL, /CREATE OR REPLACE FUNCTION public\.r5_weekly_answer_key_all\(\)/);
  assert.doesNotMatch(SQL, /CREATE OR REPLACE FUNCTION public\.r5_weekly_answer_key\s*\(/);
  assert.doesNotMatch(SQL, /\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i);
  const keys = sqlKeys(SQL);
  assert.deepEqual(Object.keys(keys), [...OLD_WEEKS, '2026-12-20']);
  const oldLit = sqlLiteral(OLD_SQL);
  const newLit = sqlLiteral(SQL);
  assert.ok(newLit.startsWith(oldLit.slice(0, -1)), '旧 4 卷 JSON 字面量必须逐字节保留');
  const oldParsed = JSON.parse(oldLit);
  for (const w of OLD_WEEKS) assert.deepEqual(keys[w], oldParsed[w], w + ' 旧卷内容不得变化');
  assert.equal(RB !== '', true);
  assert.deepEqual(Object.keys(sqlKeys(RB)), OLD_WEEKS);
  assert.equal(sqlLiteral(RB), oldLit, '回滚 SQL 必须逐字节恢复旧 4 卷定义');
});

test('D2 新卷 24 题：四科各 6 题，客户端 WEEK5 与服务端答案逐字一致，且与旧 4 卷无重复', () => {
  const bank = clientBank();
  const keys = sqlKeys(SQL);
  const key = keys['2026-12-20'];
  assert.deepEqual(Object.keys(bank), SUBJECTS);
  assert.deepEqual(Object.keys(key), SUBJECTS);
  const all = [];
  for (const s of SUBJECTS) {
    assert.equal(bank[s].length, 6, s + ' 必须 6 题');
    assert.equal(key[s].length, 6, s + ' 服务端必须 6 题');
    const seen = new Set();
    for (let i = 0; i < 6; i++) {
      const row = bank[s][i];
      assert.ok(typeof row[0] === 'string' && row[0].length > 4, `${s}[${i}] 题干为空`);
      assert.equal(row[1].length, 3, `${s}[${i}] 必须 3 选项`);
      assert.equal(new Set(row[1]).size, 3, `${s}[${i}] 选项不可重复`);
      assert.ok(Number.isInteger(row[2]) && row[2] >= 0 && row[2] <= 2, `${s}[${i}] 答案索引非法`);
      assert.ok(typeof row[3] === 'string' && row[3].length > 2, `${s}[${i}] 解析为空`);
      assert.equal(row[0], key[s][i].question, `${s}[${i}] 题干不一致`);
      assert.deepEqual(row[1], key[s][i].options, `${s}[${i}] 选项顺序不一致`);
      assert.equal(row[2], key[s][i].answer, `${s}[${i}] 答案索引不一致`);
      assert.ok(!seen.has(row[0]), '新卷内重复：' + row[0]);
      seen.add(row[0]);
      all.push(row[0]);
    }
  }
  assert.equal(new Set(all).size, 24);
  const old = new Set();
  for (const w of OLD_WEEKS) for (const s of SUBJECTS) for (const q of keys[w][s]) old.add(q.question);
  assert.equal(all.filter(q => old.has(q)).length, 0, '新卷不得与旧 4 卷题干重复');
});

test('D3 规则：12/27(第6次) -> 卷周 2026-12-20 -> week5；旧卷/旧缺口行为不变', () => {
  assert.equal(R.paperWeekForExam('2026-12-27'), '2026-12-20');
  assert.equal(R.roundNoForExam('2026-12-27'), 6);
  assert.equal(R.isSundayDate('2026-12-27'), true);
  assert.equal(R.bankOfPaper('2026-12-20'), 'week5');
  assert.equal(R.weeklyPaperPublished('2026-12-20'), true);
  assert.equal(R.officialExamOk('2026-12-27'), true);
  assert.equal(R.officialExamOk('2026-12-27', '2026-12-20'), true);
  assert.equal(R.officialExamOk('2026-12-27', '2026-12-13'), false);
  assert.equal(R.officialExamOk('2026-12-26', '2026-12-19'), false, '非周日不得开考');
  assert.equal(R.weeklyPaperPublished('2026-12-06'), false);
  assert.equal(R.bankOfPaper('2026-12-06'), 'none');
  assert.equal(R.bankOfPaper('2026-12-27'), 'none');
  assert.equal(R.officialExamOk('2026-12-13', '2026-12-06'), false);
  assert.equal(R.officialExamOk('2026-12-20', '2026-12-13'), true);
  // 题库身份：24 条 week5 槽（每科 idx 0..5）
  const questions = Array.from({ length: 24 }, (_, i) => ({ id: SUBJECTS[i % 4], idx: Math.floor(i / 4), bank: 'week5' }));
  assert.equal(R.paperIdentityOk(questions, '2026-12-20'), true);
  assert.equal(R.paperIdentityOk(questions, '2026-12-13'), false, 'week5 题不得冒充 week4');
  // 前端四处题库分派均已接入 week5
  assert.equal((SRC.match(/WEEK5_QUESTIONS/g) || []).length >= 5, true);
  assert.match(SW, /20261217-v6-weekly-rework-1227/);
  assert.match(readFileSync(join(ROOT, 'v6', 'index.html'), 'utf8'), /weekly-exam\.js\?v=20261217-weekly-rework/);
});

test('D4 判分回归：全对 24/24；每科 5/6=83.33% 通过；每科 4/6=66.67% 不通过（80% 规则不变）', () => {
  const bank = clientBank();
  const key = sqlKeys(SQL)['2026-12-20'];
  const g0 = serverGrade(buildPayload(bank, key, (code, i, row) => row[2]), key, '2026-12-27');
  assert.equal(g0.error, undefined, JSON.stringify(g0));
  assert.equal(g0.allCorrect, 24);
  assert.equal(g0.allPassed, true);
  const g1 = serverGrade(buildPayload(bank, key, (code, i, row) => i === 0 ? (row[2] + 1) % 3 : row[2]), key, '2026-12-27');
  assert.equal(g1.error, undefined);
  assert.equal(g1.allPassed, true);
  for (const s of SUBJECTS) { assert.equal(g1.subjects[s].correct, 5); assert.equal(g1.subjects[s].passed, true); }
  assert.equal(Math.round(5 / 6 * 10000) / 100, 83.33);
  const g2 = serverGrade(buildPayload(bank, key, (code, i, row) => i < 2 ? (row[2] + 1) % 3 : row[2]), key, '2026-12-27');
  assert.equal(g2.allPassed, false);
  for (const s of SUBJECTS) assert.equal(g2.subjects[s].passed, false);
  // 负例：旧卷周/未发布/过期/改题
  const good = () => buildPayload(bank, key, (code, i, row) => row[2]);
  assert.equal(serverGrade({ ...good(), exam_date: '2026-12-20', paper_week: '2026-12-20' }, key, '2026-12-27').error, 'R5_WEEKLY_PAPER_DATE_MISMATCH');
  assert.equal(serverGrade({ ...good(), exam_date: '2026-12-27', paper_week: '2026-12-13' }, key, '2026-12-27').error, 'R5_WEEKLY_PAPER_DATE_MISMATCH');
  assert.equal(serverGrade(good(), keysFor('2026-12-20'), '2027-01-04').error, 'R5_WEEKLY_INVALID_EXAM_DATE');
  const tampered = good();
  tampered.rounds[0].answers[0].question += '（改）';
  assert.equal(serverGrade(tampered, key, '2026-12-27').error, 'R5_WEEKLY_QUESTION_MISMATCH');
  function keysFor(w) { return sqlKeys(SQL)[w]; }
});

test('D5 出题范围：学习日 24-29 已学课程；不含学习日 30 未学新内容', () => {
  const schedSrc = readFileSync(join(ROOT, 'v6', 'november-subject-schedule.js'), 'utf8');
  const sched = JSON.parse(schedSrc.slice(schedSrc.indexOf('{'), schedSrc.lastIndexOf('}') + 1));
  const byDay = Object.fromEntries(sched.days.map(d => [d.day, d]));
  // 生产只读进度 2026-12-16 authoritative_day=20；周日 12/20 与 12/27 为周测日锁课
  assert.deepEqual(byDay[24].lesson, { math: 14, english: 14 });
  assert.deepEqual(byDay[25].lesson, { chinese: 14, english: 15 });
  assert.deepEqual(byDay[26].lesson, { math: 15, science: 8 });
  assert.deepEqual(byDay[27].lesson, { chinese: 15, math: 16 });
  assert.deepEqual(byDay[28].lesson, { chinese: 16, english: 16 });
  assert.deepEqual(byDay[29].lesson, { english: 17, science: 9 });
  // 学习日 30 尚未学：语文第17课、数学第17课不得进入本卷
  assert.equal(byDay[30].lesson.chinese, 17);
  assert.equal(byDay[30].lesson.math, 17);
  const bank = clientBank();
  const allText = SUBJECTS.map(s => bank[s].map(r => r[0] + r[3]).join('')).join('');
  assert.doesNotMatch(allText, /自然博物馆|立体方块|足迹化石/, '不得提前考学习日 30 新内容');
  // 出题依据关键词抽查（12/27 前已学）：
  assert.match(allText, /蓝色雨伞|银杏叶|蒲公英/, '语文应覆盖学习日 25/27/28');
  assert.match(allText, /5 \+ 5 \+ 5|图形数独|数字数独/, '数学应覆盖学习日 24/26/27');
  assert.match(allText, /at 词族|\ban\b|ight|sh/, '英语应覆盖学习日 24/25/28/29 拼读块');
  assert.match(allText, /昆虫|蜘蛛|控制变量/, '科学应覆盖学习日 26/29');
});

/* ---- 2026-12-17 指令 7792919173：12/27 卷内容返工（英语听音题、语文去重）专项 ---- */

test('D6 英语卷：4 道听音题仅显示任务指令（不露待听词/答案），另 2 道词义/句意理解；只用已学词与拼读块', () => {
  const bank = clientBank();
  const en = bank.en;
  const isListening = r => typeof r[4] === 'string' && r[4].trim() !== '';
  const listening = en.filter(isListening);
  const regular = en.filter(r => !isListening(r));
  assert.equal(listening.length, 4, '应有 4 道听音题（at/an/sh/ight）');
  assert.equal(regular.length, 2, '应有 2 道词义/句意理解题');
  const learned = new Set(['hat', 'cat', 'pan', 'fan', 'man', 'ship', 'thin', 'at', 'ight', 'sh', 'fish', 'night', 'see', 'i', 'a', 'an', 'th']);
  for (const row of listening) {
    const [prompt, opts, ans, expl, target] = row;
    assert.match(prompt, /^听录音，/, '听音题题干必须是纯任务指令：' + prompt);
    assert.equal(/[A-Za-z]/.test(prompt), false, '听音题题干不得出现英文单词/字母组合：' + prompt);
    assert.equal(prompt.includes(target), false, '题干不得显示待听单词 ' + target);
    assert.equal(opts.length, 3);
    assert.ok(Number.isInteger(ans) && ans >= 0 && ans <= 2);
    for (const o of opts) {
      assert.equal(/^[a-zA-Z]+$/.test(o), true, '选项应为单词或拼读块: ' + o);
      assert.equal(learned.has(o.toLowerCase()), true, '不得引入未学词/块: ' + o);
    }
    assert.equal(learned.has(target.toLowerCase()), true, '听音目标须为已学词: ' + target);
    assert.match(expl, /[\u4e00-\u9fff]/, '解析须为中文：' + expl);
    assert.ok(expl.includes(target), '解析须点明待听单词：' + expl);
  }
  // at/an/sh 听音选词：目标词 = 正确选项；ight 听音拼读：目标词含正确拼读块
  assert.equal(listening[0][4], 'cat'); assert.equal(listening[0][1][listening[0][2]], 'cat');
  assert.equal(listening[1][4], 'man'); assert.equal(listening[1][1][listening[1][2]], 'man');
  assert.equal(listening[2][4], 'ship'); assert.equal(listening[2][1][listening[2][2]], 'ship');
  assert.equal(listening[3][4], 'night'); assert.equal(listening[3][1][listening[3][2]], 'ight');
  assert.ok(listening[3][4].includes(listening[3][1][listening[3][2]]));
  // 非听音题：词义理解 + 句意理解，选项仍为 3 个且不重复
  assert.match(regular[0][0], /fish.*中文意思/);
  assert.match(regular[1][0], /I see a ship at night/);
  for (const r of en) {
    assert.equal(new Set(r[1]).size, 3);
    for (const o of r[1]) {
      if (/^[A-Za-z]+$/.test(o)) assert.equal(learned.has(o.toLowerCase()), true, '选项含未学英文词: ' + o);
    }
  }
  // 解释中的英文单词也必须是已学词/拼读块（去掉 /音标/ 与引号后检查）
  for (const row of en) {
    const clean = row[3].replace(/\/[^/]*\//g, ' ');
    for (const w of (clean.match(/[A-Za-z]+/g) || [])) {
      assert.equal(learned.has(w.toLowerCase()), true, '解析引入未学英文词: ' + w);
    }
  }
  // 答案索引不能全部相同（有区分度/避免固定位置）
  assert.ok(new Set(en.map(r => r[2])).size >= 2);
});

test('D7 语文卷：覆盖三篇阅读故事（学习日25/27/28），不原样重复当天练习题，无未学古诗/拼音', () => {
  const bank = clientBank();
  const cn = bank.cn;
  assert.equal(cn.length, 6);
  assert.equal(new Set(cn.map(r => r[0])).size, 6);
  const text = cn.map(r => r[0] + ' ' + r[1].join(' ') + ' ' + r[3]).join(' ');
  assert.match(text, /蓝色雨伞|雨伞/, '需覆盖学习日 25《校门口的蓝色雨伞》');
  assert.match(text, /书签/, '需覆盖学习日 27《图书馆里消失的书签》');
  assert.match(text, /种子|蒲公英/, '需覆盖学习日 28《一颗会旅行的种子》');
  // 禁止硬塞未学古诗/拼音
  for (const r of cn) {
    for (const s of [r[0], ...r[1], r[3]]) assert.doesNotMatch(s, /古诗|背诵|默写|拼音|声母|韵母|音节|笔画|偏旁/, '语文卷不得夹带未学古诗/拼音题：' + s);
  }
  // 当天练习题（补充 6 题 + 课堂 LESSON_DATA 4 题）不得原样重复
  const CDQ = readFileSync(join(ROOT, 'v6', 'chinese-daily-questions.js'), 'utf8');
  const ctx = { window: {} };
  vm.runInNewContext(CDQ, ctx);
  const additions = ctx.window.V6ChineseDailyQuestions.additions;
  const dailyStems = new Set();
  for (const day of [25, 27, 28]) {
    for (const row of (additions[day] || [])) dailyStems.add(row[0]);
  }
  const lessonFiles = ['chinese-day14-preview.html', 'chinese-day15-preview.html', 'chinese-day16-preview.html'];
  for (const f of lessonFiles) {
    const html = readFileSync(join(ROOT, 'v6', f), 'utf8');
    const m = /const LESSON_DATA=(\{[\s\S]*?\});\r?\n?\(function lesson\(\)\{/.exec(html);
    assert.ok(m, f + ' 缺少 LESSON_DATA');
    const lesson = JSON.parse(m[1]);
    for (const q of (lesson.questions || [])) dailyStems.add(q[0]);
  }
  assert.ok(dailyStems.size >= 24, '应读到三天至少 24 道当天练习');
  for (const row of cn) assert.equal(dailyStems.has(row[0]), false, '不得原样重复当天练习题：' + row[0]);
  // 语义分布：2 阅读细节 + 2 词语/情境理解 + 2 推理/实际运用
  assert.ok(new Set(cn.map(r => r[2])).size >= 2);
  assert.ok(cn.filter(r => /伞柄|红绳|红细绳/.test(r[0] + r[3])).length >= 2, '需有 2 道基于原文的阅读细节题');
  assert.ok(cn.filter(r => /“消失”|“旅行”|意思是|指的是/.test(r[0])).length >= 2, '需有 2 道词语/情境理解题');
  assert.ok(cn.filter(r => /如果|最可能出现|根据故事/.test(r[0])).length >= 2, '需有 2 道推理/实际运用题');
});
