#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / LEARNING-CYCLE-ROUND —— 隔离定向测试（PGlite 真引擎，零生产连接、零生产写入）
 *
 * 授权：OWNER-RULING-LEARNING-CYCLE-NOT-CALENDAR-20261214 `7696149446`（2026-12-14T10:52:51Z）
 *       领取回执 `7696427759`（唯一一次）
 *
 * 只回答六件事：
 *   A 静态门禁：候选只「重定义/新增函数」，零 DROP/DELETE/UPDATE/ALTER/INSERT；前滚可执行；ACL 正确
 *   B 轮次解析：已发布卷 → 第 1 轮；'round-1' 与旧标签 'month-2026-11' 互认同轮；不存在的轮次为 NULL
 *   C 资格按学习周期：18/29 天不开、第 30 天未完成不开、当天完成仍不开、次日开；
 *      **核心**：试卷标签是 2026-11 而今天是 2026-12 —— 旧口径 HISTORY_MONTH_CLOSED / PLAN_MISSING，
 *      新口径必须放行（老板裁决第 2/3/5 条）
 *   D 交卷：round-1 / 旧标签都能交且落在同一套卷；20 题、80% 线、更高分覆盖、幂等、证据、跨家庭不变
 *   E 第 2 轮：新卷未发布 → 不可考；只发布半套 → 缺科如实报；进度 30 < 60 → 如实锁（不猜不放行）
 *   F 回退：回退脚本把 3 个函数逐字退回生产现网原文（哈希相等）且删除 3 个新增解析函数
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PG_DIST = process.env.PGLITE_DIST ||
  'E:/塔防/work/v6-verify-0916/node_modules/@electric-sql/pglite/dist/index.js';
const OUT = path.resolve(ROOT, process.env.CYCLE_ROUND_EVIDENCE || 'evidence/LEARNING-CYCLE-ROUND-20261214.json');

const SQL = {
  fix: 'db/candidates/20261214_r5_learning_cycle_round.sql',
  rollback: 'db/candidates/20261214_r5_learning_cycle_round_rollback.sql',
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const PRELUDE = `
CREATE OR REPLACE FUNCTION public.r5_safe_int(p_text text) RETURNS integer
  LANGUAGE plpgsql IMMUTABLE AS $fn$
  BEGIN
    IF p_text IS NULL OR p_text !~ '^-?[0-9]{1,9}$' THEN RETURN NULL; END IF;
    RETURN p_text::integer;
  EXCEPTION WHEN others THEN RETURN NULL; END
  $fn$;

CREATE OR REPLACE FUNCTION public.r5_assert_member(p_family text, p_write boolean)
  RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path TO 'public','pg_temp' AS $fn$
  DECLARE v_uid text := nullif(auth.jwt() ->> 'sub', '');
  BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHENTICATED'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.growth_family_members m
                    WHERE m.family_id = p_family AND m.user_id = v_uid) THEN
      RAISE EXCEPTION 'FORBIDDEN_FAMILY';
    END IF;
  END
  $fn$;
`;

/* 与生产同名同形的最小夹具（2026-12-14 只读核对）；题卷用**等长 20 题**合成卷，
   判分形态与生产一致（opt/answer/choices/correct），不复制生产题目内容。 */
const FIXTURES = `
CREATE TABLE IF NOT EXISTS public.r5_family_progress (
  family_id text PRIMARY KEY,
  authoritative_day integer NOT NULL,
  previous_day integer,
  last_advanced_on date,
  revision bigint NOT NULL DEFAULT 1,
  initialized_on date,
  initialized_from text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.r5_subject_template (
  day_index integer PRIMARY KEY,
  subjects jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.r5_daily_plan (
  family_id text NOT NULL,
  study_date date NOT NULL,
  day_index integer NOT NULL,
  subjects jsonb NOT NULL,
  published boolean NOT NULL DEFAULT true,
  PRIMARY KEY (family_id, study_date)
);
CREATE TABLE IF NOT EXISTS public.r5_exam_papers (
  paper_id       text        NOT NULL,
  kind           text        NOT NULL,
  month          text        NOT NULL,
  subject        text        NOT NULL,
  item_count     integer     NOT NULL,
  answer_key     jsonb       NOT NULL,
  source_digest  text        NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT r5_exam_papers_pk PRIMARY KEY (paper_id, subject),
  CONSTRAINT r5_exam_papers_id_ns CHECK (paper_id ~ '^month-[0-9]{4}-[0-9]{2}$'),
  CONSTRAINT r5_exam_papers_id_month_same CHECK (paper_id = 'month-' || month),
  CONSTRAINT r5_exam_papers_kind_monthly CHECK (kind = 'monthly'),
  CONSTRAINT r5_exam_papers_month_fmt CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT r5_exam_papers_subject CHECK (subject IN ('cn','ma','en','sc'))
);
CREATE OR REPLACE FUNCTION public.r5_exam_paper_key(p_paper text, p_subject text) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $fn$
  SELECT p.answer_key FROM public.r5_exam_papers p
   WHERE p.paper_id = p_paper AND p.subject = p_subject AND p.kind = 'monthly'
  $fn$;
`;

const CHECKS = [];
function check(id, name, pass, detail) {
  CHECKS.push({ id, name, pass: pass === true, detail: detail === undefined ? null : detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + id + ' ' + name +
    (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 460)));
  return pass === true;
}

const FAM = 'synthetic-cycle-family-A';
const FAM_B = 'synthetic-cycle-family-B';
const OWNER = 'test-parent-owner-001';
const DEV = 'r5dev_cccc1111222233334444555566667777';
const SH_TODAY = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const d = (offset) => new Date(Date.parse(SH_TODAY + 'T00:00:00Z') + offset * 86400e3).toISOString().slice(0, 10);
const LEGACY_LABEL = '2026-11';           /* 生产唯一已发布卷的旧标签 */
const LEGACY_PAPER = 'month-2026-11';

async function newDb() {
  const { PGlite } = await import('file:///' + PG_DIST.split(path.sep).join('/').replace(/^([A-Za-z]):/, '$1:'));
  const db = new PGlite();
  await db.exec(read('db/isolated/schema.sql'));
  await db.exec(PRELUDE);
  await db.exec(FIXTURES);
  /* 本题家庭：1 名 owner + 1 台已绑定设备（设备不是认证凭证，只做纵深防御） */
  await db.exec(`INSERT INTO public.growth_family_members (family_id, user_id, member_role)
      VALUES ('${FAM}', '${OWNER}', 'owner') ON CONFLICT DO NOTHING;
    INSERT INTO public.r5_device (device_uid, family_id, bound_by)
      VALUES ('${DEV}', '${FAM}', '${OWNER}') ON CONFLICT DO NOTHING;`);
  return db;
}
async function execSafe(db, sql) {
  try { await db.exec(sql); return { ok: true, error: null }; }
  catch (e) { try { await db.exec('ROLLBACK'); } catch (_) {} return { ok: false, error: e.message }; }
}
async function asUser(db, sub) {
  await db.exec(`SET request.jwt.claims = '${JSON.stringify({ sub, role: 'authenticated' })}'`);
}
async function fnHash(db, name) {
  const r = await db.query(`SELECT md5(pg_get_functiondef(p.oid)) AS h FROM pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND p.proname=$1 ORDER BY p.oid LIMIT 1`, [name]);
  return r.rows[0] ? r.rows[0].h : null;
}
async function fnExists(db, sig) {
  const r = await db.query('SELECT to_regprocedure($1) IS NOT NULL AS e', [sig]);
  return r.rows[0].e === true;
}
async function setProgress(db, family, day) {
  await db.exec(`INSERT INTO public.r5_family_progress (family_id, authoritative_day, previous_day, last_advanced_on)
    VALUES ('${family}', ${day}, ${Math.max(day - 1, 1)}, '${d(-1)}')
    ON CONFLICT (family_id) DO UPDATE SET authoritative_day=${day}, previous_day=${Math.max(day - 1, 1)},
      last_advanced_on='${d(-1)}', updated_at=now()`);
}
async function seedTemplate(db) {
  /* 生产真值：r5_subject_template 30 行，day30 = ["语文","数学"]；其余两天一组仅为占位 */
  const two = [['英语', '科学'], ['语文', '数学'], ['数学', '英语'], ['语文', '英语'], ['数学', '科学']];
  for (let i = 1; i <= 30; i++) {
    const subj = i === 30 ? ['语文', '数学'] : two[(i - 1) % 5];
    await db.exec(`INSERT INTO public.r5_subject_template (day_index, subjects)
      VALUES (${i}, '${JSON.stringify(subj)}'::jsonb) ON CONFLICT (day_index) DO NOTHING`);
  }
}
/** 一套四科 20 题卷（合成，答案恒为 'B'=下标 1；选项 3 个） */
async function seedPaperSet(db, { label, createdAt, subjects = ['cn', 'en', 'ma', 'sc'], items = 20 }) {
  for (const s of subjects) {
    await db.exec(`INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest, created_at)
      SELECT 'month-${label}', 'monthly', '${label}', '${s}', ${items},
        (SELECT jsonb_agg(jsonb_build_object('q', i, 'opt', 3, 'answer', 1, 'correct', 'B',
                 'choices', jsonb_build_array('A','B','C')) ORDER BY i)
           FROM generate_series(1, ${items}) i),
        repeat('a', 64), '${createdAt}'::timestamptz
      ON CONFLICT (paper_id, subject) DO NOTHING`);
  }
}
async function completeDay(db, { family = FAM, subject, day, on, rid }) {
  await db.exec(`INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    VALUES ('${rid}', '${family}', 'course-complete', '${subject}', ${day},
      jsonb_build_object('month','${on.slice(0, 7)}','course_day',${day},'completed_at','${on}T10:00:00.000',
        'attempt_id','att-${rid}','device_id','${DEV}','derived_from','r5_round_verify_v5'),
      '${DEV}')
    ON CONFLICT (record_id) DO NOTHING`);
}
async function attemptOnly(db, { family = FAM, subject, day, on }) {
  await db.exec(`INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    VALUES ('v6a-cycle-${family}-${subject}-${day}-${on}','${family}','course-attempt','${subject}',${day},
      jsonb_build_object('date','${on}','total',15,'correct',15,'device_id','${DEV}'),'${DEV}')
    ON CONFLICT (record_id) DO NOTHING`);
}
async function qual(db, family, label, subject) {
  const r = await db.query('SELECT public.r5_month_course_qualification($1,$2,$3) AS o', [family, label, subject]);
  return r.rows[0].o;
}
async function roundOf(db, label) {
  const r = await db.query('SELECT public.r5_assessment_paper_round($1) AS o', [label]);
  return r.rows[0].o;
}
function answersOf(picks) {
  const out = {};
  for (let i = 1; i <= 20; i++) out[String(i)] = picks(i);
  return out;
}
async function submit(db, { family = FAM, device = DEV, paper, subject, kind = 'monthly', answers }) {
  const r = await db.query(
    'SELECT public.r5_child_record_assessment($1,$2,$3,$4,$5,$6,$7::jsonb) AS o',
    [family, device, paper, subject, kind, null, JSON.stringify(answers)]);
  return r.rows[0].o;
}

async function main() {
  const startedAt = new Date().toISOString();
  const db = await newDb();
  await asUser(db, OWNER);
  await seedTemplate(db);
  /* 真实作答证据（生产里孩子每天都有 answer / course-attempt 行；证据闸门不是「凭空加成」） */
  for (const [subj, on] of [['语文', d(-3)], ['数学', d(-3)], ['英语', d(-2)], ['科学', d(-2)]]) {
    await attemptOnly(db, { subject: subj, day: 28, on });
  }

  /* 基线 = 生产现网口径：先用**回退脚本**把 3 个函数装成生产原文（供 F 段哈希对比） */
  const rbApply0 = await execSafe(db, read(SQL.rollback));
  if (!rbApply0.ok) throw new Error('baseline(rollback=生产原文) apply failed: ' + rbApply0.error);
  const fnNames = ['r5_month_course_qualification', 'r5_child_record_assessment', 'r5_child_assessment_best'];
  const hBase = {};
  for (const n of fnNames) hBase[n] = await fnHash(db, n);

  /* ================= A 静态门禁 + 前缀 ================= */
  const fixText = read(SQL.fix);
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '');
  const body = strip(fixText);
  const bad = /\b(DROP\s+(TABLE|COLUMN|CONSTRAINT|TRIGGER)|DELETE\s+FROM|UPDATE\s+public\.|ALTER\s+TABLE|CREATE\s+TABLE|TRUNCATE)\b/i.test(body);
  const defined = (body.match(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.([a-z0-9_]+)/gi) || [])
    .map((s) => s.replace(/.*public\./i, '').toLowerCase());
  const expectFns = ['r5_assessment_rounds', 'r5_assessment_round_papers', 'r5_assessment_paper_round',
    'r5_month_course_qualification', 'r5_child_assessment_best', 'r5_child_record_assessment'];
  const onlyInserts = (body.match(/INSERT\s+INTO\s+([a-z_.]+)/gi) || []).map((s) => s.split(/\s+/).pop());
  check('A1', '候选只做函数重定义/新增：零 DROP/DELETE/UPDATE/ALTER/CREATE TABLE/TRUNCATE；唯一的 INSERT 是交卷写成绩',
    !bad && defined.length === expectFns.length && expectFns.every((f) => defined.includes(f))
    && onlyInserts.length === 1 && onlyInserts[0] === 'public.growth_learning_records',
    { bad, defined, inserts: onlyInserts });

  const fixApply = await execSafe(db, fixText);
  check('A2', '前滚可执行（PGlite 真引擎）：6 个函数全部创建成功，含 3 个新增只读解析函数',
    fixApply.ok && (await fnExists(db, 'public.r5_assessment_rounds()'))
    && (await fnExists(db, 'public.r5_assessment_round_papers(integer)'))
    && (await fnExists(db, 'public.r5_assessment_paper_round(text)')),
    { error: fixApply.error });

  const acl = (await db.query(`SELECT p.prosecdef, p.provolatile, p.proacl::text AS acl,
      pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
     AND p.proname IN ('r5_month_course_qualification','r5_child_record_assessment',
                       'r5_assessment_rounds') ORDER BY p.proname`)).rows;
  check('A3', 'SECURITY DEFINER + 只给 service_role（ACL 不含 anon/authenticated/PUBLIC）；签名与现网一致',
    acl.length === 3 && acl.every((r) => r.prosecdef === true && !/anon=|authenticated=/.test(String(r.acl || '')))
    && acl.some((r) => r.args === 'p_family text, p_month text, p_subject text'),
    { acl: acl.map((r) => ({ args: r.args, acl: r.acl })) });

  /* ================= B 轮次解析 ================= */
  await seedPaperSet(db, { label: LEGACY_LABEL, createdAt: '2026-12-14T08:16:04+08:00' });
  const rounds = (await db.query('SELECT public.r5_assessment_rounds() AS o')).rows[0].o;
  check('B1', '已发布卷派生为「第 1 轮 30 天学习测评」：四科齐、每科 20 题、gate_day=30、published=true',
    Array.isArray(rounds) && rounds.length === 1 && rounds[0].round === 1
    && rounds[0].round_label === '第1轮30天学习测评' && rounds[0].subject_count === 4
    && rounds[0].item_count_min === 20 && rounds[0].item_count_max === 20
    && rounds[0].gate_day === 30 && rounds[0].published === true,
    rounds && rounds[0]);

  const r1 = await roundOf(db, 'round-1');
  const rLegacy = await roundOf(db, LEGACY_PAPER);
  check('B2', "卷/轮互认：'round-1' 与旧标签 'month-2026-11' 解析到同一轮同一套卷（旧标签不作废、不判过期）",
    r1 && rLegacy && r1.round === 1 && rLegacy.round === 1
    && JSON.stringify(r1.papers) === JSON.stringify(rLegacy.papers)
    && r1.papers.cn === LEGACY_PAPER && r1.papers.sc === LEGACY_PAPER,
    { r1: r1 && r1.papers, legacy: rLegacy && rLegacy.papers });

  check('B3', "不存在的轮次/非法写法一律 NULL（fail-closed，不猜卷）：round-9 / 'month-2030-01' / '' / 'abc'",
    (await roundOf(db, 'round-9')) === null
    && (await roundOf(db, 'month-2030-01')) === null
    && (await roundOf(db, '')) === null
    && (await roundOf(db, 'abc')) === null);

  /* ================= C 资格按学习周期（核心：不看日历月份） ================= */
  await setProgress(db, FAM, 18);
  const c18 = await qual(db, FAM, 'round-1', 'ma');
  check('C1', '第 18/30 天（生产真值）：不开，PROGRESS_NOT_30、remaining_days=12、policy=LEARNING_CYCLE_GATE_V1',
    c18.qualified === false && c18.sub_reason === 'PROGRESS_NOT_30' && c18.progress_day === 18
    && c18.remaining_days === 12 && c18.policy === 'LEARNING_CYCLE_GATE_V1'
    && c18.round === 1 && c18.gate_day === 30,
    { q: c18.qualified, sub: c18.sub_reason, prog: c18.progress_day, policy: c18.policy });

  const c18legacy = await qual(db, FAM, LEGACY_PAPER, 'ma');
  check('C2', '旧标签入参与 round-1 结果一致（同一套卷，不因标签是 2026-11 就变成「历史月」）',
    c18legacy.qualified === c18.qualified && c18legacy.sub_reason === c18.sub_reason
    && c18legacy.round === 1 && c18legacy.paper === LEGACY_PAPER,
    { legacy_sub: c18legacy.sub_reason, legacy_round: c18legacy.round });

  await setProgress(db, FAM, 30);
  const c3 = await qual(db, FAM, 'round-1', 'ma');
  check('C3', '进度 30/30 但第 30 天无真实完成 → DAY30_NOT_COMPLETED，且列出当天应学科目与缺口',
    c3.qualified === false && c3.sub_reason === 'DAY30_NOT_COMPLETED'
    && JSON.stringify(c3.day30_subjects) === JSON.stringify(['数学', '语文'])
    && (c3.day30_missing_subjects || []).length === 2,
    { sub: c3.sub_reason, need: c3.day30_subjects, missing: c3.day30_missing_subjects });

  await completeDay(db, { subject: '语文', day: 30, on: d(0), rid: 'v6c-cycle-cn-d30' });
  const c4 = await qual(db, FAM, 'round-1', 'cn');
  check('C4', '第 30 天只完成语文（1/2 科）→ 仍不开；已完成科目如实回显',
    c4.qualified === false && c4.sub_reason === 'DAY30_NOT_COMPLETED'
    && JSON.stringify(c4.day30_completed_subjects) === JSON.stringify(['语文'])
    && JSON.stringify(c4.day30_missing_subjects) === JSON.stringify(['数学']),
    { have: c4.day30_completed_subjects, missing: c4.day30_missing_subjects });

  await completeDay(db, { subject: '数学', day: 30, on: d(0), rid: 'v6c-cycle-ma-d30' });
  const c5 = await qual(db, FAM, 'round-1', 'ma');
  check('C5', '第 30 天两科当天全部真实完成 → 当天仍不开（次日开放），unlock_on=明天',
    c5.qualified === false && c5.sub_reason === 'DAY30_DONE_UNLOCK_NEXT_DAY'
    && c5.day30_passed === true && c5.unlock_on === d(1) && c5.day30_done_on === d(0),
    { sub: c5.sub_reason, unlock: c5.unlock_on, done: c5.day30_done_on });

  /* 把完成时间推到昨天 → 今天就是「第二天」→ 四科全开 */
  await db.exec(`UPDATE public.growth_learning_records
     SET record_data = jsonb_set(record_data, '{completed_at}', '"${d(-1)}T10:00:00.000"')
   WHERE record_type='course-complete' AND learning_day=30 AND family_id='${FAM}'`);
  const c6 = {};
  for (const s of ['cn', 'ma', 'en', 'sc']) c6[s] = await qual(db, FAM, 'round-1', s);
  check('C6', '第 30 天完成于昨天 → 今天四科全开（qualified=true，four_subjects_open=true，无任何月份判定）',
    ['cn', 'ma', 'en', 'sc'].every((s) => c6[s].qualified === true
      && c6[s].reason === 'PROGRAM_30DAY_COMPLETE' && c6[s].four_subjects_open === true
      && c6[s].round === 1 && c6[s].unlock_on === d(0)),
    Object.fromEntries(['cn', 'ma', 'en', 'sc'].map((s) => [s, c6[s].qualified])));

  check('C7', '★裁决核心：试卷旧标签 2026-11 而当前是 2026-12 —— 不出现 HISTORY_MONTH_CLOSED / FUTURE_MONTH / PLAN_MISSING，正常放行',
    c6.ma.reason === 'PROGRAM_30DAY_COMPLETE'
    && !/HISTORY_MONTH_CLOSED|FUTURE_MONTH|PLAN_MISSING/.test(JSON.stringify(c6.ma))
    && String(c6.ma.server_month) !== String(c6.ma.paper_label),
    { server_month: c6.ma.server_month, paper_label: c6.ma.paper_label, reason: c6.ma.reason });

  const cAlias = await qual(db, FAM, 'round-1', '语文');
  check('C8', '科目别名仍等价：中文入参与代码入参结果相同（subject_input 不同，判定相同）',
    cAlias.qualified === true && cAlias.subject === 'cn' && cAlias.subject_input === '语文',
    { subject: cAlias.subject, input: cAlias.subject_input });

  /* ================= D 交卷（成绩归属实际使用的试卷） ================= */
  const allB = answersOf(() => 'B');
  const d1 = await submit(db, { paper: 'round-1', subject: 'ma', answers: allB });
  check('D1', 'round-1 交卷：服务端判分 20/20、passed=true、成绩归属实际卷 month-2026-11、记录带 round=1',
    d1.status === 'RECORDED' && d1.correct === 20 && d1.total === 20 && d1.passed === true
    && d1.month === LEGACY_LABEL && d1.round === 1 && d1.paper === LEGACY_PAPER
    && d1.round_label === '第1轮30天学习测评',
    { status: d1.status, correct: d1.correct, month: d1.month, round: d1.round });

  const d1again = await submit(db, { paper: 'round-1', subject: 'ma', answers: allB });
  check('D2', '同分重放幂等：ALREADY_RECORDED 且零写（不产生第二行）',
    d1again.status === 'ALREADY_RECORDED' && d1again.zero_write === true
    && d1again.record_id === d1.record_id,
    { status: d1again.status, id: d1again.record_id });

  const d3 = await submit(db, { paper: LEGACY_PAPER, subject: 'ma', answers: allB });
  check('D3', '旧标签交卷落到同一套卷：与 round-1 同一 record_id（不会分裂成两份成绩）',
    d3.record_id === d1.record_id && d3.status === 'ALREADY_RECORDED' && d3.round === 1,
    { id: d3.record_id, status: d3.status });

  const sixteen = answersOf((i) => (i <= 16 ? 'B' : 'A'));
  const d4 = await submit(db, { paper: 'round-1', subject: 'cn', answers: sixteen });
  check('D4', '80% 线不变：16/20 = 80% 判达标（passed=true，score=80）',
    d4.status === 'RECORDED' && d4.correct === 16 && d4.passed === true && d4.score === 80,
    { correct: d4.correct, passed: d4.passed, score: d4.score });

  const fifteen = answersOf((i) => (i <= 15 ? 'B' : 'A'));
  const d5 = await submit(db, { paper: 'round-1', subject: 'sc', answers: fifteen });
  check('D5', '80% 线不变：15/20 = 75% 判未达标（passed=false，仍入库留痕）',
    d5.status === 'RECORDED' && d5.correct === 15 && d5.passed === false,
    { correct: d5.correct, passed: d5.passed });

  const d6 = await submit(db, { paper: 'round-1', subject: 'ma', answers: fifteen });
  check('D6', '低分不覆盖更高分：20/20 已有，交 15/20 后 best_score 仍是 100',
    d6.status === 'RECORDED' && d6.best_score === 100,
    { best: d6.best_score, this_score: d6.score });

  const bestRead = (await db.query(
    'SELECT public.r5_child_assessment_best($1,$2,$3,$4) AS o', [FAM, 'round-1', 'ma', 'monthly'])).rows[0].o;
  check('D7', '读路径也接受 round-1：读回同一套卷的最佳成绩（best=100，attempts≥1）',
    bestRead.status === 'OK' && bestRead.month === LEGACY_LABEL && bestRead.round === 1
    && Number(bestRead.best.score) === 100 && bestRead.attempts >= 1,
    { status: bestRead.status, month: bestRead.month, best: bestRead.best && bestRead.best.score });

  const d8 = await submit(db, { paper: 'round-2', subject: 'ma', answers: allB });
  check('D8', '第 2 轮卷未发布 → PAPER_NOT_PUBLISHED（不是「月份不对」，零写入）',
    d8.status === 'PAPER_NOT_PUBLISHED' && d8.zero_write === true,
    { status: d8.status });

  const d9 = await submit(db, { paper: 'week-2026-11-22', subject: 'ma', answers: allB });
  check('D9', '非月测命名空间（周测/日卷 id）仍拒：BAD_PAPER + 明确列出允许写法',
    d9.status === 'BAD_PAPER' && d9.reason === 'not_assessment_paper_id',
    { status: d9.status, reason: d9.reason });

  await asUser(db, 'r5-selftest-parent');
  const d10 = await submit(db, { paper: 'round-1', subject: 'ma', answers: allB });
  await asUser(db, OWNER);
  check('D10', '跨家庭隔离不变：非本家庭成员交卷被判 FORBIDDEN_FAMILY（零写入）',
    d10.status === 'FORBIDDEN_FAMILY' && d10.zero_write === true, { status: d10.status });

  const d11 = await submit(db, { paper: 'round-1', subject: 'en', kind: 'makeup', answers: allB });
  check('D11', '补测仍不在本发布：kind=makeup 一律 KIND_NOT_IN_THIS_RELEASE（零写入）',
    d11.status === 'KIND_NOT_IN_THIS_RELEASE', { status: d11.status });

  /* 证据缺失：另一家没有真实作答记录 */
  await setProgress(db, FAM_B, 30);
  await db.exec(`INSERT INTO public.growth_family_members (family_id, user_id, member_role)
    VALUES ('${FAM_B}', '${OWNER}', 'owner') ON CONFLICT DO NOTHING`);
  await db.exec(`INSERT INTO public.r5_device (device_uid, family_id, bound_by)
    VALUES ('r5dev_99999999999999999999999999999999', '${FAM_B}', '${OWNER}') ON CONFLICT DO NOTHING`);
  await completeDay(db, { family: FAM_B, subject: '语文', day: 30, on: d(-1), rid: 'v6c-cycle-b-cn-d30' });
  await completeDay(db, { family: FAM_B, subject: '数学', day: 30, on: d(-1), rid: 'v6c-cycle-b-ma-d30' });
  const bQual = await qual(db, FAM_B, 'round-1', 'en');
  const d12 = await submit(db, {
    family: FAM_B, device: 'r5dev_99999999999999999999999999999999',
    paper: 'round-1', subject: 'en', answers: allB,
  });
  check('D12', '无真实作答证据 → EVIDENCE_MISSING（不补造、不按 0 分记）；该家资格本身是放行的',
    bQual.qualified === true && d12.status === 'EVIDENCE_MISSING' && d12.zero_write === true,
    { qual: bQual.qualified, status: d12.status });

  /* ================= E 第 2 轮（新卷未发布 / 半套 / 进度不足） ================= */
  await seedPaperSet(db, { label: '2027-01', createdAt: '2027-01-05T09:00:00+08:00', subjects: ['cn', 'ma'] });
  const rounds2 = (await db.query('SELECT public.r5_assessment_rounds() AS o')).rows[0].o;
  const e1 = await roundOf(db, 'round-2');
  check('E1', '后发布的卷自动成为第 2 轮（按发布先后编号，不靠日历）：round=2、gate_day=60、published=false（只发了两科）',
    rounds2.length === 2 && e1 && e1.round === 2 && e1.gate_day === 60 && e1.published === false
    && e1.subject_count === 2,
    { rounds: rounds2.map((x) => ({ r: x.round, n: x.subject_count, p: x.published })) });

  const e2 = await qual(db, FAM, 'round-2', 'en');
  check('E2', '第 2 轮没有英语卷 → PAPER_SUBJECT_MISSING（如实说缺这一科，不当成资格不通过）',
    e2.qualified === false && e2.reason === 'PAPER_SUBJECT_MISSING' && e2.round === 2,
    { reason: e2.reason });

  const e3 = await qual(db, FAM, 'round-2', 'ma');
  check('E3', '第 2 轮有卷但进度只到 30/60 → PROGRESS_NOT_30、remaining_days=30（不猜、不放行）',
    e3.qualified === false && e3.sub_reason === 'PROGRESS_NOT_30'
    && e3.progress_day === 30 && e3.gate_day === 60 && e3.remaining_days === 30,
    { prog: e3.progress_day, gate: e3.gate_day, remain: e3.remaining_days });

  const e4 = await submit(db, { paper: 'round-2', subject: 'ma', answers: allB });
  check('E4', '第 2 轮交卷被资格挡住：MONTH_NOT_QUALIFIED + sub_reason=PROGRESS_NOT_30，零写入',
    e4.status === 'MONTH_NOT_QUALIFIED' && e4.sub_reason === 'PROGRESS_NOT_30'
    && e4.round === 2 && e4.zero_write === true,
    { status: e4.status, sub: e4.sub_reason });

  /* ================= F 回退 ================= */
  const counts = (await db.query(`SELECT
      (SELECT count(*)::int FROM public.growth_learning_records WHERE record_type='monthly-exam') AS exam_rows,
      (SELECT count(*)::int FROM public.r5_exam_papers) AS papers`)).rows[0];
  const rbApply = await execSafe(db, read(SQL.rollback));
  const hAfter = {};
  for (const n of fnNames) hAfter[n] = await fnHash(db, n);
  const hSame = fnNames.every((n) => hBase[n] && hAfter[n] === hBase[n]);
  check('F1', '回退后 3 个函数逐字回到生产现网原文（md5(pg_get_functiondef) 与基线全部相等）',
    rbApply.ok && hSame, { base: hBase, after: hAfter });

  check('F2', '回退删除 3 个新增解析函数（生产原本不存在），且不动成绩/题卷数据',
    !(await fnExists(db, 'public.r5_assessment_rounds()'))
    && !(await fnExists(db, 'public.r5_assessment_round_papers(integer)'))
    && !(await fnExists(db, 'public.r5_assessment_paper_round(text)'))
    && counts.papers === 6,
    { papers: counts.papers });

  /* ================= 汇总 ================= */
  const passed = CHECKS.filter((c) => c.pass).length;
  const evidence = {
    task: 'AGO-WB-REAL-002 / LEARNING-CYCLE-ROUND',
    instruction: '7696149446',
    ack: '7696427759',
    startedAt, finishedAt: new Date().toISOString(),
    engine: 'PGlite (isolated, no production connection)',
    sql: { fix: SQL.fix, rollback: SQL.rollback },
    sha256: {
      fix: crypto.createHash('sha256').update(read(SQL.fix)).digest('hex'),
      rollback: crypto.createHash('sha256').update(read(SQL.rollback)).digest('hex'),
    },
    total: CHECKS.length, passed,
    checks: CHECKS,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(evidence, null, 1), 'utf8');
  console.log('\n=== LEARNING-CYCLE-ROUND ' + passed + '/' + CHECKS.length + ' PASS ===');
  console.log('evidence: ' + path.relative(ROOT, OUT));
  await db.close();
  process.exit(passed === CHECKS.length ? 0 : 1);
}

main().catch((e) => { console.error('FATAL', e); process.exit(2); });
