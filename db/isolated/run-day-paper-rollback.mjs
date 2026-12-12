/**
 * db/isolated/run-day-paper-rollback.mjs
 * 验证 20261212 日卷注册表的 **rollback 真的能跑**（L3：真实 PGlite 库往返）。
 *
 * 为什么必须验：本轮发布清单里 5 个前滚脚本原先只有 4 个 rollback —— 日卷注册表缺回滚，
 * 一旦上了生产就「只能前进不能后退」。本脚本：前滚 → 断言对象存在 → 回滚 → 断言对象消失，
 * 并确认其依赖者（成绩 RPC 的 makeup 分支）在回滚前可调用 `r5_day_paper_key`。
 *
 * 用法：node db/isolated/run-day-paper-rollback.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

const CANDIDATES = [
  process.env.PGLITE_DIR || null,
  'C:/Users/Administrator/WorkBuddy/2026-11-13-16-11-22/r5-v6-c01/node_modules/@electric-sql/pglite',
  path.join(ROOT, 'db/isolated/node_modules/@electric-sql/pglite'),
].filter(Boolean);

let pglite = null;
for (const dir of CANDIDATES) {
  if (!existsSync(dir)) continue;
  try {
    const mod = await import(pathToFileURL(path.join(dir, 'dist/index.js')).href);
    pglite = mod.PGlite || (mod.default && mod.default.PGlite) || null;
    if (pglite) break;
  } catch { /* next */ }
}
if (!pglite) { console.log('PGLITE_UNAVAILABLE'); process.exit(2); }

let pass = 0; const fails = [];
const ok = (id, desc, cond, extra) => {
  if (cond) { pass++; console.log('  PASS', id, desc); }
  else { fails.push(id + ' ' + desc + (extra ? ' :: ' + JSON.stringify(extra) : '')); console.log('  FAIL', id, desc, extra ? ':: ' + JSON.stringify(extra) : ''); }
};

const db = new pglite();

// 最小前置：schema 里被日卷脚本引用的既有对象（表结构按 db/isolated/schema.sql 的等价形状）
await db.exec(`
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF; END $$;
  CREATE TABLE public.r5_course_month_plan (month text, day int, subjects text[]);
  CREATE TABLE public.growth_learning_records (record_id text PRIMARY KEY, family_id text, record_type text,
    subject text, learning_day date, record_data jsonb, created_by text, created_at timestamptz);
`);

const forward = read('db/candidates/20261212_r5_day_paper_registry.sql');
const rollback = read('db/candidates/20261212_r5_day_paper_registry_rollback.sql');

await db.exec(forward);
const exists = async (name, kind) => {
  const q = kind === 'table'
    ? `SELECT to_regclass('public.${name}') IS NOT NULL AS x`
    : `SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname='public' AND p.proname='${name}') AS x`;
  const r = await db.query(q);
  return r.rows[0].x === true;
};

ok('RB1', '前滚后 r5_day_papers 表存在', await exists('r5_day_papers', 'table'));
ok('RB2', '前滚后 r5_day_paper_key / r5_day_papers_validate 函数存在',
  (await exists('r5_day_paper_key', 'fn')) && (await exists('r5_day_papers_validate', 'fn')));

// 依赖者视角：makeup 分支要能调用密钥函数（空表时返回 NULL 而不是 undefined_function）
let fnCallable = true; let fnErr = '';
try {
  await db.query(`SELECT public.r5_day_paper_key('day-2026-11-20', 'ma')`);
  fnCallable = false;
} catch (e) { fnCallable = true; fnErr = String(e && e.message || e).slice(0, 160); }
ok('RB3', '回滚前 r5_day_paper_key 可被调用（不是 undefined_function）', fnCallable === false, { fnErr });

await db.exec(rollback);
ok('RB4', '回滚后 r5_day_papers 表已删除', (await exists('r5_day_papers', 'table')) === false);
ok('RB5', '回滚后 r5_day_paper_key / r5_day_papers_validate 已删除',
  (await exists('r5_day_paper_key', 'fn')) === false && (await exists('r5_day_papers_validate', 'fn')) === false);
let trig = 0;
try {
  const r = await db.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname='r5_day_papers_validate_trg'`);
  trig = r.rows[0].n;
} catch (e) { trig = -1; }
ok('RB6', '回滚后校验触发器已删除（pg_trigger 计数 0）', trig === 0, { trig });

// 再前滚一次：回滚文件不该把发布路径弄坏（可重复上/下）
await db.exec(forward);
ok('RB7', '回滚后再次前滚仍成功（幂等可重复发布）', await exists('r5_day_papers', 'table'));

await db.close();
console.log(`\n=== 汇总：${pass} PASS / ${fails.length} FAIL ===`);
if (fails.length) { fails.forEach((f) => console.log(' -', f)); process.exit(1); }
console.log('DAY_PAPER_ROLLBACK_OK');
