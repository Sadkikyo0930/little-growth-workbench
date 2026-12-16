/**
 * tests/weekly-dec-paper.test.mjs
 *
 * Issue30 指令 7758291176：12/20（第 5 次正式周测，卷周 2026-12-13）新卷一致性 + 判分回归。
 * 零网络、零生产写入。SQL 只做文本解析，不连接数据库。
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
const SQL = readFileSync(join(ROOT, 'db', 'candidates', '20261216_r5_weekly_dec_paper_20261213.sql'), 'utf8');
const RB = readFileSync(join(ROOT, 'db', 'candidates', '20261216_r5_weekly_dec_paper_20261213_rollback.sql'), 'utf8');
const SUBJECTS = ['cn', 'ma', 'en', 'sc'];

function clientBank() {
  const b = SRC.indexOf('/* @weekly-dec-paper:begin */');
  const e = SRC.indexOf('/* @weekly-dec-paper:end */');
  assert.ok(b > 0 && e > b, 'weekly-exam.js 必须保留 @weekly-dec-paper 标记块');
  const code = SRC.slice(SRC.indexOf('const WEEK4_QUESTIONS=', b), e) + '\nWEEK4_QUESTIONS;';
  const ctx = {};
  vm.createContext(ctx);
  return JSON.parse(JSON.stringify(vm.runInContext(code, ctx)));
}
function sqlKeys() {
  const m = /SELECT '(.+?)'::jsonb;/.exec(SQL);
  assert.ok(m, 'SQL 候选必须包含 SELECT jsonb 字面量');
  assert.ok(!m[1].includes("'"), 'SQL 字面量中不得出现单引号');
  return JSON.parse(m[1]);
}
function normKey(key) {
  return JSON.stringify(SUBJECTS.map(s => key[s].map(q => [q.question, q.options, q.answer])));
}

test('P1 SQL 候选只替换 r5_weekly_answer_key_all，且保留原 3 卷 + 新增 2026-12-13', () => {
  const keys = sqlKeys();
  assert.deepEqual(Object.keys(keys), ['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-13']);
  const fnDefs = SQL.match(/CREATE OR REPLACE FUNCTION/g) || [];
  assert.equal(fnDefs.length, 1, '候选 SQL 只允许一个 CREATE OR REPLACE FUNCTION');
  assert.match(SQL, /CREATE OR REPLACE FUNCTION public\.r5_weekly_answer_key_all\(\)/);
  assert.doesNotMatch(SQL, /CREATE OR REPLACE FUNCTION public\.r5_weekly_answer_key\s*\(/);
  assert.doesNotMatch(SQL, /\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i, '候选 SQL 不得写业务表或删除/修改其它对象');
  assert.match(SQL, /SET search_path TO 'pg_catalog', 'public'/);
  assert.match(SQL, /LANGUAGE sql\s+STABLE/);
  assert.match(RB, /CREATE OR REPLACE FUNCTION public\.r5_weekly_answer_key_all\(\)/);
  const rm = /SELECT '(.+?)'::jsonb;/.exec(RB);
  assert.ok(rm, '回滚 SQL 必须恢复原 jsonb 字面量');
  assert.deepEqual(Object.keys(JSON.parse(rm[1])), ['2026-11-15', '2026-11-22', '2026-11-29']);
});

test('P2 客户端 WEEK4 与服务端候选可信答案逐字一致（题干/选项顺序/答案索引）', () => {
  const bank = clientBank();
  const keys = sqlKeys();
  assert.deepEqual(Object.keys(bank), SUBJECTS);
  assert.deepEqual(Object.keys(keys['2026-12-13']), SUBJECTS.map(s => s));
  for (const s of SUBJECTS) {
    assert.equal(keys['2026-12-13'][s].length, 6);
    for (let i = 0; i < 6; i++) {
      assert.ok(typeof bank[s][i][0] === 'string' && bank[s][i][0].length > 4, `${s}[${i}] 题干为空`);
      assert.equal(bank[s][i][0], keys['2026-12-13'][s][i].question, `${s}[${i}] 题干不一致`);
      assert.deepEqual(bank[s][i][1], keys['2026-12-13'][s][i].options, `${s}[${i}] 选项不一致`);
      assert.equal(bank[s][i][2], keys['2026-12-13'][s][i].answer, `${s}[${i}] 答案索引不一致`);
    }
  }
});

test('P3 新卷 24 题无重复，且不与前三卷任何题目重复', () => {
  const bank = clientBank();
  const keys = sqlKeys();
  const all = [];
  for (const s of SUBJECTS) {
    const seen = new Set();
    for (const row of bank[s]) { assert.ok(!seen.has(row[0]), '新卷内重复：' + row[0]); seen.add(row[0]); all.push(row[0]); }
  }
  assert.equal(new Set(all).size, 24);
  const old = new Set();
  for (const k of ['2026-11-15', '2026-11-22', '2026-11-29']) {
    for (const s of SUBJECTS) for (const q of keys[k][s]) old.add(q.question);
  }
  assert.equal(all.filter(q => old.has(q)).length, 0);
});

/* 服务端 r5_weekly_assessment_upload 的判分要点镜像（仅测试用；真实判分在 PostgreSQL 函数内）：
 *   exam_date 必须是周日且在 (today-7 .. today]；paper_week 必须等于 r5_weekly_paper_for_exam(exam_date)；
 *   key 必须存在；rounds 必须 4 科 × 6 题；每题 index 0..5、selected 0..2；
 *   题干必须与 key 逐字一致；分数只按 selected 与 key.answer 比较；每科 passed = correct*100 >= 80*6。 */
function serverGrade(payload, key, today) {
  const dd = s => Date.parse(s + 'T12:00:00Z');
  if (!Number.isFinite(dd(payload.exam_date)) || new Date(dd(payload.exam_date)).getUTCDay() !== 0) return { error: 'R5_WEEKLY_INVALID_EXAM_DATE' };
  if (payload.exam_date > today || payload.exam_date < new Date(dd(today) - 7 * 86400000).toISOString().slice(0, 10)) return { error: 'R5_WEEKLY_INVALID_EXAM_DATE' };
  if (payload.paper_week !== R.paperWeekForExam(payload.exam_date)) return { error: 'R5_WEEKLY_PAPER_DATE_MISMATCH' };
  if (!key) return { error: 'R5_WEEKLY_UNKNOWN_PAPER' };
  if (!Array.isArray(payload.rounds) || payload.rounds.length !== 4) return { error: 'R5_WEEKLY_FOUR_SUBJECTS_REQUIRED' };
  const subjects = { 语文: 'cn', 数学: 'ma', 英语: 'en', 科学: 'sc' };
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
      correct: false, // 客户端自报值不采信，故意全填 false 验证服务端只按 selected 判分
      answer: row[2],
      chosen: row[1][row[2]]
    }))
  }));
  return { attempt_id: 'test-attempt-1220-01', exam_date: '2026-12-20', paper_week: '2026-12-13', at: '2026-12-20T04:00:00Z', device_id: 'dev00000000000001', rounds };
}

test('P4 合法卷全对上传：服务端模拟判分 24/24、四科 6/6、83.33% 单科阈值取 80% 规则不变', () => {
  const bank = clientBank();
  const key = sqlKeys()['2026-12-13'];
  const payload = buildPayload(bank, key, (code, i, row) => row[2]);
  const grade = serverGrade(payload, key, '2026-12-20');
  assert.equal(grade.error, undefined, JSON.stringify(grade));
  assert.equal(grade.allCorrect, 24);
  assert.equal(grade.allPassed, true);
  for (const s of SUBJECTS) assert.deepEqual(grade.subjects[s], { correct: 6, total: 6, passed: true });
});

test('P5 80% 规则回归：每科 5/6 = 83.33% 通过；4/6 = 66.67% 不通过（不擅自改阈值）', () => {
  const bank = clientBank();
  const key = sqlKeys()['2026-12-13'];
  // 每科错 1 题 -> 5/6 = 83.3% >= 80% 通过；总分 20/24 = 83.3
  const p1 = buildPayload(bank, key, (code, i, row) => i === 0 ? (row[2] + 1) % 3 : row[2]);
  const g1 = serverGrade(p1, key, '2026-12-20');
  assert.equal(g1.error, undefined);
  assert.equal(g1.allCorrect, 20);
  assert.equal(g1.accuracy_pct, 83.3);
  for (const s of SUBJECTS) {
    assert.equal(g1.subjects[s].correct, 5);
    assert.equal(g1.subjects[s].passed, true);
    assert.equal(Math.round(5 / 6 * 10000) / 100, 83.33);
  }
  // 每科错 2 题 -> 4/6 = 66.7% < 80% 不通过
  const p2 = buildPayload(bank, key, (code, i, row) => i < 2 ? (row[2] + 1) % 3 : row[2]);
  const g2 = serverGrade(p2, key, '2026-12-20');
  assert.equal(g2.allCorrect, 16);
  assert.equal(g2.allPassed, false);
  for (const s of SUBJECTS) assert.equal(g2.subjects[s].passed, false);
});

test('P6 服务端拒绝未发布卷 / 卷周错配 / 非周日 / 旧键冒充 / 题干预改', () => {
  const bank = clientBank();
  const keys = sqlKeys();
  const key = keys['2026-12-13'];
  const good = () => buildPayload(bank, key, (code, i, row) => row[2]);
  // 未发布卷 12/06 (exam 12/13) -> key 不存在
  assert.equal(keys['2026-12-06'], undefined);
  assert.equal(serverGrade({ ...good(), exam_date: '2026-12-13', paper_week: '2026-12-06' }, keys['2026-12-06'], '2026-12-13').error, 'R5_WEEKLY_UNKNOWN_PAPER');
  // 12/20 用旧键 2026-12-13 之外的值 -> 卷周错配
  assert.equal(serverGrade({ ...good(), paper_week: '2026-12-06' }, key, '2026-12-20').error, 'R5_WEEKLY_PAPER_DATE_MISMATCH');
  assert.equal(serverGrade({ ...good(), paper_week: '2026-12-20' }, key, '2026-12-20').error, 'R5_WEEKLY_PAPER_DATE_MISMATCH');
  // 非周日
  assert.equal(serverGrade({ ...good(), exam_date: '2026-12-19', paper_week: '2026-12-12' }, key, '2026-12-20').error, 'R5_WEEKLY_INVALID_EXAM_DATE');
  // 过期（超过 7 天窗口）
  assert.equal(serverGrade({ ...good(), exam_date: '2026-12-20' }, key, '2026-12-28').error, 'R5_WEEKLY_INVALID_EXAM_DATE');
  // 题干预改 -> 不匹配
  const tampered = good();
  tampered.rounds[0].answers[0].question = tampered.rounds[0].answers[0].question + '（改）';
  assert.equal(serverGrade(tampered, key, '2026-12-20').error, 'R5_WEEKLY_QUESTION_MISMATCH');
});

test('P7 客户端 localRoundOf 碰撞回归契约：12/20 请求不得命中旧 12/13 轮次', () => {
  // 纯逻辑等同模拟：source 文本包含身份校验 + 日期限定槽；这里再直接断言规则层面的键关系
  assert.equal(R.paperWeekForExam('2026-12-13'), '2026-12-06');
  assert.equal(R.paperWeekForExam('2026-12-20'), '2026-12-13');
  assert.notEqual(R.paperWeekForExam('2026-12-13'), R.paperWeekForExam('2026-12-20'));
  // 旧键（旧代码 key()=考试当天周日）与新卷周相等，因此必须靠 examDate 区分
  const legacyKeyForOldRound = '2026-12-13';
  assert.equal(legacyKeyForOldRound, R.paperWeekForExam('2026-12-20'));
  assert.equal(R.officialExamOk('2026-12-13', legacyKeyForOldRound), false);
  assert.equal(R.officialExamOk('2026-12-20', legacyKeyForOldRound), true);
});
