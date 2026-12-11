/**
 * db/isolated/run-assessment-rpc.mjs —— 月测/补测 RPC 的**真实数据库往返**验证（PGlite / WASM PG17）
 *
 * 为什么要有这个文件：
 *   SUPERVISOR-1915 明确要求「报告只读不是数据库往返证据」。前几轮的契约测试只解析 SQL 文本，
 *   证明不了函数能建、能跑、能挡住伪造。这里在一个**一次性内存库**里把候选 SQL 真跑一遍：
 *   建表 → 建函数 → 换 authenticated 角色 → 调 RPC → 查行数与返回值。
 *
 * 边界（必须如实转述，不要扩大）：
 *   · 只连 PGlite 内存库，**不连生产、不读任何密钥、不装任何软件**；
 *   · PGlite 是既有依赖（`db/isolated/package.json` 已有 `@electric-sql/pglite@0.5.16`），
 *     本机若没有 node_modules，本脚本会打印 ISOLATED_DB_UNAVAILABLE 并以退出码 2 结束
 *     （= 未验，不是通过）。
 *   · 生产触发器 `r5_record_write_guard` 不在 schema.sql 副本里 → 本脚本**不验证触发器行为**，
 *     该项仍为 null。
 *   · 答案键用**桩函数** `r5_weekly_answer_key(_all)` 模拟生产既有注册表（本轮只读实测其真实
 *     形状与权限：属主可执行、authenticated/anon 一律无 EXECUTE）。桩只用于隔离验证，
 *     不代表生产题卷内容（生产当前只有 3 份 11 月周测卷，没有月底卷）。
 *
 * 用法：node db/isolated/run-assessment-rpc.mjs
 *   PGLITE_DIR=<@electric-sql/pglite 目录> 可显式指定依赖位置；
 *   未设置时依次尝试 `@electric-sql/pglite` 与本机既有缓存路径。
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
    } catch { /* 试下一个 */ }
  }
  return null;
}

const loaded = await loadPGlite();
if (!loaded) {
  console.log('ISOLATED_DB_UNAVAILABLE: 本机没有可用的 @electric-sql/pglite（未安装，且不安装软件）');
  console.log('=> 本轮 RPC 视为**未验**；请在具备该依赖的环境执行本脚本。');
  process.exit(2);
}
const { PGlite } = loaded;
console.log('PGlite: ' + loaded.from);

let pass = 0, fail = 0;
const fails = [];
function ok(id, desc, cond, extra) {
  if (cond) { pass++; console.log('  PASS ' + id + ' ' + desc); }
  else { fail++; fails.push(id + ' ' + desc + (extra ? ' :: ' + JSON.stringify(extra) : '')); console.log('  FAIL ' + id + ' ' + desc + (extra ? ' :: ' + JSON.stringify(extra) : '')); }
}

const FAMILY = 'synthetic-family-main-001';
const OTHER_FAMILY = 'synthetic-family-other-001';
const MOM = 'test-parent-member-002';
const OUTSIDER = 'r5-selftest-parent';

const bjMonth = () => {
  const now = new Date();
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  return bj.toISOString().slice(0, 7);
};
const MONTH = bjMonth();
const prev = (() => {
  const [y, m] = MONTH.split('-').map(Number);
  const pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y;
  return `${py}-${String(pm).padStart(2, '0')}`;
})();
/* 生产题卷 id 就是日期字符串；月测卷落当月月底，补测卷落授权月份的历史日 */
const PAPER_CUR = `${MONTH}-30`;
const PAPER_PREV = `${prev}-25`;

/* 题卷答案键形状与生产一致：{ <code>: [ {question, options, answer}, ... ] } */
const keyRows = (tag) => ([
  { question: `${tag}-q1`, options: ['甲', '乙', '丙'], answer: 0 },
  { question: `${tag}-q2`, options: ['甲', '乙', '丙'], answer: 1 },
  { question: `${tag}-q3`, options: ['甲', '乙', '丙'], answer: 2 },
  { question: `${tag}-q4`, options: ['甲', '乙', '丙'], answer: 0 },
  { question: `${tag}-q5`, options: ['甲', '乙', '丙'], answer: 1 },
  { question: `${tag}-q6`, options: ['甲', '乙', '丙'], answer: 2 },
]);
const PAPER_KEY = (tag) => ({ ma: keyRows(tag) });
/* 题号 1..6 对应答案键数组下标 0..5；值是选项下标 0..2 */
const ANS_5 = { 1: 0, 2: 1, 3: 2, 4: 0, 5: 1, 6: 0 }; // 5/6 = 83.33%（旧报告误写 80%）
const ANS_2 = { 1: 0, 2: 1, 3: 0, 4: 1, 5: 2, 6: 0 }; // 2/6 = 33.33%
const ANS_0 = { 1: 1, 2: 2, 3: 0, 4: 1, 5: 2, 6: 0 }; // 0/6

const db = new PGlite();

async function asUser(sub) {
  await db.exec(`SELECT set_config('request.jwt.claims', '${JSON.stringify({ sub })}', false)`);
}
async function asAnon() {
  await db.exec(`SELECT set_config('request.jwt.claims', '', false)`);
}
async function role(r) {
  // 每次回到 postgres 再切，避免上一次 SET ROLE 残留
  await db.exec('RESET ROLE;');
  if (r) await db.exec('SET ROLE ' + r + ';');
}
async function q(sql, params) {
  const r = await db.query(sql, params || []);
  return r.rows;
}
async function callRpc(args) {
  const rows = await q(
    `SELECT public.r5_child_record_assessment($1,$2,$3,$4,$5::jsonb) AS r`,
    args);
  return rows[0].r;
}
async function countAssess(kind) {
  const rows = await q(
    `SELECT count(*)::int AS n FROM public.growth_learning_records
      WHERE family_id=$1 AND record_type=$2 AND record_data->>'source'='r5-assessment-rpc'`,
    [FAMILY, kind === 'monthly' ? 'monthly-exam' : 'makeup-exam']);
  return rows[0].n;
}

try {
  /* ---------------- 建库：仓库副本 schema + 生产形状的答案键桩 + 候选 SQL（真实执行） ---------------- */
  await db.exec(read('db/isolated/schema.sql'));
  await db.exec(`
    -- 生产既有标量工具函数（本轮只读实测原文，逐字复制，保证隔离库与生产同口径）
    CREATE OR REPLACE FUNCTION public.r5_safe_int(p_text text) RETURNS integer
      LANGUAGE plpgsql IMMUTABLE AS $fn$
      BEGIN
        IF p_text IS NULL OR p_text !~ '^-?[0-9]{1,9}$' THEN RETURN NULL; END IF;
        RETURN p_text::integer;
      EXCEPTION WHEN others THEN RETURN NULL; END;
      $fn$;
    CREATE TABLE IF NOT EXISTS public.r5_weekly_answer_key_store (
      paper_week text PRIMARY KEY,
      key        jsonb NOT NULL
    );
    CREATE OR REPLACE FUNCTION public.r5_weekly_answer_key_all() RETURNS jsonb
      LANGUAGE sql STABLE AS $$
        SELECT coalesce(jsonb_object_agg(paper_week, key), '{}'::jsonb)
          FROM public.r5_weekly_answer_key_store $$;
    CREATE OR REPLACE FUNCTION public.r5_weekly_answer_key(paper_week text) RETURNS jsonb
      LANGUAGE sql STABLE AS $$ SELECT public.r5_weekly_answer_key_all() -> paper_week $$;
    -- 生产实测：两支函数 SECURITY INVOKER 且 ACL 只授属主，authenticated/anon 均无 EXECUTE
    REVOKE ALL ON FUNCTION public.r5_weekly_answer_key_all() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.r5_weekly_answer_key_all() FROM anon, authenticated;
    REVOKE ALL ON FUNCTION public.r5_weekly_answer_key(text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.r5_weekly_answer_key(text) FROM anon, authenticated;
  `);
  await db.exec(read('db/candidates/20261211_r5_assessment_rpc.sql'));
  ok('S1', '候选 SQL 在隔离库内成功执行（建表 + 建函数 + 授权）', true);

  /* 题卷与证据：全部由 SQL 直接种入（模拟服务端侧数据，不是客户端可写的东西） */
  await db.query(
    `INSERT INTO public.r5_weekly_answer_key_store (paper_week, key) VALUES ($1,$2::jsonb), ($3,$4::jsonb)`,
    [PAPER_CUR, JSON.stringify(PAPER_KEY('cur')), PAPER_PREV, JSON.stringify(PAPER_KEY('prev'))]);
  await db.query(
    `INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
     VALUES ($1,$2,'course-attempt','ma',NULL,$3::jsonb,$4)`,
    [`v6a-evidence-${MONTH}`, FAMILY, JSON.stringify({ date: `${MONTH}-05`, subject: 'ma' }), MOM]);
  // 补测授权的历史日证据（上个月 25 日）
  await db.query(
    `INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
     VALUES ($1,$2,'course-attempt','ma',NULL,$3::jsonb,$4)`,
    [`v6a-evidence-${prev}-25`, FAMILY, JSON.stringify({ date: `${prev}-25`, subject: 'ma' }), MOM]);

  /* ---------------- 身份 / 权限 ---------------- */
  await role('authenticated');
  await asAnon();
  let r = await callRpc([FAMILY, PAPER_CUR, 'ma', 'monthly', JSON.stringify(ANS_5)]);
  ok('A1', '未登录（无 claims）→ UNAUTHENTICATED 且零写入',
    r.status === 'UNAUTHENTICATED' && r.zero_write === true && await countAssess('monthly') === 0, r);

  await asUser(OUTSIDER);
  r = await callRpc([FAMILY, PAPER_CUR, 'ma', 'monthly', JSON.stringify(ANS_5)]);
  ok('A2', '非本家庭成员 → FORBIDDEN_FAMILY 且零写入（拒绝跨家庭）',
    r.status === 'FORBIDDEN_FAMILY' && await countAssess('monthly') === 0, r);

  await asUser(MOM);
  r = await callRpc([FAMILY, `${MONTH}-29`, 'ma', 'monthly', JSON.stringify(ANS_5)]);
  ok('A3', '未在答案键注册表登记的题卷 → UNKNOWN_PAPER（fail-closed，不按 0 分记）',
    r.status === 'UNKNOWN_PAPER' && r.zero_write === true, r);

  const ans5Minus = { ...ANS_5 }; delete ans5Minus[6];
  r = await callRpc([FAMILY, PAPER_CUR, 'ma', 'monthly', JSON.stringify(ans5Minus)]);
  ok('A4', '少提交一题 → ANSWER_SET_MISMATCH（不能只交会做的）',
    r.status === 'ANSWER_SET_MISMATCH' && r.submitted === 5, r);

  r = await callRpc([FAMILY, PAPER_CUR, 'ma', 'monthly', JSON.stringify({ ...ANS_5, 7: 0 })]);
  ok('A5', '多一个未知题号 → ANSWER_SET_MISMATCH', r.status === 'ANSWER_SET_MISMATCH', r);

  /* ---------------- 服务端算分（本轮核心：不信任客户端） ---------------- */
  r = await callRpc([FAMILY, PAPER_CUR, 'ma', 'monthly', JSON.stringify(ANS_0)]);
  ok('A6', '全错也落库（首次未达标可存），correct=0 / passed=false',
    r.status === 'RECORDED' && r.correct === 0 && r.passed === false && r.score === 0, r);
  ok('A6b', '落库行的 learning_day 为 NULL（月测不是第 N 日）',
    (await q(`SELECT learning_day FROM public.growth_learning_records WHERE record_id=$1`, [r.record_id]))[0].learning_day === null);

  r = await callRpc([FAMILY, PAPER_CUR, 'ma', 'monthly', JSON.stringify(ANS_5)]);
  ok('A7', '5/6 → 服务端算出 83.33 且 passed（不是 80.00）',
    r.status === 'RECORDED' && r.correct === 5 && r.total === 6 && r.score === 83.33 && r.passed === true, r);

  const before = await countAssess('monthly');
  r = await callRpc([FAMILY, PAPER_CUR, 'ma', 'monthly', JSON.stringify(ANS_5)]);
  ok('A8', '同一份卷重放 → ALREADY_RECORDED，行数不增（幂等）',
    r.status === 'ALREADY_RECORDED' && await countAssess('monthly') === before, r);

  r = await callRpc([FAMILY, PAPER_CUR, 'ma', 'monthly', JSON.stringify(ANS_2)]);
  ok('A9', '更低分 2/6 落库但不降级：best_score 仍 83.33',
    r.status === 'RECORDED' && r.score === 33.33 && r.best_score === 83.33, r);

  const best = await q(`SELECT public.r5_child_assessment_best($1,$2,$3,$4) AS r`,
    [FAMILY, MONTH, 'ma', 'monthly']);
  ok('A10', '回读：attempts=3、best=83.33（跨设备明细含未达标）',
    best[0].r.status === 'OK' && best[0].r.attempts === 3 && Number(best[0].r.best.score) === 83.33, best[0].r);

  /* ---------------- 补测：独立授权通道 + 授权月份绑定 ---------------- */
  r = await callRpc([FAMILY, PAPER_PREV, 'ma', 'makeup', JSON.stringify(ANS_5)]);
  ok('A11', '补测无授权行 → MAKEUP_NOT_GRANTED 且零写入',
    r.status === 'MAKEUP_NOT_GRANTED' && await countAssess('makeup') === 0, r);

  // 授权行属于服务端/属主侧数据（候选不提供写入 RPC），因此种数据必须回到属主角色再做
  await role(null);
  await db.query(
    `INSERT INTO public.r5_makeup_grants (grant_id, family_id, subject, source_month, source_day, granted_by, expires_at)
     VALUES ('g-expired',$1,'ma',$2,25,$3, now() - interval '1 day')`, [FAMILY, prev, MOM]);
  await role('authenticated');
  r = await callRpc([FAMILY, PAPER_PREV, 'ma', 'makeup', JSON.stringify(ANS_5)]);
  ok('A12', '授权已过期 → MAKEUP_GRANT_EXPIRED', r.status === 'MAKEUP_GRANT_EXPIRED', r);

  await role(null);
  await db.query(`UPDATE public.r5_makeup_grants SET expires_at = now() + interval '10 days' WHERE grant_id='g-expired'`);
  await db.query(`DELETE FROM public.growth_learning_records WHERE record_id=$1`, [`v6a-evidence-${prev}-25`]);
  await role('authenticated');
  r = await callRpc([FAMILY, PAPER_PREV, 'ma', 'makeup', JSON.stringify(ANS_5)]);
  ok('A13', '授权有效但历史日无作答证据 → EVIDENCE_MISSING 且零写入',
    r.status === 'EVIDENCE_MISSING' && await countAssess('makeup') === 0, r);

  // 授权只覆盖写明的那一个月：拿历史月授权交当月卷一律拒（新增，锁住「授权月份绑定」）
  r = await callRpc([FAMILY, PAPER_CUR, 'ma', 'makeup', JSON.stringify(ANS_5)]);
  ok('A13b', '授权月份 ≠ 题卷月份 → MAKEUP_GRANT_MONTH_MISMATCH 且零写入',
    r.status === 'MAKEUP_GRANT_MONTH_MISMATCH' && await countAssess('makeup') === 0, r);

  await role(null);
  await db.query(
    `INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
     VALUES ($1,$2,'course-attempt','ma',NULL,$3::jsonb,$4)`,
    [`v6a-evidence-${prev}-25`, FAMILY, JSON.stringify({ date: `${prev}-25`, subject: 'ma' }), MOM]);
  await role('authenticated');
  r = await callRpc([FAMILY, PAPER_PREV, 'ma', 'makeup', JSON.stringify(ANS_5)]);
  ok('A14', '授权有效 + 历史证据齐 → RECORDED（record_type=makeup-exam）',
    r.status === 'RECORDED' && r.grant_id === 'g-expired' &&
    (await q(`SELECT record_type FROM public.growth_learning_records WHERE record_id=$1`, [r.record_id]))[0].record_type === 'makeup-exam', r);

  /* ---------------- 月份资格 / 权限边界 ---------------- */
  // SUPERVISOR-2116：跨月月测不得只允许当前自然月 —— 历史月按「已批准历史课程资格」自动判定
  r = await callRpc([FAMILY, PAPER_PREV, 'ma', 'monthly', JSON.stringify(ANS_5)]);
  ok('A15a', '上月题卷 + 该月有真实课程记录 → 自动资格成立，月测放行（RECORDED，record_type=monthly-exam）',
    r.status === 'RECORDED' && r.month === prev &&
    (await q(`SELECT record_type FROM public.growth_learning_records WHERE record_id=$1`, [r.record_id]))[0].record_type === 'monthly-exam',
    r);

  // 更早的月、该家庭一条课程记录都没有 → 不能凭空往前交卷（自动资格不成立，且不需要家长手工审批）
  const far = (() => { const [y, m] = MONTH.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 - 3, 1)); return d.toISOString().slice(0, 7); })();
  await role(null);
  await db.query(`INSERT INTO public.r5_weekly_answer_key_store (paper_week, key) VALUES ($1,$2::jsonb)`,
    [`${far}-28`, JSON.stringify({ ma: keyRows('far') })]);
  await role('authenticated');
  r = await callRpc([FAMILY, `${far}-28`, 'ma', 'monthly', JSON.stringify(ANS_5)]);
  ok('A15b', '无课程历史的历史月 → MONTH_NOT_QUALIFIED + reason=NO_COURSE_HISTORY 且零写入',
    r.status === 'MONTH_NOT_QUALIFIED' && r.reason === 'NO_COURSE_HISTORY' && r.zero_write === true, r);

  // 未来月一律拒（资格函数与 RPC 双层都挡）
  const next = (() => { const [y, m] = MONTH.split('-').map(Number); const d = new Date(Date.UTC(y, m, 1)); return d.toISOString().slice(0, 7); })();
  r = await callRpc([FAMILY, `${next}-25`, 'ma', 'monthly', JSON.stringify(ANS_5)]);
  ok('A15c', '未来月题卷 → MONTH_NOT_CURRENT + reason=FUTURE_MONTH（没有「提前交下月卷」的口子）',
    r.status === 'MONTH_NOT_CURRENT' && r.reason === 'FUTURE_MONTH' && r.zero_write === true, r);

  // 资格函数本身只授内部调用：authenticated 直接查也拒
  let qualDenied = false;
  try { await q(`SELECT public.r5_month_course_qualification($1,$2) AS r`, [FAMILY, prev]); }
  catch (e) { qualDenied = /permission denied/i.test(String(e.message)); }
  ok('A15d', 'authenticated 直接调资格函数被拒（不暴露「某月算不算有资格」的探测口）', qualDenied);


  // 客户端直插：authenticated 只有 SELECT，必须被拒（这是 P1 的原始阻塞）
  let denied = false;
  try {
    await db.query(`INSERT INTO public.growth_learning_records (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
      VALUES ('v6-client-forged',$1,'monthly-exam','ma',NULL,'{"score":100}'::jsonb,$2)`, [FAMILY, MOM]);
  } catch (e) { denied = /permission denied/i.test(String(e.message)); }
  ok('A16', 'authenticated 直插记录表被拒（客户端无法绕过 RPC 伪造满分）', denied);

  // 答案键不外泄：生产实测两支 key 函数对 authenticated/anon 均无 EXECUTE，这里同样断言
  let keyDenied = false;
  try { await q(`SELECT public.r5_weekly_answer_key($1) AS k`, [PAPER_CUR]); }
  catch (e) { keyDenied = /permission denied/i.test(String(e.message)); }
  ok('A17', 'authenticated 调答案键函数被拒（答案键不通过任何路径返回）', keyDenied);

  // 无证据时不落库
  await role(null);
  await db.query(`DELETE FROM public.growth_learning_records WHERE record_id=$1`, [`v6a-evidence-${MONTH}`]);
  await role('authenticated');
  const n0 = await countAssess('monthly');
  r = await callRpc([FAMILY, PAPER_CUR, 'ma', 'monthly', JSON.stringify({ ...ANS_5, 1: 1 })]);
  ok('A18', '无当月作答证据 → EVIDENCE_MISSING 且行数不变',
    r.status === 'EVIDENCE_MISSING' && await countAssess('monthly') === n0, r);

  // anon 不能调 RPC
  await role('anon');
  let anonDenied = false;
  try { await callRpc([FAMILY, PAPER_CUR, 'ma', 'monthly', JSON.stringify(ANS_5)]); }
  catch (e) { anonDenied = /permission denied/i.test(String(e.message)); }
  ok('A19', 'anon 调 RPC 被拒（EXECUTE 只授 authenticated）', anonDenied);

  await role(null);
  /* ---------------- 行数上界 ---------------- */
  const rowsN = await q(`SELECT count(*)::int AS n FROM public.growth_learning_records
     WHERE family_id=$1 AND record_type='monthly-exam'`, [FAMILY]);
  ok('A20', '行数有界：monthly 只落「答对数」不同的行（≤ 总题数+1）', rowsN[0].n <= 7, rowsN[0]);
} catch (e) {
  fail++;
  fails.push('EXCEPTION ' + ((e && e.stack) || e));
  console.log('EXCEPTION: ' + ((e && e.message) || e));
}

console.log('\n=== 汇总：' + pass + ' PASS / ' + fail + ' FAIL ===');
if (fails.length) { for (const f of fails) console.log(' - ' + f); process.exit(1); }
console.log('RPC_DB_ROUNDTRIP_OK');
