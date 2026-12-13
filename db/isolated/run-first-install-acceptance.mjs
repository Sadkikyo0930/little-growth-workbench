#!/usr/bin/env node
/**
 * db/isolated/run-first-install-acceptance.mjs —— 「月测首次安装专用迁移」定向验收
 * （PGlite / WASM PostgreSQL，纯内存，零生产连接）
 *
 * 授权依据：SUPERVISOR-MONTHLY-FIRST-INSTALL-20261213 issue#30 comment `7673981415`
 *   「仅在隔离库定向验证首次创建与既有月测接口兼容，核对差异、更新发布清单及 SHA，
 *     不重跑全量或 80 题。」
 *
 * 只回答五件事：
 *   F1 静态：新文件**零破坏性语句**；原档案恰好 1 条 DROP，可逐字回溯（不含「换个写法删」）
 *   F2 首次创建：空库上按序装 → 对象/行数/触发器全部到位
 *   F3 与原档案**等价**：同一条安装路径下，目录快照（列/约束/索引/RLS/ACL/触发器/函数体）逐项一致
 *   F4 约束与权限：非法数据被拒；anon/authenticated 无表权限、无函数 EXECUTE
 *   F5 不删 + 可重入：库里已有触发器时再跑一遍 → 不报错、不删除、OID 与行数不变
 *   F6 与既有月测接口兼容：接 legacy + 纯 monthly RPC 后，闸门/四科交卷/低分不覆盖照旧成立
 *
 * 限制（必须如实读）：
 *   · 生产 `r5_record_write_guard` 触发器在隔离库无同构实现 → 未验证（null）。
 *   · 生产库本轮**不可读**（CloudBase 连接器不在会话内）→ 生产 side 的「对象仍不存在」未复验（null）。
 *   · 全部内存库：executed_in_production=false。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PG_DIST = process.env.PGLITE_DIST || [
  path.join(HERE, 'node_modules/@electric-sql/pglite/dist/index.js'),
  'E:/塔防/work/v6-verify-0916/node_modules/@electric-sql/pglite/dist/index.js',
].find((p) => fs.existsSync(p));
const OUT = path.resolve(ROOT, process.env.FIRST_INSTALL_EVIDENCE || 'evidence/MONTHLY-FIRST-INSTALL-20261213.json');

const SQL = {
  firstInstall: 'db/candidates/20261213_r5_monthly_first_install.sql',
  original: 'db/candidates/20261211_r5_monthly_paper_registry.sql',
  legacy: 'db/candidates/20261212_r5_course_day_covered_legacy.sql',
  rpc: 'db/candidates/20261213_r5_monthly_assessment_rpc.sql',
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
  console.log((pass ? 'PASS ' : 'FAIL ') + id + ' ' + name
    + (detail ? ' :: ' + JSON.stringify(detail).slice(0, 300) : ''));
  return pass === true;
}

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

/* ---------- 静态：破坏性语句扫描（去行注释；含动态 SQL 形态） ---------- */
const DESTRUCTIVE = [
  { kind: 'DROP', re: /^\s*DROP\s+(TABLE|FUNCTION|TRIGGER|VIEW|INDEX|SCHEMA|POLICY|TYPE)\b/i },
  { kind: 'DELETE', re: /^\s*DELETE\s+FROM\b/i },
  { kind: 'TRUNCATE', re: /^\s*TRUNCATE\b/i },
];
function scanDestructive(src) {
  const hits = [];
  src.split('\n').forEach((raw, i) => {
    const text = raw.replace(/--.*$/, '');
    if (!text.trim()) return;
    for (const d of DESTRUCTIVE) if (d.re.test(text)) hits.push({ line: i + 1, kind: d.kind, text: text.trim() });
    if (/(EXECUTE|format\s*\()/i.test(text) && /DROP|DELETE|TRUNCATE/i.test(text)) {
      hits.push({ line: i + 1, kind: 'DYNAMIC', text: text.trim() });
    }
  });
  return hits;
}

/* ---------- 目录快照：两条安装路径必须逐项一致 ---------- */
async function catalogSnapshot(db) {
  const q = async (sql) => (await db.query(sql)).rows;
  return {
    columns: await q(`SELECT table_name, ordinal_position, column_name, data_type,
        is_nullable, coalesce(column_default,'') AS column_default
      FROM information_schema.columns
      WHERE table_schema='public' AND table_name IN ('r5_exam_papers','r5_course_month_plan')
      ORDER BY table_name, ordinal_position`),
    constraints: await q(`SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def
      FROM pg_constraint
      WHERE conrelid IN ('public.r5_exam_papers'::regclass,'public.r5_course_month_plan'::regclass)
      ORDER BY 1,2`),
    indexes: await q(`SELECT tablename, indexname, indexdef FROM pg_indexes
      WHERE schemaname='public' AND tablename IN ('r5_exam_papers','r5_course_month_plan')
      ORDER BY 1,2`),
    rls: await q(`SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS force_rls,
        coalesce(array_to_string(c.relacl,','),'(default)') AS acl,
        (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c WHERE c.relnamespace='public'::regnamespace
        AND c.relname IN ('r5_exam_papers','r5_course_month_plan') ORDER BY 1`),
    triggers: await q(`SELECT c.relname AS tbl, t.tgname, pg_get_triggerdef(t.oid) AS def, t.tgenabled
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE NOT t.tgisinternal AND c.relnamespace='public'::regnamespace
        AND c.relname IN ('r5_exam_papers','r5_course_month_plan') ORDER BY 1,2`),
    functions: await q(`SELECT p.oid::regprocedure::text AS sig, p.prosecdef AS secdef,
        coalesce(array_to_string(p.proconfig,','),'(none)') AS proconfig,
        coalesce(array_to_string(p.proacl,','),'(default)') AS proacl,
        md5(pg_get_functiondef(p.oid)) AS def_md5
      FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
        AND p.proname IN ('r5_exam_papers_validate','r5_exam_paper_key') ORDER BY 1`),
    tablePrivs: await q(`SELECT t AS tbl, r AS role, has_table_privilege(r, 'public.'||t, 'SELECT') AS sel
      FROM unnest(ARRAY['r5_exam_papers','r5_course_month_plan']) t,
           unnest(ARRAY['anon','authenticated','service_role']) r ORDER BY 1,2`),
    fnPrivs: await q(`SELECT r AS role,
        has_function_privilege(r,'public.r5_exam_paper_key(text,text)','EXECUTE') AS key_exec,
        has_function_privilege(r,'public.r5_exam_papers_validate()','EXECUTE') AS validate_exec
      FROM unnest(ARRAY['anon','authenticated','service_role','public']) r ORDER BY 1`),
    counts: (await q(`SELECT
        (SELECT count(*)::int FROM public.r5_exam_papers) AS papers,
        (SELECT count(*)::int FROM public.r5_course_month_plan) AS plan,
        (SELECT count(*)::int FROM public.r5_exam_papers WHERE item_count=20) AS papers20,
        (SELECT count(DISTINCT subject)::int FROM public.r5_exam_papers) AS subjects`))[0],
  };
}

/* ---------- 交卷（沿用既有月测接口签名） ---------- */
const FAMILY = 'synthetic-family-main-001';
const OWNER = 'test-parent-owner-001';
const DEVICE = 'r5dev_11111111111111111111111111111111';

async function submit(db, { subject, picks, paper = 'month-2026-11', kind = 'monthly' }) {
  const r = await db.query('SELECT public.r5_child_record_assessment($1,$2,$3,$4,$5,$6,$7::jsonb) AS out',
    [FAMILY, DEVICE, paper, subject, kind, null, JSON.stringify(picks)]);
  return r.rows[0].out;
}
const picksFrom = (key, correctCount) => {
  const picks = {};
  key.forEach((item, i) => {
    picks[String(item.q)] = i < correctCount ? item.answer : (item.answer + 1) % item.opt;
  });
  return picks;
};

async function main() {
  const started = new Date().toISOString();
  const first = read(SQL.firstInstall);
  const original = read(SQL.original);

  /* ============ F1 静态：零破坏性语句 ============ */
  const hitsFirst = scanDestructive(first);
  const hitsOriginal = scanDestructive(original);
  check('F1', '首次安装文件零破坏性语句；原档案恰好 1 条 DROP（可逐字回溯，非改写绕过）',
    hitsFirst.length === 0 && hitsOriginal.length === 1 && hitsOriginal[0].kind === 'DROP',
    { first_install: hitsFirst, original: hitsOriginal });

  /* ============ F2 首次创建（空库） ============ */
  const dbA = await newDb();
  const snapBefore = await dbA.query(`SELECT
      to_regclass('public.r5_exam_papers') IS NOT NULL AS a,
      to_regclass('public.r5_course_month_plan') IS NOT NULL AS b`).then((r) => r.rows[0]);
  const applyA = await execSafe(dbA, first);
  const catA = await catalogSnapshot(dbA);
  check('F2', '空库首次安装成功：2 表 + 2 函数 + 1 触发器；4 卷 80 题 + 60 排课日',
    applyA.ok && snapBefore.a === false && snapBefore.b === false
      && catA.counts.papers === 4 && catA.counts.plan === 60 && catA.counts.papers20 === 4
      && catA.counts.subjects === 4 && catA.triggers.length === 1 && catA.functions.length === 2,
    { ok: applyA.ok, error: applyA.error, counts: catA.counts, triggers: catA.triggers.length, functions: catA.functions.length });

  /* ============ F3 与原档案路径等价 ============ */
  const dbB = await newDb();
  const applyB = await execSafe(dbB, original);
  const catB = await catalogSnapshot(dbB);
  const diffs = [];
  for (const k of Object.keys(catA)) {
    if (JSON.stringify(catA[k]) !== JSON.stringify(catB[k])) diffs.push(k);
  }
  check('F3', '两条安装路径目录快照逐项一致（列/约束/索引/RLS/ACL/触发器/函数体/权限/行数）',
    applyB.ok && diffs.length === 0, { original_apply_ok: applyB.ok, diff_keys: diffs });

  /* ============ F4 约束与权限真的生效 ============ */
  const bad = {};
  const badSql = {
    wrong_namespace: `INSERT INTO public.r5_exam_papers (paper_id,kind,month,subject,item_count,answer_key,source_digest)
      VALUES ('week-2026-11-01','monthly','2026-11','cn',1,'[]'::jsonb,'x')`,
    month_mismatch: `INSERT INTO public.r5_exam_papers (paper_id,kind,month,subject,item_count,answer_key,source_digest)
      VALUES ('month-2026-12','monthly','2026-11','cn',1,'[]'::jsonb,'x')`,
    kind_not_monthly: `INSERT INTO public.r5_exam_papers (paper_id,kind,month,subject,item_count,answer_key,source_digest)
      VALUES ('month-2026-11','weekly','2026-11','xx',1,'[]'::jsonb,'x')`,
    key_len_mismatch: `INSERT INTO public.r5_exam_papers (paper_id,kind,month,subject,item_count,answer_key,source_digest)
      VALUES ('month-2026-11','monthly','2026-11','cn',2,'[]'::jsonb,'x')`,
    leading_zero_q: `INSERT INTO public.r5_exam_papers (paper_id,kind,month,subject,item_count,answer_key,source_digest)
      VALUES ('month-2026-11','monthly','2026-11','cn',1,
      '[{"q":"01","opt":2,"answer":0,"choices":["a","b"],"correct":"a","choice_sha256":["h1","h2"]}]'::jsonb,'x')`,
    duplicate_choices: `INSERT INTO public.r5_exam_papers (paper_id,kind,month,subject,item_count,answer_key,source_digest)
      VALUES ('month-2026-11','monthly','2026-11','cn',1,
      '[{"q":1,"opt":2,"answer":0,"choices":["a","a"],"correct":"a","choice_sha256":["h1","h2"]}]'::jsonb,'x')`,
  };
  for (const [k, s] of Object.entries(badSql)) bad[k] = await execSafe(dbA, s);
  const allRejected = Object.values(bad).every((r) => r.ok === false);
  const privRows = catA.tablePrivs;
  const privOk = privRows.every((r) => (r.role === 'service_role' ? r.sel === true : r.sel === false));
  const fnPrivOk = catA.fnPrivs.every((r) => r.key_exec === false && r.validate_exec === false);
  const rlsOk = catA.rls.every((r) => r.rls === true && r.policies === 0);
  check('F4', '非法数据全部被拒 + RLS 开且无策略 + anon/authenticated 零表权限 + 密钥函数零 EXECUTE',
    allRejected && privOk && fnPrivOk && rlsOk,
    { rejected: Object.fromEntries(Object.entries(bad).map(([k, v]) => [k, v.ok === false])), privOk, fnPrivOk, rlsOk });

  /* ============ F5 不删 + 可重入 ============ */
  const tidBefore = await dbA.query(`SELECT t.oid::int AS oid, t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    WHERE t.tgname='r5_exam_papers_validate_tg' AND c.relnamespace='public'::regnamespace`).then((r) => r.rows[0]);
  const countBefore = catA.counts;
  const applyAgain = await execSafe(dbA, first);
  const tidAfter = await dbA.query(`SELECT t.oid::int AS oid, t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    WHERE t.tgname='r5_exam_papers_validate_tg' AND c.relnamespace='public'::regnamespace`).then((r) => r.rows[0]);
  const countAfter = (await dbA.query(`SELECT
      (SELECT count(*)::int FROM public.r5_exam_papers) AS papers,
      (SELECT count(*)::int FROM public.r5_course_month_plan) AS plan`)).rows[0];
  check('F5', '重复执行不报错、不删除触发器（OID/启用态不变）、不改行数 —— 可直接用于首次安装',
    applyAgain.ok && tidAfter && tidAfter.oid === tidBefore.oid && tidAfter.tgenabled === tidBefore.tgenabled
      && countAfter.papers === countBefore.papers && countAfter.plan === countBefore.plan,
    { ok: applyAgain.ok, error: applyAgain.error, oid_before: tidBefore.oid, oid_after: tidAfter && tidAfter.oid, countAfter });

  /* ============ F6 与既有月测接口兼容 ============ */
  await dbA.exec(`SET request.jwt.claims = '${JSON.stringify({ sub: OWNER, role: 'authenticated' })}'`);
  const legacyR = await execSafe(dbA, read(SQL.legacy));
  const rpcR = await execSafe(dbA, read(SQL.rpc));
  const keys = {};
  for (const row of (await dbA.query(`SELECT subject, answer_key FROM public.r5_exam_papers WHERE paper_id='month-2026-11'`)).rows) {
    keys[row.subject] = row.answer_key;
  }
  const blocked = await submit(dbA, { subject: 'ma', picks: picksFrom(keys.ma, 20) });
  const plan = (await dbA.query(`SELECT subject, day FROM public.r5_course_month_plan WHERE month='2026-11' ORDER BY 1,2`)).rows;
  const seed = async (rows) => {
    if (!rows.length) return;
    const vals = rows.map((p) => `('c-${p.subject}-${p.day}','${FAMILY}','course-complete','${p.subject}',${p.day},`
      + `'{"month":"2026-11","completed_at":"2026-11-${String(p.day).padStart(2, '0')}T18:00:00"}'::jsonb,'${OWNER}',now())`).join(',');
    await dbA.exec(`INSERT INTO public.growth_learning_records
      (record_id,family_id,record_type,subject,learning_day,record_data,created_by,created_at)
      VALUES ${vals} ON CONFLICT (record_id) DO NOTHING`);
  };
  await seed(plan);
  await dbA.exec(`INSERT INTO public.growth_learning_records
    (record_id,family_id,record_type,subject,learning_day,record_data,created_by,created_at)
    VALUES ('ev-ma','${FAMILY}','course-attempt','ma',5,'{"date":"2026-11-05","total":10,"correct":9}'::jsonb,'${OWNER}',now()),
           ('ev-cn','${FAMILY}','course-attempt','cn',2,'{"date":"2026-11-02","total":10,"correct":8}'::jsonb,'${OWNER}',now()),
           ('ev-en','${FAMILY}','course-attempt','en',1,'{"date":"2026-11-01","total":10,"correct":8}'::jsonb,'${OWNER}',now()),
           ('ev-sc','${FAMILY}','course-attempt','sc',1,'{"date":"2026-11-01","total":10,"correct":8}'::jsonb,'${OWNER}',now())
    ON CONFLICT (record_id) DO NOTHING`);
  const full = {};
  for (const s of ['cn', 'ma', 'en', 'sc']) full[s] = await submit(dbA, { subject: s, picks: picksFrom(keys[s], 20) });
  const low = await submit(dbA, { subject: 'ma', picks: picksFrom(keys.ma, 10) });
  const best = await dbA.query('SELECT public.r5_child_assessment_best($1,$2,$3,$4) AS out',
    [FAMILY, '2026-11', 'ma', 'monthly']).then((r) => r.rows[0].out);
  const fullOk = ['cn', 'ma', 'en', 'sc'].every((s) => full[s].status === 'RECORDED' && full[s].score === 100);
  check('F6', '与既有月测接口兼容：闸门先拒 → 课程满后四科 20/20 记 100 → 低分不覆盖 best(100)',
    legacyR.ok && rpcR.ok && blocked.status === 'MONTH_NOT_QUALIFIED' && blocked.reason === 'COURSE_INCOMPLETE'
      && fullOk && low.status === 'RECORDED' && low.score === 50
      && best.status === 'OK' && best.best.score === 100 && best.best.passed === true && best.attempts === 2,
    { legacy: legacyR.ok, rpc: rpcR.ok, blocked: blocked.reason, full, low: { status: low.status, score: low.score },
      best: { status: best.status, score: best.best.score, passed: best.best.passed, attempts: best.attempts } });

  const finished = new Date().toISOString();
  const pass = CHECKS.filter((c) => c.pass).length;
  const evidence = {
    scope: 'MONTHLY-FIRST-INSTALL-20261213',
    authority: 'SUPERVISOR-MONTHLY-FIRST-INSTALL-20261213 issue#30 comment 7673981415',
    engine: 'PGlite 0.5.16 (WASM PostgreSQL) — 纯内存，零生产连接',
    executed_in_production: false,
    production_readback_this_round: null,
    production_readback_note: '本轮 CloudBase 连接器不在会话内（list_installed_plugins 返回空；genie-baas 报 app 无 cloud service）→ 生产「对象仍不存在」未复验，沿用同日 14:15Z 交付 7673887777 的只读结论。',
    production_write_guard_trigger_verified: null,
    files: {
      first_install: SQL.firstInstall,
      original_archive_unchanged: SQL.original,
    },
    started_at: started,
    finished_at: finished,
    checks: CHECKS,
    total: `${pass}/${CHECKS.length}`,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(evidence, null, 2) + '\n', 'utf8');
  console.log(`\nSUMMARY ${pass}/${CHECKS.length} -> ${path.relative(ROOT, OUT)}`);
  if (pass !== CHECKS.length) process.exit(1);
}

main().catch((e) => { console.error('ERROR: ' + (e && e.message)); process.exit(1); });
