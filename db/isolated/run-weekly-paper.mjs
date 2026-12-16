#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / 指令 7760575183 第 ② 项 —— 周测新卷 SQL 隔离 PG 实跑
 * （PGlite 真 PostgreSQL 引擎；零生产连接、零生产写入、不安装软件）。
 *
 * 被测对象（与生产只读抓取的定义逐字一致，见 db/isolated/weekly_fixtures/）：
 *   r5_assert_member / r5_safe_int / r5_safe_ts / r5_weekly_paper_for_exam /
 *   r5_weekly_answer_key / r5_weekly_answer_key_all（应用前 3 卷快照）/
 *   r5_weekly_assessment_upload / r5_weekly_assessment_status / r5_weekly_gate_status
 * 隔离候选：db/candidates/20261216_r5_weekly_dec_paper_20261213.sql（+ rollback）
 *
 * 明确声明的隔离夹具（不影响被测周测逻辑）：
 *   1) 仅在本隔离库内把 pg_catalog.clock_timestamp() 替换为可控常量时钟，用于模拟
 *      12/13（未发布）与 12/20（正式考试日）两个上海日期；被测函数本体不做任何改写。
 *   2) r5_gate_status_core 为最小桩（非周测核心，仅返回 remaining_seconds/parent_override），
 *      用于驱动 r5_weekly_gate_status 的周日周测分支；r5_parent_settings 为最小表结构。
 *   3) 业务表为生产列结构最小子集（growth_family_members / r5_device /
 *      growth_learning_records / growth_families / r5_parent_settings）。
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PG_DIST = process.env.PGLITE_DIST || 'E:/塔防/work/v6-verify-0916/node_modules/@electric-sql/pglite/dist/index.js';
const OUT = path.resolve(ROOT, process.env.WEEKLY_PG_EVIDENCE || 'evidence/WEEKLY-PG-20261216.json');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const CANDIDATE = 'db/candidates/20261216_r5_weekly_dec_paper_20261213.sql';
const ROLLBACK = 'db/candidates/20261216_r5_weekly_dec_paper_20261213_rollback.sql';
const FIX = 'db/isolated/weekly_fixtures/';
const FIXTURES = [
  'r5_safe_int.sql', 'r5_safe_ts.sql', 'r5_assert_member.sql',
  'r5_weekly_paper_for_exam.sql', 'r5_weekly_answer_key_all.sql', 'r5_weekly_answer_key.sql',
  'r5_weekly_assessment_upload.sql', 'r5_weekly_assessment_status.sql', 'r5_weekly_gate_status.sql'
];

const SCHEMA = `
CREATE TABLE public.growth_families (family_id text PRIMARY KEY, created_at timestamptz DEFAULT now());
CREATE TABLE public.growth_family_members (
  family_id text NOT NULL REFERENCES public.growth_families(family_id),
  user_id text NOT NULL, member_role text NOT NULL, joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (family_id, user_id),
  CHECK (member_role = ANY (ARRAY['owner','parent','grandparent'])));
CREATE TABLE public.growth_learning_records (
  record_id text PRIMARY KEY, family_id text NOT NULL REFERENCES public.growth_families(family_id),
  record_type text NOT NULL, subject text, learning_day integer, record_data jsonb NOT NULL,
  created_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.r5_device (
  device_uid text PRIMARY KEY, family_id text NOT NULL, label text, bound_by text,
  bound_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz, last_seen timestamptz);
CREATE TABLE public.r5_parent_settings (
  family_id text PRIMARY KEY, enabled boolean DEFAULT true, daily_seconds integer DEFAULT 1200,
  bonus_seconds integer DEFAULT 0, updated_at timestamptz, updated_by text);
CREATE OR REPLACE FUNCTION public.r5_gate_status_core(p_family_id text, p_entry boolean, p_ignore_override boolean)
RETURNS jsonb LANGUAGE sql STABLE AS $fn$
  SELECT jsonb_build_object('remaining_seconds', 600, 'parent_override', false,
    'reason', 'STUB_WEEKLY_GATE_FIXTURE', 'allowed', false, 'modules', '[]'::jsonb, 'all_pass', false)
$fn$;
`;

const CHECKS = [];
function check(id, name, pass, detail) {
  CHECKS.push({ id, name, pass: pass === true, detail: detail === undefined ? null : detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + id + ' ' + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 420)));
  return pass === true;
}

/* 客户端 WEEK4_QUESTIONS（严格从源码标记块读取） */
function loadClientWeek4() {
  const src = read('v6/weekly-exam.js');
  const a = src.indexOf('/* @weekly-dec-paper:begin */'), b = src.indexOf('/* @weekly-dec-paper:end */');
  const block = src.slice(a, b);
  const obj = vm.runInNewContext(block.replace('/* @weekly-dec-paper:begin */', '') + ';WEEK4_QUESTIONS', {});
  return JSON.parse(JSON.stringify(obj));
}
const CLIENT = loadClientWeek4();

async function setClock(db, iso) {
  // 通过 current_setting 读取可控时间，避免常量折叠/计划缓存把时间冻结在首次调用；
  // 仅在本隔离库覆盖 pg_catalog.clock_timestamp()，被测函数本体不改写。
  await db.exec(`CREATE OR REPLACE FUNCTION pg_catalog.clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT current_setting('test.clock_ts')::timestamptz $$;`);
  await db.query(`SELECT set_config('test.clock_ts', $1, false)`, [iso]);
}
async function setClaims(db, sub) {
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub, role: 'authenticated' })]);
}
async function errOf(db, sql, params) {
  try { await db.query(sql, params || []); return null; }
  catch (e) { return String(e && e.message || e); }
}
function payload(attemptId, device, examDate, paperWeek, selectedBySubject, opts) {
  opts = opts || {};
  const subjName = { cn: '语文', ma: '数学', en: '英语', sc: '科学' };
  const rounds = ['cn', 'ma', 'en', 'sc'].map(code => ({
    subject: subjName[code],
    answers: CLIENT[code].map((row, i) => ({
      index: i,
      selected: selectedBySubject[code][i],
      correct: opts.declareAllCorrect === undefined ? true : !!opts.declareAllCorrect,
      chosen: row[1][selectedBySubject[code][i]],
      answer: row[1][row[2]],
      question: opts.tamperQuestion && opts.tamperQuestion.code === code && opts.tamperQuestion.i === i ? row[0] + '（篡改）' : row[0]
    }))
  }));
  return {
    family_id: opts.family || 'fam-wk-iso-A',
    candidate_role: 'child', device_id: device, attempt_id: attemptId,
    exam_date: examDate, paper_week: paperWeek, at: examDate + 'T02:00:00.000Z', rounds
  };
}
function answersAllCorrect(except) {
  const out = {};
  for (const code of ['cn', 'ma', 'en', 'sc']) {
    out[code] = CLIENT[code].map((row, i) => {
      const ex = except && except[code];
      return ex && ex.includes(i) ? (row[2] + 1) % 3 : row[2];
    });
  }
  return out;
}

async function PGliteLoad() {
  const { PGlite } = await import('file:///' + PG_DIST.split(path.sep).join('/').replace(/^([A-Za-z]):/, '$1:'));
  const db = new PGlite();
  await db.exec(SCHEMA);
  for (const f of FIXTURES) await db.exec(read(FIX + f));
  return db;
}
const db = await PGliteLoad();

/* ---------- A 静态门禁 ---------- */
const candTxt = read(CANDIDATE), rbTxt = read(ROLLBACK);
check('A1', '候选 SQL 只重定义 1 个函数，无 DROP/DELETE/UPDATE/ALTER/INSERT/GRANT/REVOKE',
  (candTxt.match(/CREATE OR REPLACE FUNCTION/g) || []).length === 1 &&
  /FUNCTION public\.r5_weekly_answer_key_all\(\)/.test(candTxt) &&
  !/\b(DROP|DELETE|UPDATE|ALTER|INSERT|GRANT|REVOKE|TRUNCATE)\b/i.test(candTxt.replace(/--.*$/gm, '')),
  { createFn: (candTxt.match(/CREATE OR REPLACE FUNCTION/g) || []).length });
check('A2', '回滚 SQL 只重定义同一个函数、无数据操作',
  (rbTxt.match(/CREATE OR REPLACE FUNCTION/g) || []).length === 1 &&
  /FUNCTION public\.r5_weekly_answer_key_all\(\)/.test(rbTxt) &&
  !/\b(DROP|DELETE|UPDATE|ALTER|INSERT|GRANT|REVOKE|TRUNCATE)\b/i.test(rbTxt.replace(/--.*$/gm, '')));

/* ---------- B 应用前基线（生产当前 = 3 卷） ---------- */
const defBefore = (await db.query(`SELECT pg_get_functiondef('public.r5_weekly_answer_key_all()'::regprocedure) AS def`)).rows[0].def;
const keysBefore = (await db.query(`SELECT jsonb_object_keys(public.r5_weekly_answer_key_all()) AS k ORDER BY 1`)).rows.map(r => r.k);
check('B1', '应用前生产函数为 3 卷（11-15/11-22/11-29）', JSON.stringify(keysBefore) === JSON.stringify(['2026-11-15', '2026-11-22', '2026-11-29']), keysBefore);
check('B2', '应用前 12/20 虽映射到 2026-12-13，但可信题库无该键（UNKNOWN）',
  (await db.query(`SELECT public.r5_weekly_paper_for_exam(DATE '2026-12-20') AS pw`)).rows[0].pw === '2026-12-13' &&
  (await db.query(`SELECT public.r5_weekly_answer_key('2026-12-13') IS NULL AS nul`)).rows[0].nul === true);
const keysBeforeObj = JSON.parse(JSON.stringify((await db.query(`SELECT public.r5_weekly_answer_key_all() AS k`)).rows[0].k));

/* 家庭与设备 */
await db.exec(`
INSERT INTO public.growth_families(family_id) VALUES ('fam-wk-iso-A'),('fam-wk-iso-B'),('fam-wk-iso-C');
INSERT INTO public.growth_family_members(family_id,user_id,member_role) VALUES
  ('fam-wk-iso-A','parent-wk-iso-A','owner'),('fam-wk-iso-B','parent-wk-iso-B','owner'),('fam-wk-iso-C','parent-wk-iso-C','owner');
INSERT INTO public.r5_device(device_uid,family_id,bound_by) VALUES
  ('wk-iso-dev-A-0001','fam-wk-iso-A','parent-wk-iso-A'),
  ('wk-iso-dev-B-0001','fam-wk-iso-B','parent-wk-iso-B'),
  ('wk-iso-dev-C-0001','fam-wk-iso-C','parent-wk-iso-C');
INSERT INTO public.r5_parent_settings(family_id,enabled,daily_seconds,bonus_seconds) VALUES
  ('fam-wk-iso-A',true,1200,0),('fam-wk-iso-B',true,1200,0),('fam-wk-iso-C',true,1200,0);
`);

/* ---------- C 服务端先行顺序：未应用 SQL 前 12/20 合法上传被 UNKNOWN_PAPER 拒绝 ---------- */
await setClock(db, '2026-12-20T10:00:00+08:00');
await setClaims(db, 'wk-iso-dev-A-0001');
const plA = payload('wk-iso-1220-pre-0001', 'wk-iso-dev-A-0001', '2026-12-20', '2026-12-13', answersAllCorrect(), { family: 'fam-wk-iso-A' });
const preErr = await errOf(db, `SELECT public.r5_weekly_assessment_upload($1,$2::jsonb)`, ['fam-wk-iso-A', JSON.stringify(plA)]);
check('C1', '未应用新卷 SQL 时，12/20 合法上传被 R5_WEEKLY_UNKNOWN_PAPER 拒绝（先服务端后前端）', /R5_WEEKLY_UNKNOWN_PAPER/.test(preErr || ''), preErr);
check('C2', '拒绝后零业务记录写入', (await db.query(`SELECT count(*)::int AS n FROM public.growth_learning_records WHERE family_id='fam-wk-iso-A'`)).rows[0].n === 0);

/* ---------- D 应用候选 SQL ---------- */
await db.exec(candTxt);
const defAfter = (await db.query(`SELECT pg_get_functiondef('public.r5_weekly_answer_key_all()'::regprocedure) AS def`)).rows[0].def;
const keysAfter = (await db.query(`SELECT jsonb_object_keys(public.r5_weekly_answer_key_all()) AS k ORDER BY 1`)).rows.map(r => r.k);
const keyObj = JSON.parse(JSON.stringify((await db.query(`SELECT public.r5_weekly_answer_key_all() AS k`)).rows[0].k));
check('D1', '应用后可信题库为 4 卷（新增 2026-12-13）', JSON.stringify(keysAfter) === JSON.stringify(['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-13']), keysAfter);
check('D2', '原 3 卷逐项未变（JSON 深比较）', ['2026-11-15', '2026-11-22', '2026-11-29'].every(k => JSON.stringify(keyObj[k]) === JSON.stringify(keysBeforeObj[k])));
const counts = (await db.query(`SELECT sub, jsonb_array_length(public.r5_weekly_answer_key('2026-12-13')->sub) AS n FROM unnest(ARRAY['cn','ma','en','sc']) sub ORDER BY 1`)).rows;
check('D3', '2026-12-13 四科各 6 题', counts.length === 4 && counts.every(r => r.n === 6), counts);
const srvMatchesClient = ['cn', 'ma', 'en', 'sc'].every(code =>
  CLIENT[code].every((row, i) => {
    const s = keyObj['2026-12-13'][code][i];
    return s.question === row[0] && JSON.stringify(s.options) === JSON.stringify(row[1]) && s.answer === row[2];
  }));
check('D4', '服务端 24 题（题干/选项顺序/答案索引）与客户端 WEEK4_QUESTIONS 逐字一致', srvMatchesClient);
check('D5', 'r5_weekly_answer_key 委托函数自动看到新键', (await db.query(`SELECT public.r5_weekly_answer_key('2026-12-13')->'cn'->0->>'question' AS q`)).rows[0].q === CLIENT.cn[0][0]);

/* ---------- E 12/20 合法上传、服务端判分、幂等、冲突、80% 闸门 ---------- */
await setClock(db, '2026-12-20T10:00:00+08:00');
await setClaims(db, 'wk-iso-dev-A-0001');
const A1 = payload('wk-iso-1220-allright-01', 'wk-iso-dev-A-0001', '2026-12-20', '2026-12-13', answersAllCorrect(), { family: 'fam-wk-iso-A' });
const r1 = (await db.query(`SELECT public.r5_weekly_assessment_upload($1,$2::jsonb) AS r`, ['fam-wk-iso-A', JSON.stringify(A1)])).rows[0].r;
check('E1', '12/20 全对上传：server 判分 24/24 PASSED（4 科 6/6）',
  r1.ok === true && r1.duplicate === false && r1.graded_by === 'server' && r1.status.state === 'PASSED' &&
  r1.status.correct === 24 && r1.status.total === 24 && r1.status.round_count === 1 &&
  r1.status.subjects.every(s => s.correct === 6 && s.total === 6 && s.passed === true && s.accuracy_pct === 100),
  { state: r1.status.state, correct: r1.status.correct, rc: r1.status.round_count });
const rowCount = async fam => (await db.query(`SELECT count(*)::int AS n FROM public.growth_learning_records WHERE family_id=$1`, [fam])).rows[0].n;
check('E2', '写入 1 条 weekly-assessment + 24 条 weekly-assessment-answer',
  (await db.query(`SELECT count(*)::int AS n FROM public.growth_learning_records WHERE family_id='fam-wk-iso-A' AND record_type='weekly-assessment'`)).rows[0].n === 1 &&
  (await db.query(`SELECT count(*)::int AS n FROM public.growth_learning_records WHERE family_id='fam-wk-iso-A' AND record_type='weekly-assessment-answer'`)).rows[0].n === 24);
const beforeDup = await rowCount('fam-wk-iso-A');
const r1dup = (await db.query(`SELECT public.r5_weekly_assessment_upload($1,$2::jsonb) AS r`, ['fam-wk-iso-A', JSON.stringify(A1)])).rows[0].r;
check('E3', '同一 attempt_id 重复上传幂等：duplicate=true 且不新增记录', r1dup.duplicate === true && (await rowCount('fam-wk-iso-A')) === beforeDup, { rows: beforeDup });
// 内容冲突：同 attempt_id 改一题选项（总分不同 -> ATTEMPT_CONFLICT；这里保持总分相同改两题换位）
const A1conf = JSON.parse(JSON.stringify(A1));
A1conf.rounds[0].answers[0].selected = (A1conf.rounds[0].answers[0].selected + 1) % 3;
A1conf.rounds[0].answers[1].selected = (A1conf.rounds[0].answers[1].selected + 1) % 3;
const confErr = await errOf(db, `SELECT public.r5_weekly_assessment_upload($1,$2::jsonb)`, ['fam-wk-iso-A', JSON.stringify(A1conf)]);
check('E4', '同 attempt_id 内容冲突被拒绝（ATTEMPT_CONFLICT）', /R5_WEEKLY_ATTEMPT_CONFLICT/.test(confErr || ''), confErr);
// 第 2 次：每科 5/6（83.33%），客户端谎报 correct 全 true 不采信
const A2 = payload('wk-iso-1220-five-six-02', 'wk-iso-dev-A-0001', '2026-12-20', '2026-12-13', answersAllCorrect({ cn: [0], ma: [0], en: [0], sc: [0] }), { family: 'fam-wk-iso-A', declareAllCorrect: true });
const r2 = (await db.query(`SELECT public.r5_weekly_assessment_upload($1,$2::jsonb) AS r`, ['fam-wk-iso-A', JSON.stringify(A2)])).rows[0].r;
const a2row = (await db.query(`SELECT record_data AS d FROM public.growth_learning_records WHERE record_id=$1`, ['weekly-assessment:fam-wk-iso-A:wk-iso-1220-five-six-02'])).rows[0].d;
check('E5', '服务端不采信客户端 declared_correct：每科 5/6 判 83.33% 且通过（80% 规则不变）',
  r2.ok === true && Number(a2row.correct) === 20 && Number(a2row.total) === 24 && a2row.passed === true &&
  Number(a2row.accuracy_pct) === 83.3 &&
  a2row.scores.length === 4 && a2row.scores.every(s => Number(s.correct) === 5 && s.passed === true && Number(s.accuracy_pct) === 83.3) &&
  (await db.query(`SELECT count(*)::int AS n FROM public.growth_learning_records WHERE record_id LIKE $1 AND record_data->>'declared_correct'='true' AND record_data->>'correct'='false'`, ['weekly-answer:fam-wk-iso-A:wk-iso-1220-five-six-02:%'])).rows[0].n === 4,
  { rowCorrect: a2row.correct, acc: a2row.accuracy_pct, subj: a2row.scores.map(s => ({ c: s.correct, p: s.accuracy_pct, ok: s.passed })) });
check('E6', '同一天多次挑战保留两条记录，状态按四科最佳计算', r2.status.round_count === 2 &&
  (await db.query(`SELECT count(*)::int AS n FROM public.growth_learning_records WHERE family_id='fam-wk-iso-A' AND record_type='weekly-assessment'`)).rows[0].n === 2);
const tampered = payload('wk-iso-1220-tamper-03', 'wk-iso-dev-A-0001', '2026-12-20', '2026-12-13', answersAllCorrect(), { family: 'fam-wk-iso-A', tamperQuestion: { code: 'cn', i: 0 } });
const tamErr = await errOf(db, `SELECT public.r5_weekly_assessment_upload($1,$2::jsonb)`, ['fam-wk-iso-A', JSON.stringify(tampered)]);
check('E7', '题干篡改被 R5_WEEKLY_QUESTION_MISMATCH 拒绝', /R5_WEEKLY_QUESTION_MISMATCH/.test(tamErr || ''), tamErr);
const wrongWeek = payload('wk-iso-1220-wrongweek-04', 'wk-iso-dev-A-0001', '2026-12-20', '2026-12-06', answersAllCorrect(), { family: 'fam-wk-iso-A' });
const wwErr = await errOf(db, `SELECT public.r5_weekly_assessment_upload($1,$2::jsonb)`, ['fam-wk-iso-A', JSON.stringify(wrongWeek)]);
check('E8', '卷周/考试日错配被 R5_WEEKLY_PAPER_DATE_MISMATCH 拒绝', /R5_WEEKLY_PAPER_DATE_MISMATCH/.test(wwErr || ''), wwErr);
// 未发布卷 12/13（卷周 12/06）在 12/13 当天上传
await setClock(db, '2026-12-13T10:00:00+08:00');
await setClaims(db, 'wk-iso-dev-A-0001');
const rowsA = await rowCount('fam-wk-iso-A');
const unpubDateKey = payload('wk-iso-1213-unpub-05', 'wk-iso-dev-A-0001', '2026-12-13', '2026-12-06', answersAllCorrect(), { family: 'fam-wk-iso-A' });
// 该载荷题目为 week4 题库，但未发布卷在题库查找前即被 UNKNOWN_PAPER 拒绝
const unpubErr = await errOf(db, `SELECT public.r5_weekly_assessment_upload($1,$2::jsonb)`, ['fam-wk-iso-A', JSON.stringify(unpubDateKey)]);
check('E9', '12/13（卷周 12/06）未发布卷上传被 R5_WEEKLY_UNKNOWN_PAPER 拒绝', /R5_WEEKLY_UNKNOWN_PAPER/.test(unpubErr || ''), unpubErr);
check('E10', '未发布拒绝后记录数不变（无 12/13 考试日记录）', (await rowCount('fam-wk-iso-A')) === rowsA &&
  (await db.query(`SELECT count(*)::int AS n FROM public.growth_learning_records WHERE family_id='fam-wk-iso-A' AND record_data->>'exam_date'='2026-12-13'`)).rows[0].n === 0);

/* ---------- F 第 80% 日闸门：低分不通过、提升后通过 ---------- */
await setClock(db, '2026-12-20T10:00:00+08:00');
await setClaims(db, 'wk-iso-dev-B-0001');
const B0 = (await db.query(`SELECT public.r5_weekly_gate_status('fam-wk-iso-B', false, false) AS r`)).rows[0].r;
check('F1', '周日未测评：闸门不放行，原因 WEEKLY_ASSESSMENT_NOT_STARTED',
  B0.allowed === false && B0.study_passed === false && B0.reason === 'WEEKLY_ASSESSMENT_NOT_STARTED' && B0.weekly.state === 'NOT_STARTED' && B0.modules.length === 4 && B0.modules.every(m => m.completed === false),
  { allowed: B0.allowed, reason: B0.reason, state: B0.weekly.state });
// 低分：语文 4/6（66.7%）其余 6/6
const B1p = payload('wk-iso-1220-lowB-0001', 'wk-iso-dev-B-0001', '2026-12-20', '2026-12-13', answersAllCorrect({ cn: [0, 1] }), { family: 'fam-wk-iso-B' });
const B1 = (await db.query(`SELECT public.r5_weekly_assessment_upload($1,$2::jsonb) AS r`, ['fam-wk-iso-B', JSON.stringify(B1p)])).rows[0].r;
check('F2', '语文 4/6=66.7% 上传：服务端判 BELOW_THRESHOLD（不通过）',
  B1.ok === true && B1.status.state === 'BELOW_THRESHOLD' && B1.status.passed === false &&
  B1.status.subjects.find(s => s.subject === '语文').correct === 4 && B1.status.subjects.find(s => s.subject === '语文').passed === false &&
  Number(B1.status.subjects.find(s => s.subject === '语文').accuracy_pct) === 66.7 &&
  B1.status.subjects.filter(s => s.subject !== '语文').every(s => s.correct === 6 && s.passed === true),
  { state: B1.status.state, cn: B1.status.subjects[0] });
const B1gate = (await db.query(`SELECT public.r5_weekly_gate_status('fam-wk-iso-B', false, false) AS r`)).rows[0].r;
check('F3', '低分后周日闸门仍不放行，原因 WEEKLY_ASSESSMENT_BELOW_THRESHOLD',
  B1gate.allowed === false && B1gate.study_passed === false && B1gate.reason === 'WEEKLY_ASSESSMENT_BELOW_THRESHOLD' &&
  B1gate.modules.find(m => m.subject === '语文').completed === false, { reason: B1gate.reason, allowed: B1gate.allowed });
// 第 2 次：语文提升到 5/6（83.33%），其余保持 6/6 -> 四科最佳通过
const B2p = payload('wk-iso-1220-fixB-0002', 'wk-iso-dev-B-0001', '2026-12-20', '2026-12-13', answersAllCorrect({ cn: [0] }), { family: 'fam-wk-iso-B' });
const B2 = (await db.query(`SELECT public.r5_weekly_assessment_upload($1,$2::jsonb) AS r`, ['fam-wk-iso-B', JSON.stringify(B2p)])).rows[0].r;
check('F4', '语文提升到 5/6=83.3%：按四科最佳判 PASSED，且低分旧记录仍保留',
  B2.ok === true && B2.status.state === 'PASSED' && B2.status.passed === true && B2.status.round_count === 2 &&
  B2.status.subjects.find(s => s.subject === '语文').correct === 5 &&
  (await db.query(`SELECT count(*)::int AS n FROM public.growth_learning_records WHERE family_id='fam-wk-iso-B' AND record_type='weekly-assessment'`)).rows[0].n === 2,
  { state: B2.status.state, rounds: B2.status.round_count });
const B2gate = (await db.query(`SELECT public.r5_weekly_gate_status('fam-wk-iso-B', false, false) AS r`)).rows[0].r;
check('F5', '通过后周日闸门放行：WEEKLY_ASSESSMENT_PASSED，4 科模块 completed=true',
  B2gate.allowed === true && B2gate.study_passed === true && B2gate.reason === 'WEEKLY_ASSESSMENT_PASSED' &&
  B2gate.modules.length === 4 && B2gate.modules.every(m => m.completed === true && m.evidence === 'WEEKLY_ASSESSMENT'),
  { reason: B2gate.reason, allowed: B2gate.allowed, study_passed: B2gate.study_passed });
check('F6', '低分记录未被覆盖/删除（历史两条：91.7% 与 95.8%）',
  JSON.stringify((await db.query(`SELECT record_data->>'accuracy_pct' AS a FROM public.growth_learning_records WHERE family_id='fam-wk-iso-B' AND record_type='weekly-assessment' ORDER BY created_at, record_id`)).rows.map(r => r.a).sort()) === JSON.stringify(['91.7', '95.8']),
  (await db.query(`SELECT record_data->>'accuracy_pct' AS a FROM public.growth_learning_records WHERE family_id='fam-wk-iso-B' AND record_type='weekly-assessment' ORDER BY created_at, record_id`)).rows);
// 非周日：周测分支不介入
await setClock(db, '2026-12-19T10:00:00+08:00');
const Bsat = (await db.query(`SELECT public.r5_weekly_gate_status('fam-wk-iso-B', false, false) AS r`)).rows[0].r;
check('F7', '非周日返回核心闸门结果，不附加周测分支', Bsat.reason === 'STUB_WEEKLY_GATE_FIXTURE' && Bsat.weekly === undefined, { reason: Bsat.reason });

/* ---------- G 回滚保护 ---------- */
await setClock(db, '2026-12-20T10:00:00+08:00');
const rowsBeforeRb = await rowCount('fam-wk-iso-A');
await db.exec(rbTxt);
const defRb = (await db.query(`SELECT pg_get_functiondef('public.r5_weekly_answer_key_all()'::regprocedure) AS def`)).rows[0].def;
const keysRb = (await db.query(`SELECT jsonb_object_keys(public.r5_weekly_answer_key_all()) AS k ORDER BY 1`)).rows.map(r => r.k);
check('G1', '回滚后函数定义与生产原快照逐字一致（pg_get_functiondef 字符串相等）', defRb === defBefore, { lenRb: defRb.length, lenBefore: defBefore.length });
check('G2', '回滚后可信题库回到 3 卷，2026-12-13 键消失', JSON.stringify(keysRb) === JSON.stringify(['2026-11-15', '2026-11-22', '2026-11-29']) &&
  (await db.query(`SELECT public.r5_weekly_answer_key('2026-12-13') IS NULL AS nul`)).rows[0].nul === true, keysRb);
check('G3', '回滚不清除已上传的 12/20 业务记录（记录保留 ' + rowsBeforeRb + ' 条）', (await rowCount('fam-wk-iso-A')) === rowsBeforeRb, { rows: rowsBeforeRb });
await setClaims(db, 'wk-iso-dev-A-0001');
const postRbErr = await errOf(db, `SELECT public.r5_weekly_assessment_upload($1,$2::jsonb)`, ['fam-wk-iso-A', JSON.stringify(payload('wk-iso-1220-postrb-06', 'wk-iso-dev-A-0001', '2026-12-20', '2026-12-13', answersAllCorrect(), { family: 'fam-wk-iso-A' }))]);
check('G4', '回滚后新 12/20 上传被 UNKNOWN_PAPER 拒绝（不新增记录）', /R5_WEEKLY_UNKNOWN_PAPER/.test(postRbErr || '') && (await rowCount('fam-wk-iso-A')) === rowsBeforeRb, postRbErr);
// 回滚后可再次前滚（幂等恢复）
await db.exec(candTxt);
const keysRe = (await db.query(`SELECT jsonb_object_keys(public.r5_weekly_answer_key_all()) AS k ORDER BY 1`)).rows.map(r => r.k);
check('G5', '回滚后可再次前滚，4 卷恢复且定义一致', JSON.stringify(keysRe) === JSON.stringify(['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-13']) &&
  (await db.query(`SELECT pg_get_functiondef('public.r5_weekly_answer_key_all()'::regprocedure) AS def`)).rows[0].def === defAfter);

const bad = CHECKS.filter(c => !c.pass);
const evidence = {
  generated_at: new Date().toISOString(),
  candidate: 'db/candidates/20261216_r5_weekly_dec_paper_20261213.sql',
  rollback: ROLLBACK,
  engine: 'PGlite (isolated PostgreSQL, no production connection)',
  isolation_notes: [
    'pg_catalog.clock_timestamp() overridden only inside isolated DB to simulate 2026-12-13 / 2026-12-19 / 2026-12-20 (Asia/Shanghai)',
    'r5_gate_status_core is a minimal stub for non-weekly core fields; r5_weekly_gate_status is production definition',
    'all weekly functions are exact production pg_get_functiondef snapshots (db/isolated/weekly_fixtures/)',
    'minimal business-table column subsets created for isolated DB only'
  ],
  total: CHECKS.length,
  passed: CHECKS.length - bad.length,
  failed: bad.length,
  checks: CHECKS
};
fs.writeFileSync(OUT, JSON.stringify(evidence, null, 2), 'utf8');
console.log('\nRESULT ' + evidence.passed + '/' + evidence.total + (bad.length ? ' FAILED' : ' ALL_OK'));
console.log('EVIDENCE ' + OUT);
await db.close();
process.exit(bad.length ? 1 : 0);
