/**
 * db/isolated/run-course-day-covered.mjs
 * SUPERVISOR-1214 `7644189490` 第 3 项：核查 `r5_course_day_covered` 对
 * **普通 course-attempt / answer 记录「仅存在即覆盖」**是否会把握手未达标的记录算成整日完成。
 *
 * 判定口径（本轮不改规则，只出证据）：
 *   · 产品原规则 = 日课「完成」是**孩子完成当节课这个动作**（`index.html: v6MarkSubject` 点了就写，
 *     不看小测分数）；80% 只约束**月测卷 / 补测卷**（`MONTHLY_80_RULE`）。
 *   · SUPERFISOR-1419 `7646214181` 之后口径收紧为「只认原有真实完成凭证」：
 *     `course-complete`（正式完成凭证）算覆盖；`course-attempt` **必须有整轮计数证据**
 *     （total>=5 且 correct 在 0..total）才算；`answer` 是逐题记录，**单条不算整课**。
 *   · 本脚本用真实 PGlite 库 + 真实候选 SQL 把各情形跑出来（C1/C2/C2b/C2c/C2d/C3/C4/C5/C6）。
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

// 1) 整轮 course-attempt：带题量证据（total>=5，correct 合法）——日课完成不看分数
await db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES ('cov-ca-20','${FAM}','course-attempt','ma',NULL,
    jsonb_build_object('date','2026-11-20','correct',2,'total',10,'passed',false,'rate',20,
                       'attempt_id','fixture-ca-20'),'u-1');
`);
ok('C1', '整轮 course-attempt 低分（2/10，passed=false）→ 算该日完成（日课完成不看分数；80% 只约束月测/补测）',
  (await covered(20)) === true);

// 2) 单个逐题 answer 行：只答了 1 题 —— SUPERVISOR-1419 `7646214181`：单条 answer 不得算整课
await db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES ('cov-ans-21','${FAM}','answer','ma',NULL,
    jsonb_build_object('date','2026-12-21','answer',jsonb_build_object('date','2026-12-21','correct','true','index',1)),'u-1');
`);
ok('C2', '单条逐题 answer（只答 1 题，2026-12-21 = 规则生效日后）→ **不算**该日完成',
  (await covered(21, 'ma', '2026-12')) === false);

// 2b) 即使整轮逐题 answer（30 条）也不算完成凭证——完成凭证是 course-complete
await db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  SELECT 'cov-ans-22-'||i, '${FAM}', 'answer', 'ma', NULL,
         jsonb_build_object('date','2026-12-22','answer',jsonb_build_object('date','2026-12-22','correct','true','index',i)), 'u-1'
    FROM generate_series(1,30) i;
`);
ok('C2b', '整轮 30 条 answer 也不算该日完成（2026-12-22；逐题记录不是完成凭证）',
  (await covered(22, 'ma', '2026-12')) === false);

// 2c) 正式完成凭证 course-complete → 算覆盖（原口径漏了它，本轮补上）
await db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES ('cov-cc-23','${FAM}','course-complete','ma',23,
    jsonb_build_object('version',1,'source','v6','day',23,'completed_at','2026-11-23T09:00:00+08:00'),'u-1');
`);
ok('C2c', 'course-complete（客户端真实完成凭证）→ 算覆盖', (await covered(23)) === true);

// 2d) 残缺 course-attempt：没有题量证据（{date,subject} 这类练几题就退出的行）→ 不算整课
await db.exec(`
  INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES ('cov-ca-24','${FAM}','course-attempt','ma',NULL,
    jsonb_build_object('date','2026-11-24','subject','ma'),'u-1');
`);
ok('C2d', '残缺 course-attempt（无 total/correct 题量证据）→ 不算该日完成', (await covered(24)) === false);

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
