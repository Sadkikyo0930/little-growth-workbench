#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / COURSE-DAY-BINDING —— 隔离定向测试（PGlite 真引擎，零生产连接）
 *
 * 授权：OWNER-RULING-COURSE-DAYS-NO-MAKEUP-20261214 `7691739472`（2026-12-14T08:02:35Z）
 *
 * 只回答五件事（不重跑 80 题、不重验发布清单、不碰生产）：
 *   A 现网 v1 口径缺陷复现：完成记录无 month → 今天补完 11 月第 5 课被记成 12 月；
 *      record_id 不含月份 → 11 月第 5 课与 12 月第 5 课互相 DO NOTHING 吞掉
 *   B v2 前滚：月份进 record_id + record_data；跨月两条；幂等；反串改（月份/科目/课程日/未核验）
 *   C 资格新口径：历史月不再要求补做（waived/pending 分类）；当前月仍要走到最后课程日；
 *      空档案仍拒；PLAN_MISSING 仍 fail-closed；不混科
 *   D 边界不动：80% 线、20 题量、周测取最佳、成绩覆盖规则均未被本文件触碰（结构门禁）
 *   E 回退：5 参数重载 DROP 后 basis/资格指纹逐字回到现网口径，业务行数不变
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PG_DIST = process.env.PGLITE_DIST ||
  'E:/塔防/work/v6-verify-0916/node_modules/@electric-sql/pglite/dist/index.js';
const OUT = path.resolve(ROOT, process.env.COURSE_DAY_BINDING_EVIDENCE || 'evidence/COURSE-DAY-BINDING-20261214.json');

const SQL = {
  registry: 'db/candidates/20261211_r5_monthly_paper_registry.sql',
  legacy: 'db/candidates/20261212_r5_course_day_covered_legacy.sql',
  rpc: 'db/candidates/20261213_r5_monthly_assessment_rpc.sql',
  aliasFix: 'db/candidates/20261214_r5_subject_alias_fix.sql',          /* 现网等价状态 */
  fix: 'db/candidates/20261214_r5_course_day_binding.sql',              /* 本轮候选 */
  rollback: 'db/candidates/20261214_r5_course_day_binding_rollback.sql',
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* 现网 r5_child_complete_course(4 参数) 的**逐字复刻**（用于复现缺陷 A；不参与修复路径）。 */
const V1_COMPLETE = `
CREATE OR REPLACE FUNCTION public.r5_child_complete_course(
  p_family_id text, p_subject text, p_day integer, p_attempt_id text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public' AS $v1$
DECLARE v_aid text; v_ver jsonb; v_dev text; v_rid text; v_cnt int; v_c int; v_t int; v_completed_at text;
BEGIN
  PERFORM public.r5_assert_member(p_family_id, false);
  IF p_subject IS NULL OR btrim(p_subject) = '' OR p_day IS NULL OR p_day < 1 OR p_day > 60 THEN
    RAISE EXCEPTION 'R5_INVALID_RECORD' USING ERRCODE = '22023';
  END IF;
  v_aid := NULLIF(btrim(COALESCE(p_attempt_id, '')), '');
  IF v_aid IS NULL THEN RAISE EXCEPTION 'R5_ATTEMPT_REQUIRED' USING ERRCODE = '22023'; END IF;
  v_ver := public.r5_round_verify_v5(p_family_id, v_aid);
  IF NOT COALESCE((v_ver ->> 'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'reason', COALESCE(v_ver ->> 'reason', 'ATTEMPT_NOT_VERIFIED'));
  END IF;
  IF (v_ver ->> 'subject') IS DISTINCT FROM p_subject OR (v_ver ->> 'day')::integer IS DISTINCT FROM p_day THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ATTEMPT_SUBJECT_DAY_MISMATCH');
  END IF;
  SELECT COALESCE(NULLIF(g.record_data ->> 'device_id', ''), substring(g.record_id from '^v6-([^-]+)-attempt-'))
    INTO v_dev FROM public.growth_learning_records g
   WHERE g.family_id = p_family_id AND g.record_type = 'course-attempt'
     AND g.record_data ->> 'attempt_id' = v_aid LIMIT 1;
  IF v_dev IS NULL OR btrim(v_dev) = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'INVALID_ATTEMPT_META');
  END IF;
  v_c := public.r5_safe_int(v_ver ->> 'correct'); v_t := public.r5_safe_int(v_ver ->> 'total');
  v_completed_at := to_char(clock_timestamp() AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD"T"HH24:MI:SS.MS');
  v_rid := format('v6c-%s-complete-%s-d%s', v_dev, p_subject, p_day);
  INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES (v_rid, p_family_id, 'course-complete', p_subject, p_day,
    jsonb_build_object('completed_at', v_completed_at, 'attempt_id', v_aid, 'device_id', v_dev,
      'correct', v_c, 'total', v_t, 'derived_from', 'r5_round_verify_v5', 'policy', 'R5_SAFE_ROUND_V5'), v_dev)
  ON CONFLICT (record_id) DO NOTHING;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'completed', true, 'inserted', v_cnt = 1, 'record_id', v_rid,
    'subject', p_subject, 'day', p_day, 'policy', 'R5_SAFE_ROUND_V5');
END $v1$;
`;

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

/* 核验桩：真实实现按整轮逐题核验；这里只按已落库的 course-attempt 回显
   subject/day/total/correct + attempt_date —— 与生产回显字段同名同形。 */
CREATE OR REPLACE FUNCTION public.r5_round_verify_v5(p_family text, p_attempt text)
  RETURNS jsonb LANGUAGE plpgsql STABLE AS $fn$
  DECLARE v_row record;
  BEGIN
    SELECT g.subject, g.learning_day, g.record_data INTO v_row
      FROM public.growth_learning_records g
     WHERE g.family_id = p_family AND g.record_type = 'course-attempt'
       AND g.record_data ->> 'attempt_id' = p_attempt LIMIT 1;
    IF v_row IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'ATTEMPT_NOT_FOUND'); END IF;
    RETURN jsonb_build_object('ok', true, 'subject', v_row.subject, 'day', v_row.learning_day,
      'total', public.r5_safe_int(v_row.record_data ->> 'total'),
      'correct', public.r5_safe_int(v_row.record_data ->> 'correct'),
      'attempt_date', COALESCE(v_row.record_data ->> 'date', left(v_row.record_data ->> 'at', 10)));
  END $fn$;
`;

const CHECKS = [];
function check(id, name, pass, detail) {
  CHECKS.push({ id, name, pass: pass === true, detail: detail === undefined ? null : detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + id + ' ' + name +
    (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 460)));
  return pass === true;
}

const FAMILY = 'synthetic-family-main-001';
const OTHER = 'synthetic-family-other-001';
const OWNER = 'test-parent-owner-001';
const DEVICE = 'r5dev_22222222222222222222222222222222';
const TODAY_SH = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const CUR_MONTH = TODAY_SH.slice(0, 7);

async function newDb() {
  const { PGlite } = await import('file:///' + PG_DIST.split(path.sep).join('/').replace(/^([A-Za-z]):/, '$1:'));
  const db = new PGlite();
  await db.exec(read('db/isolated/schema.sql'));
  await db.exec(PRELUDE);
  await db.exec(V1_COMPLETE);
  return db;
}
async function execSafe(db, sql) {
  try { await db.exec(sql); return { ok: true, error: null }; }
  catch (e) { try { await db.exec('ROLLBACK'); } catch (_) {} return { ok: false, error: e.message }; }
}
async function asUser(db, sub) {
  await db.exec(`SET request.jwt.claims = '${JSON.stringify({ sub, role: 'authenticated' })}'`);
}
const FN_NAMES = ['r5_course_day_covered_basis', 'r5_course_day_covered', 'r5_month_course_qualification',
  'r5_child_record_assessment', 'r5_child_assessment_best', 'r5_child_complete_course'];
async function fnDefs(db) {
  const r = await db.query(`SELECT p.oid::regprocedure::text AS sig, md5(pg_get_functiondef(p.oid)) AS h
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname = ANY($1::text[]) ORDER BY 1`, [FN_NAMES]);
  return Object.fromEntries(r.rows.map((x) => [x.sig, x.h]));
}
async function rows(db, type) {
  return (await db.query('SELECT count(*)::int c FROM public.growth_learning_records WHERE record_type=$1', [type])).rows[0].c;
}

/** 造一次真实整轮（course-attempt）：subject 用**中文**（生产历史口径），date 决定它属于哪个月 */
async function seedAttempt(db, { attempt, subject, day, date, total = 15, correct = 15 }) {
  await db.exec(`INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    VALUES ('v6a-${attempt}-s','${FAMILY}','course-attempt','${subject}',${day},
      jsonb_build_object('date','${date}','at','${date}T10:00:00.000Z','total',${total},'correct',${correct},
        'device_id','${DEVICE}','attempt_id','${attempt}','source','device-upload'),'${DEVICE}')
    ON CONFLICT (record_id) DO NOTHING`);
}
async function complete(db, { subject, day, attempt, month }) {
  const r = await db.query('SELECT public.r5_child_complete_course($1,$2,$3,$4,$5) AS o',
    [FAMILY, subject, day, attempt, month]);
  return r.rows[0].o;
}
/** 现网 v1 4 参数口径（仅用于复现缺陷 A） */
async function completeV1(db, { subject, day, attempt }) {
  const r = await db.query('SELECT public.r5_child_complete_course($1,$2,$3,$4) AS o',
    [FAMILY, subject, day, attempt]);
  return r.rows[0].o;
}
async function basis(db, subject, month, day) {
  const r = await db.query('SELECT public.r5_course_day_covered_basis($1,$2,$3,$4) AS b', [FAMILY, month, subject, day]);
  return r.rows[0].b;
}
async function qual(db, subject, month) {
  const r = await db.query('SELECT public.r5_month_course_qualification($1,$2,$3) AS o', [FAMILY, month, subject]);
  return r.rows[0].o;
}
/** 逐日覆盖诊断（只读） */
async function perDayBasis(db, subject, month, days) {
  const out = {};
  for (const d of days) out[d] = await basis(db, subject, month, d);
  return out;
}
async function planDays(db, month, subject) {
  return (await db.query('SELECT day FROM public.r5_course_month_plan WHERE month=$1 AND subject=$2 ORDER BY day',
    [month, subject])).rows.map((r) => r.day);
}

async function main() {
  const startedAt = new Date().toISOString();
  const db = await newDb();

  for (const f of [SQL.registry, SQL.legacy, SQL.rpc]) {
    const r = await execSafe(db, read(f));
    if (!r.ok) throw new Error('baseline apply failed ' + f + ': ' + r.error);
  }
  const aliasApply = await execSafe(db, read(SQL.aliasFix));
  if (!aliasApply.ok) throw new Error('alias fix apply failed: ' + aliasApply.error);
  await asUser(db, OWNER);

  const planMaNov = await planDays(db, '2026-11', 'ma');
  const planCnNov = await planDays(db, '2026-11', 'cn');
  const fnBefore = await fnDefs(db);
  const rowsBefore = await rows(db, 'course-complete');

  /* ================= A 现网 v1 缺陷复现（写路径真跑，再清理） ================= */
  await seedAttempt(db, { attempt: 'a-nov-d5', subject: '数学', day: 5, date: `${CUR_MONTH}-05` });
  const a1 = await completeV1(db, { subject: '数学', day: 5, attempt: 'a-nov-d5' });
  const a1row = (await db.query(`SELECT record_id, record_data FROM public.growth_learning_records
    WHERE record_type='course-complete' AND record_data ->> 'attempt_id'='a-nov-d5'`)).rows[0] || null;
  const a1BasisNov = await basis(db, 'ma', '2026-11', 5);
  check('A1', 'v1 缺陷①：11 月第 5 课在当月补完（整轮日期=当月）→ record_data 无 month、record_id 无月份，11 月覆盖仍 null',
    a1 && a1.ok === true && a1row && !('month' in a1row.record_data)
    && a1BasisNov === null && !/2026-11/.test(a1row.record_id),
    { record_id: a1row && a1row.record_id, keys: a1row && Object.keys(a1row.record_data), basisNovDay5: a1BasisNov });

  /* 同设备同科目同一天、不同月份：v1 record_id 不含月份 ⇒ 第二次被 DO NOTHING 吞掉 */
  await seedAttempt(db, { attempt: 'a-dec-d5', subject: '数学', day: 5, date: `${CUR_MONTH}-05` });
  const a2 = await completeV1(db, { subject: '数学', day: 5, attempt: 'a-dec-d5' });
  check('A2', 'v1 缺陷②：12 月第 5 课与 11 月第 5 课 record_id 相同 → inserted=false（跨月整条被吞）',
    a2 && a2.ok === true && a2.inserted === false && a1row && a2.record_id === a1row.record_id,
    { inserted: a2 && a2.inserted, rid: a2 && a2.record_id });

  /* 清掉 A 阶段造的行，B/C 用干净库口径（隔离库内，不涉及生产） */
  await db.exec(`DELETE FROM public.growth_learning_records
    WHERE record_type='course-complete' AND record_data ->> 'attempt_id' IN ('a-nov-d5','a-dec-d5')`);

  /* ================= B v2 前滚 ================= */
  const fixText = read(SQL.fix);
  const fixApply = await execSafe(db, fixText);
  const fnAfter = await fnDefs(db);
  const staticBad = /\b(DROP\s+TABLE|DROP\s+FUNCTION|DELETE\s+FROM|UPDATE\s+public\.|CREATE\s+TABLE)\b/i.test(
    fixText.replace(/--.*$/gm, '').replace(/DROP FUNCTION IF EXISTS/g, ''));
  check('B0', '前滚可用：3 个函数新增/重定义、4 参数 v1 仍在位（不破坏旧调用）、可执行语句零 DROP TABLE/DELETE/UPDATE',
    fixApply.ok && !staticBad
    && fnAfter['r5_child_complete_course(text,text,integer,text,text)']
    && fnAfter['r5_child_complete_course(text,text,integer,text)'] === fnBefore['r5_child_complete_course(text,text,integer,text)']
    && fnAfter['r5_course_day_covered_basis(text,text,text,integer)'] !== fnBefore['r5_course_day_covered_basis(text,text,text,integer)'],
    { ok: fixApply.ok, error: fixApply.error, sigs: Object.keys(fnAfter) });

  const b1 = await complete(db, { subject: '数学', day: 5, attempt: 'a-nov-d5', month: '2026-11' });
  const b2 = await complete(db, { subject: '数学', day: 5, attempt: 'a-dec-d5', month: CUR_MONTH });
  const crossRows = (await db.query(`SELECT record_id, record_data ->> 'month' m, learning_day d
    FROM public.growth_learning_records WHERE record_type='course-complete'
     AND record_data ->> 'attempt_id' IN ('a-nov-d5','a-dec-d5') ORDER BY record_id`)).rows;
  check('B1', '跨月不互相吞：11 月第 5 课与当月第 5 课各 1 行，month 分别 2026-11 / 当月，record_id 各含月份',
    b1.inserted === true && b2.inserted === true && crossRows.length === 2
    && crossRows.some((r) => r.m === '2026-11') && crossRows.some((r) => r.m === CUR_MONTH)
    && crossRows.every((r) => r.record_id.includes(r.m)),
    { rows: crossRows });

  const b3Nov = await basis(db, 'ma', '2026-11', 5);
  const b3Dec = await basis(db, 'ma', CUR_MONTH, 5);
  const b3Cn = await basis(db, 'cn', '2026-11', 5);
  check('B2', '按课程日记账：11 月第 5 课覆盖回到 2026-11（basis=course-complete），当月另有一条、不跨科',
    b3Nov === 'course-complete' && b3Dec === 'course-complete' && b3Cn === null,
    { nov: b3Nov, dec: b3Dec, cn: b3Cn });

  const b4 = await complete(db, { subject: '数学', day: 5, attempt: 'a-dec-d5', month: CUR_MONTH });
  check('B3', '幂等：同整轮重复派生 inserted=false，行数不增',
    b4.ok === true && b4.inserted === false && (await crossRowsCount(db)) === 2,
    { inserted: b4.inserted });

  const m1 = await complete(db, { subject: '数学', day: 5, attempt: 'a-nov-d5', month: '2027-05' });
  const m2 = await complete(db, { subject: '数学', day: 6, attempt: 'a-nov-d5', month: '2026-11' });
  const m3 = await complete(db, { subject: '数学', day: 5, attempt: 'a-nov-d5', month: '2026-13' });
  check('B4', '反串改：未来月 → FUTURE_MONTH；课程日与整轮不符 → ATTEMPT_SUBJECT_DAY_MISMATCH；非法月 → BAD_MONTH',
    m1.reason === 'FUTURE_MONTH' && m2.reason === 'ATTEMPT_SUBJECT_DAY_MISMATCH' && m3.reason === 'BAD_MONTH',
    { future: m1.reason, day: m2.reason, badMonth: m3.reason });

  /* 无 attempt 的「学完」一律拒（家长放行 / 手动跳过不得伪造完成） */
  let noAttempt = null;
  try { noAttempt = await complete(db, { subject: '数学', day: 9, attempt: '', month: '2026-11' }); }
  catch (e) { noAttempt = { error: e.message }; }
  const forged = (await db.query(`SELECT count(*)::int c FROM public.growth_learning_records
    WHERE record_type='course-complete' AND learning_day=9`)).rows[0].c;
  check('B5', '不伪造：无 attempt 的「学完」被拒（R5_ATTEMPT_REQUIRED 异常），第 9 课无任何完成行',
    /R5_ATTEMPT_REQUIRED/.test(String(noAttempt && noAttempt.error || '')) && forged === 0,
    { result: noAttempt, day9rows: forged });

  /* 清掉 A/B 阶段的当月行，避免干扰「当前月」分支（隔离库内） */
  await db.exec(`DELETE FROM public.growth_learning_records
    WHERE record_type IN ('course-complete','course-attempt')
      AND COALESCE(record_data ->> 'attempt_id','') ~ '^a-(nov|dec)-d5$'`);

  /* ================= C 资格新口径 ================= */
  /* 11 月：数学 5 天（2,4,6,7,9 中的头 5 个）、语文 3 天；语文另补一条 'chinese' 别名行 */
  for (const [i, d] of planMaNov.slice(0, 5).entries()) {
    await seedAttempt(db, { attempt: `c-ma-${d}`, subject: '数学', day: d, date: '2026-11-01' });
    await complete(db, { subject: '数学', day: d, attempt: `c-ma-${d}`, month: '2026-11' });
  }
  for (const [i, d] of planCnNov.slice(0, 3).entries()) {
    await seedAttempt(db, { attempt: `c-cn-${d}`, subject: '语文', day: d, date: '2026-11-01' });
    await complete(db, { subject: '语文', day: d, attempt: `c-cn-${d}`, month: '2026-11' });
  }
  const cMa = await qual(db, 'ma', '2026-11');
  const cCn = await qual(db, 'cn', '2026-11');
  check('C1', '历史月不再要求补做：11 月数学只做 5/17 → qualified=true，缺口进 waived/pending 而不进门槛',
    cMa.qualified === true && cMa.reason === 'COURSE_PROGRESS_OK'
    && cMa.covered_days === 5 && cMa.scheduled_days === planMaNov.length
    && (cMa.waived_days || []).length === 0 && (cMa.pending_days || []).length === planMaNov.length - 5
    && cMa.policy === 'COURSE_PROGRESS_NO_MAKEUP_V1' && cMa.no_makeup === true && cMa.history_month === true,
    { qual: { q: cMa.qualified, reason: cMa.reason, covered: cMa.covered_days, sched: cMa.scheduled_days,
      progress: cMa.progress_day, waived: (cMa.waived_days || []).length, pending: (cMa.pending_days || []).length },
      perDay: await perDayBasis(db, 'ma', '2026-11', planMaNov) });

  check('C2', '别名与不混科：语文 3 天覆盖（含历史中文行）；数学记录不会命中语文第 5 课',
    cCn.qualified === true && cCn.covered_days === 3 && (await basis(db, 'cn', '2026-11', 5)) === null,
    { cn: { q: cCn.qualified, covered: cCn.covered_days }, crossCnDay5: await basis(db, 'cn', '2026-11', 5) });

  const cOther = await (async () => {
    await asUser(db, OWNER);
    const r = await db.query('SELECT public.r5_month_course_qualification($1,$2,$3) AS o', [OTHER, '2026-11', 'ma']);
    return r.rows[0].o;
  })();
  check('C3', '空档案仍拒：无任何真实课程推进 → COURSE_INCOMPLETE / NO_COURSE_PROGRESS（不放水）',
    cOther.qualified === false && cOther.reason === 'COURSE_INCOMPLETE' && cOther.sub_reason === 'NO_COURSE_PROGRESS',
    { other: { q: cOther.qualified, reason: cOther.reason, sub: cOther.sub_reason } });

  /* 当前月分支：隔离库内造当月夹具计划（**仅隔离库**，生产 12 月计划仍冻结、零写入） */
  const curPlan = [1, 3, 5, 7];
  for (const d of curPlan) {
    await db.exec(`INSERT INTO public.r5_course_month_plan (month, subject, day) VALUES ('${CUR_MONTH}','ma',${d})
      ON CONFLICT DO NOTHING`);
  }
  await seedAttempt(db, { attempt: 'c-cur-1', subject: '数学', day: 1, date: `${CUR_MONTH}-01` });
  await complete(db, { subject: '数学', day: 1, attempt: 'c-cur-1', month: CUR_MONTH });
  const curEarly = await qual(db, 'ma', CUR_MONTH);
  for (const d of [3, 5, 7]) {
    await seedAttempt(db, { attempt: `c-cur-${d}`, subject: '数学', day: d, date: `${CUR_MONTH}-0${d}` });
    await complete(db, { subject: '数学', day: d, attempt: `c-cur-${d}`, month: CUR_MONTH });
  }
  const curDone = await qual(db, 'ma', CUR_MONTH);
  check('C4', '当前月仍守「月底」：只做第 1 课 → COURSE_NOT_FINISHED；走到最后课程日 7 → COURSE_PROGRESS_OK',
    curEarly.qualified === false && curEarly.sub_reason === 'COURSE_NOT_FINISHED'
    && curEarly.last_course_day === 7 && curDone.qualified === true && curDone.progress_day === 7,
    { early: { q: curEarly.qualified, sub: curEarly.sub_reason, last: curEarly.last_course_day,
      progress: curEarly.progress_day, covered: curEarly.covered_days, pending: curEarly.pending_days },
      done: { q: curDone.qualified, progress: curDone.progress_day, covered: curDone.covered_days } });

  const fut = await qual(db, 'ma', '2027-01');
  await db.exec(`DELETE FROM public.r5_course_month_plan WHERE month='${CUR_MONTH}'`);
  const noPlan = await qual(db, 'ma', CUR_MONTH);
  check('C5', '边界不变：未来月 FUTURE_MONTH、缺计划 PLAN_MISSING（12 月冻结期仍 fail-closed），均不误开',
    fut.reason === 'FUTURE_MONTH' && noPlan.reason === 'PLAN_MISSING',
    { future: fut.reason, noPlan: noPlan.reason });

  /* ================= D 结构门禁：不动题量/达标线/成绩覆盖 ================= */
  const fixNoComments = fixText.replace(/--.*$/gm, '');
  check('D1', '不动考试规则：本文件不含 0.8/80/20 题/覆盖 UPDATE、不改 weekly 取最佳、不动碎片表',
    !/\b0\.8\b/.test(fixNoComments) && !/growth_fragment|r5_fragment_drops|fragment_state/.test(fixNoComments)
    && !/r5_child_assessment_best/.test(fixNoComments) && !/monthly-exam/i.test(fixNoComments),
    { len: fixNoComments.length });

  /* ================= E 回退 ================= */
  const rowsBeforeRollback = await rows(db, 'course-complete');
  const rollbackApply = await execSafe(db, read(SQL.rollback));
  const fnRollback = await fnDefs(db);
  const rowsAfterRollback = await rows(db, 'course-complete');
  const rbBasisNov = await basis(db, 'ma', '2026-11', 5);
  check('E1', '回退幂等：5 参数重载被 DROP、4 参数 v1 保留、basis/资格指纹回到现网口径，业务行数不变',
    rollbackApply.ok
    && !fnRollback['r5_child_complete_course(text,text,integer,text,text)']
    && !!fnRollback['r5_child_complete_course(text,text,integer,text)']
    && fnRollback['r5_course_day_covered_basis(text,text,text,integer)'] === fnBefore['r5_course_day_covered_basis(text,text,text,integer)']
    && fnRollback['r5_month_course_qualification(text,text,text)'] === fnBefore['r5_month_course_qualification(text,text,text)']
    && rowsAfterRollback === rowsBeforeRollback && rowsBeforeRollback > rowsBefore,
    { error: rollbackApply.error, sigs: Object.keys(fnRollback), basisNov: rbBasisNov,
      rowsBefore, rowsBeforeRollback, rowsAfterRollback });

  const passed = CHECKS.filter((c) => c.pass).length;
  const ev = {
    task: 'OWNER-RULING-COURSE-DAYS-NO-MAKEUP-20261214',
    instruction_comment_id: 7691739472,
    started_at: startedAt, finished_at: new Date().toISOString(),
    today_sh: TODAY_SH, current_month: CUR_MONTH,
    sql_candidate: SQL.fix, sql_rollback: SQL.rollback,
    candidate_sha256: {
      fix: crypto.createHash('sha256').update(read(SQL.fix)).digest('hex'),
      rollback: crypto.createHash('sha256').update(read(SQL.rollback)).digest('hex'),
    },
    production_writes: 0,
    plan_ma_2026_11: planMaNov, plan_cn_2026_11: planCnNov,
    checks: CHECKS, passed, total: CHECKS.length,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(ev, null, 1));
  console.log(`\nCOURSE-DAY-BINDING ${passed}/${CHECKS.length} -> ${path.relative(ROOT, OUT)}`);
  if (passed !== CHECKS.length) process.exit(1);
}

async function crossRowsCount(db) {
  return (await db.query(`SELECT count(*)::int c FROM public.growth_learning_records
    WHERE record_type='course-complete' AND record_data ->> 'attempt_id' IN ('a-nov-d5','a-dec-d5')`)).rows[0].c;
}

main().catch((e) => { console.error('FATAL', e); process.exit(2); });
