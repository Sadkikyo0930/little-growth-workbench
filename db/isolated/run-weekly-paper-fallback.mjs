/**
 * db/isolated/run-weekly-paper-fallback.mjs —— 12-13 周测缺卷兼容候选的**真实数据库往返**验证
 *
 * 在一次性内存库里：
 *   ① 建**生产原样**的映射函数 + 注册表桩（三份 11 月卷，与 L2 实测一致）；
 *   ② 断言「现状就会断」：2026-12-13 → '2026-12-06'，而该卷未登记 → 周测会 UNKNOWN_PAPER；
 *   ③ 打候选补丁后：显式映射仍逐条一致、缺卷退回 '2026-11-29'、一份卷都没有时返回 NULL；
 *   ④ 跑回滚脚本：函数回到原行为（2026-12-13 又是 '2026-12-06'）。
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const read = (p) => readFileSync(path.resolve(ROOT, p), 'utf8');

const PGLITE_CANDIDATES = [
  process.env.PGLITE_DIR || null,
  '@electric-sql/pglite',
  'C:/Users/Administrator/WorkBuddy/2026-11-13-16-11-22/r5-v6-c01/node_modules/@electric-sql/pglite',
  'C:/Users/Administrator/WorkBuddy/2026-11-08-13-47-44/work/node_modules/@electric-sql/pglite',
].filter(Boolean);

async function loadPGlite() {
  for (const c of PGLITE_CANDIDATES) {
    const spec = c.startsWith('@') ? c : pathToFileURL(path.join(c, 'dist/index.js')).href;
    if (!c.startsWith('@') && !existsSync(path.join(c, 'dist/index.js'))) continue;
    try {
      const mod = await import(spec);
      if (mod && mod.PGlite) return { PGlite: mod.PGlite, from: c };
    } catch { /* next */ }
  }
  return null;
}

const loaded = await loadPGlite();
if (!loaded) {
  console.log('ISOLATED_DB_UNAVAILABLE: 本机没有可用的 @electric-sql/pglite（不安装软件）');
  process.exit(2);
}
const { PGlite } = loaded;
const db = new PGlite();
console.log('PGlite: ' + loaded.from);

let pass = 0, fail = 0;
const ok = (id, desc, cond, extra) => {
  if (cond) { pass++; console.log(`  PASS ${id} ${desc}`); }
  else { fail++; console.log(`  FAIL ${id} ${desc}${extra ? ' :: ' + JSON.stringify(extra) : ''}`); }
};
const one = async (sql) => (await db.query(sql)).rows[0];

const REGISTERED = ['2026-11-15', '2026-11-22', '2026-11-29'];

await db.exec(`
  CREATE SCHEMA IF NOT EXISTS auth;
  CREATE TABLE public.r5_weekly_answer_key_store (paper_week text PRIMARY KEY, key jsonb NOT NULL);
  CREATE OR REPLACE FUNCTION public.r5_weekly_answer_key_all() RETURNS jsonb
    LANGUAGE sql STABLE AS $$
      SELECT coalesce(jsonb_object_agg(paper_week, key), '{}'::jsonb)
        FROM public.r5_weekly_answer_key_store $$;
  CREATE OR REPLACE FUNCTION public.r5_weekly_answer_key(paper_week text) RETURNS jsonb
    LANGUAGE sql STABLE AS $$ SELECT public.r5_weekly_answer_key_all() -> paper_week $$;
  -- 生产原函数（L2 实测正文，逐字）
  CREATE OR REPLACE FUNCTION public.r5_weekly_paper_for_exam(p_exam_date date)
    RETURNS text LANGUAGE sql STABLE AS $fn$
      SELECT CASE p_exam_date::text
        WHEN '2026-11-22' THEN '2026-11-15'
        WHEN '2026-11-29' THEN '2026-11-22'
        WHEN '2026-12-06' THEN '2026-11-29'
        ELSE to_char(p_exam_date - 7, 'YYYY-MM-DD')
      END;
    $fn$;
`);
await db.query(
  `INSERT INTO public.r5_weekly_answer_key_store (paper_week, key)
   SELECT p, jsonb_build_object('cn', jsonb_build_array(jsonb_build_object('answer',0)))
     FROM unnest($1::text[]) p`, [REGISTERED]);

// ① 现状：12-13 映射到不存在的 12-06
let r = await one(`SELECT public.r5_weekly_paper_for_exam('2026-12-13') AS p`);
ok('F1', '现状：2026-12-13 → 2026-12-06（该卷未登记，周测会 R5_WEEKLY_UNKNOWN_PAPER）',
  r.p === '2026-12-06');
r = await one(`SELECT public.r5_weekly_answer_key('2026-12-06') IS NULL AS nul`);
ok('F2', '现状：2026-12-06 的答案键为 NULL（缺卷事实，不是推断）', r.nul === true);

// ② 打候选补丁
await db.exec(read('db/candidates/20261211_weekly_paper_fallback.sql'));

// 显式映射逐条不变
const explicit = [
  ['2026-11-22', '2026-11-15'],
  ['2026-11-29', '2026-11-22'],
  ['2026-12-06', '2026-11-29'],
];
for (const [d, want] of explicit) {
  r = await one(`SELECT public.r5_weekly_paper_for_exam('${d}') AS p`);
  ok('F3 ' + d, `显式映射不变 → ${want}`, r.p === want, r);
}
// 缺卷退回最新已登记卷
r = await one(`SELECT public.r5_weekly_paper_for_exam('2026-12-13') AS p`);
ok('F4', '候选：2026-12-13 → 2026-11-29（退回最新已登记卷，不造卷）', r.p === '2026-11-29', r);
r = await one(`SELECT public.r5_weekly_paper_for_exam('2026-12-20') AS p`);
ok('F5', '候选：2026-12-20 → 2026-11-29（同样兜底）', r.p === '2026-11-29', r);
// 已登记日期照旧：2026-11-15 走原文 else 分支 → '2026-11-08'（该卷也未登记）
// 原函数会返回 '2026-11-08'（未登记 → UNKNOWN_PAPER）；候选在「没有任何 ≤ 目标的已登记卷」时
// 返回 NULL —— 两条路径对调用方都是 UNKNOWN_PAPER，差别只是候选把「无卷」表达得更直白。
r = await one(`SELECT public.r5_weekly_paper_for_exam('2026-11-15') AS p`);
ok('F6', '候选：2026-11-15 无任何 ≤ 目标的已登记卷 → NULL（与原函数同样落到 UNKNOWN_PAPER）',
  r.p === null, r);

// 只有一份卷时也兜得住
await db.exec(`DELETE FROM public.r5_weekly_answer_key_store WHERE paper_week <> '2026-11-15'`);
r = await one(`SELECT public.r5_weekly_paper_for_exam('2026-12-13') AS p`);
ok('F7', '注册表只剩 2026-11-15 时，12-13 兜底到 2026-11-15', r.p === '2026-11-15', r);

// 一份卷都没有 → NULL（fail-closed）
await db.exec(`DELETE FROM public.r5_weekly_answer_key_store`);
r = await one(`SELECT public.r5_weekly_paper_for_exam('2026-12-13') AS p`);
ok('F8', '注册表为空 → 返回 NULL（fail-closed，不静默换成任意卷）', r.p === null, r);

// ③ 回滚：恢复原行为
await db.exec(`INSERT INTO public.r5_weekly_answer_key_store (paper_week, key)
   SELECT p, jsonb_build_object('cn', jsonb_build_array(jsonb_build_object('answer',0)))
     FROM unnest($1::text[]) p`, [REGISTERED]).catch(() => {});
await db.query(
  `INSERT INTO public.r5_weekly_answer_key_store (paper_week, key)
   SELECT p, jsonb_build_object('cn', jsonb_build_array(jsonb_build_object('answer',0)))
     FROM unnest($1::text[]) p ON CONFLICT DO NOTHING`, [REGISTERED]);
await db.exec(read('db/candidates/20261211_weekly_paper_fallback_rollback.sql'));
r = await one(`SELECT public.r5_weekly_paper_for_exam('2026-12-13') AS p`);
ok('F9', '回滚后 2026-12-13 又回到 2026-12-06（与生产现状一致）', r.p === '2026-12-06', r);

console.log(`\n=== 汇总：${pass} PASS / ${fail} FAIL ===`);
if (fail) process.exit(1);
console.log('WEEKLY_PAPER_FALLBACK_OK');
