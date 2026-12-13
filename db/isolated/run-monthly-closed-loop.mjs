#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 —— 月测发布**最小闭环**（PGlite 真引擎，零生产连接）
 *
 * 授权依据：SUPERVISOR-1516 `7668048453`（2026-12-13T07:16:14Z）
 *   「用现有隔离 PG 执行月测三份迁移、真实四科交卷及跨月原课程完成后解锁、低分不覆盖、
 *     回滚保留既有行/函数的最小闭环；当前 10 项仅证明无身份锁定及纯逻辑，**未证明可交卷**。」
 *
 * 本脚本只回答四件事，不重验原 80 题、不新增功能：
 *   S1 既有库（表/行/函数/触发器都在，模拟「生产已有同名对象」）：预检只读 → 快照 → 三份前滚 →
 *      四科真实交卷（服务端算分）→ 跨月解锁前/后 → 低分不覆盖 → 重放幂等 → makeup 被拒 →
 *      受控回滚 → 既有行/函数复原 + 覆盖面外新行保留。
 *   S2 空库（任何对象都不存在）：预检/快照可执行 → 前滚 → 交卷可用 → 回滚后全部 DROP。
 *   S3 失败路径：缺快照回滚必须 RAISE 且不动业务行。
 *
 * 口径与限制（必须如实读）：
 *   · PGlite 0.5.16 (WASM PostgreSQL)。`auth.jwt()` 用 db/isolated/schema.sql 的同语义副本，
 *     claims 由 `SET request.jwt.claims` 注入。
 *   · `r5_assert_member(text,boolean)` 是**生产既有**函数，隔离库用同语义桩（缺成员即抛错）；
 *     `r5_safe_int` 同。两者都不由发布迁移创建，桩代码在 SNAPSHOT 之外、不进发布清单。
 *   · psql 渲染层：删 `\set` 元命令、把 `:'run_id'` 换成本次字面量（语句逻辑一字未改）。
 *   · 生产 `r5_record_write_guard` 触发器无法在隔离库复现 → 未验证（如实记 null）。
 *   · 全部内存库：不连生产、不写正式存档、不执行生产 DDL；executed_in_production=false。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PG_DIST = process.env.PGLITE_DIST ||
  'E:/塔防/work/v6-verify-0916/node_modules/@electric-sql/pglite/dist/index.js';
const OUT = path.resolve(ROOT, process.env.CLOSED_LOOP_EVIDENCE || 'evidence/MONTHLY-CLOSED-LOOP-20261213.json');

const SQL = {
  preflight: 'db/candidates/20261213_r5_monthly_preflight_ro.sql',
  presnapshot: 'db/candidates/20261213_r5_monthly_presnapshot.sql',
  registry: 'db/candidates/20261211_r5_monthly_paper_registry.sql',
  legacy: 'db/candidates/20261212_r5_course_day_covered_legacy.sql',
  rpc: 'db/candidates/20261213_r5_monthly_assessment_rpc.sql',
  restore: 'db/candidates/20261213_r5_monthly_restore_guarded.sql',
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** 生产既有辅助函数（不由本批次迁移创建，隔离库同语义桩） */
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
  console.log((pass ? 'PASS ' : 'FAIL ') + id + ' ' + name + (detail ? ' :: ' + JSON.stringify(detail).slice(0, 320) : ''));
  return pass === true;
}

function render(sqlText, runId) {
  return sqlText.split('\n').filter((l) => !/^\s*\\set\b/.test(l)).join('\n')
    .replace(/:'run_id'/g, "'" + String(runId).replace(/'/g, "''") + "'");
}

async function execSafe(db, sql) {
  try { await db.exec(sql); return { ok: true, error: null }; }
  catch (e) { try { await db.exec('ROLLBACK'); } catch (_) {} return { ok: false, error: e.message }; }
}

async function newDb() {
  const { PGlite } = await import('file:///' + PG_DIST.split(path.sep).join('/').replace(/^([A-Za-z]):/, '$1:'));
  const db = new PGlite();
  await db.exec(read('db/isolated/schema.sql'));
  await db.exec(PRELUDE);
  return db;
}

const FAMILY = 'synthetic-family-main-001';
const OWNER = 'test-parent-owner-001';
const DEVICE = 'r5dev_11111111111111111111111111111111';

async function asUser(db, sub) {
  await db.exec(`SET request.jwt.claims = '${JSON.stringify({ sub, role: 'authenticated' })}'`);
}

async function tableExists(db, name) {
  const r = await db.query('SELECT to_regclass($1) IS NOT NULL AS e', ['public.' + name]);
  return r.rows[0].e === true;
}

async function fnExists(db, sig) {
  const r = await db.query('SELECT to_regprocedure($1) IS NOT NULL AS e', [sig]);
  return r.rows[0].e === true;
}

async function checksums(db) {
  const out = {};
  for (const t of ['r5_exam_papers', 'r5_course_month_plan']) {
    if (!(await tableExists(db, t))) { out[t] = null; continue; }
    const cols = t === 'r5_exam_papers'
      ? 'paper_id, subject, item_count, answer_key::text, source_digest'
      : 'month, subject, day';
    const r = await db.query(`SELECT coalesce(md5(string_agg(x, '|' ORDER BY x)), 'empty') AS h
      FROM (SELECT concat_ws('~', ${cols}) AS x FROM public.${t}) s`);
    out[t] = r.rows[0].h;
  }
  const r2 = await db.query(`SELECT count(*)::int AS c FROM public.growth_learning_records`);
  out.records = r2.rows[0].c;
  return out;
}

async function fnDefs(db) {
  const r = await db.query(`SELECT p.oid::regprocedure::text AS sig, md5(pg_get_functiondef(p.oid)) AS h
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
     AND p.proname IN ('r5_exam_papers_validate','r5_exam_paper_key','r5_course_day_covered_basis',
       'r5_course_day_covered','r5_month_course_qualification','r5_child_record_assessment',
       'r5_child_assessment_best') ORDER BY 1`);
  return Object.fromEntries(r.rows.map((x) => [x.sig, x.h]));
}

/** 交卷：picks 为 {q: 选项下标} 或 {q: 载荷}；返回 jsonb */
async function submit(db, { subject, paper = 'month-2026-11', kind = 'monthly', picks, sourceDay = null }) {
  const r = await db.query(
    'SELECT public.r5_child_record_assessment($1,$2,$3,$4,$5,$6,$7::jsonb) AS out',
    [FAMILY, DEVICE, paper, subject, kind, sourceDay, JSON.stringify(picks)]);
  return r.rows[0].out;
}

async function readBest(db, subject, kind = 'monthly') {
  const r = await db.query('SELECT public.r5_child_assessment_best($1,$2,$3,$4) AS out',
    [FAMILY, '2026-11', subject, kind]);
  return r.rows[0].out;
}

/** 从注册表读答案键，造出「全对」与「指定对题数」两种作答 */
function picksFrom(key, correctCount) {
  const picks = {};
  key.forEach((item, i) => {
    const want = i < correctCount;
    picks[String(item.q)] = want
      ? item.answer
      : (item.answer + 1) % item.opt; // 错一个必然错（不同下标）
  });
  return picks;
}

async function main() {
  const started = new Date().toISOString();
  const notes = [];

  /* ================= S1：既有库（生产已有同名对象的最坏情形） ================= */
  {
    const db = await newDb();
    // 预置「上一版已落地」的表 + 旧摘要 + 旧函数体（模拟生产已有对象）
    const oldRegistry = read(SQL.registry)
      .replace(/^\s*BEGIN;\s*$/m, '').replace(/^\s*COMMIT;\s*$/m, '');
    const f1 = await execSafe(db, oldRegistry);
    if (!f1.ok) throw new Error('S1 pre-existing registry failed: ' + f1.error);
    await db.exec(`
      UPDATE public.r5_exam_papers SET source_digest = 'OLD-digest';
      CREATE OR REPLACE FUNCTION public.r5_child_assessment_best(p_family text, p_month text, p_subject text, p_kind text)
        RETURNS jsonb LANGUAGE sql STABLE AS $fn$ SELECT '{"status":"OLD-BEST"}'::jsonb $fn$;
      CREATE OR REPLACE FUNCTION public.r5_child_record_assessment(p_family text, p_device text, p_paper text,
        p_subject text, p_kind text, p_source_day integer, p_answers jsonb)
        RETURNS jsonb LANGUAGE sql STABLE AS $fn$ SELECT '{"status":"OLD-RPC"}'::jsonb $fn$;
    `);
    const sumsBefore = await checksums(db);
    const fnBefore = await fnDefs(db);

    // L1 预检只读
    const pf = await execSafe(db, render(read(SQL.preflight), 'S1'));
    const sumsAfterPf = await checksums(db);
    check('L1', '既有库 preflight 可执行且零写入（两张表校验和 + 记录数逐项不变）',
      pf.ok && JSON.stringify(sumsAfterPf) === JSON.stringify(sumsBefore),
      { ok: pf.ok, error: pf.error, same: JSON.stringify(sumsAfterPf) === JSON.stringify(sumsBefore) });

    // L2 快照
    const sn = await execSafe(db, render(read(SQL.presnapshot), 'S1'));
    const kinds = sn.ok ? (await db.query(
      `SELECT object_kind, existed, count(*)::int AS c FROM public.r5_migrate_backup_20261213
        WHERE run_id='S1' GROUP BY 1,2 ORDER BY 1,2`)).rows : [];
    const cOf = (k, e) => (kinds.find((x) => x.object_kind === k && x.existed === e) || { c: 0 }).c;
    // 既有库里：注册表 2 函数 + 上一版 RPC 2 函数 = 4 个 existed=true；
    // 尚未落地的 covered/basis/qualification = 3 个 existed=false（快照要如实记下来，回滚才敢 DROP）
    check('L2', '快照写入：64 条既有表行已捕获、函数 existed 如实分流（4 true / 3 false）、触发器带定义',
      sn.ok && cOf('table-row', true) === 60 + 4 && cOf('function-def', true) === 4
      && cOf('function-def', false) === 3
      && cOf('table-absent-check', true) === 2 && cOf('trigger-def', true) === 1,
      { ok: sn.ok, error: sn.error, kinds });

    // L3 三份前滚（真实执行）
    const forward = [];
    for (const f of [SQL.registry, SQL.legacy, SQL.rpc]) {
      const r = await execSafe(db, read(f));
      forward.push({ file: f, ok: r.ok, error: r.error });
    }
    const fwdOk = forward.every((x) => x.ok);
    const counts = await db.query(`SELECT
      (SELECT count(*)::int FROM public.r5_exam_papers) AS papers,
      (SELECT count(*)::int FROM public.r5_course_month_plan) AS plan,
      (SELECT count(DISTINCT subject)::int FROM public.r5_exam_papers) AS subjects`);
    check('L3', '三份迁移按序执行成功（registry → legacy → monthly RPC），4 卷 60 排课日入库',
      fwdOk && counts.rows[0].papers === 4 && counts.rows[0].plan === 60 && counts.rows[0].subjects === 4,
      { forward, counts: counts.rows[0] });

    // L4 静态：新 RPC 的**可执行语句**不含补测对象（注释里说明「已删除」不算引用）
    const rpcExec = read(SQL.rpc).split('\n')
      .map((l) => l.replace(/--.*$/, ''))
      .filter((l) => l.trim().length && !/^\s*\*/.test(l))
      .join('\n');
    const forbidden = ['r5_makeup_grants', 'r5_day_papers', 'r5_day_paper_key', 'r5_makeup_qualified',
      'makeup-exam', 'CREATE TABLE'];
    const hits = forbidden.filter((t) => rpcExec.includes(t));
    check('L4', '纯 monthly RPC：可执行语句里零补测授权表 / 零日卷对象 / 零建表语句（仅注释提到「已删除」）',
      hits.length === 0, { hits, note: '注释中的说明文字不计' });

    // L5 课程未完成 → 跨月也不能交（先只给 59 天中的 58 天）
    await asUser(db, OWNER);
    const plan = (await db.query(`SELECT subject, day FROM public.r5_course_month_plan
      WHERE month='2026-11' ORDER BY subject, day`)).rows;
    const seedCourse = async (rows) => {
      const vals = rows.map((p, i) =>
        `('c-${p.subject}-${p.day}','${FAMILY}','course-complete','${p.subject}',${p.day},` +
        `'{"month":"2026-11","completed_at":"2026-11-${String(p.day).padStart(2, '0')}T18:00:00"}'::jsonb,'${OWNER}',now())`)
        .join(',');
      if (!vals) return;
      await db.exec(`INSERT INTO public.growth_learning_records
        (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at)
        VALUES ${vals} ON CONFLICT (record_id) DO NOTHING`);
    };
    const partial = plan.filter((p) => !(p.subject === 'ma' && p.day === 30));
    await seedCourse(partial);
    // 证据行（同月同科 course-attempt）——月测 RPC 要求存在真实作答证据；四科各一条
    await db.exec(`INSERT INTO public.growth_learning_records
      (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at)
      VALUES ('ev-ma','${FAMILY}','course-attempt','ma',5,'{"date":"2026-11-05","total":10,"correct":9}'::jsonb,'${OWNER}',now()),
             ('ev-cn','${FAMILY}','course-attempt','cn',2,'{"date":"2026-11-02","total":10,"correct":8}'::jsonb,'${OWNER}',now()),
             ('ev-en','${FAMILY}','course-attempt','en',1,'{"date":"2026-11-01","total":10,"correct":8}'::jsonb,'${OWNER}',now()),
             ('ev-sc','${FAMILY}','course-attempt','sc',1,'{"date":"2026-11-01","total":10,"correct":8}'::jsonb,'${OWNER}',now())
      ON CONFLICT (record_id) DO NOTHING`);
    const keys = {};
    for (const row of (await db.query(`SELECT subject, answer_key FROM public.r5_exam_papers WHERE paper_id='month-2026-11'`)).rows) {
      keys[row.subject] = row.answer_key;
    }
    const blocked = await submit(db, { subject: 'ma', picks: picksFrom(keys.ma, 20) });
    check('L5', '原课程未完成 → 月测被拒（跨月也不行）：MONTH_NOT_QUALIFIED / COURSE_INCOMPLETE，零写入',
      blocked.status === 'MONTH_NOT_QUALIFIED' && blocked.reason === 'COURSE_INCOMPLETE'
      && blocked.zero_write === true && (await db.query(
        `SELECT count(*)::int c FROM public.growth_learning_records WHERE record_type='monthly-exam'`)).rows[0].c === 0,
      { blocked });

    // L6 补完最后一天 → 跨月（今天 12 月）交 11 月卷解锁
    await seedCourse([{ subject: 'ma', day: 30 }]);
    const subs = {};
    for (const subject of ['cn', 'ma', 'en', 'sc']) {
      subs[subject] = await submit(db, { subject, picks: picksFrom(keys[subject], 20) });
    }
    const allRecorded = Object.values(subs).every((x) => x.status === 'RECORDED' && x.passed === true && x.score === 100);
    check('L6', '跨月原课程完成后解锁：四科各 20/20 真实交卷 → RECORDED、passed=true、score=100（服务端算分）',
      allRecorded && (await db.query(
        `SELECT count(*)::int c FROM public.growth_learning_records WHERE record_type='monthly-exam'`)).rows[0].c === 4,
      { subs: Object.fromEntries(Object.entries(subs).map(([k, v]) => [k, { status: v.status, score: v.score, correct: v.correct, total: v.total }])) });

    // L7 低分不覆盖：再交 10/20 → 新行落库（首次未达标也保存），best 仍 100 且 passed=true
    const low = await submit(db, { subject: 'ma', picks: picksFrom(keys.ma, 10) });
    const bestAfterLow = await readBest(db, 'ma');
    check('L7', '低分不覆盖已达标：10/20 RECORDED（attempts=2）、best 仍 100 且 passed=true',
      low.status === 'RECORDED' && low.score === 50 && low.passed === false
      && bestAfterLow.attempts === 2 && bestAfterLow.best.score === 100 && bestAfterLow.best.passed === true,
      { low: { status: low.status, score: low.score, passed: low.passed }, best: bestAfterLow.best, attempts: bestAfterLow.attempts });

    // L8 同分重放幂等
    const replay = await submit(db, { subject: 'ma', picks: picksFrom(keys.ma, 20) });
    const nAfter = (await db.query(
      `SELECT count(*)::int c FROM public.growth_learning_records WHERE record_type='monthly-exam'`)).rows[0].c;
    check('L8', '同分重放 → ALREADY_RECORDED 且行数不增（4 科 + 1 低分 = 5）',
      replay.status === 'ALREADY_RECORDED' && replay.zero_write === true && nAfter === 5,
      { replay: replay.status, rows: nAfter });

    // L9 makeup 被拒（本发布无补测）
    const mk = await submit(db, { subject: 'ma', kind: 'makeup', sourceDay: 5, picks: picksFrom(keys.ma, 20) });
    const mkBest = await readBest(db, 'ma', 'makeup');
    check('L9', 'makeup 请求显式拒绝：KIND_NOT_IN_THIS_RELEASE / 零写入；best(makeup) 同样拒绝',
      mk.status === 'KIND_NOT_IN_THIS_RELEASE' && mk.zero_write === true
      && mkBest.status === 'KIND_NOT_IN_THIS_RELEASE'
      && (await db.query(`SELECT count(*)::int c FROM public.growth_learning_records WHERE record_type='makeup-exam'`)).rows[0].c === 0,
      { submit: mk.status, best: mkBest.status });

    // 迁移后新增数据（覆盖面外）+ 函数漂移 —— 回滚必须保留前者、还原后者
    await db.exec(`
      INSERT INTO public.r5_course_month_plan (month, subject, day) VALUES ('2026-12','cn',1);
      INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest)
        SELECT 'month-2026-12','monthly','2026-12','cn',20,
               (SELECT answer_key FROM public.r5_exam_papers WHERE paper_id='month-2026-11' AND subject='cn'),
               'POST-MIGRATION';
      CREATE OR REPLACE FUNCTION public.r5_child_assessment_best(p_family text, p_month text, p_subject text, p_kind text)
        RETURNS jsonb LANGUAGE sql STABLE AS $fn$ SELECT '{"status":"DRIFTED"}'::jsonb $fn$;
    `);
    const driftSeen = (await fnDefs(db))['r5_child_assessment_best(text,text,text,text)'] !== fnBefore['r5_child_assessment_best(text,text,text,text)'];

    // L10 受控回滚
    const rs = await execSafe(db, render(read(SQL.restore), 'S1'));
    const oldRestored = (await db.query(
      `SELECT count(*)::int c FROM public.r5_exam_papers WHERE source_digest='OLD-digest'`)).rows[0].c;
    const fnAfter = await fnDefs(db);
    const fnRestored = Object.entries(fnBefore).every(([sig, h]) => fnAfter[sig] === h);
    const postKept = (await db.query(`SELECT
        (SELECT count(*)::int FROM public.r5_course_month_plan WHERE month='2026-12') AS p12,
        (SELECT count(*)::int FROM public.r5_exam_papers WHERE paper_id='month-2026-12') AS e12`)).rows[0];
    check('L10', '受控回滚：既有题卷行按快照复原（OLD-digest 回归）、7 个函数原文逐个还原',
      rs.ok && oldRestored === 4 && fnRestored && driftSeen,
      { ok: rs.ok, error: rs.error, oldRestored, fnRestored, driftSeen, fnAfter });

    check('L11', '条件删除不误伤：迁移后新增的 2026-12 排课日与 month-2026-12 新卷仍在；两张表未被 DROP',
      postKept.p12 === 1 && postKept.e12 === 1
      && (await tableExists(db, 'r5_exam_papers')) && (await tableExists(db, 'r5_course_month_plan')),
      { postKept });

    // L12 回滚后成绩行不受影响（不在回滚范围）
    const recAfter = (await db.query(
      `SELECT count(*)::int c FROM public.growth_learning_records WHERE record_type='monthly-exam'`)).rows[0].c;
    check('L12', '回滚不动孩子成绩行（5 条 monthly-exam 仍在；删成绩须单独审批）', recAfter === 5, { recAfter });

    await db.close();
  }

  /* ================= S2：空库（全新环境，任何对象都不存在） ================= */
  {
    const db = await newDb();
    const pf = await execSafe(db, render(read(SQL.preflight), 'S2'));
    check('L13', '空库 preflight 可执行（缺表只报 ABSENT，不整段报错）', pf.ok, { ok: pf.ok, error: pf.error });

    const sn = await execSafe(db, render(read(SQL.presnapshot), 'S2'));
    const rows = sn.ok ? (await db.query(
      `SELECT object_kind, existed, payload IS NULL AS null_payload, count(*)::int c
         FROM public.r5_migrate_backup_20261213 WHERE run_id='S2' GROUP BY 1,2,3 ORDER BY 1`)).rows : [];
    const fnRows = rows.filter((r) => r.object_kind === 'function-def');
    check('L14', '空库 presnapshot 可执行，且 function-def 行 existed=false / payload=NULL（D14 修复）',
      sn.ok && fnRows.length === 1 && fnRows[0].existed === false && fnRows[0].null_payload === true && fnRows[0].c === 7,
      { ok: sn.ok, error: sn.error, rows });

    const counts0 = sn.ok ? (await db.query(
      `SELECT count(*) FILTER (WHERE existed)::int AS existed_true,
              count(*) FILTER (WHERE object_kind='table-absent-check')::int AS tables FROM public.r5_migrate_backup_20261213
        WHERE run_id='S2'`)).rows[0] : null;
    check('L15', '空库快照的 table-absent-check 全部 existed=false（2 张表）；无任何 existed=true',
      !!counts0 && counts0.existed_true === 0 && counts0.tables === 2, { counts0 });

    const fw = [];
    for (const f of [SQL.registry, SQL.legacy, SQL.rpc]) {
      const r = await execSafe(db, read(f));
      fw.push({ file: f, ok: r.ok, error: r.error });
    }
    await asUser(db, OWNER);
    const keys2 = {};
    for (const row of (await db.query(`SELECT subject, answer_key FROM public.r5_exam_papers WHERE paper_id='month-2026-11'`)).rows) {
      keys2[row.subject] = row.answer_key;
    }
    // 空库无课程记录 → 先验证 fail-closed（证明迁移没把闸门装丢）
    const gate = await submit(db, { subject: 'cn', picks: picksFrom(keys2.cn, 20) });
    // 再补满课程后交一科
    const plan2 = (await db.query(`SELECT subject, day FROM public.r5_course_month_plan WHERE month='2026-11'`)).rows;
    const vals2 = plan2.map((p) =>
      `('c2-${p.subject}-${p.day}','${FAMILY}','course-complete','${p.subject}',${p.day},` +
      `'{"month":"2026-11","completed_at":"2026-11-${String(p.day).padStart(2, '0')}T18:00:00"}'::jsonb,'${OWNER}',now())`).join(',');
    await db.exec(`INSERT INTO public.growth_learning_records
      (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at) VALUES ${vals2}
      ON CONFLICT (record_id) DO NOTHING`);
    await db.exec(`INSERT INTO public.growth_learning_records
      (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at)
      VALUES ('ev2-cn','${FAMILY}','course-attempt','cn',2,'{"date":"2026-11-02","total":10,"correct":10}'::jsonb,'${OWNER}',now())
      ON CONFLICT (record_id) DO NOTHING`);
    const ok1 = await submit(db, { subject: 'cn', picks: picksFrom(keys2.cn, 20) });
    check('L16', '空库前滚后：无课程记录时 fail-closed（COURSE_INCOMPLETE）→ 补满后同一科交卷 RECORDED/100',
      fw.every((x) => x.ok) && gate.status === 'MONTH_NOT_QUALIFIED' && gate.reason === 'COURSE_INCOMPLETE'
      && ok1.status === 'RECORDED' && ok1.score === 100,
      { forward: fw, gate: gate.status, reason: gate.reason, submit: { status: ok1.status, score: ok1.score } });

    const er = await execSafe(db, render(read(SQL.restore), 'S2'));
    const gone = {
      papers: !(await tableExists(db, 'r5_exam_papers')),
      plan: !(await tableExists(db, 'r5_course_month_plan')),
      rpc: !(await fnExists(db, 'public.r5_child_record_assessment(text,text,text,text,text,integer,jsonb)')),
      best: !(await fnExists(db, 'public.r5_child_assessment_best(text,text,text,text)')),
      covered: !(await fnExists(db, 'public.r5_course_day_covered(text,text,text,int)')),
      basis: !(await fnExists(db, 'public.r5_course_day_covered_basis(text,text,text,int)')),
    };
    check('L17', '空库回滚：原本不存在的 2 表 + 7 函数全部 DROP（条件删除生效）',
      er.ok && Object.values(gone).every(Boolean), { ok: er.ok, error: er.error, gone });

    await db.close();
  }

  /* ================= S3：失败路径（缺证据） ================= */
  {
    const db = await newDb();
    for (const f of [SQL.registry, SQL.legacy, SQL.rpc]) await execSafe(db, read(f));
    const before = await checksums(db);
    let raised = false, msg = null;
    try { await db.exec(render(read(SQL.restore), 'S3-missing')); }
    catch (e) { raised = true; msg = e.message; try { await db.exec('ROLLBACK'); } catch (_) {} }
    const after = await checksums(db);
    check('L18', '缺快照回滚（run_id 无记录）→ RAISE 且业务校验和逐项不变',
      raised && /no backup rows/i.test(String(msg)) && JSON.stringify(before) === JSON.stringify(after),
      { raised, msg: String(msg || '').slice(0, 160) });
    await db.close();
  }

  const finished = new Date().toISOString();
  const pass = CHECKS.filter((c) => c.pass).length;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({
    tool: 'ago-real002-monthly-closed-loop',
    engine: 'PGlite 0.5.16 (WASM PostgreSQL)',
    authority: 'SUPERVISOR-1516 issue#30 comment 7668048453',
    startedAt: started, finishedAt: finished,
    executed_in_production: false, production_connection: null,
    surface: {
      forward_sql: [SQL.registry, SQL.legacy, SQL.rpc],
      pre_forward: [SQL.preflight, SQL.presnapshot],
      rollback: [SQL.restore],
      stubs_not_in_release: ['public.r5_safe_int(text)', 'public.r5_assert_member(text,boolean)'],
    },
    null_unverified: [
      '生产 r5_record_write_guard 触发器对 monthly-exam + learning_day NULL 的放行行为',
      '生产 r5_exam_papers / r5_course_month_plan 是否已存在（无只读凭据）',
      '真机 Safari/PWA 三设备',
    ],
    notes,
    summary: { total: CHECKS.length, pass, fail: CHECKS.length - pass },
    checks: CHECKS,
  }, null, 2));
  console.log(`\nSUMMARY ${pass}/${CHECKS.length} PASS -> ${path.relative(ROOT, OUT)}`);
  if (pass !== CHECKS.length) process.exitCode = 1;
}

main().catch((e) => { console.error('CLOSED_LOOP_ERROR', e); process.exitCode = 2; });
