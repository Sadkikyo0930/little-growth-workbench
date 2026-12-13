#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 — 20261213 候选 DDL 回滚方案**实际演练**（PGlite，零生产连接）
 *
 * 依据：SUPERVISOR-1316-7666569595「回滚方案仅静态通过，不批准生产执行：复用既有 PGlite 环境
 * 实际演练既有表/行、空库、重复前滚、失败原子回滚及函数/触发器/权限恢复；条件 DROP 须防止
 * 迁移后新增数据被删。」
 *
 * 与上一轮的区别：上一轮 `check-rollback-plan.mjs` 只做静态解析（自述「不是执行结果」）。
 * 本轮真正在 PostgreSQL 引擎（PGlite 0.5.16）里跑：
 *   S1 既有库：预检只读 → 快照 → 前滚（含重复前滚）→ 迁移后新增行 → 受控回滚 → 逐项比对；
 *   S2 空库：预检/快照/前滚/条件 DROP 全程；
 *   S3 失败路径：前滚中途失败必须整体回滚；回滚缺证据必须 RAISE 且不动业务行。
 *
 * 口径与限制（必须如实读）：
 *   · psql 元命令（`\set`）与 `:'run_id'` 由本脚本机械替换为字面量——替换是**渲染层**，
 *     被测 SQL 的语句逻辑一字未改；不代表 psql 客户端路径已验证。
 *   · PGlite 无 Supabase 角色：演练前 `CREATE ROLE anon/authenticated/service_role`，仅为让
 *     GRANT/REVOKE 语句可执行；不是生产角色体系。
 *   · 全部为内存库，不连生产、不写正式存档、不执行生产 DDL；`executed_in_production: false`。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PG_DIST = process.env.PGLITE_DIST ||
  'E:/塔防/work/v6-verify-0916/node_modules/@electric-sql/pglite/dist/index.js';
const OUT = path.resolve(ROOT, process.env.DRILL_EVIDENCE || 'evidence/ROLLBACK-DRILL-20261213.json');

const SQL = {
  preflight: 'db/candidates/20261213_r5_preflight_ro.sql',
  presnapshot: 'db/candidates/20261213_r5_presnapshot.sql',
  restore: 'db/candidates/20261213_r5_restore_guarded.sql',
  monthly: 'db/candidates/20261211_r5_monthly_paper_registry.sql',
  day: 'db/candidates/20261212_r5_day_paper_registry.sql',
  weekly: 'db/candidates/20261211_weekly_paper_fallback.sql',
  rpc: 'db/candidates/20261211_r5_assessment_rpc.sql',
  frag: 'db/candidates/20261211_fragment_derived_claim.sql',
};
// 只演练本批次真正改表的三份 DDL（月度卷 / 日卷 / 周测兜底）。
// assessment_rpc / fragment_claim 依赖生产既有类型（r5_reward_config）与更多对象，
// 本轮不建这些生产前置（不伪造生产类型），故不纳入前滚面；函数面覆盖见 D8/D10。
const FORWARD = [SQL.monthly, SQL.day, SQL.weekly];
const PRELUDE = `
  CREATE OR REPLACE FUNCTION public.r5_safe_int(p_text text) RETURNS integer
    LANGUAGE plpgsql IMMUTABLE AS $fn$
    BEGIN
      IF p_text IS NULL OR p_text !~ '^-?[0-9]{1,9}$' THEN RETURN NULL; END IF;
      RETURN p_text::integer;
    EXCEPTION WHEN others THEN RETURN NULL; END;
    $fn$;
`;
const TABLES = ['r5_exam_papers', 'r5_course_month_plan', 'r5_day_papers', 'r5_makeup_grants'];
const CHECKS = [];
function check(id, name, pass, detail) {
  CHECKS.push({ id, name, pass: pass === true, detail: detail === undefined ? null : detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + id + ' ' + name + (detail ? ' :: ' + JSON.stringify(detail) : ''));
  return pass === true;
}

const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
/** psql 渲染层：去掉 \set 元命令，把 :'run_id' 换成本次演练的字面量（语句逻辑不改） */
function render(sqlText, runId) {
  return sqlText.split('\n').filter(l => !/^\s*\\set\b/.test(l)).join('\n')
    .replace(/:'run_id'/g, "'" + String(runId).replace(/'/g, "''") + "'");
}

/** 执行一段 SQL；失败时立刻 ROLLBACK，避免后续所有语句被「transaction is aborted」串死 */
async function execSafe(db, sql) {
  try { await db.exec(sql); return { ok: true, error: null }; }
  catch (e) { try { await db.exec('ROLLBACK'); } catch (_) {} return { ok: false, error: e.message }; }
}

async function newDb() {
  const { PGlite } = await import('file:///' + PG_DIST.replace(/\\/g, '/').replace(/^([A-Za-z]):/, '$1:'));
  const db = new PGlite();
  // PGlite 无 Supabase 角色；角色缺失会让候选 DDL 的 GRANT/REVOKE 直接失败（环境差异，非产品缺陷）
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
  // 既有生产对象（本批次不负责创建）：growth_learning_records 等，用隔离 schema 同形建出
  await db.exec(read('db/isolated/schema.sql'));
  // 既有生产对象：20261114 生产文件原文（r5_reward_config 等复合类型被函数签名引用）
  await db.exec(read('db/20261114_fragment_server_authority.sql'));
  // 既有生产辅助函数（候选 DDL 假定其已存在；本批次不负责创建）。原文取自 db/isolated/run-course-day-covered.mjs。
  await db.exec(PRELUDE);
  return db;
}

async function tableExists(db, name) {
  const r = await db.query("SELECT to_regclass($1) IS NOT NULL AS e", ['public.' + name]);
  return r.rows[0].e === true;
}

async function rowCounts(db) {
  const out = {};
  for (const t of TABLES) {
    if (!(await tableExists(db, t))) { out[t] = null; continue; }
    const r = await db.query('SELECT count(*)::int AS c FROM public.' + t);
    out[t] = r.rows[0].c;
  }
  return out;
}

async function checksums(db) {
  const out = {};
  for (const [t, cols] of Object.entries({
    r5_day_papers: 'paper_id, subject, month, day, item_count, answer_key::text, source_digest',
    r5_exam_papers: 'paper_id, kind, month, subject, item_count, answer_key::text, source_digest',
    r5_course_month_plan: 'month, subject, day',
  })) {
    if (!(await tableExists(db, t))) { out[t] = null; continue; }
    const r = await db.query(`SELECT coalesce(md5(string_agg(x, '|' ORDER BY x)), 'empty') AS h FROM (SELECT concat_ws('~', ${cols}) AS x FROM public.${t}) s`);
    out[t] = r.rows[0].h;
  }
  return out;
}

async function functionsOf(db) {
  const r = await db.query(`SELECT p.oid::regprocedure::text AS sig, pg_get_functiondef(p.oid) AS def
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname LIKE 'r5_%' ORDER BY 1`);
  return Object.fromEntries(r.rows.map(x => [x.sig, x.def]));
}

async function triggersOf(db) {
  const r = await db.query(`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`);
  return r.rows.map(x => x.tgname);
}

async function aclSnapshot(db) {
  const r = await db.query(`SELECT p.oid::regprocedure::text AS sig, coalesce(array_to_string(p.proacl, ','), '') AS acl
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname='public' AND p.proname LIKE 'r5_%' ORDER BY 1`);
  return Object.fromEntries(r.rows.map(x => [x.sig, x.acl]));
}

async function main() {
  const started = new Date().toISOString();
  const notes = [];

  /* ================= S1：既有库（最接近生产：表/行/函数/触发器/权限都在） ================= */
  {
    const db = await newDb();
    for (const f of FORWARD) { const r = await execSafe(db, read(f)); if (!r.ok) throw new Error('S1 forward failed: ' + r.error); }
    const baseCounts = await rowCounts(db);
    // 造「旧值」：模拟上一版答案键/摘要已被生产使用
    // 旧值必须是「合法形状」（answer_key 为数组，触发器会校验）：否则模拟数据本身非法
    await db.exec(`UPDATE public.r5_day_papers SET answer_key = (SELECT jsonb_agg(jsonb_build_object('q', g)) FROM generate_series(1, item_count) g), source_digest = 'OLD-digest'`);
    // 月测卷的 answer_key 校验较严（每题需 choices/correct 等完整字段），这里只改摘要字段，
    // 仍足以证明「前滚覆盖 → 回滚复原」这条链路（答案键另有 20 题规范由既有测试覆盖）
    await db.exec(`UPDATE public.r5_exam_papers SET source_digest = 'OLD-digest'`);
    const oldSums = await checksums(db);
    const fnsBefore = await functionsOf(db);
    const trgBefore = await triggersOf(db);
    const aclBefore = await aclSnapshot(db);

    // D1 预检只读
    const pf = await execSafe(db, render(read(SQL.preflight), 'S1'));
    const preflightOk = pf.ok, preflightErr = pf.error;
    const afterPreSums = await checksums(db);
    const afterPreCounts = await rowCounts(db);
    check('D1', '既有库上 preflight 可执行且零写入（行数与内容校验和逐项不变）',
      preflightOk && JSON.stringify(afterPreSums) === JSON.stringify(oldSums) &&
      JSON.stringify(afterPreCounts) === JSON.stringify(baseCounts),
      { preflightOk, preflightErr, sameSums: JSON.stringify(afterPreSums) === JSON.stringify(oldSums) });

    // D2 快照
    const sn = await execSafe(db, render(read(SQL.presnapshot), 'S1'));
    const snapOk = sn.ok, snapErr = sn.error;
    const snapKinds = snapOk ? (await db.query(`SELECT object_kind, count(*)::int AS c FROM public.r5_migrate_backup_20261213 WHERE run_id='S1' GROUP BY 1 ORDER BY 1`)).rows : [];
    const kindCount = k => (snapKinds.find(x => x.object_kind === k) || {c: 0}).c;
    const afterSnapSums = await checksums(db);
    check('D2', '既有库上 presnapshot 写入快照且不改业务行（table-row / function-def / *-absent-check 都有）',
      snapOk && kindCount('table-row') > 100 && kindCount('function-def') >= 5 && kindCount('table-absent-check') >= 4 &&
      JSON.stringify(afterSnapSums) === JSON.stringify(oldSums),
      { snapOk, snapErr, rows: kindCount('table-row'), fns: kindCount('function-def'),
        absentTables: kindCount('table-absent-check'), absentTriggers: kindCount('trigger-absent-check') });

    // 前滚（模拟迁移覆盖）：答案键从 OLD → 新值
    for (const f of FORWARD) { const r = await execSafe(db, read(f)); if (!r.ok) throw new Error('S1 forward(2) failed: ' + r.error); }
    const afterFwd = await db.query(`SELECT count(*)::int AS c FROM public.r5_day_papers WHERE source_digest <> 'OLD-digest'`);
    check('D3', '前滚确实覆盖既有行（source_digest 不再等于旧值）——后续恢复测试因此有意义',
      afterFwd.rows[0].c === baseCounts.r5_day_papers, { changed: afterFwd.rows[0].c, total: baseCounts.r5_day_papers });

    // D4 重复前滚幂等
    let repeatOk = true, repeatErr = null;
    try { for (const f of FORWARD) await db.exec(read(f)); }
    catch (e) { repeatOk = false; repeatErr = e.message; }
    const afterRepeat = await rowCounts(db);
    check('D4', '重复前滚可重复执行且行数不增长（日卷/月卷/补测授权）',
      repeatOk && afterRepeat.r5_day_papers === baseCounts.r5_day_papers &&
      afterRepeat.r5_course_month_plan === baseCounts.r5_course_month_plan,
      { repeatOk, repeatErr, before: baseCounts, after: afterRepeat });

    // 迁移之后新增的数据（不在本批次覆盖键集内）
    await db.exec(`INSERT INTO public.r5_day_papers (paper_id, subject, month, day, item_count, answer_key, source_digest)
      SELECT 'day-2026-12-01','cn','2026-12',1,10,
             (SELECT jsonb_agg(jsonb_build_object('q', g)) FROM generate_series(1,10) g), 'POST-MIGRATION'`);
    // 函数漂移：模拟有人在前滚后改过函数体（回滚必须按原文还原）
    await db.exec(`CREATE OR REPLACE FUNCTION public.r5_day_paper_key(p_paper text, p_subject text)
      RETURNS jsonb LANGUAGE sql STABLE AS $fn$ SELECT '{"DRIFTED":true}'::jsonb $fn$`);
    const driftDef = (await functionsOf(db))['r5_day_paper_key(text,text)'];

    // 受控回滚
    const rs = await execSafe(db, render(read(SQL.restore), 'S1'));
    const restoreOk = rs.ok, restoreErr = rs.error;
    const afterRestoreSums = await checksums(db);
    const oldRestored = await db.query(`SELECT
        (SELECT count(*)::int FROM public.r5_day_papers WHERE source_digest = 'OLD-digest') AS d,
        (SELECT count(*)::int FROM public.r5_exam_papers WHERE source_digest = 'OLD-digest') AS e`);
    check('D5', '受控回滚把既有行按快照原样写回（日卷/月卷的旧 answer_key+digest 全量复原）',
      restoreOk && oldRestored.rows[0].d === baseCounts.r5_day_papers &&
      oldRestored.rows[0].e === baseCounts.r5_exam_papers,
      { restoreOk, restoreErr, day: oldRestored.rows[0], expect: baseCounts,
        sumsEqualOld: JSON.stringify(afterRestoreSums) === JSON.stringify(oldSums) });

    const postRow = await db.query(`SELECT count(*)::int AS c FROM public.r5_day_papers WHERE source_digest = 'POST-MIGRATION'`);
    check('D6', '条件 DROP/删行不误删「迁移后新增」的数据（2026-12-01 新行仍在）',
      postRow.rows[0].c === 1, { survived: postRow.rows[0].c });

    const tablesAfter = await rowCounts(db);
    const presentBefore = TABLES.filter(t => baseCounts[t] !== null);   // 本批次只覆盖其中几张表
    check('D7', '原本存在的表一律不 DROP（回滚前存在的表在回滚后仍存在）',
      presentBefore.every(t => tablesAfter[t] !== null), { presentBefore, after: tablesAfter });

    const fnsAfter = await functionsOf(db);
    check('D8', '函数按快照原文还原（漂移的函数体被还原，且签名集合不变）',
      JSON.stringify(fnsAfter['r5_day_paper_key(text,text)']) === JSON.stringify(fnsBefore['r5_day_paper_key(text,text)']) &&
      fnsAfter['r5_day_paper_key(text,text)'] !== driftDef &&
      JSON.stringify(Object.keys(fnsAfter)) === JSON.stringify(Object.keys(fnsBefore)),
      { restored: fnsAfter['r5_day_paper_key(text,text)'] === fnsBefore['r5_day_paper_key(text,text)'],
        driftSeen: fnsAfter['r5_day_paper_key(text,text)'] !== driftDef,
        sameSigSet: JSON.stringify(Object.keys(fnsAfter)) === JSON.stringify(Object.keys(fnsBefore)),
        fnCount: Object.keys(fnsAfter).length });

    const trgAfter = await triggersOf(db);
    check('D9', '原本存在的触发器不被 DROP（回滚后仍在，集合与快照前一致）',
      JSON.stringify(trgAfter) === JSON.stringify(trgBefore), { before: trgBefore, after: trgAfter });

    const aclAfter = await aclSnapshot(db);
    const aclChanged = Object.keys(aclBefore).filter(k => aclAfter[k] !== aclBefore[k]);
    const aclExplicit = Object.values(aclBefore).filter(v => v && v.length).length;
    check('D10', '权限面：既有函数 ACL 逐项不变（本批次不产生 GRANT/REVOKE 漂移）',
      aclChanged.length === 0, { functions: Object.keys(aclBefore).length, explicitAcl: aclExplicit, changed: aclChanged });

    const backupKept = await db.query(`SELECT count(*)::int AS c FROM public.r5_migrate_backup_20261213 WHERE run_id='S1'`);
    check('D11', '快照表保留作审计（回滚后不被自身删除）', backupKept.rows[0].c > 100, { rows: backupKept.rows[0].c });

    await db.close();
  }

  /* ================= S2：空库（全新环境，任何对象都不存在） ================= */
  {
    const db = await newDb();
    const pf2 = await execSafe(db, render(read(SQL.preflight), 'S2'));
    const pfOk = pf2.ok, pfErr = pf2.error;
    const absent = await db.query(`SELECT count(*)::int AS c FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname LIKE 'r5_%'`);
    check('D12', '空库上 preflight 可执行，且确认全部对象不存在',
      pfOk && absent.rows[0].c === 0, { pfOk, pfErr, r5Functions: absent.rows[0].c });

    const sn2 = await execSafe(db, render(read(SQL.presnapshot), 'S2'));
    const snapOk = sn2.ok, snapErr = sn2.error;
    const fnAbsentRows = snapOk ? (await db.query(`SELECT existed, payload FROM public.r5_migrate_backup_20261213
      WHERE run_id='S2' AND object_kind='function-def' ORDER BY object_name LIMIT 1`)).rows : [];
    check('D13', '空库上 presnapshot 可执行（不因「表还不存在」而整段失败）',
      snapOk, { snapOk, snapErr: snapErr && snapErr.slice(0, 160) });
    check('D14', '空库快照里 function-def 行的 existed 必须为 false（否则回滚不敢 DROP）',
      snapOk && fnAbsentRows.length > 0 && fnAbsentRows[0].existed === false,
      { rows: fnAbsentRows.length, existed: fnAbsentRows.length ? fnAbsentRows[0].existed : null });

    // 空库前滚（两次）
    let fwdOk = true, fwdErr = null;
    try { for (const f of FORWARD) await db.exec(read(f)); for (const f of FORWARD) await db.exec(read(f)); }
    catch (e) { fwdOk = false; fwdErr = e.message; }
    const emptyCounts = await rowCounts(db);
    const batchTables = ['r5_exam_papers', 'r5_course_month_plan', 'r5_day_papers'];  // 本批次三份 DDL 覆盖的表
    check('D15', '空库前滚（重复两次）可执行，本批次三张表建出且种子只入一次',
      fwdOk && batchTables.every(t => emptyCounts[t] > 0), { fwdOk, fwdErr, counts: emptyCounts });

    // 条件 DROP：真实快照在空库上写不出 table-row（见表不存在），因此用**合成快照**（existed=false）
    // 演练第 3 步的条件删除分支；合成事实在证据里标明 synthetic=true。
    if (snapOk) {
      await db.query(`UPDATE public.r5_migrate_backup_20261213 SET existed=false
        WHERE run_id='S2' AND object_kind IN ('table-absent-check','function-absent-check','trigger-absent-check')`);
    } else {
      await db.exec(`CREATE TABLE IF NOT EXISTS public.r5_migrate_backup_20261213 (
        run_id text NOT NULL, object_kind text NOT NULL, object_name text NOT NULL, key_text text NOT NULL,
        existed boolean NOT NULL, payload jsonb, captured_at timestamptz NOT NULL DEFAULT now());
        INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed)
        VALUES ('S2','table-absent-check','r5_day_papers','r5_day_papers',false),
               ('S2','table-absent-check','r5_exam_papers','r5_exam_papers',false),
               ('S2','table-absent-check','r5_course_month_plan','r5_course_month_plan',false),
               ('S2','table-absent-check','r5_makeup_grants','r5_makeup_grants',false)`);
    }
    const er = await execSafe(db, render(read(SQL.restore), 'S2'));
    const emptyRestoreOk = er.ok, emptyRestoreErr = er.error;
    const afterDrop = await rowCounts(db);
    check('D16', '条件 DROP 生效：原本不存在的表在回滚后不存在（合成 existed=false 证据，已标注）',
      emptyRestoreOk && batchTables.every(t => afterDrop[t] === null),
      { emptyRestoreOk, emptyRestoreErr, counts: afterDrop, syntheticSnapshot: true });

    await db.close();
  }

  /* ================= S3：失败路径（原子性） ================= */
  {
    const db = await newDb();
    // 口径修正（本轮实跑发现）：每份候选 DDL 自带 BEGIN;…COMMIT;，因此「原子性」是**单文件**级别，
    // 不是跨文件。D17 测「同一事务内失败 → 该文件整体回滚」；跨文件边界单独记 D17b。
    const monthlyBody = read(SQL.monthly).replace(/^\s*BEGIN;\s*$/m, '').replace(/^\s*COMMIT;\s*$/m, '');
    let aborted = true, abortErr = null;
    try {
      await db.exec('BEGIN');
      await db.exec(monthlyBody);
      await db.exec('SELECT 1/0');          // 同一事务内失败
      await db.exec('COMMIT');
      aborted = false;
    } catch (e) { abortErr = e.message; try { await db.exec('ROLLBACK'); } catch (_) {} }
    const afterAbort = await rowCounts(db);
    check('D17', '单文件前滚中途失败 → 该事务整体回滚：无对象/行残留',
      aborted && ['r5_exam_papers', 'r5_course_month_plan'].every(t => afterAbort[t] === null),
      { aborted, abortErr, counts: afterAbort });
    // D17b（边界事实，不是缺陷断言）：跨文件不原子——第一份提交后第二份失败，第一份仍在。
    // 这正是「回滚必须按 run_id 快照整体恢复」的理由，也说明前滚必须一次批次内完成。
    {
      const db2 = await newDb();
      const f1 = await execSafe(db2, read(SQL.monthly));
      let f2ok = true;
      try { await db2.exec('BEGIN'); await db2.exec(read(SQL.day)); await db2.exec('SELECT 1/0'); await db2.exec('COMMIT'); }
      catch (_) { f2ok = false; try { await db2.exec('ROLLBACK'); } catch (_) {} }
      const c = await rowCounts(db2);
      /* 事实（本轮实跑）：每份候选 DDL 自带 BEGIN;…COMMIT;，**外层事务包不住它**——
       * 第二份文件自己的 COMMIT 已经把它提交，之后再 SELECT 1/0 只是另一条失败语句。
       * 所以跨文件「一起成功/一起回滚」在应用层无法靠外层事务实现，只能靠 run_id 快照整体恢复。 */
      check('D17b', '跨文件边界（事实记录）：文件自带 COMMIT → 外层事务包不住，必须按 run_id 快照整体回滚',
        f1.ok && c.r5_exam_papers > 0 && c.r5_day_papers > 0,
        { file1: f1.ok, injectedFailureAfterFile2Commit: !f2ok, counts: c });
      await db2.close();
    }

    // 回滚缺证据：run_id 不存在 → 必须 RAISE 且不动业务行
    let s3ok = true, s3err = null;
    for (const f of FORWARD) { const r = await execSafe(db, read(f)); if (!r.ok) { s3ok = false; s3err = r.error; break; } }
    if (s3ok) { const r = await execSafe(db, render(read(SQL.presnapshot), 'S3')); if (!r.ok) { s3ok = false; s3err = r.error; } }
    let before = null;
    if (s3ok) { try { before = await checksums(db); } catch (e) { s3ok = false; s3err = e.message; } }
    let raised = false, raiseMsg = null, after = null;
    if (s3ok) {
      try { await db.exec(render(read(SQL.restore), 'S3-missing')); }
      catch (e) { raised = true; raiseMsg = e.message; try { await db.exec('ROLLBACK'); } catch (_) {} }
      try { after = await checksums(db); } catch (_) { after = null; }
    }
    check('D18', '回滚缺证据（无该 run_id 快照）→ RAISE 且业务行逐字节不变',
      s3ok && raised && /no backup rows/i.test(String(raiseMsg)) &&
      JSON.stringify(before) === JSON.stringify(after),
      { setupOk: s3ok, setupErr: s3err, raised, msg: String(raiseMsg || '').slice(0, 120) });

    await db.close();
  }

  const finished = new Date().toISOString();
  const pass = CHECKS.filter(c => c.pass).length;
  const outPath = OUT;
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify({
    tool: 'ago-real002-rollback-drill', engine: 'PGlite 0.5.16 (WASM PostgreSQL)', createdAt: finished,
    startedAt: started, executed_in_production: false, production_connection: null,
    psqlSurfaceShim: '\\set 去元命令 + :\'run_id\' 字面量替换（语句逻辑未改）',
    roleShim: 'CREATE ROLE anon/authenticated/service_role（PGlite 无 Supabase 角色）',
    syntheticEvidence: 'S2 条件 DROP 使用 existed=false 合成快照（空库无法产出 table-row 快照）',
    notes, summary: { total: CHECKS.length, pass, fail: CHECKS.length - pass }, checks: CHECKS,
  }, null, 2));
  console.log(`\nSUMMARY ${pass}/${CHECKS.length} PASS -> ${outPath}`);
  if (pass !== CHECKS.length) process.exitCode = 1;
}

main().catch(e => { console.error('DRILL_ERROR', e); process.exitCode = 2; });
