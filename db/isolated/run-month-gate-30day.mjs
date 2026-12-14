#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / PROGRAM-30DAY-GATE —— 隔离定向测试（PGlite 真引擎，零生产连接）
 *
 * 授权：OWNER-RULING-SIMPLE-30DAY-GATE-20261214 `7691820639`（2026-12-14T08:06:17Z）
 *       领取回执 `7692230237`（唯一一次）
 *
 * 只回答五件事（不重跑 80 题、不重验发布清单、不碰生产、不碰碎片/赛车）：
 *   A 现网口径 → 新口径的门槛替换：原来 PLAN_MISSING（12 月无月计划）/ 逐日覆盖 不再参与判定
 *   B 30/30 门槛：第 18 天（生产真值）/ 第 29 天 → 不开；第 30 天未真实完成 → 不开；
 *      第 30 天真实完成当天 → 仍不开（「第二天」）；次日 → 四科全开
 *   C 不伪造：家长放行 / 只学第 29 天 / 只有 attempt 无 course-complete → 一律不开
 *   D 边界：重复请求幂等且零写；跨零点边界恰在 +1 天；会话时区不影响（日期固定取 Asia/Shanghai）；
 *      家庭隔离；模板缺失走日计划兜底；月卷归属（只允许当前月或 30/30 完成当月）
 *   E 回退：rollback 后资格函数指纹逐字回到现网口径
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PG_DIST = process.env.PGLITE_DIST ||
  'E:/塔防/work/v6-verify-0916/node_modules/@electric-sql/pglite/dist/index.js';
const OUT = path.resolve(ROOT, process.env.GATE_30DAY_EVIDENCE || 'evidence/PROGRAM-30DAY-GATE-20261214.json');

const SQL = {
  aliasFix: 'db/candidates/20261214_r5_subject_alias_fix.sql',       /* 现网等价口径（基线） */
  fix: 'db/candidates/20261214_r5_month_gate_30day.sql',             /* 本轮候选 */
  rollback: 'db/candidates/20261214_r5_month_gate_30day_rollback.sql',
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* 夹具表：与生产**同名同形**（2026-12-14 只读核对 information_schema 得到），仅隔离库内创建。
   r5_family_progress  —— 服务端权威学习进度日（前端「学习第 X/30 天」）
   r5_subject_template  —— 课程日序号 → 当天安排科目（30 行）
   r5_daily_plan        —— 每日发布计划（模板缺失时的兜底来源） */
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
CREATE TABLE IF NOT EXISTS public.r5_course_month_plan (
  month text NOT NULL, subject text NOT NULL, day integer NOT NULL,
  PRIMARY KEY (month, subject, day)
);
CREATE TABLE IF NOT EXISTS public.r5_daily_plan (
  family_id text NOT NULL,
  study_date date NOT NULL,
  day_index integer NOT NULL,
  subjects jsonb NOT NULL,
  published boolean NOT NULL DEFAULT true,
  PRIMARY KEY (family_id, study_date)
);
`;

const PRELUDE = `
CREATE OR REPLACE FUNCTION public.r5_safe_int(p_text text) RETURNS integer
  LANGUAGE plpgsql IMMUTABLE AS $fn$
  BEGIN
    IF p_text IS NULL OR p_text !~ '^-?[0-9]{1,9}$' THEN RETURN NULL; END IF;
    RETURN p_text::integer;
  EXCEPTION WHEN others THEN RETURN NULL; END
  $fn$;
`;

const CHECKS = [];
function check(id, name, pass, detail) {
  CHECKS.push({ id, name, pass: pass === true, detail: detail === undefined ? null : detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + id + ' ' + name +
    (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 460)));
  return pass === true;
}

const FAM = 'synthetic-month-gate-family-A';
const FAM_B = 'synthetic-month-gate-family-B';
const FAM_NOPROG = 'synthetic-month-gate-family-noprog';
const OWNER = 'test-parent-owner-gate-001';
const DEV = 'r5dev_33333333333333333333333333333333';
const SH_TODAY = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const d = (offset) => new Date(Date.parse(SH_TODAY + 'T00:00:00Z') + offset * 86400e3).toISOString().slice(0, 10);

async function newDb() {
  const { PGlite } = await import('file:///' + PG_DIST.split(path.sep).join('/').replace(/^([A-Za-z]):/, '$1:'));
  const db = new PGlite();
  await db.exec(read('db/isolated/schema.sql'));
  await db.exec(PRELUDE);
  await db.exec(FIXTURES);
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
async function setProgress(db, family, day) {
  await db.exec(`INSERT INTO public.r5_family_progress (family_id, authoritative_day, previous_day, last_advanced_on)
    VALUES ('${family}', ${day}, ${Math.max(day - 1, 1)}, '${d(-1)}')
    ON CONFLICT (family_id) DO UPDATE SET authoritative_day=${day}, updated_at=now()`);
}
async function seedTemplate(db) {
  /* 生产真值（2026-12-14 只读）：day30 = 语文+数学；此处按同样规律生成 1..29 两天一科组，仅取 day30 为准 */
  const two = [['英语', '科学'], ['语文', '数学'], ['数学', '英语'], ['语文', '英语'], ['数学', '科学']];
  for (let i = 1; i <= 30; i++) {
    const subj = i === 30 ? ['语文', '数学'] : two[(i - 1) % 5];
    await db.exec(`INSERT INTO public.r5_subject_template (day_index, subjects)
      VALUES (${i}, '${JSON.stringify(subj)}'::jsonb) ON CONFLICT (day_index) DO NOTHING`);
  }
}
/** 真实完成记录（服务端派生行同形：record_data 含 month / completed_at / attempt_id / device_id） */
async function completeDay(db, { family = FAM, subject, day, on, month, rid }) {
  const m = month || on.slice(0, 7);
  await db.exec(`INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    VALUES ('${rid}', '${family}', 'course-complete', '${subject}', ${day},
      jsonb_build_object('month','${m}','course_day',${day},'completed_at','${on}T10:00:00.000',
        'attempt_id','att-${rid}','device_id','${DEV}','correct',15,'total',15,
        'derived_from','r5_round_verify_v5','policy','R5_COURSE_DAY_V2'), '${DEV}')
    ON CONFLICT (record_id) DO NOTHING`);
}
async function attemptOnly(db, { family = FAM, subject, day, on }) {
  await db.exec(`INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    VALUES ('v6a-gate-${subject}-${day}-${on}','${family}','course-attempt','${subject}',${day},
      jsonb_build_object('date','${on}','total',15,'correct',15,'device_id','${DEV}'),'${DEV}')
    ON CONFLICT (record_id) DO NOTHING`);
}
async function qual(db, family, month, subject) {
  const r = await db.query('SELECT public.r5_month_course_qualification($1,$2,$3) AS o', [family, month, subject]);
  return r.rows[0].o;
}
async function moveDone(db, family, on) {
  await db.exec(`UPDATE public.growth_learning_records
     SET record_data = jsonb_set(record_data, '{completed_at}', '"${on}T10:00:00.000"')
   WHERE record_type='course-complete' AND learning_day=30 AND family_id='${family}'`);
}
async function completeRows(db) {
  return (await db.query(`SELECT count(*)::int c FROM public.growth_learning_records WHERE record_type='course-complete'`)).rows[0].c;
}

async function main() {
  const startedAt = new Date().toISOString();
  const db = await newDb();
  await asUser(db, OWNER);
  await seedTemplate(db);

  /* 基线 = 现网等价口径（alias fix），用于 E 段回退指纹对比 */
  const aliasApply = await execSafe(db, read(SQL.aliasFix));
  if (!aliasApply.ok) throw new Error('baseline alias-fix apply failed: ' + aliasApply.error);
  const hBase = await fnHash(db, 'r5_month_course_qualification');

  /* ================= A 静态门禁 ================= */
  const fixText = read(SQL.fix);
  const rbText = read(SQL.rollback);
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '');
  const staticBad = /\b(DROP\s+TABLE|DROP\s+FUNCTION|DELETE\s+FROM|UPDATE\s+public\.|CREATE\s+TABLE|ALTER\s+TABLE|INSERT\s+INTO)\b/i
    .test(strip(fixText));
  const onlyQual = (strip(fixText).match(/CREATE OR REPLACE FUNCTION\s+public\.([a-z0-9_]+)/gi) || [])
    .map((s) => s.replace(/.*public\./i, ''));
  check('A1', '候选只重定义 1 个函数（r5_month_course_qualification），零 DROP/DELETE/UPDATE/CREATE TABLE/INSERT',
    !staticBad && onlyQual.length === 1 && onlyQual[0] === 'r5_month_course_qualification',
    { staticBad, funcs: onlyQual });

  const fixApply = await execSafe(db, fixText);
  check('A2', '前滚可执行（PGlite 真引擎）：单函数 CREATE OR REPLACE 成功，签名/ACL 与现网一致',
    fixApply.ok, { error: fixApply.error });
  const acl = (await db.query(`SELECT p.prosecdef, p.provolatile,
      COALESCE(array_to_string(p.proacl, '|'), '') AS acl,
      pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
     AND p.proname='r5_month_course_qualification'`)).rows[0];
  check('A3', 'SECURITY DEFINER + STABLE + 入参 (text,text,text) + 仅 service_role 可执行（ACL 不含 anon/authenticated/PUBLIC）',
    acl && acl.prosecdef === true && acl.provolatile === 's' && acl.args === 'p_family text, p_month text, p_subject text'
    && !/anon=|authenticated=|(^|,)=X\//.test(String(acl.acl || '')),
    { args: acl && acl.args, acl: acl && acl.acl });

  /* ================= B 30/30 门槛 ================= */
  await setProgress(db, FAM, 18);                       /* 生产真值 18/30 */
  const b18 = await qual(db, FAM, SH_TODAY.slice(0, 7), 'ma');
  check('B1', '第 18/30 天（生产真值）：不开，sub_reason=PROGRESS_NOT_30，remaining_days=12',
    b18.qualified === false && b18.sub_reason === 'PROGRESS_NOT_30'
    && b18.progress_day === 18 && b18.remaining_days === 12 && b18.reason === 'COURSE_INCOMPLETE'
    && b18.policy === 'PROGRAM_30DAY_GATE_V1' && b18.gate_day === 30,
    { q: b18.qualified, sub: b18.sub_reason, prog: b18.progress_day, remain: b18.remaining_days });

  await setProgress(db, FAM, 29);
  const b29 = await qual(db, FAM, SH_TODAY.slice(0, 7), 'ma');
  check('B2', '第 29/30 天：不开（差 1 天），remaining_days=1',
    b29.qualified === false && b29.sub_reason === 'PROGRESS_NOT_30' && b29.progress_day === 29 && b29.remaining_days === 1,
    { sub: b29.sub_reason, prog: b29.progress_day });

  await setProgress(db, FAM, 30);
  const rows0 = await completeRows(db);
  const b3 = await qual(db, FAM, SH_TODAY.slice(0, 7), 'ma');
  check('B3', '进度 30/30 但第 30 天无任何真实完成 → DAY30_NOT_COMPLETED（不因进度到位就放行）',
    b3.qualified === false && b3.sub_reason === 'DAY30_NOT_COMPLETED'
    && JSON.stringify(b3.day30_subjects) === JSON.stringify(['数学', '语文'])
    && (b3.day30_missing_subjects || []).length === 2,
    { sub: b3.sub_reason, need: b3.day30_subjects, missing: b3.day30_missing_subjects });

  /* 只完成第 30 天的一科（语文）→ 仍不开 */
  await completeDay(db, { subject: '语文', day: 30, on: d(0), rid: 'v6c-gate-cn-d30' });
  const b4 = await qual(db, FAM, SH_TODAY.slice(0, 7), 'cn');
  check('B4', '第 30 天只完成语文（1/2 科）→ 仍不开，缺数学；已完成的科目如实回显',
    b4.qualified === false && b4.sub_reason === 'DAY30_NOT_COMPLETED'
    && JSON.stringify(b4.day30_completed_subjects) === JSON.stringify(['语文'])
    && JSON.stringify(b4.day30_missing_subjects) === JSON.stringify(['数学']),
    { sub: b4.sub_reason, have: b4.day30_completed_subjects, missing: b4.day30_missing_subjects });

  /* 补完数学 → 当天仍不开（「第二天」） */
  await completeDay(db, { subject: '数学', day: 30, on: d(0), rid: 'v6c-gate-ma-d30' });
  const b5 = await qual(db, FAM, SH_TODAY.slice(0, 7), 'ma');
  check('B5', '第 30 天两科当天全部真实完成 → 当天仍不开（DAY30_DONE_UNLOCK_NEXT_DAY，unlock_on=明天）',
    b5.qualified === false && b5.sub_reason === 'DAY30_DONE_UNLOCK_NEXT_DAY'
    && b5.day30_passed === true && b5.unlock_on === d(1) && b5.day30_done_on === d(0),
    { sub: b5.sub_reason, unlock: b5.unlock_on, done: b5.day30_done_on });

  /* 四科在同一状态下口径一致（第 30 天只排语文/数学，但英语/科学同样被判为「还没到第二天」） */
  const b5en = await qual(db, FAM, SH_TODAY.slice(0, 7), 'en');
  const b5sc = await qual(db, FAM, SH_TODAY.slice(0, 7), 'sc');
  check('B6', '四科同口径：en/sc 与 cn/ma 在第 30 天完成当天同样锁定（不因第 30 天没排这科就提前开）',
    b5en.sub_reason === 'DAY30_DONE_UNLOCK_NEXT_DAY' && b5sc.sub_reason === 'DAY30_DONE_UNLOCK_NEXT_DAY',
    { en: b5en.sub_reason, sc: b5sc.sub_reason });

  /* 把完成日挪到「昨天」＝第二天 → 四科全开 */
  await moveDone(db, FAM, d(-1));
  const b7 = {};
  for (const s of ['cn', 'ma', 'en', 'sc']) b7[s] = await qual(db, FAM, SH_TODAY.slice(0, 7), s);
  check('B7', '第 30 天完成后的第二天：四科全部 qualified=true / PROGRAM_30DAY_COMPLETE / four_subjects_open',
    ['cn', 'ma', 'en', 'sc'].every((s) => b7[s].qualified === true && b7[s].reason === 'PROGRAM_30DAY_COMPLETE'
      && b7[s].four_subjects_open === true && b7[s].unlock_on === d(0)),
    { cn: b7.cn.reason, ma: b7.ma.reason, en: b7.en.reason, sc: b7.sc.reason, unlock: b7.cn.unlock_on });

  /* ================= C 不伪造 / 历史缺口不追补 ================= */
  check('C1', '不再要求补做历史缺口：11 月 41 天缺口不进门槛（结果里无 scheduled/covered 判定字段，waived_history_days=true）',
    b7.ma.waived_history_days === true && b7.ma.no_makeup === true
    && b7.ma.scheduled_days === null && b7.ma.covered_days === null,
    { waived: b7.ma.waived_history_days, sched: b7.ma.scheduled_days, cov: b7.ma.covered_days });

  check('C2', '不读 12 月月计划：本次隔离库**没有任何** r5_course_month_plan 行，仍能判定开/不开（旧口径必 PLAN_MISSING）',
    b7.ma.reason === 'PROGRAM_30DAY_COMPLETE' && b18.reason !== 'PLAN_MISSING',
    { now: b7.ma.reason, day18: b18.reason });

  /* 只有 attempt、没有 course-complete → 不得算完成（家长放行/手动跳过不产生完成行） */
  await setProgress(db, FAM_B, 30);
  await attemptOnly(db, { family: FAM_B, subject: '语文', day: 30, on: d(-1) });
  await attemptOnly(db, { family: FAM_B, subject: '数学', day: 30, on: d(-1) });
  const c3 = await qual(db, FAM_B, SH_TODAY.slice(0, 7), 'ma');
  check('C3', '不伪造：只有整轮 attempt、无服务端派生 course-complete → DAY30_NOT_COMPLETED（家长放行不算完成）',
    c3.qualified === false && c3.sub_reason === 'DAY30_NOT_COMPLETED',
    { sub: c3.sub_reason, have: c3.day30_completed_subjects });

  /* 第 29 天完成不能替代第 30 天 */
  await completeDay(db, { family: FAM_B, subject: '语文', day: 29, on: d(-1), rid: 'v6c-gateB-cn-d29' });
  await completeDay(db, { family: FAM_B, subject: '数学', day: 29, on: d(-1), rid: 'v6c-gateB-ma-d29' });
  const c4 = await qual(db, FAM_B, SH_TODAY.slice(0, 7), 'ma');
  check('C4', '第 29 天完成 ≠ 第 30 天完成：仍 DAY30_NOT_COMPLETED',
    c4.qualified === false && c4.sub_reason === 'DAY30_NOT_COMPLETED', { sub: c4.sub_reason });

  /* ================= D 边界 ================= */
  /* D1 重复请求幂等 + 零写 */
  const rowsBefore = await completeRows(db);
  const reps = [];
  for (let i = 0; i < 5; i++) reps.push(JSON.stringify(await qual(db, FAM, SH_TODAY.slice(0, 7), 'ma')));
  const rowsAfter = await completeRows(db);
  check('D1', '重复请求幂等：同一状态连续 5 次结果逐字节相同，且零新增 course-complete 行（STABLE，无副作用）',
    new Set(reps).size === 1 && rowsBefore === rowsAfter, { distinct: new Set(reps).size, rowsBefore, rowsAfter });

  /* D2 跨零点边界恰在 +1 天 */
  const boundary = {};
  for (const off of [-3, -2, -1, 0]) {
    await moveDone(db, FAM, d(off));
    boundary[off] = (await qual(db, FAM, SH_TODAY.slice(0, 7), 'ma'));
  }
  check('D2', '跨零点边界：完成日 = 今天-3/-2/-1 → 全开；完成日 = 今天 → 仅「第二天」锁（恰在 +1 天翻转）',
    boundary[-3].qualified === true && boundary[-2].qualified === true && boundary[-1].qualified === true
    && boundary[0].qualified === false && boundary[0].sub_reason === 'DAY30_DONE_UNLOCK_NEXT_DAY',
    { m3: boundary[-3].reason, m2: boundary[-2].reason, m1: boundary[-1].reason, d0: boundary[0].sub_reason });

  await moveDone(db, FAM, d(-2));

  /* D3 会话时区不影响（日期固定取 Asia/Shanghai） */
  const tz = {};
  for (const z of ['UTC', 'Pacific/Kiritimati', 'Pacific/Midway', 'America/Los_Angeles']) {
    await db.exec(`SET TIME ZONE '${z}'`);
    tz[z] = JSON.stringify(await qual(db, FAM, SH_TODAY.slice(0, 7), 'ma'));
  }
  await db.exec(`SET TIME ZONE 'UTC'`);
  check('D3', '时区无关：UTC/+14/-11/-8 四个会话时区下结果逐字节相同（判定日期恒取 Asia/Shanghai）',
    new Set(Object.values(tz)).size === 1, { distinct: new Set(Object.values(tz)).size });

  /* D4 家庭隔离：两个家庭同状态互不影响；A 开、B 不开 */
  const dA = await qual(db, FAM, SH_TODAY.slice(0, 7), 'ma');
  const dB = await qual(db, FAM_B, SH_TODAY.slice(0, 7), 'ma');
  check('D4', '家庭隔离：A（30/30 已完成）开、B（只有 attempt/29 天）不开，互不借用完成行',
    dA.qualified === true && dB.qualified === false && dB.sub_reason === 'DAY30_NOT_COMPLETED',
    { a: dA.reason, b: dB.sub_reason });

  /* D5 未初始化进度：fail-closed */
  const d5 = await qual(db, FAM_NOPROG, SH_TODAY.slice(0, 7), 'ma');
  check('D5', '无 r5_family_progress 行（进度未初始化）：fail-closed，sub_reason=PROGRESS_UNINITIALIZED',
    d5.qualified === false && d5.sub_reason === 'PROGRESS_UNINITIALIZED', { sub: d5.sub_reason });

  /* D6 模板缺失 → 日计划兜底（仍不读月计划） */
  await moveDone(db, FAM, d(-2));
  await db.exec('DELETE FROM public.r5_subject_template WHERE day_index=30');
  await db.exec(`INSERT INTO public.r5_daily_plan (family_id, study_date, day_index, subjects, published)
    VALUES ('${FAM}', '${d(-2)}', 30, '["语文","数学"]'::jsonb, true) ON CONFLICT DO NOTHING`);
  const d6 = await qual(db, FAM, SH_TODAY.slice(0, 7), 'ma');
  check('D6', '模板缺 day30 时用该家日计划（day_index=30）兜底：仍判定开，且不读月计划',
    d6.qualified === true && JSON.stringify(d6.day30_subjects) === JSON.stringify(['语文', '数学']),
    { q: d6.qualified, need: d6.day30_subjects });

  /* D7 月卷归属：历史月不是「完成当月」→ 拒；等于完成当月 → 开 */
  await moveDone(db, FAM, d(-45));
  const doneMonth = d(-45).slice(0, 7);
  const d7bad = await qual(db, FAM, '2026-09', 'ma');
  const d7ok = await qual(db, FAM, doneMonth, 'ma');
  check('D7', '月卷归属：解锁后不许回头补考任意历史月（2026-09 → HISTORY_MONTH_CLOSED），但 30/30 完成当月可进',
    d7bad.qualified === false && d7bad.reason === 'HISTORY_MONTH_CLOSED'
    && d7ok.qualified === true,
    { bad: d7bad.reason, okMonth: doneMonth, ok: d7ok.qualified });

  /* 未来月护栏不变 */
  const d8 = await qual(db, FAM, '2027-05', 'ma');
  check('D8', '护栏不变：未来月 FUTURE_MONTH / 非法月 BAD_MONTH / 未知科目 BAD_SUBJECT / 空家庭 BAD_FAMILY',
    d8.reason === 'FUTURE_MONTH'
    && (await qual(db, FAM, '2026-13', 'ma')).reason === 'BAD_MONTH'
    && (await qual(db, FAM, SH_TODAY.slice(0, 7), '体育')).reason === 'BAD_SUBJECT'
    && (await qual(db, '', SH_TODAY.slice(0, 7), 'ma')).reason === 'BAD_FAMILY',
    { future: d8.reason });

  /* 科目别名等价：'数学' / '数学 ' / 'ma' 同结果，仅 subject_input 不同 */
  const aliasEq = await Promise.all(['ma', '数学', ' ma '].map((s) => qual(db, FAM, SH_TODAY.slice(0, 7), s)));
  check('D9', '科目别名读时等价：ma / 数学 / " ma " 判定完全一致（仅 subject_input 回显不同）',
    aliasEq.every((x) => x.qualified === aliasEq[0].qualified && x.reason === aliasEq[0].reason)
    && aliasEq[1].subject_input === '数学' && aliasEq[0].subject === 'ma',
    { results: aliasEq.map((x) => [x.subject_input, x.qualified, x.reason]) });

  /* ================= E 回退 ================= */
  const rbApply = await execSafe(db, rbText);
  const hAfterRollback = await fnHash(db, 'r5_month_course_qualification');
  check('E1', '回退逐字生效：rollback 后资格函数指纹 == 现网等价基线指纹（文本级逐字回退）',
    rbApply.ok && hAfterRollback === hBase,
    { ok: rbApply.ok, error: rbApply.error, hBase, hAfterRollback });
  const rbStatic = /\b(DROP\s+TABLE|DELETE\s+FROM|UPDATE\s+public\.|CREATE\s+TABLE|ALTER\s+TABLE|INSERT\s+INTO)\b/i.test(strip(rbText));
  check('E2', '回退脚本零破坏性语句（无 DROP TABLE/DELETE/UPDATE/CREATE）',
    !rbStatic, { rbStatic });

  /* ================= 汇总 ================= */
  const passed = CHECKS.filter((c) => c.pass).length;
  const evidence = {
    task: 'AGO-WB-REAL-002 / PROGRAM-30DAY-GATE',
    instruction: 'OWNER-RULING-SIMPLE-30DAY-GATE-20261214 7691820639',
    ack: '7692230237',
    startedAt, finishedAt: new Date().toISOString(),
    runner: 'PGlite (real Postgres engine, isolated)',
    candidate: SQL.fix, rollback: SQL.rollback,
    baseline: SQL.aliasFix,
    checks: CHECKS, passed, total: CHECKS.length,
    fixtures: {
      sh_today: SH_TODAY, family_progress: { A: 30, B: 30, noprog: null },
      day30_subjects: ['语文', '数学'],
      productionReadonly: { authoritative_day: 18, day30_template: ['语文', '数学'] },
    },
    sha256: { fix: crypto.createHash('sha256').update(fixText).digest('hex'),
              rollback: crypto.createHash('sha256').update(rbText).digest('hex') },
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(evidence, null, 2), 'utf8');
  console.log('\nRESULT ' + passed + '/' + CHECKS.length + '  evidence=' + path.relative(ROOT, OUT));
  process.exit(passed === CHECKS.length ? 0 : 1);
}

main().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(2); });
