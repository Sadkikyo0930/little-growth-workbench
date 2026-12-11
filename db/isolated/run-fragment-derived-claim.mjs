/**
 * db/isolated/run-fragment-derived-claim.mjs —— 碎片「派生达标来源」补丁的**真实数据库往返**验证
 *
 * 与 `run-assessment-rpc.mjs` 同一思路：一次性 PGlite 内存库，装**仓库原文**的守卫栈，
 * 再装候选补丁，然后逐条验证：
 *   · 白名单（course-complete）行为一行未变；
 *   · course-attempt 在「算分函数不存在 / 算分结果 course_complete_ok=false」时**不产碎片**；
 *   · 只有 course_complete_ok=true 才放行（这才是「不能用 32 条 verify OK 当达标」）；
 *   · NOT_TODAY / ALREADY_CLAIMED 去重、60%/cap2/pity5 全部保留。
 *
 * 重要：`r5_round_score_unified` 是**生产函数**，仓库里没有它的定义，这里用**桩**替代，
 * 并显式声明「桩只用于验证补丁的分支选择，不构成生产判据已验证」。桩通过
 * `test_scorer_flag` 一行数据切换 true/false，模拟「达标 / 只是 verify OK」两种情形。
 *
 * 用法：node db/isolated/run-fragment-derived-claim.mjs （PGLITE_DIR 同上）
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const read = (p) => readFileSync(path.resolve(ROOT, p), 'utf8');

const CANDIDATES = [
  process.env.PGLITE_DIR || null,
  '@electric-sql/pglite',
  'C:/Users/Administrator/WorkBuddy/2026-11-13-16-11-22/r5-v6-c01/node_modules/@electric-sql/pglite',
  'C:/Users/Administrator/WorkBuddy/2026-11-08-13-47-44/work/node_modules/@electric-sql/pglite',
].filter(Boolean);

async function loadPGlite() {
  for (const c of CANDIDATES) {
    if (!c.startsWith('@') && !existsSync(path.join(c, 'dist/index.js'))) continue;
    const spec = c.startsWith('@') ? c : pathToFileURL(path.join(c, 'dist/index.js')).href;
    try { const m = await import(spec); if (m && m.PGlite) return m.PGlite; } catch { /* next */ }
  }
  return null;
}

const PGlite = await loadPGlite();
if (!PGlite) {
  console.log('ISOLATED_DB_UNAVAILABLE: 本机没有可用 @electric-sql/pglite（未安装，且不安装软件）');
  console.log('=> 碎片补丁视为**未验**；请在具备该依赖的环境执行本脚本。');
  process.exit(2);
}

let pass = 0, fail = 0;
const fails = [];
function ok(id, desc, cond, extra) {
  if (cond) { pass++; console.log('  PASS ' + id + ' ' + desc); }
  else { fail++; fails.push(id + ' ' + desc); console.log('  FAIL ' + id + ' ' + desc + (extra ? ' :: ' + JSON.stringify(extra) : '')); }
}

const FAMILY = 'synthetic-family-main-001';
const MOM = 'test-parent-member-002';
const DEV = 'r5dev_11111111111111111111111111111111';

const db = new PGlite();
let curRole = 'owner';
async function asParent() {
  curRole = 'authenticated';
  await db.exec(`RESET ROLE; SET request.jwt.claims = '${JSON.stringify({ role: 'authenticated', sub: MOM })}'; SET ROLE authenticated;`);
}
async function asOwner() { curRole = 'owner'; await db.exec("RESET ROLE; SET request.jwt.claims = '';"); }
async function q(sql, params) { const r = await db.query(sql, params || []); return r.rows; }
/** 属主查询：碎片状态/配置/drops 对 authenticated 全部收权，断言必须回到属主再读 */
async function ownerQ(sql, params) {
  const was = curRole;
  if (was === 'authenticated') await db.exec('RESET ROLE;');
  const rows = await q(sql, params);
  if (was === 'authenticated') await db.exec('SET ROLE authenticated;');
  return rows;
}
async function pity() {
  const rows = await ownerQ('SELECT pity_points FROM public.r5_fragment_state WHERE family_id=$1', [FAMILY]);
  return rows.length ? rows[0].pity_points : null;
}
async function claim(recordId) {
  const rows = await q('SELECT public.r5_fragment_claim($1,$2,$3,$4::jsonb) AS r', [FAMILY, DEV, recordId, '{}']);
  return rows[0].r;
}

try {
  await db.exec(read('db/isolated/schema.sql'));
  await db.exec(read('db/isolated/functions-before.sql'));
  await db.exec(read('db/20261114_fragment_server_authority.sql'));
  await db.exec(read('db/20261114_fragment_scope_guard.sql'));
  await db.exec(read('db/20261114_fragment_member_scope.sql'));
  // 确定性：掉落概率 0 → 可领取时 outcome='none' 但 pity+1；不可领取时 pity 不变（exempt）
  await db.exec(`UPDATE public.r5_reward_config SET status='active', drop_percent=0, daily_cap=2,
                   pity_target=5, eligible_record_types='{course-complete}', rare_record_types='{weekly-goal}'
                 WHERE family_id='*'`);
  await db.exec(`INSERT INTO public.r5_fragment_state (family_id) VALUES ('${FAMILY}') ON CONFLICT DO NOTHING`);
  ok('F0', '仓库原文守卫栈 + 补丁前基线库建立成功', true);

  const today = (await q(`SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date::text AS d`))[0].d;
  const yesterday = (await q(`SELECT ((now() AT TIME ZONE 'Asia/Shanghai')::date - 1)::text AS d`))[0].d;
  await asOwner();
  // 注意：claim 判定 NOT_TODAY 用的是 growth_learning_records.created_at（服务端时间），
  // 不是 record_data.date——所以「昨天的记录」必须把 created_at 也写成昨天，否则测不到该分支。
  for (const [id, kind, subject, day, backDays] of [
    ['fr-complete-today', 'course-complete', '科学', today, 0],
    ['fr-attempt-today-1', 'course-attempt', '数学', today, 0],
    ['fr-attempt-today-2', 'course-attempt', '英语', today, 0],
    ['fr-attempt-today-3', 'course-attempt', '语文', today, 0],  // 与 today-2 错开科目（同日同科统一去重后不能再用同科）
    ['fr-yesterday', 'course-complete', '语文', yesterday, 1],
  ]) {
    await db.query(`INSERT INTO public.growth_learning_records
      (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at)
      VALUES ($1,$2,$3,$4,NULL,$5::jsonb,$6, now() - ($7 || ' days')::interval)`,
      [id, FAMILY, kind, subject, JSON.stringify({ date: day }), MOM, backDays]);
  }

  // ---- 基线：打补丁前的行为（白名单 course-complete 可领取；course-attempt 不产碎片）
  await asParent();
  let r = await claim('fr-complete-today');
  ok('F1', '基线：course-complete（白名单）可领取，pity+1', r.status === 'CLAIMED' && await pity() === 1, r);
  const p1 = await pity();
  r = await claim('fr-attempt-today-1');
  ok('F2', '基线：course-attempt 不在白名单 → 不产碎片且不消耗保底（pity 不变）',
    r.status === 'CLAIMED' && r.outcome === 'none' && await pity() === p1, r);

  // ---- 装候选补丁（先抓配置快照，用来断言补丁没碰配置）
  await asOwner();
  const cfgBefore = (await q(`SELECT drop_percent, daily_cap, pity_target, eligible_record_types::text AS e
                                FROM public.r5_reward_config WHERE family_id='*'`))[0];
  await db.exec(read('db/candidates/20261211_fragment_derived_claim.sql'));
  ok('F3', '候选补丁在隔离库执行成功（新建判定函数 + 替换 claim，一行改动）', true);

  // 无算分函数 → fail-closed
  await asParent();
  const p2 = await pity();
  r = await claim('fr-attempt-today-2');
  ok('F4', '算分函数不存在 → fail-closed：course-attempt 仍不产碎片、不消耗保底',
    r.outcome === 'none' && await pity() === p2, r);

  // 桩：verify OK 但 course_complete_ok=false（模拟「32 条 OK ≠ 达标」）
  await asOwner();
  await db.exec(`CREATE TABLE IF NOT EXISTS public.test_scorer_flag (v boolean);
                 INSERT INTO public.test_scorer_flag VALUES (false);
                 CREATE OR REPLACE FUNCTION public.r5_round_score_unified(p_record_id text)
                 RETURNS jsonb LANGUAGE sql STABLE AS $f$
                   SELECT jsonb_build_object('ok', true,
                            'course_complete_ok', (SELECT v FROM public.test_scorer_flag LIMIT 1))
                 $f$;`);
  await asParent();
  const p3 = await pity();
  r = await claim('fr-attempt-today-2');
  ok('F5', 'verify OK 但 course_complete_ok=false → 不算达标（不产碎片、不消耗保底）',
    r.outcome === 'none' && await pity() === p3, r);

  // 桩切换为 true → 视为达标
  await asOwner();
  await db.exec(`UPDATE public.test_scorer_flag SET v = true`);
  await asParent();
  const p4 = await pity();
  r = await claim('fr-attempt-today-3');
  ok('F6', 'course_complete_ok=true → course-attempt 可领取（pity+1，掉落规则仍按 60%/cap2/pity5）',
    r.status === 'CLAIMED' && r.outcome === 'none' && await pity() === p4 + 1, r);

  r = await claim('fr-attempt-today-3');
  ok('F7', '同一 record_id 重放 → ALREADY_CLAIMED（既有领取去重保留）', r.status === 'ALREADY_CLAIMED', r);

  r = await claim('fr-yesterday');
  ok('F8', '昨天的记录 → NOT_TODAY（规则保留，未放宽）', r.status === 'NOT_TODAY', r);

  /* ---- F13/F14/F15：SUPERVISOR-2116 两项（helper 权限收口 + 两种课程类记录统一同日同科去重） ---- */

  // F13：helper 是 SECURITY DEFINER，但 EXECUTE 只授 service_role —— authenticated 直接调必须被拒
  const p13 = await pity();
  let helperDenied = false;
  try {
    await q(`SELECT public.r5_record_reward_eligible($1,$2,$3,
               (SELECT c FROM public.r5_reward_config c WHERE c.family_id='*')) AS e`,
      [FAMILY, 'fr-attempt-today-1', 'course-attempt']);
  } catch (e) { helperDenied = /permission denied/i.test(String(e.message)); }
  ok('F13', 'authenticated 直接调判定 helper 被拒（不能拿任意 record_id 问「算不算达标」）',
    helperDenied, { helperDenied });

  // F15：helper 自己的归属/类型复核（属主视角，绕开 ACL 也要挡住）
  await asOwner();
  const cfgArg = `(SELECT c FROM public.r5_reward_config c WHERE c.family_id='*')`;
  const hMissing = (await q(`SELECT public.r5_record_reward_eligible($1,$2,$3,${cfgArg}) AS e`,
    [FAMILY, 'no-such-record-id', 'course-attempt']))[0].e;
  const hMismatch = (await q(`SELECT public.r5_record_reward_eligible($1,$2,$3,${cfgArg}) AS e`,
    [FAMILY, 'fr-complete-today', 'course-attempt']))[0].e;
  const hOk = (await q(`SELECT public.r5_record_reward_eligible($1,$2,$3,${cfgArg}) AS e`,
    [FAMILY, 'fr-attempt-today-3', 'course-attempt']))[0].e;
  ok('F15', 'helper 复核记录归属与类型：不存在→false、类型不符→false、真实达标 attempt→true',
    hMissing === false && hMismatch === false && hOk === true, { hMissing, hMismatch, hOk });

  // F14：同日同科两条 course-attempt（不同 record_id，多设备重复上传）只能抽一次
  for (const id of ['fr-dup-a', 'fr-dup-b']) {
    await db.query(`INSERT INTO public.growth_learning_records
      (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
      VALUES ($1,$2,'course-attempt','科学',NULL,$3::jsonb,$4)`,
      [id, FAMILY, JSON.stringify({ date: today }), MOM]);
  }
  await asParent();
  const p14a = await pity();
  const r14a = await claim('fr-dup-a');
  const p14b = await pity();
  const r14b = await claim('fr-dup-b');
  const p14c = await pity();
  ok('F14a', '第一条 course-attempt（科学，今日）→ CLAIMED 且 pity+1',
    r14a.status === 'CLAIMED' && p14b === p14a + 1, { r14a, p14a, p14b });
  ok('F14b', '同日同科第二条 course-attempt（不同 record_id）→ duplicate_course 且 pity 不再增长',
    r14b.status === 'ALREADY_CLAIMED' && r14b.duplicate_course === true && p14c === p14b,
    { r14b, p14b, p14c });


  const cfg = (await ownerQ(`SELECT drop_percent, daily_cap, pity_target, eligible_record_types::text AS e
                          FROM public.r5_reward_config WHERE family_id='*'`))[0];
  ok('F9', '补丁前后奖励配置行完全相同（cap2 / pity5 / 白名单 {course-complete}；drop 为本脚本种子值 0）',
    JSON.stringify(cfg) === JSON.stringify(cfgBefore)
    && cfg.daily_cap === 2 && cfg.pity_target === 5 && cfg.e === '{course-complete}', { cfg, cfgBefore });

  const drops = (await ownerQ(`SELECT count(*)::int AS n FROM public.r5_fragment_drops WHERE family_id=$1`, [FAMILY]))[0].n;
  ok('F10', '不补发：drops 行数 == 实际领取落行次数（5 次落行：F1/F2/F4/F6 + F14a；重复与 NOT_TODAY 不落行）',
    drops === 5, { drops });

  await asOwner();
  await db.exec('DROP FUNCTION IF EXISTS public.r5_round_score_unified(text); DROP TABLE IF EXISTS public.test_scorer_flag;');
  await db.exec(read('db/candidates/20261211_fragment_derived_claim_rollback.sql'));
  const hasHelper = (await ownerQ(`SELECT count(*)::int AS n FROM pg_proc WHERE proname='r5_record_reward_eligible'`))[0].n;
  ok('F11', '回滚脚本可执行且删除了判定函数（领取行为回到原文）', hasHelper === 0, { hasHelper });

  await asParent();
  const p5 = await pity();
  await asOwner();
  await db.query(`INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    VALUES ('fr-after-rollback',$1,'course-attempt','科学',NULL,$2::jsonb,$3)`,
    [FAMILY, JSON.stringify({ date: today }), MOM]);
  await asParent();
  r = await claim('fr-after-rollback');
  ok('F12', '回滚后 course-attempt 回到「不产碎片、不消耗保底」', r.outcome === 'none' && await pity() === p5, r);
} catch (e) {
  fail++;
  fails.push('EXCEPTION ' + ((e && e.message) || e));
  console.log('EXCEPTION: ' + ((e && e.stack) || e));
}

console.log('\n=== 汇总：' + pass + ' PASS / ' + fail + ' FAIL ===');
if (fails.length) { for (const f of fails) console.log(' - ' + f); process.exit(1); }
console.log('FRAGMENT_DERIVED_DB_ROUNDTRIP_OK');
