/**
 * db/isolated/run-fragment-derived-claim.mjs —— 碎片「派生达标来源」补丁的**真实数据库往返**验证
 *
 * 与 `run-assessment-rpc.mjs` 同一思路：一次性 PGlite 内存库，装**仓库原文**的守卫栈，
 * 再装候选补丁，然后逐条验证：
 *   · 白名单（course-complete）行为一行未变；
 *   · course-attempt 在「算分函数不存在 / 算分结果 course_complete_ok=false」时**不产碎片**；
 *   · 只有 course_complete_ok=true 才放行（这才是「不能用 32 条 verify OK 当达标」）；
 *   · NOT_TODAY / ALREADY_CLAIMED 去重、60%/cap2/pity5 全部保留；
 *   · SUPERVISOR-2320 `7625134036`：旧 complete → 新 attempt、新 attempt → 旧 complete
 *     同日同科只能各抽一次；未达标 attempt **不落奖励账本行、不消耗机会/保底**，
 *     同科后来真正达标的记录仍可领；跨设备并发（顺序化模拟）只发一次。
 *
 * 重要：`r5_round_score_unified` 是**生产函数**，仓库里没有它的定义，这里用**桩**替代，
 * 并显式声明「桩只用于验证补丁的分支选择，不构成生产判据已验证」。桩按 record_id 逐条开关
 * true/false，模拟「达标 / 只是 verify OK」两种情形。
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
const DEV2 = 'r5dev_22222222222222222222222222222222';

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
async function dropRows() {
  return ownerQ(`SELECT source_record_id, record_kind, subject, outcome, pity_before, pity_after, fragment_count
                   FROM public.r5_fragment_drops WHERE family_id=$1 ORDER BY created_at, source_record_id`, [FAMILY]);
}
function claim(recordId, device) {
  return q('SELECT public.r5_fragment_claim($1,$2,$3,$4::jsonb) AS r', [FAMILY, device || DEV, recordId, '{}']).then(r => r[0].r);
}

try {
  await db.exec(read('db/isolated/schema.sql'));
  await db.exec(read('db/isolated/functions-before.sql'));
  await db.exec(read('db/20261114_fragment_server_authority.sql'));
  await db.exec(read('db/20261114_fragment_scope_guard.sql'));
  await db.exec(read('db/20261114_fragment_member_scope.sql'));
  // 确定性：掉落概率 0 → 可领取时 outcome='none' 但 pity+1；不可领取时零写入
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
  const seed = async (id, kind, subject, day, backDays) => {
    await db.query(`INSERT INTO public.growth_learning_records
      (record_id, family_id, record_type, subject, learning_day, record_data, created_by, created_at)
      VALUES ($1,$2,$3,$4,NULL,$5::jsonb,$6, now() - ($7 || ' days')::interval)`,
      [id, FAMILY, kind, subject, JSON.stringify({ date: day }), MOM, backDays || 0]);
  };
  await seed('fr-complete-today', 'course-complete', '科学', today, 0);
  await seed('fr-attempt-today-1', 'course-attempt', '数学', today, 0);
  await seed('fr-yesterday', 'course-complete', '语文', yesterday, 1);

  // ---- 基线：打补丁前的行为（白名单 course-complete 可领取；course-attempt 不产碎片但会落 none 审计行）
  await asParent();
  let r = await claim('fr-complete-today');
  ok('F1', '基线：course-complete（白名单）可领取，pity+1', r.status === 'CLAIMED' && await pity() === 1, r);
  const p1 = await pity();
  r = await claim('fr-attempt-today-1');
  const rowsAfterF2 = await dropRows();
  const legacyRow = rowsAfterF2.find(x => x.source_record_id === 'fr-attempt-today-1');
  ok('F2', '基线：course-attempt 不在白名单 → 无碎片、不消耗保底（原版仍落 none 审计行，pity 不变）',
    r.outcome === 'none' && await pity() === p1 && !!legacyRow && legacyRow.pity_after === legacyRow.pity_before,
    { r, legacyRow, p1 });

  // ---- 装候选补丁（先抓配置快照，用来断言补丁没碰配置）
  await asOwner();
  const cfgBefore = (await q(`SELECT drop_percent, daily_cap, pity_target, eligible_record_types::text AS e
                                FROM public.r5_reward_config WHERE family_id='*'`))[0];
  await db.exec(read(process.env.FRAG_CANDIDATE || 'db/candidates/20261211_fragment_derived_claim.sql'));
  ok('F3', '候选补丁在隔离库执行成功（新建判定函数 + 替换 claim）' + (process.env.FRAG_CANDIDATE ? ' [A/B 被测件=' + process.env.FRAG_CANDIDATE + ']' : ''), true);

  // F4：算分函数不存在 → fail-closed，且**零写入**（不落账本行）
  await asOwner();
  await seed('fr-noscore-1', 'course-attempt', '体育', today, 0);
  await asParent();
  const p2 = await pity();
  const rowsBefore4 = (await dropRows()).length;
  r = await claim('fr-noscore-1');
  ok('F4', '算分函数不存在 → INELIGIBLE：不产碎片、不消耗保底、不落 drops 行',
    r.status === 'INELIGIBLE' && r.consumed === false && await pity() === p2
      && (await dropRows()).length === rowsBefore4, r);

  // 桩：按 record_id 逐条给出 course_complete_ok
  await asOwner();
  await db.exec(`CREATE TABLE IF NOT EXISTS public.test_scorer_flag (record_id text PRIMARY KEY, v boolean);
                 CREATE OR REPLACE FUNCTION public.r5_round_score_unified(p_record_id text)
                 RETURNS jsonb LANGUAGE sql STABLE AS $f$
                   SELECT jsonb_build_object('ok', true,
                            'course_complete_ok',
                            COALESCE((SELECT v FROM public.test_scorer_flag f WHERE f.record_id = p_record_id), false))
                 $f$;`);

  const flag = (id, v) => db.query(
    `INSERT INTO public.test_scorer_flag (record_id, v) VALUES ($1,$2)
     ON CONFLICT (record_id) DO UPDATE SET v = EXCLUDED.v`, [id, v]);

  // F5：verify OK 但 course_complete_ok=false（模拟「32 条 OK ≠ 达标」）
  await asOwner(); await seed('fr-noscore-2', 'course-attempt', '英语', today, 0); await flag('fr-noscore-2', false);
  await asParent();
  const p3 = await pity();
  r = await claim('fr-noscore-2');
  ok('F5', 'verify OK 但 course_complete_ok=false → 不算达标（零写入、不消耗保底）',
    r.status === 'INELIGIBLE' && await pity() === p3, r);

  // F6：桩切换为 true → 视为达标
  await asOwner(); await seed('fr-ok-1', 'course-attempt', '体育', today, 0); await flag('fr-ok-1', true);
  await asParent();
  const p4 = await pity();
  r = await claim('fr-ok-1');
  ok('F6', 'course_complete_ok=true → course-attempt 可领取（pity+1，掉落规则仍按 60%/cap2/pity5）',
    r.status === 'CLAIMED' && r.outcome === 'none' && await pity() === p4 + 1, r);

  r = await claim('fr-ok-1');
  ok('F7', '同一 record_id 重放 → ALREADY_CLAIMED（既有领取去重保留）', r.status === 'ALREADY_CLAIMED', r);

  r = await claim('fr-yesterday');
  ok('F8', '昨天的记录 → NOT_TODAY（规则保留，未放宽）', r.status === 'NOT_TODAY', r);

  /* ---- F13/F15：SUPERVISOR-2116 两项（helper 权限收口 + 归属类型复核） ---- */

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
    [FAMILY, 'fr-ok-1', 'course-attempt']))[0].e;
  ok('F15', 'helper 复核记录归属与类型：不存在→false、类型不符→false、真实达标 attempt→true',
    hMissing === false && hMismatch === false && hOk === true, { hMissing, hMismatch, hOk });

  /* ==========================================================================
   * SUPERVISOR-2320 `7625134036` 四项针对性验证
   *   G1 旧→新：旧 course-complete 已有效抽奖 → 新 course-attempt 同日同科不得再抽
   *   G2 未达标→达标：同一条记录先 INELIGIBLE、算分达标后仍可领取（原版会被自落行锁死）
   *   G3 未达标不阻挡：未达标 attempt 不落行，同科另一条达标记录仍可领
   *   G4 新→旧：新 attempt 已抽奖 → 旧 course-complete 同日同科不得再抽
   *   G5 跨设备：两条不同 record_id 同科同日（不同设备）只发一次
   *   G6 历史遗留 none 审计行（pity 不变）不消耗机会、不阻挡
   * ======================================================================== */

  // G1 旧→新：直接造一条「旧完整课程已有效抽奖」的账本行（等价于补丁前 course-complete 中奖）
  await asOwner();
  await db.query(`INSERT INTO public.r5_fragment_drops
      (family_id, source_record_id, record_day, record_kind, subject, outcome,
       fragment_id, fragment_count, rare_fragment_id, rare_count,
       pity_before, pity_after, daily_index, device)
    VALUES ($1,'fr-legacy-complete-lang',$2,'course-complete','语文','drop','frag_common',1,NULL,0,0,0,3,'r5dev_legacy')
    ON CONFLICT DO NOTHING`, [FAMILY, today]);
  await seed('fr-lang-attempt', 'course-attempt', '语文', today, 0);
  await flag('fr-lang-attempt', true);
  await asParent();
  const pG1 = await pity();
  const rowsG1 = (await dropRows()).length;
  const rG1 = await claim('fr-lang-attempt');
  ok('G1', '旧→新：旧 course-complete 当日同科已有效抽奖 → 新 attempt 返回 duplicate_course，零写入',
    rG1.status === 'ALREADY_CLAIMED' && rG1.duplicate_course === true && rG1.zero_write === true
      && await pity() === pG1 && (await dropRows()).length === rowsG1, rG1);

  // G2 未达标→达标（同一条记录）：先 false（INELIGIBLE 零写入），再 true（可领取）
  await asOwner(); await seed('fr-eng-x', 'course-attempt', '英语', today, 0); await flag('fr-eng-x', false);
  await asParent();
  const pG2a = await pity();
  const rowsG2a = (await dropRows()).length;
  const rG2a = await claim('fr-eng-x');
  const rG2a2 = await claim('fr-eng-x');
  const rowsG2after = (await dropRows()).length;
  await asOwner(); await flag('fr-eng-x', true); await asParent();
  const pG2b = await pity();
  const rG2b = await claim('fr-eng-x');
  ok('G2', '未达标→达标：同一 record 先 INELIGIBLE（且重放仍 INELIGIBLE、零写入），算分达标后可领取',
    rG2a.status === 'INELIGIBLE' && rG2a2.status === 'INELIGIBLE'
      && rowsG2after === rowsG2a && pG2b === pG2a
      && rG2b.status === 'CLAIMED' && await pity() === pG2a + 1,
    { rG2a, rG2a2, rG2b, pG2a, pG2b, rowsG2a, rowsG2after });

  // G3 未达标不阻挡：美术 flaw 未达标，另一条达标记录仍可领
  await asOwner();
  await seed('fr-art-bad', 'course-attempt', '美术', today, 0); await flag('fr-art-bad', false);
  await seed('fr-art-good', 'course-attempt', '美术', today, 0); await flag('fr-art-good', true);
  await asParent();
  const rG3a = await claim('fr-art-bad');
  const pG3 = await pity();
  const rG3b = await claim('fr-art-good');
  ok('G3', '未达标不阻挡同科后来达标：A 未达标 INELIGIBLE → B（同科同日）CLAIMED 且 pity+1',
    rG3a.status === 'INELIGIBLE' && rG3b.status === 'CLAIMED' && await pity() === pG3 + 1
      && rG3b.duplicate_course !== true, { rG3a, rG3b, pG3 });

  // G4 新→旧：数学 attempt 达标领取后，同科同日 course-complete 不得再抽
  //    同时这是 G6 的载体：F2 留下的「历史遗留 none 审计行」（pity 不变）没有挡住这条达标 attempt
  await asOwner(); await seed('fr-math-attempt', 'course-attempt', '数学', today, 0); await flag('fr-math-attempt', true);
  await seed('fr-math-complete', 'course-complete', '数学', today, 0);
  await asParent();
  const rG4a = await claim('fr-math-attempt');
  ok('G6', '历史遗留 none 审计行（数学/今日/pity 不变）不消耗机会：同科达标 attempt 仍可 CLAIMED',
    rG4a.status === 'CLAIMED' && rG4a.duplicate_course !== true, rG4a);
  const pG4 = await pity();
  const rG4b = await claim('fr-math-complete');
  ok('G4', '新→旧：新 attempt 当日同科已有效抽奖 → 旧 course-complete 返回 duplicate_course，零写入',
    rG4b.status === 'ALREADY_CLAIMED' && rG4b.duplicate_course === true && rG4b.zero_write === true
      && await pity() === pG4, rG4b);

  // G5 跨设备：同科同日两条 record_id，不同 device —— 只发一次
  await asOwner();
  await seed('fr-music-dev1', 'course-attempt', '音乐', today, 0); await flag('fr-music-dev1', true);
  await seed('fr-music-dev2', 'course-attempt', '音乐', today, 0); await flag('fr-music-dev2', true);
  await asParent();
  const pG5 = await pity();
  const rG5a = await claim('fr-music-dev1', DEV);
  const pG5b = await pity();
  const rG5b = await claim('fr-music-dev2', DEV2);
  ok('G5', '跨设备（两台）同科同日不同 record_id → 第一台 CLAIMED（pity+1），第二台 duplicate_course 且 pity 不再涨',
    rG5a.status === 'CLAIMED' && pG5b === pG5 + 1
      && rG5b.status === 'ALREADY_CLAIMED' && rG5b.duplicate_course === true && await pity() === pG5b,
    { rG5a, rG5b, pG5, pG5b });

  // G7 账本只记有效抽奖：打补丁**之后**落的所有 none 行都必须 pity+1；
  //    唯一允许存在的「未达标审计行」是补丁前原版留下的历史行（G6 夹具 fr-attempt-today-1）。
  const allRows = await dropRows();
  const badAudit = allRows.filter(x => x.outcome === 'none' && !(x.pity_after > x.pity_before)
    && x.source_record_id !== 'fr-attempt-today-1');
  const legacyAudit = allRows.filter(x => x.outcome === 'none' && !(x.pity_after > x.pity_before));
  ok('G7', '打补丁后不再产生「未达标审计行」：仅剩 1 条补丁前历史遗留行（且已被 G6 证明不阻挡）',
    badAudit.length === 0 && legacyAudit.length === 1
      && legacyAudit[0].source_record_id === 'fr-attempt-today-1', { badAudit, legacyAudit });

  const cfg = (await ownerQ(`SELECT drop_percent, daily_cap, pity_target, eligible_record_types::text AS e
                          FROM public.r5_reward_config WHERE family_id='*'`))[0];
  ok('F9', '补丁前后奖励配置行完全相同（cap2 / pity5 / 白名单 {course-complete}；drop 为本脚本种子值 0）',
    JSON.stringify(cfg) === JSON.stringify(cfgBefore)
    && cfg.daily_cap === 2 && cfg.pity_target === 5 && cfg.e === '{course-complete}', { cfg, cfgBefore });

  const expected = [
    'fr-legacy-complete-lang',   // 夹具：旧 complete 有效抽奖
    'fr-attempt-today-1',        // F2 基线（原版落的 none 审计行）
    'fr-complete-today',         // F1 基线
    'fr-ok-1',                   // F6
    'fr-eng-x',                  // G2
    'fr-art-good',               // G3
    'fr-math-attempt',           // G4/G6
    'fr-music-dev1',             // G5
  ].sort();
  const actual = allRows.map(x => x.source_record_id).sort();
  ok('F10', '不补发：账本行集合精确等于「有效抽奖」的 8 条（INELIGIBLE/重复/NOT_TODAY 一条不落）',
    JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });

  await asOwner();
  await db.exec('DROP FUNCTION IF EXISTS public.r5_round_score_unified(text); DROP TABLE IF EXISTS public.test_scorer_flag;');
  await db.exec(read('db/candidates/20261211_fragment_derived_claim_rollback.sql'));
  const hasHelper = (await ownerQ(`SELECT count(*)::int AS n FROM pg_proc WHERE proname='r5_record_reward_eligible'`))[0].n;
  ok('F11', '回滚脚本可执行且删除了判定函数（领取行为回到原文）', hasHelper === 0, { hasHelper });

  await asOwner();
  await seed('fr-after-rollback', 'course-attempt', '体育', today, 0);
  await asParent();
  const p5 = await pity();
  r = await claim('fr-after-rollback');
  ok('F12', '回滚后 course-attempt 回到「不产碎片、不消耗保底」（并恢复落 none 审计行）',
    r.outcome === 'none' && await pity() === p5, r);
} catch (e) {
  fail++;
  fails.push('EXCEPTION ' + ((e && e.message) || e));
  console.log('EXCEPTION: ' + ((e && e.stack) || e));
}

console.log('\n=== 汇总：' + pass + ' PASS / ' + fail + ' FAIL ===');
if (fails.length) { for (const f of fails) console.log(' - ' + f); process.exit(1); }
