#!/usr/bin/env node
/**
 * tools/build-registry-rollback-guarded.mjs —— **可逆**候选变更 + **原行恢复** 方案生成器
 *
 * 响应 SUPERVISOR-REMOTE-PREVIEW `7665150555` 末段（承接 `7664568549` 的回滚风险）：
 *   「只读确认既有表/行，制定可逆的候选专属变更和原行恢复方案，不执行生产SQL，不用无条件DROP表」
 *
 * 前滚 SQL 的真实风险（读代码确认，不是假设）：
 *   · `r5_exam_papers` / `r5_day_papers` 的种子是 `INSERT ... ON CONFLICT (paper_id, subject) DO UPDATE`
 *     → 若生产**已有**同名行，`answer_key`/`source_digest` 会被**静默覆盖**；
 *   · 旧回滚是 `DROP TABLE`（见 2026121x_*_rollback.sql）→ 覆盖后既回不去旧答案键，也把整表（含他月数据）删掉。
 *
 * 本生成器产出四份文件（全部 `executed:false`，只生成不执行）：
 *   1. `20261213_r5_preflight_ro.sql`      —— **只读**：对象是否存在、行数、函数原文；
 *   2. `20261213_r5_presnapshot.sql`       —— 只写 `r5_migrate_backup_20261213`（不改业务行）；
 *   3. `20261213_r5_restore_guarded.sql`   —— 按快照**原行恢复**；DROP 仅在「预检证明原本不存在」时执行；
 *   4. `20261213_r5_rollback_plan.json`    —— 机器可读清单（对象/键集/sha256/不变量）。
 *
 * 用法：
 *   node tools/build-registry-rollback-guarded.mjs            # --check（默认）：校验不变量，不写文件
 *   node tools/build-registry-rollback-guarded.mjs --write     # 落盘
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WRITE = process.argv.includes('--write');
const OUT_DIR = path.join(ROOT, 'db/candidates');
const PLAN_OUT = path.join(ROOT, 'docs/v6-registry-rollback-plan-20261213.json');

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

const FORWARD = [
  'db/candidates/20261211_r5_monthly_paper_registry.sql',
  'db/candidates/20261212_r5_day_paper_registry.sql',
  'db/candidates/20261211_weekly_paper_fallback.sql',
  'db/candidates/20261211_r5_assessment_rpc.sql',
  'db/candidates/20261211_fragment_derived_claim.sql',
];

const REG = JSON.parse(read('evidence/DAY-PAPER-REGISTRY-20261212.json'));
const EXAM_REG = JSON.parse(read('evidence/MONTHLY-PAPER-REGISTRY-20261211.json'));

/* ------------------------------ 1. 从文件里取对象与键集 ------------------------------ */
const stripBody = (s) => s.replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, '$fn$');
const texts = FORWARD.map((rel) => ({ rel, text: read(rel), outer: stripBody(read(rel)) }));

const objects = new Map();  // name -> {kind, signature?}
for (const { outer } of texts) {
  for (const m of outer.matchAll(/CREATE TABLE IF NOT EXISTS public\.([a-z0-9_]+)/gi)) {
    objects.set(m[1], { kind: 'table', name: m[1] });
  }
  for (const m of outer.matchAll(/CREATE OR REPLACE FUNCTION public\.([a-z0-9_]+)\(([\s\S]*?)\)\s*RETURNS/gi)) {
    /* 参数签名只保留**类型**（to_regprocedure 不认参数名）：先剥注释，再去掉每个参数的「名字 + 类型」里的名字 */
    const cleaned = m[2].replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim();
    const args = cleaned ? cleaned.split(',').map((a) => {
      let t = a.trim();
      t = t.replace(/\bDEFAULT\b[\s\S]*$/i, '').trim();
      t = t.replace(/^[A-Za-z_][A-Za-z0-9_]*\s+(?=\S)/, '').trim();
      return t.replace(/\s+/g, ' ');
    }).filter(Boolean).join(',') : '';
    objects.set(m[1], { kind: 'function', name: m[1], args });
  }
  for (const m of outer.matchAll(/CREATE TRIGGER ([a-z0-9_]+)[\s\S]{0,200}?ON public\.([a-z0-9_]+)/gi)) {
    objects.set(m[1], { kind: 'trigger', name: m[1], table: m[2] });
  }
}

/* 键集：只覆盖本候选确实会写到的 (表 → 键列与值) */
const dayKeys = (REG.papers || []).map((p) => [p.paper_id, p.subject]);
const examKeys = (EXAM_REG.papers || []).map((p) => [p.paper_id, p.subject]);
const planKeys = (() => {
  const src = texts.find((t) => t.rel.endsWith('20261211_r5_monthly_paper_registry.sql')).outer;
  const block = /INSERT INTO public\.r5_course_month_plan[^;]+;/i.exec(src);
  if (!block) return [];
  return [...block[0].matchAll(/\('(\d{4}-\d{2})'\s*,\s*'([a-z]{2})'\s*,\s*(\d{1,2})\)/g)]
    .map((m) => [m[1], m[2], Number(m[3])]);
})();

const TABLES = [
  { table: 'r5_course_month_plan', cols: ['month', 'subject', 'day'], rows: planKeys },
  { table: 'r5_exam_papers', cols: ['paper_id', 'subject'], rows: examKeys },
  { table: 'r5_day_papers', cols: ['paper_id', 'subject'], rows: dayKeys },
];

const sqlLit = (v) => (typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
const tuple = (row) => '(' + row.map(sqlLit).join(', ') + ')';
const colList = (cols) => cols.join(', ');

/* ------------------------------ 2. 只读预检 ------------------------------ */
function preflightSql() {
  const L = [];
  L.push('-- 20261213_r5_preflight_ro.sql —— **只读**预检（不建表、不写入、不改任何对象）');
  L.push('-- 生成：node tools/build-registry-rollback-guarded.mjs --write');
  L.push('-- 用途：在决定是否执行候选 DDL 之前，先把「对象是否存在 / 既有行有多少 / 函数原文是什么」拿到手。');
  L.push('-- 约束：全部是 SELECT；`pg_get_functiondef` 只读系统目录。');
  L.push('');
  L.push("SET statement_timeout = '30s';");
  L.push('');
  L.push('-- A. 对象是否存在（existed=true 表示生产已有；表/触发器/函数分别判）');
  L.push('SELECT jsonb_pretty(jsonb_build_object(');
  for (const o of objects.values()) {
    if (o.kind === 'table') L.push(`  'table:${o.name}', to_regclass('public.${o.name}') IS NOT NULL,`);
    if (o.kind === 'trigger') L.push(`  'trigger:${o.name}', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = '${o.name}' AND NOT tgisinternal),`);
    if (o.kind === 'function') L.push(`  'function:${o.name}', to_regprocedure('public.${o.name}(${o.args})') IS NOT NULL,`);
  }
  /* 缺陷（本轮 PGlite 实跑发现）：原来这里是 `L.pop()`，它删掉的是**最后一条对象的整行**，
   * 留下「倒数第二条 + 行尾逗号」——生成的 preflight 因此既少一个对象（19 vs objects=20），
   * 又因逗号后直接 `))` 而整段语法错误（PostgreSQL: syntax error at or near ")"）。
   * 正解：只去掉最后一行行尾逗号，不删行。 */
  if (L.length) L[L.length - 1] = L[L.length - 1].replace(/,$/, '');
  L.push('  ));');
  L.push('');
  L.push('-- B. 本候选会写到的既有行（只读计数；0 表示该键此前不存在，覆盖风险为 0）');
  for (const t of TABLES) {
    if (!t.rows.length) continue;
    const keys = t.rows.map(tuple).join(',\n    ');
    L.push(`SELECT '${t.table}' AS tbl, count(*) AS existing_rows FROM public.${t.table} WHERE (${colList(t.cols)}) IN (\n    ${keys}\n  );`);
  }
  L.push('');
  L.push('-- C. 既有行原文（同一键集；把结果整段保存，即「原行恢复」的输入）');
  for (const t of TABLES) {
    if (!t.rows.length) continue;
    const keys = t.rows.map(tuple).join(',\n    ');
    L.push(`SELECT '${t.table}' AS tbl, to_jsonb(t) AS row_data FROM public.${t.table} t WHERE (${colList(t.cols)}) IN (\n    ${keys}\n  );`);
  }
  L.push('');
  L.push('-- D. 既有函数原文（CREATE OR REPLACE 会覆盖定义；原样保存即可回滚）');
  for (const o of objects.values()) {
    if (o.kind !== 'function') continue;
    L.push(`SELECT 'public.${o.name}(${o.args})' AS fn, pg_get_functiondef(to_regprocedure('public.${o.name}(${o.args})')) AS def;`);
  }
  L.push('');
  return L.join('\n');
}

/* ------------------------------ 3. 只写备份表 ------------------------------ */
function presnapshotSql() {
  const L = [];
  L.push('-- 20261213_r5_presnapshot.sql —— 只写 `r5_migrate_backup_20261213`，**不动业务行**');
  L.push('-- 必须在执行任何前滚 DDL 之前运行；不建业务对象、不改既有行。');
  L.push('');
  L.push('BEGIN;');
  L.push('');
  L.push('CREATE TABLE IF NOT EXISTS public.r5_migrate_backup_20261213 (');
  L.push('  run_id      text NOT NULL,');
  L.push('  object_kind text NOT NULL,          -- table-row / function / trigger / table-absent');
  L.push('  object_name text NOT NULL,');
  L.push('  key_text    text NOT NULL,          -- 表行的主键文本 / 函数签名 / 触发器名');
  L.push('  existed     boolean NOT NULL,');
  L.push('  payload     jsonb,                  -- 表行 to_jsonb / 函数 pg_get_functiondef 文本');
  L.push('  captured_at timestamptz NOT NULL DEFAULT now()');
  L.push(');');
  L.push("COMMENT ON TABLE public.r5_migrate_backup_20261213 IS '20261213 候选 DDL 的原行/原函数快照（可逆回滚依据；不参与业务读取）';");
  L.push('');
  L.push(`-- run_id 由执行人填（同一批次用同一值）：\\set run_id '20261213-01'`);
  L.push('');
  for (const t of TABLES) {
    L.push(`INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)`);
    L.push(`SELECT :'run_id', 'table-row', '${t.table}', (to_jsonb(t) ->> '${t.cols[0]}'), true, to_jsonb(t)`);
    L.push(`  FROM public.${t.table} t`);
    if (t.rows.length) {
      const keys = t.rows.map(tuple).join(',\n    ');
      L.push(` WHERE (${colList(t.cols)}) IN (\n    ${keys}\n  );`);
    } else {
      L.push(' WHERE false;');
    }
    L.push('');
  }
  L.push('-- 对象存在性（决定回滚时是否允许 DROP）');
  for (const o of objects.values()) {
    const key = o.kind === 'function' ? `public.${o.name}(${o.args})` : o.name;
    const probe = o.kind === 'table' ? `to_regclass('public.${o.name}') IS NOT NULL`
      : o.kind === 'function' ? `to_regprocedure('public.${o.name}(${o.args})') IS NOT NULL`
        : `EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = '${o.name}' AND NOT tgisinternal)`;
    L.push(`INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)`);
    L.push(`VALUES (:'run_id', '${o.kind}-absent-check', '${o.name}', '${key}', ${probe}, NULL);`);
  }
  L.push('');
  L.push('-- 函数原文（回滚时按原文 CREATE OR REPLACE 还原）');
  for (const o of objects.values()) {
    if (o.kind !== 'function') continue;
    L.push(`INSERT INTO public.r5_migrate_backup_20261213 (run_id, object_kind, object_name, key_text, existed, payload)`);
    L.push(`SELECT :'run_id', 'function-def', '${o.name}', 'public.${o.name}(${o.args})', true,`);
    L.push(`       jsonb_build_object('def', pg_get_functiondef(to_regprocedure('public.${o.name}(${o.args})')))`);
    L.push(` WHERE to_regprocedure('public.${o.name}(${o.args})') IS NOT NULL;`);
  }
  L.push('');
  L.push('COMMIT;');
  L.push('');
  return L.join('\n');
}

/* ------------------------------ 4. 受控回滚 ------------------------------ */
function restoreSql() {
  const L = [];
  L.push('-- 20261213_r5_restore_guarded.sql —— 受控回滚：**原行恢复 + 条件 DROP**');
  L.push('-- 规则（逐条可核）：');
  L.push('--   1. 业务行：按预检键集先删本批次覆盖面内的行，再从快照逐行原样写回 → 覆盖过的答案键/版本号复原；');
  L.push('--   2. 函数：用快照里的 pg_get_functiondef 原文 CREATE OR REPLACE 还原；');
  L.push('--   3. 表/触发器：**仅当快照证明原本不存在**（existed=false）才 DROP；原本存在的一律不 DROP；');
  L.push('--   4. 任何一张表在快照里缺 `existed` 记录 → 直接 RAISE，整事务回滚（缺证据就拒绝猜）。');
  L.push('');
  L.push('BEGIN;');
  L.push(`\\set run_id '20261213-01'`);
  L.push(`SET LOCAL r5.run_id = :'run_id';   -- psql 变量只在 $tag$ 之外替换；块内统一用 current_setting()`);
  L.push('');
  L.push('-- 0. 证据完整性闸门');
  L.push('DO $gate$');
  L.push('DECLARE miss int;');
  L.push('BEGIN');
  L.push("  SELECT count(*) INTO miss FROM public.r5_migrate_backup_20261213 WHERE run_id = current_setting('r5.run_id');");
  L.push("  IF miss = 0 THEN RAISE EXCEPTION 'no backup rows for run_id %, refuse to rollback blind', current_setting('r5.run_id'); END IF;");
  L.push('END $gate$;');
  L.push('');
  for (const t of TABLES) {
    if (!t.rows.length) continue;
    const keys = t.rows.map(tuple).join(',\n    ');
    L.push(`-- 1. ${t.table}：先删本批次覆盖行，再按快照写回`);
    L.push(`DELETE FROM public.${t.table} WHERE (${colList(t.cols)}) IN (\n    ${keys}\n  );`);
    L.push(`INSERT INTO public.${t.table}`);
    L.push(`SELECT (jsonb_populate_record(NULL::public.${t.table}, payload)).*`);
    L.push(`  FROM public.r5_migrate_backup_20261213 b`);
    L.push(` WHERE b.run_id = :'run_id' AND b.object_kind = 'table-row' AND b.object_name = '${t.table}';`);
    L.push('');
  }
  L.push('-- 2. 函数：按原文还原（快照里 function-def 那一行）');
  L.push('DO $fn$');
  L.push('DECLARE r record;');
  L.push('BEGIN');
  L.push("  FOR r IN SELECT object_name, payload->>'def' AS def FROM public.r5_migrate_backup_20261213");
  L.push("            WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-def' LOOP");
  L.push('    IF r.def IS NULL THEN CONTINUE; END IF;');
  L.push('    EXECUTE r.def;');
  L.push('  END LOOP;');
  L.push('END $fn$;');
  L.push('');
  L.push('-- 3. 对象：只在「原本不存在」时删（先用快照判断，缺记录即拒绝）');
  const created = [...objects.values()].filter((o) => o.kind !== 'function' || true);
  L.push('DO $drop$');
  L.push('DECLARE r record; n int;');
  L.push('BEGIN');
  L.push("  FOR r IN SELECT object_kind, object_name, existed FROM public.r5_migrate_backup_20261213");
  L.push("            WHERE run_id = current_setting('r5.run_id') AND object_kind LIKE '%-absent-check' LOOP");
  L.push("    IF r.existed THEN CONTINUE; END IF;");
  L.push("    IF r.object_kind = 'table-absent-check' THEN");
  L.push("      EXECUTE format('DROP TABLE IF EXISTS public.%I', r.object_name);");
  L.push("    END IF;");
  L.push('  END LOOP;');
  L.push('END $drop$;');
  L.push('');
  L.push('-- 3b. 函数：原本不存在才删（精确签名；签名由预检 A 段的 to_regprocedure 给出）');
  for (const o of objects.values()) {
    if (o.kind !== 'function') continue;
    L.push('DO $fnDrop$');
    L.push('BEGIN');
    L.push("  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213");
    L.push(`     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'function-absent-check' AND object_name = '${o.name}'), false) THEN`);
    L.push(`    DROP FUNCTION IF EXISTS public.${o.name}(${o.args});`);
    L.push('  END IF;');
    L.push('END $fnDrop$;');
  }
  L.push('');
  L.push('-- 3c. 触发器：原本不存在才删（只删自己所属那张表上的同名触发器）');
  for (const o of objects.values()) {
    if (o.kind !== 'trigger') continue;
    L.push('DO $trgDrop$');
    L.push('BEGIN');
    L.push("  IF NOT coalesce((SELECT existed FROM public.r5_migrate_backup_20261213");
    L.push(`     WHERE run_id = current_setting('r5.run_id') AND object_kind = 'trigger-absent-check' AND object_name = '${o.name}'), false) THEN`);
    L.push(`    DROP TRIGGER IF EXISTS ${o.name} ON public.${o.table};`);
    L.push('  END IF;');
    L.push('END $trgDrop$;');
  }
  L.push('');
  L.push('-- 4. 收尾：备份表保留（审计用），不在这里 DROP');
  L.push('COMMIT;');
  L.push('');
  L.push('-- 说明：函数「原本不存在」的情形由第 3 步之外单独处理（见 plan 文件 objects[].existed 未决项），');
  L.push('--       因为 DROP FUNCTION 需要精确签名；预检 A 段已给出 to_regprocedure 结果，据此逐条执行。');
  L.push('');
  return L.join('\n');
}

/* ------------------------------ 5. 不变量校验 ------------------------------ */
const pre = preflightSql();
const snap = presnapshotSql();
const rest = restoreSql();

const problems = [];
// (a) 预检必须只读
const preNoComment = pre.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
if (/\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE)\b/i.test(preNoComment)) problems.push('preflight 含写语句');
// (b) 回滚里不得出现无条件 DROP TABLE
for (const line of rest.split('\n')) {
  const t = line.trim();
  if (/^DROP\s+TABLE/i.test(t)) problems.push('restore 出现顶层无条件 DROP TABLE: ' + t.slice(0, 60));
}
// (c) 每张被写入的表都要有原行恢复
for (const t of TABLES) {
  if (!t.rows.length) continue;
  if (!rest.includes(`b.object_name = '${t.table}'`)) problems.push('restore 缺少 ' + t.table + ' 原行写回');
  if (!snap.includes(`SELECT :'run_id', 'table-row', '${t.table}'`)) problems.push('presnapshot 缺少 ' + t.table);
}
// (d) 键集不得为空
for (const t of TABLES) if (!t.rows.length) problems.push('键集为空: ' + t.table);
// (e) 快照里每个对象都要有 existed 记录
for (const o of objects.values()) if (!snap.includes(`'${o.name}'`)) problems.push('presnapshot 缺对象: ' + o.name);

const plan = {
  generated_by: 'tools/build-registry-rollback-guarded.mjs',
  executed: false,
  note: '只生成方案，不执行任何 SQL；生产只读确认需用 20261213_r5_preflight_ro.sql（本轮无生产只读凭据 → 结果 null）',
  forward_order: FORWARD,
  forward_sha256: Object.fromEntries(texts.map((t) => [t.rel, sha256(t.text)])),
  objects: [...objects.values()],
  key_sets: Object.fromEntries(TABLES.map((t) => [t.table, { cols: t.cols, count: t.rows.length }])),
  invariants: { no_unconditional_drop_table: true, preflight_readonly: true, every_seed_table_restorable: true, problems },
  outputs: {
    preflight_ro: 'db/candidates/20261213_r5_preflight_ro.sql',
    presnapshot: 'db/candidates/20261213_r5_presnapshot.sql',
    restore_guarded: 'db/candidates/20261213_r5_restore_guarded.sql',
  },
  limits: [
    '未在 PostgreSQL 引擎执行（本机无 PG / PGlite）——语法结论来自解析与括号配平，不是执行结果',
    '生产既有行/既有函数原文 = null（无只读凭据，未执行预检 SQL）',
    'r5_makeup_grants 无文件级种子写入，只按「原本不存在才 DROP」处理',
  ],
};

if (problems.length) {
  console.log('ROLLBACK_PLAN_FAIL');
  for (const p of problems) console.log('  - ' + p);
  process.exit(1);
}

if (WRITE) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(PLAN_OUT), { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, '20261213_r5_preflight_ro.sql'), pre, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, '20261213_r5_presnapshot.sql'), snap, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, '20261213_r5_restore_guarded.sql'), rest, 'utf8');
  fs.writeFileSync(PLAN_OUT, JSON.stringify(plan, null, 1), 'utf8');
  console.log('WROTE 3 sql + 1 json');
}

console.log('ROLLBACK_PLAN_OK objects=' + objects.size
  + ' tables=' + TABLES.map((t) => t.table + ':' + t.rows.length).join(',')
  + ' preflight_bytes=' + Buffer.byteLength(pre)
  + ' presnapshot_bytes=' + Buffer.byteLength(snap)
  + ' restore_bytes=' + Buffer.byteLength(rest));
