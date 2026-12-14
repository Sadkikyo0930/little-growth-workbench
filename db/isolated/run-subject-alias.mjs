#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / SUBJECT-ALIAS-FIX —— 隔离最小定向测试（PGlite 真引擎，零生产连接）
 *
 * 授权：SUPERVISOR-GOLIVE-REVIEW-7683531507 `7683847124`（2026-12-14T00:43:53Z）
 *   「用真实结构中文历史记录、原英文代码记录、缺课拒绝、跨月补完及提交证据做最小定向测试，
 *     给出两函数变更及安全回退、生产只读对照。」
 *
 * 只回答六件事（不重跑 80 题、不重验发布清单、不碰生产）：
 *   A 复现缺陷：生产口径的历史记录（subject=中文）在**修复前**用代码调用 → 覆盖 false / 资格
 *     COURSE_INCOMPLETE / 交卷 MONTH_NOT_QUALIFIED
 *   B 覆盖修复：代码入参与中文入参都命中同一天（basis 如实回 'course-complete'）
 *   C 证据修复：只有中文历史作答行时交卷不再 EVIDENCE_MISSING
 *   D 闸门不动：缺课仍拒（缺哪天列哪天）、跨科目绝不互相命中、未来月仍拒
 *   E 判分口径不变：20 题 16=80% 达标 / 15=75% 不达标；6 题 5 对=83.33% 达标（不是 80%）
 *   F 安全回退：回退后函数定义逐字回到原文、业务行数与科目值一字未改
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PG_DIST = process.env.PGLITE_DIST ||
  'E:/塔防/work/v6-verify-0916/node_modules/@electric-sql/pglite/dist/index.js';
const OUT = path.resolve(ROOT, process.env.SUBJECT_ALIAS_EVIDENCE || 'evidence/SUBJECT-ALIAS-FIX-20261214.json');

const SQL = {
  registry: 'db/candidates/20261211_r5_monthly_paper_registry.sql',
  legacy: 'db/candidates/20261212_r5_course_day_covered_legacy.sql',
  rpc: 'db/candidates/20261213_r5_monthly_assessment_rpc.sql',
  fix: 'db/candidates/20261214_r5_subject_alias_fix.sql',
  rollback: 'db/candidates/20261214_r5_subject_alias_fix_rollback.sql',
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

const CHECKS = [];
function check(id, name, pass, detail) {
  CHECKS.push({ id, name, pass: pass === true, detail: detail === undefined ? null : detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + id + ' ' + name +
    (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 420)));
  return pass === true;
}

const FAMILY = 'synthetic-family-main-001';
const OTHER_FAMILY = 'synthetic-family-other-001';
const OWNER = 'test-parent-owner-001';
const DEVICE = 'r5dev_22222222222222222222222222222222';

async function newDb() {
  const { PGlite } = await import('file:///' + PG_DIST.split(path.sep).join('/').replace(/^([A-Za-z]):/, '$1:'));
  const db = new PGlite();
  await db.exec(read('db/isolated/schema.sql'));
  await db.exec(PRELUDE);
  return db;
}
async function execSafe(db, sql) {
  try { await db.exec(sql); return { ok: true, error: null }; }
  catch (e) { try { await db.exec('ROLLBACK'); } catch (_) {} return { ok: false, error: e.message }; }
}
async function asUser(db, sub) {
  await db.exec(`SET request.jwt.claims = '${JSON.stringify({ sub, role: 'authenticated' })}'`);
}

/** 函数定义指纹（只对本次涉及的 3 个 + 相邻 2 个只读函数） */
const FN_NAMES = ['r5_course_day_covered_basis', 'r5_course_day_covered', 'r5_month_course_qualification',
  'r5_child_record_assessment', 'r5_child_assessment_best'];
async function fnDefs(db) {
  const r = await db.query(`SELECT p.oid::regprocedure::text AS sig, md5(pg_get_functiondef(p.oid)) AS h
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
     AND p.proname = ANY($1::text[]) ORDER BY 1`, [FN_NAMES]);
  return Object.fromEntries(r.rows.map((x) => [x.sig, x.h]));
}
async function publicObjectCount(db) {
  const r = await db.query(`SELECT count(*)::int AS c FROM pg_proc p
    WHERE p.pronamespace='public'::regnamespace`);
  const t = await db.query(`SELECT count(*)::int AS c FROM pg_class c
    WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','v','m')`);
  return { functions: r.rows[0].c, relations: t.rows[0].c };
}

/** 造「生产口径」历史记录：subject 一律中文 */
async function seedChineseCourse(db, subjectCn, month, days) {
  if (!days.length) return;
  const vals = days.map((d) => `('c-${subjectCn}-${month}-${d}','${FAMILY}','course-complete','${subjectCn}',${d},`
    + `'{"month":"${month}","completed_at":"${month}-${String(d).padStart(2, '0')}T18:00:00"}'::jsonb,'${OWNER}',now())`);
  await db.exec(`INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at)
    VALUES ${vals.join(',')} ON CONFLICT (record_id) DO NOTHING`);
}
async function seedChineseAnswer(db, subjectCn, month, day, total = 10, correct = 8) {
  const id = `a-${subjectCn}-${month}-${day}`;
  await db.exec(`INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at)
    VALUES ('${id}','${FAMILY}','course-attempt','${subjectCn}',${day},
      '{"date":"${month}-${String(day).padStart(2, '0')}","total":${total},"correct":${correct}}'::jsonb,'${OWNER}',now())
    ON CONFLICT (record_id) DO NOTHING`);
}

async function basis(db, subject, month, day) {
  const r = await db.query('SELECT public.r5_course_day_covered_basis($1,$2,$3,$4) AS b', [FAMILY, month, subject, day]);
  return r.rows[0].b;
}
async function qualified(db, subject, month = '2026-11') {
  const r = await db.query('SELECT public.r5_month_course_qualification($1,$2,$3) AS o', [FAMILY, month, subject]);
  return r.rows[0].o;
}
async function submit(db, { subject, paper, picks, kind = 'monthly' }) {
  const r = await db.query('SELECT public.r5_child_record_assessment($1,$2,$3,$4,$5,$6,$7::jsonb) AS o',
    [FAMILY, DEVICE, paper, subject, kind, null, JSON.stringify(picks)]);
  return r.rows[0].o;
}
async function best(db, subject, month = '2026-11') {
  const r = await db.query('SELECT public.r5_child_assessment_best($1,$2,$3,$4) AS o', [FAMILY, month, subject, 'monthly']);
  return r.rows[0].o;
}
function picksFrom(key, correctCount) {
  const picks = {};
  key.forEach((item, i) => {
    picks[String(item.q)] = i < correctCount ? item.answer : (item.answer + 1) % item.opt;
  });
  return picks;
}
function sixItemKey() {
  return Array.from({ length: 6 }, (_, i) => {
    const q = i + 1;
    const choices = ['甲', '乙', '丙'];
    return { q, opt: 3, choices, answer: q % 3, correct: choices[q % 3],
      choice_sha256: choices.map((c) => crypto.createHash('sha256').update(c).digest('hex')), src: 'isolated-fixture' };
  });
}

async function main() {
  const startedAt = new Date().toISOString();
  const notes = [];
  const db = await newDb();

  /* ---------- 基线：生产当前状态（三份已应用迁移的原文） ---------- */
  for (const f of [SQL.registry, SQL.legacy, SQL.rpc]) {
    const r = await execSafe(db, read(f));
    if (!r.ok) throw new Error('baseline apply failed ' + f + ': ' + r.error);
  }
  const fnBeforeFix = await fnDefs(db);
  const objBeforeFix = await publicObjectCount(db);
  // schema.sql 已种 3 台本家设备（含 DEVICE）；这里只确认可用，不重复插入。
  await asUser(db, OWNER);

  const planMa = (await db.query(`SELECT day FROM public.r5_course_month_plan
    WHERE month='2026-11' AND subject='ma' ORDER BY day`)).rows.map((r) => r.day);
  const planCn = (await db.query(`SELECT day FROM public.r5_course_month_plan
    WHERE month='2026-11' AND subject='cn' ORDER BY day`)).rows.map((r) => r.day);
  const keyMa = (await db.query(`SELECT answer_key FROM public.r5_exam_papers
    WHERE paper_id='month-2026-11' AND subject='ma'`)).rows[0].answer_key;
  const keyCn = (await db.query(`SELECT answer_key FROM public.r5_exam_papers
    WHERE paper_id='month-2026-11' AND subject='cn'`)).rows[0].answer_key;

  // 生产口径历史：数学整月中文完成 + 若干中文作答行；语文只差最后一天（用于缺课拒绝）
  await seedChineseCourse(db, '数学', '2026-11', planMa);
  await seedChineseAnswer(db, '数学', '2026-11', planMa[0]);
  await seedChineseCourse(db, '语文', '2026-11', planCn.slice(0, -1));

  /* ================= A 复现缺陷（修复前） ================= */
  const aBasis = await basis(db, 'ma', '2026-11', planMa[0]);
  const aQual = await qualified(db, 'ma');
  const aSubmit = await submit(db, { subject: 'ma', paper: 'month-2026-11', picks: picksFrom(keyMa, 20) });
  const aRows = (await db.query(`SELECT count(*)::int c FROM public.growth_learning_records
    WHERE record_type='monthly-exam'`)).rows[0].c;
  check('A1', '缺陷复现：中文历史记录 + 代码调用 → 覆盖 basis=null、资格 COURSE_INCOMPLETE、交卷 MONTH_NOT_QUALIFIED（零写入）',
    aBasis === null && aQual.qualified === false && aQual.reason === 'COURSE_INCOMPLETE'
    && aSubmit.status === 'MONTH_NOT_QUALIFIED' && aSubmit.reason === 'COURSE_INCOMPLETE' && aRows === 0,
    { basis: aBasis, qual: { qualified: aQual.qualified, reason: aQual.reason, covered: aQual.covered_days, scheduled: aQual.scheduled_days },
      submit: { status: aSubmit.status, reason: aSubmit.reason }, monthlyRows: aRows });

  /* ================= 应用修复 ================= */
  const fixText = read(SQL.fix);
  const fixExec = fixText.replace(/--.*$/gm, '');
  const fixApply = await execSafe(db, fixText);
  const fnAfterFix = await fnDefs(db);
  const objAfterFix = await publicObjectCount(db);
  check('B0', '前滚可用且零破坏：3 个函数被重定义、无新增对象、可执行语句零 DROP/DELETE/UPDATE/CREATE TABLE',
    fixApply.ok && Object.keys(fnAfterFix).length === Object.keys(fnBeforeFix).length
    && objAfterFix.functions === objBeforeFix.functions && objAfterFix.relations === objBeforeFix.relations
    && !/\bDROP\b/i.test(fixExec) && !/\bDELETE\b/i.test(fixExec) && !/\bUPDATE\b/i.test(fixExec)
    && !/\bCREATE\s+TABLE\b/i.test(fixExec)
    && fnAfterFix['r5_course_day_covered_basis(text,text,text,integer)'] !== fnBeforeFix['r5_course_day_covered_basis(text,text,text,integer)'],
    { ok: fixApply.ok, error: fixApply.error, before: objBeforeFix, after: objAfterFix });

  /* ================= B 覆盖恢复（代码 + 中文双向） ================= */
  const bCode = await basis(db, 'ma', '2026-11', planMa[0]);
  const bCn = await basis(db, '数学', '2026-11', planMa[0]);
  const bFirst = await basis(db, 'ma', '2026-11', planMa[1]);
  const bQualCode = await qualified(db, 'ma');
  const bQualCn = await qualified(db, '数学');
  check('B1', '覆盖恢复：代码入参 / 中文入参都命中同一历史日（basis=course-complete），资格 qualified=true 两口径一致',
    bCode === 'course-complete' && bCn === 'course-complete' && bFirst === 'course-complete'
    && bQualCode.qualified === true && bQualCode.reason === 'COURSE_HISTORY_OK'
    && bQualCn.qualified === true && bQualCn.subject === 'ma' && bQualCn.subject_input === '数学',
    { bCode, bCn, bFirst, qualCode: { qualified: bQualCode.qualified, covered: bQualCode.covered_days, scheduled: bQualCode.scheduled_days },
      qualCn: { qualified: bQualCn.qualified, subject: bQualCn.subject, input: bQualCn.subject_input } });

  /* ================= C 证据恢复（只有中文作答行） ================= */
  const cSubmit = await submit(db, { subject: 'ma', paper: 'month-2026-11', picks: picksFrom(keyMa, 20) });
  check('C1', '证据恢复：历史作答行 subject=数学 时交卷不再 EVIDENCE_MISSING → RECORDED / 100 分 / passed=true',
    cSubmit.status === 'RECORDED' && cSubmit.correct === 20 && cSubmit.total === 20
    && cSubmit.score === 100 && cSubmit.passed === true && cSubmit.subject === 'ma' && cSubmit.subject_input === 'ma',
    { status: cSubmit.status, score: cSubmit.score, passed: cSubmit.passed, subject: cSubmit.subject });

  const cRow = (await db.query(`SELECT subject, record_id FROM public.growth_learning_records
    WHERE record_type='monthly-exam'`)).rows;
  check('C2', '成绩行科目统一写代码（不写中文、不混科），历史中文记录原样保留',
    cRow.length === 1 && cRow[0].subject === 'ma' && cRow[0].record_id.includes('-ma-')
    && (await db.query(`SELECT count(*)::int c FROM public.growth_learning_records
        WHERE subject IN ('语文','数学','英语','科学')`)).rows[0].c > 0,
    { rows: cRow });

  /* ================= D 闸门不动 ================= */
  const dCn = await qualified(db, 'cn');
  const dCnMiss = dCn.missing_days || [];
  const dSc = await qualified(db, 'sc');
  // 数学 30 日有中文完成记录、语文 30 日恰好没有 → 查语文 30 日必须 null（别名不跨科）
  const dCross = await basis(db, 'cn', '2026-11', 30);
  const dCrossMa = await basis(db, 'ma', '2026-11', 30);
  // 未来月：造 2027-01 的夹具卷（6 题）→ 必须 MONTH_NOT_CURRENT（不是 UNKNOWN_PAPER）
  const keyF = sixItemKey();
  await db.exec(`INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest)
    VALUES ('month-2027-01','monthly','2027-01','sc',6,'${JSON.stringify(keyF).replace(/'/g, "''")}'::jsonb,'ISOLATED-FUTURE')`);
  const dFuture = await submit(db, { subject: 'sc', paper: 'month-2027-01', picks: picksFrom(keyF, 6) });
  check('D1', '缺课仍拒：语文只差最后一天 → COURSE_INCOMPLETE 且 missing_days 恰好是那一天；科学无记录 → 整月缺',
    dCn.qualified === false && dCn.reason === 'COURSE_INCOMPLETE'
    && dCnMiss.length === 1 && dCnMiss[0] === planCn[planCn.length - 1]
    && dSc.qualified === false && dSc.reason === 'COURSE_INCOMPLETE' && (dSc.missing_days || []).length > 0,
    { cn: { reason: dCn.reason, missing: dCnMiss, covered: dCn.covered_days, scheduled: dCn.scheduled_days },
      sc: { reason: dSc.reason, missing: (dSc.missing_days || []).length } });

  check('D2', '不混科：拿数学记录查语文同一天 = null（别名只在同科内映射）；未来月仍 MONTH_NOT_CURRENT',
    dCross === null && dCrossMa === 'course-complete'
    && dFuture.status === 'MONTH_NOT_CURRENT' && dFuture.reason === 'FUTURE_MONTH',
    { crossBasis: dCross, crossMa: dCrossMa, future: dFuture.status });

  const dUnknown = await qualified(db, 'chinese');
  check('D3', '未知科目仍显式拒绝：qualified=BAD_SUBJECT（不猜、不退化成「全科放行」）',
    dUnknown.qualified === false && dUnknown.reason === 'BAD_SUBJECT', { out: dUnknown });

  /* ================= E 判分口径不变（5/6 = 83.33，不是 80） ================= */
  // 造 2026-10 的 6 题卷 + 1 天中文课程记录（真实结构，馆内夹具）
  const key6 = sixItemKey();
  await db.exec(`INSERT INTO public.r5_course_month_plan (month, subject, day) VALUES ('2026-10','en',3)`);
  await seedChineseCourse(db, '英语', '2026-10', [3]);
  await seedChineseAnswer(db, '英语', '2026-10', 3);
  await db.exec(`INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest)
    VALUES ('month-2026-10','monthly','2026-10','en',6,'${JSON.stringify(key6).replace(/'/g, "''")}'::jsonb,'ISOLATED-6ITEM')`);
  const e5 = await submit(db, { subject: 'en', paper: 'month-2026-10', picks: picksFrom(key6, 5), subjectCn: null });
  check('E1', '6 题 5 对 → 83.33 分达标（passed=true，比例 0.8333），阈值仍是 80% 不是别的数',
    e5.status === 'RECORDED' && e5.correct === 5 && e5.total === 6 && e5.passed === true
    && String(e5.score) === '83.33' && String(e5.ratio) === '0.8333',
    { status: e5.status, score: e5.score, ratio: e5.ratio, passed: e5.passed });

  // 20 题 15 对 = 75% 不达标；低分不覆盖已达标 best
  const e15 = await submit(db, { subject: 'ma', paper: 'month-2026-11', picks: picksFrom(keyMa, 15) });
  const eBestMa = await best(db, 'ma');
  check('E2', '20 题 16 对=80% 达标线边界不变 / 15 对=75% 记未达标且不覆盖已达标 best（best 仍 100，attempts=2）',
    e15.status === 'RECORDED' && e15.passed === false && String(e15.score) === '75'
    && eBestMa.attempts === 2 && eBestMa.best.score === 100 && eBestMa.best.passed === true,
    { low: { score: e15.score, passed: e15.passed }, best: eBestMa.best, attempts: eBestMa.attempts });

  const e16 = await submit(db, { subject: 'ma', paper: 'month-2026-11', picks: picksFrom(keyMa, 16) });
  const eReplay = await submit(db, { subject: 'ma', paper: 'month-2026-11', picks: picksFrom(keyMa, 16) });
  check('E3', '16/20 恰好 80% 判达标；同分重放 → ALREADY_RECORDED 零写入',
    e16.status === 'RECORDED' && e16.passed === true && String(e16.score) === '80'
    && eReplay.status === 'ALREADY_RECORDED' && eReplay.zero_write === true,
    { at16: { status: e16.status, score: e16.score, passed: e16.passed }, replay: eReplay.status });

  /* ================= F 跨家庭 + 安全回退 ================= */
  await asUser(db, 'r5-selftest-parent');   // 另一家账号
  const fForbidden = await submit(db, { subject: 'ma', paper: 'month-2026-11', picks: picksFrom(keyMa, 20) });
  await asUser(db, OWNER);
  check('F1', '跨家庭仍拒：另一家账号交本家月测 → FORBIDDEN_FAMILY 零写入（修复不改身份边界）',
    fForbidden.status === 'FORBIDDEN_FAMILY' && fForbidden.zero_write === true, { status: fForbidden.status });

  const rowsBeforeRollback = (await db.query(`SELECT count(*)::int c FROM public.growth_learning_records`)).rows[0].c;
  const subjectsBefore = (await db.query(`SELECT string_agg(DISTINCT subject, ',' ORDER BY subject) AS s
    FROM public.growth_learning_records`)).rows[0].s;
  const rollApply = await execSafe(db, read(SQL.rollback));
  const fnAfterRollback = await fnDefs(db);
  const rowsAfterRollback = (await db.query(`SELECT count(*)::int c FROM public.growth_learning_records`)).rows[0].c;
  const subjectsAfter = (await db.query(`SELECT string_agg(DISTINCT subject, ',' ORDER BY subject) AS s
    FROM public.growth_learning_records`)).rows[0].s;
  const restored = Object.entries(fnBeforeFix).every(([sig, h]) => fnAfterRollback[sig] === h);
  const defectBack = await basis(db, 'ma', '2026-11', planMa[0]);
  check('F2', '安全回退：3 个函数定义逐字回到原文（5 个只读函数指纹全等）、业务行数与科目值一字未改、缺陷如实复现',
    rollApply.ok && restored && rowsBeforeRollback === rowsAfterRollback
    && subjectsBefore === subjectsAfter && defectBack === null,
    { ok: rollApply.ok, error: rollApply.error, restored, rows: [rowsBeforeRollback, rowsAfterRollback],
      subjectsSame: subjectsBefore === subjectsAfter, defectBack });

  await db.close();

  const passed = CHECKS.filter((c) => c.pass).length;
  const evidence = {
    api: 'subject-alias-fix-isolated',
    instruction_comment_id: '7683847124',
    started_at: startedAt, finished_at: new Date().toISOString(),
    engine: 'PGlite (WASM PostgreSQL) — 零生产连接',
    executed_in_production: false,
    tested_files: { fix: SQL.fix, rollback: SQL.rollback },
    hashes: {
      fix_sha256: crypto.createHash('sha256').update(read(SQL.fix), 'utf8').digest('hex'),
      rollback_sha256: crypto.createHash('sha256').update(read(SQL.rollback), 'utf8').digest('hex'),
    },
    summary: { total: CHECKS.length, passed, failed: CHECKS.length - passed },
    checks: CHECKS, notes,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(evidence, null, 2), 'utf8');
  console.log(`\n${passed}/${CHECKS.length} PASS → ${path.relative(ROOT, OUT)}`);
  if (passed !== CHECKS.length) process.exit(1);
}

for (const ev of ['uncaughtException', 'unhandledRejection']) {
  process.on(ev, (e) => { console.error('\nERROR: ' + ((e && e.message) || e)); process.exit(1); });
}
main();
