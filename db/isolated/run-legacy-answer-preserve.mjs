/**
 * db/isolated/run-legacy-answer-preserve.mjs
 * SUPERVISOR-1620 `7648108167` 第 1 项（月测优先）：**历史已完成日不得未经核实变缺课**。
 *
 * 背景：2026-12-11 候选把 `answer`（逐题记录）移出覆盖集合，规则本身正确（单条/整轮逐题都不等于
 * 「完成这一节课」），但它**回溯套用到历史日**：只读核对命中 13 个历史日只有 answer 记录、
 * 没有 course-complete、也没有整轮 course-attempt —— 收紧后这些天会变成「缺课」，
 * 孩子被要求重做已完成的课程。
 *
 * 本候选加 `r5_course_day_covered_basis()`：历史日（< 2026-12-12）保留原「当日有该科答题记录」
 * 口径并显式标记 `legacy-answer`（不冒充整课核实结论），2026-12-12 起仍走严格口径；
 * 80% 闸门与成绩覆盖规则完全不动。
 *
 * 用法：node db/isolated/run-legacy-answer-preserve.mjs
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

let PGlite = null;
for (const dir of CANDIDATES) {
  if (!existsSync(dir)) continue;
  try {
    const mod = await import(pathToFileURL(path.join(dir, 'dist/index.js')).href);
    PGlite = mod.PGlite || (mod.default && mod.default.PGlite) || null;
    if (PGlite) break;
  } catch { /* next */ }
}
if (!PGlite) { console.log('PGLITE_UNAVAILABLE'); process.exit(2); }

let pass = 0;
const fails = [];
const ok = (id, desc, cond, extra) => {
  if (cond) { pass++; console.log('  PASS', id, desc); }
  else { fails.push(id + ' ' + desc + (extra ? ' :: ' + JSON.stringify(extra) : '')); console.log('  FAIL', id, desc, extra ? ':: ' + JSON.stringify(extra) : ''); }
};

const FAM = 'legacy-family-001';
const db = new PGlite();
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
await db.exec(read('db/candidates/20261212_r5_course_day_covered_legacy.sql'));

const basis = async (day, month, subject = 'ma') => {
  const r = await db.query(`SELECT public.r5_course_day_covered_basis('${FAM}','${month}','${subject}',${day}) AS b,
                                   public.r5_course_day_covered('${FAM}','${month}','${subject}',${day}) AS c`);
  return { b: r.rows[0].b, c: r.rows[0].c === true };
};
const ins = (id, type, day, data, subject = 'ma') => db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES ('${id}','${FAM}','${type}','${subject}',${day === null ? 'NULL' : day},${data},'u-1');
`);

/* L1：历史日只有 2 条 answer（真实数据里 2026-11-06 就是 2 条）→ 保留覆盖 */
await ins('lg-1106-a', 'answer', null, `jsonb_build_object('date','2026-11-06','answer',jsonb_build_object('date','2026-11-06','index',1,'correct','true'))`);
await ins('lg-1106-b', 'answer', null, `jsonb_build_object('date','2026-11-06','answer',jsonb_build_object('date','2026-11-06','index',2,'correct','false'))`);
const l1 = await basis(6, '2026-11');
ok('L1', '历史日（2026-11-06，仅 2 条 answer）→ 仍算完成，basis=legacy-answer（不因收紧变缺课）',
  l1.c === true && l1.b === 'legacy-answer', l1);

/* L2：生效日当天（2026-12-12）只有 answer → 严格口径，不算完成 */
await ins('lg-1212', 'answer', null, `jsonb_build_object('date','2026-12-12','answer',jsonb_build_object('date','2026-12-12','index',1,'correct','true'))`);
const l2 = await basis(12, '2026-12');
ok('L2', '生效日 2026-12-12 仅 answer → 不算完成（严格口径从此生效）', l2.c === false && l2.b === null, l2);

/* L3：生效日之后（2026-12-21）整轮 30 条 answer → 仍不算完成 */
await db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  SELECT 'lg-1221-'||i, '${FAM}', 'answer', 'ma', NULL,
         jsonb_build_object('date','2026-12-21','answer',jsonb_build_object('date','2026-12-21','index',i,'correct','true')), 'u-1'
    FROM generate_series(1,30) i;
`);
const l3 = await basis(21, '2026-12');
ok('L3', '2026-12-21 整轮 30 条 answer → 不算完成（逐题记录不是完成凭证）', l3.c === false, l3);

/* L4：正式完成凭证仍优先，basis 不得被 legacy 抢走 */
await ins('lg-cc-23', 'course-complete', 23, `jsonb_build_object('version',1,'day',23,'completed_at','2026-11-23T09:00:00+08:00')`);
await ins('lg-ans-23', 'answer', null, `jsonb_build_object('date','2026-11-23','answer',jsonb_build_object('date','2026-11-23','index',1))`);
const l4 = await basis(23, '2026-11');
ok('L4', '同时存在 course-complete 与 answer → basis=course-complete（真实凭证优先）',
  l4.c === true && l4.b === 'course-complete', l4);

/* L5：整轮 course-attempt 仍算覆盖 */
await ins('lg-ca-20', 'course-attempt', null,
  `jsonb_build_object('date','2026-11-20','correct',2,'total',10,'passed',false,'attempt_id','fix-1')`);
const l5 = await basis(20, '2026-11');
ok('L5', '整轮 course-attempt（2/10，低分）→ basis=course-attempt，算完成',
  l5.c === true && l5.b === 'course-attempt', l5);

/* L6：已达标补测 → basis=makeup-exam */
await ins('lg-mk-19', 'makeup-exam', null,
  `jsonb_build_object('month','2026-11','source_day',19,'passed',true,'rate',90)`);
const l6 = await basis(19, '2026-11');
ok('L6', '已达标的补测 → basis=makeup-exam，算完成', l6.c === true && l6.b === 'makeup-exam', l6);

/* L7：幽灵日（无任何记录）→ 不算完成，且 basis 为空 */
const l7 = await basis(25, '2026-11');
ok('L7', '无任何记录的日 → 不算完成（不凭空放行）', l7.c === false && l7.b === null, l7);

/* L8：跨月补传的 11 月课在 12 月上传 → 仍按 11 月算（原月份归属） */
await db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at)
  VALUES ('lg-cc-1108','${FAM}','course-complete','ma',8,
    jsonb_build_object('version',1,'day',8,'completed_at','2026-11-08T09:00:00+08:00'),'u-1', TIMESTAMPTZ '2026-12-02 10:00:00+08');
`);
const l8 = await basis(8, '2026-11');
ok('L8', '11 月完成、12 月才上传的 course-complete → 仍算 11-08 覆盖（completed_at 优先于 created_at）',
  l8.c === true && l8.b === 'course-complete', l8);

console.log('\nRESULT legacy-answer-preserve: pass=' + pass + ' fail=' + fails.length + ' total=' + (pass + fails.length));
if (fails.length) { for (const f of fails) console.log('  FAILED:', f); process.exitCode = 1; }
