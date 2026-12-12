/**
 * db/isolated/run-course-day-covered.mjs
 * SUPERVISOR-1214 `7644189490` 第 3 项：核查 `r5_course_day_covered` 对
 * **普通 course-attempt / answer 记录「仅存在即覆盖」**是否会把握手未达标的记录算成整日完成。
 *
 * 判定口径（本轮不改规则，只出证据）：
 *   · 产品原规则 = 日课「完成」是**孩子完成当节课这个动作**（`index.html: v6MarkSubject` 点了就写，
 *     不看小测分数）；80% 只约束**月测卷 / 补测卷**（`MONTHLY_80_RULE`）。
 *   · 因此 `course-attempt` 存在即覆盖 → **与原规则一致**。
 *   · 但 `answer` 是**逐题**记录（`v6/r5-bridge.js` 每题一行，带 index），
 *     一条 `answer` 行就把整日算完成 → **比原规则宽**（孩子只答一题退出也算那天学完了）。
 *   · 本脚本用真实 PGlite 库 + 真实候选 SQL 把三种情形跑出来，结论写进 docs。
 *
 * 用法：node db/isolated/run-course-day-covered.mjs
 * 无 PGlite → PGLITE_UNAVAILABLE + exit 2（= 未验，不是通过）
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

const FAM = 'cov-family-001';
const db = new pglite();

await db.exec(read('db/isolated/schema.sql'));
await db.exec(`
  CREATE OR REPLACE FUNCTION public.r5_safe_int(p_text text) RETURNS integer
    LANGUAGE plpgsql IMMUTABLE AS $fn$
    BEGIN
      IF p_text IS NULL OR p_text !~ '^-?[0-9]{1,9}$' THEN RETURN NULL; END IF;
      RETURN p_text::integer;
    EXCEPTION WHEN others THEN RETURN NULL; END;
    $fn$;
`);
await db.exec(read('db/candidates/20261211_r5_monthly_paper_registry.sql'));
await db.exec(read('db/candidates/20261212_r5_day_paper_registry.sql'));
await db.exec(read('db/candidates/20261211_r5_assessment_rpc.sql'));

const covered = async (day, subject = 'ma', month = '2026-11') => {
  const r = await db.query(`SELECT public.r5_course_day_covered('${FAM}','${month}','${subject}',${day}) AS c`);
  return r.rows[0].c === true;
};

ok('C0', '无任何记录 → 未覆盖（不会凭空算完成）', (await covered(20)) === false);

// 1) 真实课程行：course-attempt，成绩很低（2/10）——原规则里日课完成不看分数
await db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES ('cov-ca-20','${FAM}','course-attempt','ma',NULL,
    jsonb_build_object('date','2026-11-20','correct',2,'total',10,'passed',false,'rate',20),'u-1');
`);
ok('C1', 'course-attempt 低分（2/10，passed=false）→ 仍算该日完成（与原规则一致：日课完成不看分数；80% 只约束月测/补测）',
  (await covered(20)) === true);

// 2) 逐题 answer 行：只答了 1 题 —— 这是「存在即覆盖」的边界
await db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES ('cov-ans-21','${FAM}','answer','ma',NULL,
    jsonb_build_object('date','2026-11-21','answer',jsonb_build_object('date','2026-11-21','correct','true','index',1)),'u-1');
`);
const singleAnswer = await covered(21);
ok('C2', '单条逐题 answer 行（只答 1 题）→ 也算整日完成（**比原规则宽**，见结论）',
  singleAnswer === true, { singleAnswer });

// 3) 未达标补测不算覆盖（既有设计，保留）
await db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES ('cov-mk-22','${FAM}','makeup-exam','ma',NULL,
    jsonb_build_object('month','2026-11','source_day',22,'preview',true,'score',55,'correct',11,'total',20,'passed',false),'u-1');
`);
ok('C3', '未达标补测（passed=false）→ 不算覆盖（可重考，规则未变）', (await covered(22)) === false);

// 4) 达标补测算覆盖（MAKEUP-DAYPAPER 的死锁修复）
await db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES ('cov-mk-23','${FAM}','makeup-exam','ma',NULL,
    jsonb_build_object('month','2026-11','source_day',23,'score',100,'correct',20,'total',20,'passed',true),'u-1');
`);
ok('C4', '达标补测（passed=true）→ 算覆盖（补完不再死锁）', (await covered(23)) === true);

// 5) 跨月隔离：11 月的记录不得覆盖 12 月同日
await db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES ('cov-ca-12-20','${FAM}','course-attempt','ma',NULL,
    jsonb_build_object('date','2026-12-20','correct',10,'total',10,'passed',true),'u-1');
`);
ok('C5', '跨月隔离：12-20 的课程行不会让 11-20 之外的日子被误判（11-24 仍 false）',
  (await covered(24)) === false);

// 6) 只读性：authenticated 无 EXECUTE（内部门禁函数不对外）
let acl = '';
try {
  const r = await db.query(`SELECT has_function_privilege('authenticated','public.r5_course_day_covered(text,text,text,int)','EXECUTE') AS x`);
  acl = String(r.rows[0].x);
} catch { acl = 'ERR'; }
ok('C6', 'authenticated 无 EXECUTE（只读内部门禁函数，不暴露给客户端）', acl === 'false', { acl });

await db.close();
console.log(`\n=== 汇总：${pass} PASS / ${fails.length} FAIL ===`);
if (fails.length) { fails.forEach((f) => console.log(' -', f)); process.exit(1); }
console.log('COURSE_DAY_COVERED_OK');
