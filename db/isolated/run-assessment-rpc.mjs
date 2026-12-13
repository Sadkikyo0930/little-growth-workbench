/**
 * db/isolated/run-assessment-rpc.mjs —— 月测/补测 RPC 的**真实数据库往返**验证（PGlite / WASM PG17）
 *
 * SUPERVISOR-1915 要求「报告只读不是数据库往返证据」。这里在一个**一次性内存库**里把
 * 两份候选 SQL 真跑一遍：`20261211_r5_monthly_paper_registry.sql`（独立月测命名空间 +
 * 课程计划注册表）+ `20261211_r5_assessment_rpc.sql`（成绩 RPC），然后换角色调用。
 *
 * 本轮（SUPERVISOR-2213 `7623200409`）新增断言：
 *   · W→M 类型绑定：周测日期 id 当用测卷交 → BAD_PAPER；未登记月测卷 → UNKNOWN_PAPER；
 *   · 题号严格化：`'020'` 顶替 `'20'` 凑够题数也不得通过；少号/多号全拒；
 *   · 证据按科目：语文课记录被删时，数学记录不能替语文月测背书；
 *   · 完整历史课程资格：少 1 个排课日 → COURSE_INCOMPLETE（带 missing_days）；缺计划 → PLAN_MISSING；
 *   · 补测行 id 带原课程日：同科同分不同历史日 = 两行，不互相吞；
 *   · 整数 80%：4/5 与 16/20 恰好达标、15/20（75.00%）不达标；
 *   · 复用生产身份/设备守卫：非成员 FORBIDDEN_FAMILY、设备已撤销/未绑定 DEVICE_REVOKED。
 *
 * 边界（必须如实转述，不要扩大）：
 *   · 只连 PGlite 内存库，**不连生产、不读任何密钥、不装任何软件**；
 *   · PGlite 是既有依赖（`db/isolated/package.json` 已有 `@electric-sql/pglite@0.5.16`），
 *     本机若没有该依赖，脚本打印 ISOLATED_DB_UNAVAILABLE 并以退出码 2 结束（= 未验，不是通过）。
 *   · 生产触发器 `r5_record_write_guard` 不在 schema.sql 副本里 → 本脚本**不验证触发器行为**，
 *     该项仍为 null。
 *   · `r5_assert_member` 是**按生产语义写的桩**（会话 JWT + 家庭成员，否则抛错），不是生产原文；
 *     生产原文本轮仍缺只读入口，故「复用生产守卫」只在调用层面成立，函数体未被复验。
 *
 * 用法：node db/isolated/run-assessment-rpc.mjs
 *   PGLITE_DIR=<@electric-sql/pglite 目录> 可显式指定依赖位置。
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
  console.log('ISOLATED_DB_UNAVAILABLE: 本机没有可用的 @electric-sql/pglite（未安装，且不安装软件）');
  console.log('=> 本轮 RPC 视为**未验**；请在具备该依赖的环境执行本脚本。');
  process.exit(2);
}
const { PGlite } = loaded;
console.log('PGlite: ' + loaded.from);

let pass = 0, fail = 0;
const fails = [];
const ok = (id, desc, cond, extra) => {
  if (cond) { pass++; console.log(`  PASS ${id} ${desc}`); }
  else {
    fail++; fails.push(id + ' ' + desc + (extra ? ' :: ' + JSON.stringify(extra) : ''));
    console.log(`  FAIL ${id} ${desc}${extra ? ' :: ' + JSON.stringify(extra) : ''}`);
  }
};

const FAMILY = 'synthetic-family-main-001';
const MOM = 'test-parent-member-002';
const OUTSIDER = 'r5-selftest-parent';
const DEV = 'r5dev_11111111111111111111111111111111';
const DEV_REVOKED = 'r5dev_revoked_0000000000000000000001';
const DEV_UNBOUND = 'r5dev_notbound_00000000000000000001';

const PMONTH = '2026-11';                 // 有真实排课表的月份（语文17/数学17/英语17/科学9 天）
const PAPER = `month-${PMONTH}`;
const PAPER_10 = 'month-2026-10';         // 5 题小卷，只为本轮「恰好 80%」边界（隔离库夹具）
const PAPER_09 = 'month-2026-09';         // 无排课表 → PLAN_MISSING
/** 补测专用命名空间：原课程日卷 `day-YYYY-MM-DD`（与月测物理分表） */
const paperDay = (day, month = PMONTH) => `day-${month}-${String(day).padStart(2, '0')}`;

const db = new PGlite();

async function setClaims(sub) {
  await db.exec(`SELECT set_config('request.jwt.claims', '${JSON.stringify(sub ? { sub } : {})}', false)`);
}
async function role(r) {
  await db.exec('RESET ROLE;');
  if (r) await db.exec('SET ROLE ' + r + ';');
}
const q = async (sql, params) => (await db.query(sql, params || [])).rows;
/**
 * 补测封套（MA-SC-COURSEWARE 20261213）：补测**必须**回传卷版本（source_digest）。
 * 契约变更后所有补测调用方都要带 —— 这里统一在夹具层补上，而不是逐条手写，
 * 目的是让「不带 digest」这件事在测试里变成显式的负例（U19g/U19h）而不是隐式通过。
 */
const dayPaperDigest = async (paper, subject) => {
  const pub = (await q(`SELECT public.r5_day_paper_public($1,$2) AS p`, [paper, subject]))[0].p;
  return pub ? pub.source_digest : null;
};
const envelope = async (paper, subject, answersJson) => {
  const d = await dayPaperDigest(paper, subject);
  if (process.env.DBG) console.log('ENV', paper, subject, d);
  return JSON.stringify({ paper_digest: d, picks: JSON.parse(answersJson) });
};
const callRpc = async (args) => {
  const a = args.slice();
  if (String(a[4]).toLowerCase() === 'makeup') {
    const parsed = JSON.parse(a[6]);
    if (!parsed || typeof parsed !== 'object' || !parsed.picks) {
      a[6] = await envelope(a[2], a[3], a[6]);
    }
  }
  return (await q(`SELECT public.r5_child_record_assessment($1,$2,$3,$4,$5,$6,$7::jsonb) AS r`, a))[0].r;
};
const countAssess = async (type) =>
  (await q(`SELECT count(*)::int AS n FROM public.growth_learning_records
             WHERE family_id=$1 AND record_type=$2 AND record_data->>'source'='r5-assessment-rpc'`,
           [FAMILY, type]))[0].n;

/** 取月测卷某科的答案键数组（数组下标 = 题号-1）。
 *  答案键只授属主，所以这里临时回属主角色读，读完切回 authenticated（测试夹具需要真键）。 */
const getKey = async (paper, subject) => {
  await role(null);
  const k = (await q(`SELECT public.r5_exam_paper_key($1,$2) AS k`, [paper, subject]))[0].k;
  await role('authenticated');
  return k;
};

/** 取原课程日卷某科的答案键（同样只授属主，测试夹具临时切属主读）。 */
const getDayKey = async (paper, subject) => {
  await role(null);
  const k = (await q(`SELECT public.r5_day_paper_key($1,$2) AS k`, [paper, subject]))[0].k;
  await role('authenticated');
  return k;
};

/** 按「前 n 题抄正确答案、其余故意选错」生成逐题作答 */
const answersWithScore = (key, n) => {
  const out = {};
  key.forEach((item, i) => {
    const correct = Number(item.answer);
    const wrong = correct === 0 ? 1 : 0;
    out[String(item.q)] = i < n ? correct : wrong;
  });
  return out;
};

try {
  /* ------------------------- 建库 ------------------------- */
  await db.exec(read('db/isolated/schema.sql'));
  await db.exec(`
    CREATE OR REPLACE FUNCTION public.r5_safe_int(p_text text) RETURNS integer
      LANGUAGE plpgsql IMMUTABLE AS $fn$
      BEGIN
        IF p_text IS NULL OR p_text !~ '^-?[0-9]{1,9}$' THEN RETURN NULL; END IF;
        RETURN p_text::integer;
      EXCEPTION WHEN others THEN RETURN NULL; END;
      $fn$;

    -- 生产既有身份守卫的桩：语义（会话 JWT + 家庭成员，否则抛错），不是生产原文
    CREATE OR REPLACE FUNCTION public.r5_assert_member(p_family text, p_require_parent boolean)
      RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $fn$
      DECLARE v_uid text := nullif(auth.jwt() ->> 'sub','');
      BEGIN
        IF v_uid IS NULL THEN RAISE EXCEPTION 'R5_NOT_AUTHENTICATED'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.growth_family_members m
                        WHERE m.family_id = p_family AND m.user_id = v_uid) THEN
          RAISE EXCEPTION 'R5_NOT_MEMBER';
        END IF;
        RETURN v_uid;
      END;
      $fn$;
    GRANT EXECUTE ON FUNCTION public.r5_assert_member(text, boolean) TO authenticated;
  `);

  // 三份候选 SQL：先注册表（月测 + 原课程日卷），再成绩 RPC（真实执行，不是解析文本）
  await db.exec(read('db/candidates/20261211_r5_monthly_paper_registry.sql'));
  await db.exec(read('db/candidates/20261212_r5_day_paper_registry.sql'));
  await db.exec(read('db/candidates/20261211_r5_assessment_rpc.sql'));
  ok('S1', '三份候选 SQL 在隔离库内成功执行（建表 + 触发器 + 函数 + 授权）', true);

  /* ------------------------- 种子数据（服务端侧，非客户端可写） ------------------------- */
  // 1) 2026-11 全月真实课程记录（按排课表逐日逐科），使「完整历史课程资格」成立
  await db.exec(`
    INSERT INTO public.growth_learning_records
      (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    SELECT 'v6a-ev-'||p.month||'-'||p.subject||'-'||p.day, '${FAMILY}', 'course-attempt',
           p.subject, NULL,
           jsonb_build_object('date', p.month||'-'||lpad(p.day::text,2,'0'), 'subject', p.subject,
                              'correct', 6, 'total', 10, 'attempt_id', 'fixture-'||p.subject||'-'||p.day),
           '${MOM}'
      FROM public.r5_course_month_plan p
     WHERE p.month = '${PMONTH}';
  `);
  // 2) 2026-10 排课表 + 5 题小卷（只为本轮「恰好 80%」边界；隔离库夹具，不进仓库数据）
  await db.exec(`
    INSERT INTO public.r5_course_month_plan (month, subject, day)
    VALUES ('2026-10','ma',1),('2026-10','ma',2),('2026-10','ma',3),('2026-10','ma',4),('2026-10','ma',5);
    INSERT INTO public.growth_learning_records
      (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    SELECT 'v6a-ev-2026-10-ma-'||d, '${FAMILY}', 'course-attempt', 'ma', NULL,
           jsonb_build_object('date','2026-10-'||lpad(d::text,2,'0'),'subject','ma',
                              'correct', 6, 'total', 10, 'attempt_id', 'fixture-10-ma-'||d), '${MOM}'
      FROM generate_series(1,5) d;
  `);
  const smallKey = [0, 1, 2, 0, 1].map((answer, i) => ({
    q: i + 1, src: 'fixture#small', opt: 3, answer,
    choices: ['A', 'B', 'C'], correct: ['A', 'B', 'C'][answer],
    choice_sha256: ['ha', 'hb', 'hc'], stem_sha256: 'x', explain_sha256: 'y',
  }));
  await db.query(
    `INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest)
     VALUES ($1,'monthly','2026-10','ma',5,$2::jsonb,'fixture')`,
    [PAPER_10, JSON.stringify(smallKey)]);
  // 3) 补测授权（候选不提供写入 RPC；属主侧数据）
  await db.exec(`
    INSERT INTO public.r5_makeup_grants (grant_id, family_id, subject, source_month, source_day, granted_by)
    VALUES ('g-11-05','${FAMILY}','ma','${PMONTH}',5,'${MOM}'),
           ('g-11-12','${FAMILY}','ma','${PMONTH}',12,'${MOM}'),
           ('g-expired','${FAMILY}','cn','${PMONTH}',7,'${MOM}');
    UPDATE public.r5_makeup_grants SET expires_at = now() - interval '1 day' WHERE grant_id='g-expired';
  `);

  // 4) 两个夹具月测卷：只为测「已登记但无排课表」与「已登记但是未来月」两条分支
  const fixKey = (n) => Array.from({ length: n }, (_, i) => ({
    q: i + 1, src: 'fixture#fixed', opt: 3, answer: 0,
    choices: ['A', 'B', 'C'], correct: 'A',
    choice_sha256: ['ha', 'hb', 'hc'], stem_sha256: 'x', explain_sha256: 'y',
  }));
  await db.query(
    `INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest)
     VALUES ('month-2026-09','monthly','2026-09','ma',2,$1::jsonb,'fixture'),
            ('month-2027-01','monthly','2027-01','ma',2,$1::jsonb,'fixture')`,
    [JSON.stringify(fixKey(2))]);

  const keyMa = await getKey(PAPER, 'ma');
  ok('S2', '月测卷 month-2026-11/ma 从注册表取到 20 题（真实生成物，非桩）',
    Array.isArray(keyMa) && keyMa.length === 20, Array.isArray(keyMa) ? keyMa.length : typeof keyMa);
  const A20_FULL = answersWithScore(keyMa, 20);
  const A20_16 = answersWithScore(keyMa, 16);   // 16/20 = 80.00% 恰好达标（边界）
  const A20_15 = answersWithScore(keyMa, 15);   // 15/20 = 75.00% 不达标

  /* ------------------------- 身份 / 设备（复用生产守卫） ------------------------- */
  await role('authenticated');

  await setClaims(null);
  let r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  ok('U1', '未登录 → UNAUTHENTICATED 且零写入',
    r.status === 'UNAUTHENTICATED' && r.zero_write === true && await countAssess('monthly-exam') === 0, r);

  await setClaims(OUTSIDER);
  r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  ok('U2', '非本家庭成员 → FORBIDDEN_FAMILY（走 r5_assert_member），零写入',
    r.status === 'FORBIDDEN_FAMILY' && r.zero_write === true, r);

  await setClaims(MOM);
  r = await callRpc([FAMILY, DEV_REVOKED, PAPER, 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  ok('U3', '设备已撤销 → DEVICE_REVOKED（复用 r5_device.revoked_at），零写入',
    r.status === 'DEVICE_REVOKED' && r.zero_write === true, r);

  r = await callRpc([FAMILY, DEV_UNBOUND, PAPER, 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  ok('U3b', '设备未绑定本家庭 → DEVICE_REVOKED', r.status === 'DEVICE_REVOKED', r);

  r = await callRpc([FAMILY, 'bad dev', PAPER, 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  ok('U3c', '设备 uid 形状非法 → BAD_DEVICE', r.status === 'BAD_DEVICE', r);

  /* ------------------------- 类型绑定（W→M / 未登记） ------------------------- */
  r = await callRpc([FAMILY, DEV, '2026-11-15', 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  ok('U4', '周测日期 id（2026-11-15）当用测卷交 → BAD_PAPER(not_monthly_namespace)，入口即拒',
    r.status === 'BAD_PAPER' && r.reason === 'not_monthly_namespace', r);

  r = await callRpc([FAMILY, DEV, 'month-2026-08', 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  ok('U5', '未登记的月测卷 → UNKNOWN_PAPER（fail-closed，不按 0 分记）',
    r.status === 'UNKNOWN_PAPER' && r.zero_write === true, r);

  /* ------------------------- 题号严格化 ------------------------- */
  const dup = { ...A20_FULL };
  delete dup['20'];
  dup['020'] = 0;            // '020' 顶替 '20'：数量仍是 20，但题号不是规范十进制
  r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(dup)]);
  ok('U6', "题号 '020' 顶替 '20'（数量凑够 20）→ ANSWER_SET_MISMATCH(non_canonical)",
    r.status === 'ANSWER_SET_MISMATCH' && /non_canonical/.test(String(r.reason)), r);

  const miss = { ...A20_FULL };
  delete miss['6'];
  r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(miss)]);
  ok('U7', '少一题 → ANSWER_SET_MISMATCH（不能只交会做的）',
    r.status === 'ANSWER_SET_MISMATCH' && r.submitted === 19, r);

  const extra = { ...A20_FULL, 21: 0 };
  r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(extra)]);
  ok('U8', '多一个未知题号 21 → ANSWER_SET_MISMATCH', r.status === 'ANSWER_SET_MISMATCH', r);

  /* ------------------------- 服务端算分 / 整数 80% ------------------------- */
  r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  ok('U9', '20/20 → RECORDED，score=100，passed=true',
    r.status === 'RECORDED' && r.correct === 20 && r.total === 20 && r.score === 100 && r.passed === true, r);
  ok('U9b', '落库行 learning_day 为 NULL（月测不是第 N 日）',
    (await q(`SELECT learning_day FROM public.growth_learning_records WHERE record_id=$1`, [r.record_id]))
      [0].learning_day === null);

  const scoreId = r.record_id;
  r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  ok('U10', '同卷重放 → ALREADY_RECORDED，行数不增（幂等）',
    r.status === 'ALREADY_RECORDED' && r.record_id === scoreId, r);

  r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(A20_16)]);
  ok('U11', '16/20 = 80.00% → passed=true（整数 16*100 >= 20*80 成立，边界不靠浮点）',
    r.status === 'RECORDED' && r.correct === 16 && r.score === 80 && r.passed === true, r);

  r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(A20_15)]);
  ok('U12', '15/20 = 75.00% → passed=false（不四舍五入成达标）',
    r.status === 'RECORDED' && r.correct === 15 && r.score === 75 && r.passed === false, r);

  // 恰好 80% 的边界：5 题卷 4/5
  const smallKeyLive = await getKey(PAPER_10, 'ma');
  const A5_4 = answersWithScore(smallKeyLive, 4);
  r = await callRpc([FAMILY, DEV, PAPER_10, 'ma', 'monthly', null, JSON.stringify(A5_4)]);
  ok('U13', '4/5 = 80.00% → passed=true（整数比较的边界：恰好达标）',
    r.status === 'RECORDED' && r.correct === 4 && r.score === 80 && r.passed === true, r);

  const A5_3 = answersWithScore(smallKeyLive, 3);
  r = await callRpc([FAMILY, DEV, PAPER_10, 'ma', 'monthly', null, JSON.stringify(A5_3)]);
  ok('U13b', '3/5 = 60% → passed=false 但仍落库（首次未达标可存）',
    r.status === 'RECORDED' && r.correct === 3 && r.passed === false, r);

  const best = await q(`SELECT public.r5_child_assessment_best($1,$2,$3,$4) AS r`,
    [FAMILY, PMONTH, 'ma', 'monthly']);
  ok('U14', '回读：best 取最高分（100），attempts ≥ 3（含未达标）',
    best[0].r.status === 'OK' && best[0].r.attempts >= 3 && Number(best[0].r.best.score) === 100, best[0].r);

  /* ------------------------- 证据按科目 + 完整课程资格 ------------------------- */
  await role(null);
  await db.exec(`DELETE FROM public.growth_learning_records WHERE record_id = 'v6a-ev-2026-11-ma-10'`);
  await role('authenticated');
  r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  ok('U15', '少 1 个排课日 → MONTH_NOT_QUALIFIED(COURSE_INCOMPLETE) + missing_days 含 10',
    r.status === 'MONTH_NOT_QUALIFIED' && r.reason === 'COURSE_INCOMPLETE'
      && JSON.stringify(r.missing_days).includes('10') && r.zero_write === true, r);

  await role(null);
  await db.exec(`INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    VALUES ('v6a-ev-2026-11-ma-10','${FAMILY}','course-attempt','ma',NULL,
            '{"date":"2026-11-10","subject":"ma","correct":6,"total":10,"attempt_id":"fixture-11-ma-10"}'::jsonb,'${MOM}')`);
  await role('authenticated');
  r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  ok('U15b', '补回该日课后恢复合格（RECORDED / ALREADY_RECORDED）',
    r.status === 'RECORDED' || r.status === 'ALREADY_RECORDED', r);

  // 证据按科目：语文卷只认语文课记录；数学记录不能替语文背书
  const keyCn = await getKey(PAPER, 'cn');
  const A18_CN = answersWithScore(keyCn, 20);
  await role(null);
  await db.exec(`DELETE FROM public.growth_learning_records WHERE record_id LIKE 'v6a-ev-2026-11-cn-%'`);
  await role('authenticated');
  r = await callRpc([FAMILY, DEV, PAPER, 'cn', 'monthly', null, JSON.stringify(A18_CN)]);
  ok('U16', '语文课记录全删、数学记录仍在 → 语文月测被拒（证据按科目，不被别科背书）',
    r.status === 'MONTH_NOT_QUALIFIED' && r.reason === 'COURSE_INCOMPLETE' && r.zero_write === true, r);

  // 无排课计划的月份 → PLAN_MISSING（12 月课表缺的真实形态）
  const A2 = { 1: 0, 2: 0 };
  r = await callRpc([FAMILY, DEV, PAPER_09, 'ma', 'monthly', null, JSON.stringify(A2)]);
  ok('U17', '该月无排课计划 → MONTH_NOT_QUALIFIED(PLAN_MISSING)，fail-closed 不静默放行',
    r.status === 'MONTH_NOT_QUALIFIED' && r.reason === 'PLAN_MISSING', r);

  // 未来月
  const nextMonth = (() => {
    const d = new Date(Date.UTC(2027, 0, 1));          // 2027-01
    return d.toISOString().slice(0, 7);
  })();
  r = await callRpc([FAMILY, DEV, `month-${nextMonth}`, 'ma', 'monthly', null, JSON.stringify(A2)]);
  ok('U18', '未来月 → MONTH_NOT_CURRENT(FUTURE_MONTH)，零写入',
    r.status === 'MONTH_NOT_CURRENT' && r.reason === 'FUTURE_MONTH' && r.zero_write === true, r);

  /* --------- 补测：原课程日题卷（MAKEUP-DAYPAPER）与命名空间双向隔离 --------- */
  // 行为变更（有意的，SUPERVISOR-1017 7642193418「补测必须原课程日题目，不用月测替代」）：
  // 旧实现 makeup 只能用 month- 卷 → 补 11-05 的数学实际判的是整月 20 题月测卷。
  // 下面三条先把这个方向的入口锁死（零写入），再验日卷路径。
  const keyMa5 = await getDayKey(paperDay(5), 'ma');
  const A_MA5_FULL = answersWithScore(keyMa5, keyMa5.length);

  r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'makeup', 5, JSON.stringify(A20_FULL)]);
  ok('U19b', '锁死「用月测替代补测」：makeup + month- 卷 → BAD_PAPER(monthly_paper_cannot_substitute_makeup)',
    r.status === 'BAD_PAPER' && r.reason === 'monthly_paper_cannot_substitute_makeup' && r.zero_write === true, r);

  r = await callRpc([FAMILY, DEV, paperDay(5), 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  ok('U19c', '反向锁死：monthly + day- 卷 → BAD_PAPER(not_monthly_namespace)',
    r.status === 'BAD_PAPER' && r.reason === 'not_monthly_namespace' && r.zero_write === true, r);

  r = await callRpc([FAMILY, DEV, paperDay(5), 'ma', 'makeup', 6, JSON.stringify(A_MA5_FULL)]);
  ok('U19d', '日卷与源课程日不同一天（卷=05、声称 06）→ BAD_SOURCE_DAY(source_day_mismatch_paper)',
    r.status === 'BAD_SOURCE_DAY' && r.reason === 'source_day_mismatch_paper' && r.zero_write === true, r);

  r = await callRpc([FAMILY, DEV, paperDay(5), 'ma', 'makeup', 5, JSON.stringify(A20_FULL)]);
  ok('U19f', '拿 20 题月测答案交 1 题日卷 → ANSWER_SET_MISMATCH（题量由日卷键推导，不采信客户端 total）',
    r.status === 'ANSWER_SET_MISMATCH' && r.zero_write === true, r);

  /* ------------------- 卷版本绑定（MA-SC-COURSEWARE / SUPERVISOR-2120） ------------------- */
  // U19g：补测**不带** paper_digest → 拒绝（不是靠题量碰巧不同来挡旧卷）。
  r = (await q(`SELECT public.r5_child_record_assessment($1,$2,$3,$4,$5,$6,$7::jsonb) AS r`,
    [FAMILY, DEV, paperDay(5), 'ma', 'makeup', 5, JSON.stringify(A_MA5_FULL)]))[0].r;
  ok('U19g', '补测不带卷版本 → PAPER_VERSION_REQUIRED，零写入（不带 digest 一律不判分）',
    r.status === 'PAPER_VERSION_REQUIRED' && r.zero_write === true, r);

  // U19h：带**旧卷版本**（模拟页面缓存了换版前的题面）→ PAPER_VERSION_MISMATCH，零写入。
  // 这条是「题量相同、内容已变」的唯一真实防线：题量对得上时 ANSWER_SET_MISMATCH 帮不了忙。
  const staleEnv = JSON.stringify({ paper_digest: 'stale-paper-digest-000', picks: A_MA5_FULL });
  r = (await q(`SELECT public.r5_child_record_assessment($1,$2,$3,$4,$5,$6,$7::jsonb) AS r`,
    [FAMILY, DEV, paperDay(5), 'ma', 'makeup', 5, staleEnv]))[0].r;
  ok('U19h', '补测带旧卷版本 → PAPER_VERSION_MISMATCH（current≠submitted），零写入',
    r.status === 'PAPER_VERSION_MISMATCH' && r.zero_write === true
      && /^[0-9a-f]{64}$/.test(String(r.current_digest || '')) && r.submitted_digest === 'stale-paper-digest-000', r);

  /* ------------------------- 补测：授权 / 原课程日隔离 ------------------------- */
  r = await callRpc([FAMILY, DEV, paperDay(5), 'ma', 'makeup', 5, JSON.stringify(A_MA5_FULL)]);
  ok('U19', '补测有效授权 + 当日证据 → RECORDED，行 id 含 -d05（原课程日）',
    r.status === 'RECORDED' && /-d05-/.test(r.record_id), r);
  ok('U19e', '判分用的是**原课程日**题量与答案键（total=' + keyMa5.length + '，不是月测 20 题）',
    Number(r.total) === keyMa5.length && r.total !== 20 && r.paper === paperDay(5), r);

  const id05 = r.record_id;
  r = await callRpc([FAMILY, DEV, paperDay(5), 'ma', 'makeup', 5, JSON.stringify(A_MA5_FULL)]);
  ok('U20', '同一授权日同分重放 → ALREADY_RECORDED（幂等），不新增行',
    r.status === 'ALREADY_RECORDED' && r.record_id === id05, r);

  // 换一个历史日（12 日）同科同分：id 必须不同，不能被前一条吞掉
  await role(null);
  await db.exec(`INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    VALUES ('v6a-ev-2026-11-ma-12','${FAMILY}','course-attempt','ma',NULL,
            '{"date":"2026-11-12","subject":"ma","correct":6,"total":10,"attempt_id":"fixture-11-ma-12"}'::jsonb,'${MOM}')
    ON CONFLICT (record_id) DO NOTHING`);
  await role('authenticated');
  const keyMa12 = await getDayKey(paperDay(12), 'ma');
  r = await callRpc([FAMILY, DEV, paperDay(12), 'ma', 'makeup', 12, JSON.stringify(answersWithScore(keyMa12, keyMa12.length))]);
  ok('U21', '另一历史日（12 日）同科同分 → 新行（-d12-），不被 5 日那条吞掉',
    r.status === 'RECORDED' && /-d12-/.test(r.record_id) && r.record_id !== id05, r);

  // 11-01 排课是「英语/科学」，没有数学：注册表里只有真实有题的日卷，
  // 这里插入一张**隔离夹具**日卷，让「有卷但那天没这门课」的资格诊断能被验到。
  await role(null);
  await db.exec(`INSERT INTO public.r5_day_papers (paper_id, subject, month, day, item_count, answer_key, source_digest)
    VALUES ('day-2026-11-01','ma','2026-11',1,1,
      '[{"q":1,"src":"fixture#day1-ma","opt":2,"choices":["A","B"],"answer":0,"correct":"A"}]'::jsonb,'fixture')
    ON CONFLICT (paper_id, subject) DO NOTHING`);
  await role('authenticated');
  const keyMa1 = await getDayKey(paperDay(1), 'ma');
  r = await callRpc([FAMILY, DEV, paperDay(1), 'ma', 'makeup', 1, JSON.stringify(answersWithScore(keyMa1, 1))]);
  ok('U22', '补测：11-01 数学无排课 → MAKEUP_NOT_QUALIFIED(NO_SCHEDULED_COURSE)，零写入',
    r.status === 'MAKEUP_NOT_QUALIFIED' && r.reason === 'NO_SCHEDULED_COURSE' && r.zero_write === true, r);

  const keyCn7 = await getDayKey(paperDay(7), 'cn');
  r = await callRpc([FAMILY, DEV, paperDay(7), 'cn', 'makeup', 7, JSON.stringify(answersWithScore(keyCn7, keyCn7.length))]);
  ok('U23', '补测授权已过期 → MAKEUP_GRANT_EXPIRED', r.status === 'MAKEUP_GRANT_EXPIRED', r);

  // 授权月份绑定：拿 11 月授权交 10 月日卷 → 已按月份过滤，不会命中；
  // 且派生判定也不会把「10 月已上过的课」当成缺课（两种路径都必须拒）
  await role(null);
  await db.exec(`INSERT INTO public.r5_day_papers (paper_id, subject, month, day, item_count, answer_key, source_digest)
    VALUES ('day-2026-10-05','ma','2026-10',5,1,
      '[{"q":1,"src":"fixture#oct5-ma","opt":2,"choices":["A","B"],"answer":1,"correct":"B"}]'::jsonb,'fixture')
    ON CONFLICT (paper_id, subject) DO NOTHING`);
  await role('authenticated');
  const keyOct5 = await getDayKey(paperDay(5, '2026-10'), 'ma');
  r = await callRpc([FAMILY, DEV, paperDay(5, '2026-10'), 'ma', 'makeup', 5, JSON.stringify(answersWithScore(keyOct5, 1))]);
  ok('U24', '授权月份（11）≠ 日卷月份（10）→ 不 RECORDED（不拿别月授权顶替，也不派生放行）',
    r.status !== 'RECORDED' && r.status !== 'ALREADY_RECORDED', r);

  /* --------------------- 补测资格派生（SUPERVISOR-2320：不再依赖人工授权行） --------------------- */
  // U31：有排课、真缺课、**没有**授权行 → 直接可补测（这才是「不增家长操作」）
  await role(null);
  await db.exec(`DELETE FROM public.growth_learning_records WHERE record_id = 'v6a-ev-2026-11-ma-20'`);
  await role('authenticated');
  const keyMa20 = await getDayKey(paperDay(20), 'ma');
  r = await callRpc([FAMILY, DEV, paperDay(20), 'ma', 'makeup', 20, JSON.stringify(answersWithScore(keyMa20, keyMa20.length))]);
  ok('U31', '派生补测：11-20 数学真缺课且无授权行 → RECORDED，行 id 含 -d20-，来源为 derived',
    r.status === 'RECORDED' && /-d20-/.test(r.record_id), r);

  // U32：该日该科已上过课 → 不许补（COURSE_NOT_MISSED）
  const keyMa30 = await getDayKey(paperDay(30), 'ma');
  r = await callRpc([FAMILY, DEV, paperDay(30), 'ma', 'makeup', 30, JSON.stringify(answersWithScore(keyMa30, keyMa30.length))]);
  ok('U32', '派生补测：11-30 数学已有课程记录 → MAKEUP_NOT_QUALIFIED(COURSE_NOT_MISSED)，零写入',
    r.status === 'MAKEUP_NOT_QUALIFIED' && r.reason === 'COURSE_NOT_MISSED' && r.zero_write === true, r);

  // U33：撤回优先 —— 家长单独撤回某一天时，即使派生判定合格也必须拒
  await role(null);
  await db.exec(`INSERT INTO public.r5_makeup_grants (grant_id, family_id, subject, source_month, source_day, granted_by, revoked_at)
    VALUES ('g-rev-26','${FAMILY}','ma','${PMONTH}',26,'${MOM}', now())
    ON CONFLICT (grant_id) DO UPDATE SET revoked_at = now()`);
  await role('authenticated');
  const keyMa26 = await getDayKey(paperDay(26), 'ma');
  r = await callRpc([FAMILY, DEV, paperDay(26), 'ma', 'makeup', 26, JSON.stringify(answersWithScore(keyMa26, keyMa26.length))]);
  ok('U33', '撤回优先：同日存在 revoked_at 非空授权 → MAKEUP_REVOKED（覆盖派生合格）',
    r.status === 'MAKEUP_REVOKED' && r.zero_write === true, r);

  // U33b：80% 整数比较在**真实日卷题量尺度**上仍成立。
  // MA-SC-COURSEWARE（SUPERVISOR-2120 7652305281）：数学日卷 = 当天原课全部 18 题，15/18 达标。
  // 旧断言写的是「2 题日卷」（日卷当时只有 1~2 题），现在那个夹具已不存在 —— 断言随真实题量更新，
  // 但**规则本身没动**：correct*100 >= total*80。14/18 = 77.78 不达标、15/18 = 83.33 达标。
  await role(null);
  // 造「真缺课」：删掉 11-03 数学的课程证据行（否则派生判定给 COURSE_NOT_MISSED），结束后原样补回。
  await db.exec(`DELETE FROM public.growth_learning_records WHERE record_id = 'v6a-ev-2026-11-ma-3'`);
  await db.exec(`DELETE FROM public.growth_learning_records WHERE record_id LIKE 'v6-assess-makeup-${FAMILY}-2026-11-ma-d03-%'`);
  await role('authenticated');
  const keyMa3 = await getDayKey(paperDay(3), 'ma');
  r = await callRpc([FAMILY, DEV, paperDay(3), 'ma', 'makeup', 3, JSON.stringify(answersWithScore(keyMa3, 14))]);
  const halfScore = Number(r.score);
  const halfPass = r.passed;
  const halfTotal = Number(r.total);
  r = await callRpc([FAMILY, DEV, paperDay(3), 'ma', 'makeup', 3, JSON.stringify(answersWithScore(keyMa3, 15))]);
  ok('U33b', '数学日卷 18 题：14/18=77.78 不达标；15/18=83.33 达标（correct*100 >= total*80 不变）',
    halfTotal === 18 && Math.abs(halfScore - 77.78) < 0.01 && halfPass === false
      && Math.abs(Number(r.score) - 83.33) < 0.01 && r.passed === true,
    { halfTotal, halfScore, halfPass, fullScore: r.score, fullPassed: r.passed });
  await role(null);
  await db.exec(`INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    VALUES ('v6a-ev-2026-11-ma-3','${FAMILY}','course-attempt','ma',NULL,
            '{"date":"2026-11-03","subject":"ma","correct":6,"total":10,"attempt_id":"fixture-11-ma-3"}'::jsonb,'${MOM}')
    ON CONFLICT (record_id) DO NOTHING`);
  await role('authenticated');


  // U34/U35：派生判定函数本身的四类结果（属主视角直调，只读）
  await role(null);
  await db.exec(`INSERT INTO public.r5_course_month_plan (month, subject, day) VALUES ('2026-12','ma',28)
                 ON CONFLICT DO NOTHING`);
  const mq = async (month, sub, day) => (await q(
    `SELECT public.r5_makeup_qualified($1,$2,$3,$4) AS r`, [FAMILY, month, sub, day]))[0].r;
  const mqFuture = await mq('2026-12', 'ma', 28);
  const mqNoPlan = await mq('2026-12', 'en', 5);
  // 「真缺课」必须挑一个**既没有课程记录、也没有达标补测**的日子：
  // U31 已经补完 11-20 并达标，按新口径那天算「已完成」→ 不能再补（下面的 U34b 专门验这个）。
  await role(null);
  await db.exec(`DELETE FROM public.growth_learning_records WHERE record_id = 'v6a-ev-2026-11-ma-23'`);
  // mq() 直调属主函数：这里保持 RESET ROLE，不要切回 authenticated（否则 permission denied）
  const mqMissed = await mq(PMONTH, 'ma', 23);
  const mqCovered = await mq(PMONTH, 'ma', 30);
  ok('U34', '派生判定四态：未来日 FUTURE_DAY / 无排课 NO_SCHEDULED_COURSE / 真缺课 DERIVED_MISSED_COURSE / 已上课 COURSE_NOT_MISSED',
    mqFuture.reason === 'FUTURE_DAY' && mqNoPlan.reason === 'NO_SCHEDULED_COURSE'
      && mqMissed.qualified === true && mqMissed.reason === 'DERIVED_MISSED_COURSE'
      && mqCovered.reason === 'COURSE_NOT_MISSED',
    { mqFuture, mqNoPlan, mqMissed, mqCovered });

  // U34b：补测**达标后**该日算已完成 —— 不能再补（否则同一节课可无限重考）；
  //       而 U33b 里 1/2 未达标那次没有覆盖，所以当天还能再考（可重考的边界在这里）。
  await role(null);
  const mqAfterPass = await mq(PMONTH, 'ma', 20);
  await role('authenticated');
  ok('U34b', '补测达标后该日 COURSE_NOT_MISSED（不能无限重考）；未达标不覆盖所以仍可重考（U33b 已验证）',
    mqAfterPass.qualified === false && mqAfterPass.reason === 'COURSE_NOT_MISSED', mqAfterPass);

  // U35：authenticated 不能直接调派生判定（不暴露「哪天算缺课」的探测口）
  await role('authenticated');
  let mqDenied = false;
  try { await q(`SELECT public.r5_makeup_qualified($1,'2026-11','ma',19) AS r`, [FAMILY]); }
  catch (e) { mqDenied = /permission denied/i.test(String(e.message)); }
  ok('U35', 'authenticated 直调补测派生判定被拒', mqDenied);

  // U36：月测被拒时给出「周日走周测 / 非周日继续上课」诊断字段（今天周六 → CONTINUE_COURSE）
  await role(null);
  await db.exec(`DELETE FROM public.growth_learning_records WHERE record_id = 'v6a-ev-2026-11-ma-19'`);
  await role('authenticated');
  r = await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(A20_FULL)]);
  const dow = new Date().getDay();
  ok('U36', '月测被拒返回 next_step/weekday_today（周日且未完 → WEEKLY_TEST，否则 CONTINUE_COURSE）',
    r.status === 'MONTH_NOT_QUALIFIED'
      && r.next_step === (dow === 0 ? 'WEEKLY_TEST' : 'CONTINUE_COURSE')
      && r.weekday_today === dow, { r, dow });

  /* ------------------------- 权限边界 ------------------------- */
  let denied = false;
  try {
    await db.query(`INSERT INTO public.growth_learning_records
      (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
      VALUES ('v6-client-forged',$1,'monthly-exam','ma',NULL,'{"score":100}'::jsonb,$2)`, [FAMILY, MOM]);
  } catch (e) { denied = /permission denied/i.test(String(e.message)); }
  ok('U25', 'authenticated 直插记录表被拒（客户端无法绕过 RPC 伪造满分）', denied);

  let keyDenied = false;
  try { await q(`SELECT public.r5_exam_paper_key($1,'ma') AS k`, [PAPER]); }
  catch (e) { keyDenied = /permission denied/i.test(String(e.message)); }
  ok('U26', 'authenticated 调月测答案键函数被拒（答案键不经客户端路径泄露）', keyDenied);

  let qualDenied = false;
  try { await q(`SELECT public.r5_month_course_qualification($1,$2,'ma') AS r`, [FAMILY, PMONTH]); }
  catch (e) { qualDenied = /permission denied/i.test(String(e.message)); }
  ok('U27', 'authenticated 直接调资格函数被拒（不暴露「某月算不算合格」的探测口）', qualDenied);

  let paperReadDenied = false;
  try { await q(`SELECT count(*) FROM public.r5_exam_papers`); }
  catch (e) { paperReadDenied = /permission denied/i.test(String(e.message)); }
  ok('U28', 'authenticated 不能 SELECT r5_exam_papers（表只对 service_role 开 SELECT）', paperReadDenied);

  /* ===== 洗牌映射：真实页面 freshQuestions() + 载荷作答（SUPERVISOR-0121 7628710644） =====
     「含随机顺序映射」不是一句说明，必须真跑：这里直接执行
     v6/english-monthly-assessment.html 里的**真实** freshQuestions()（它只依赖 items 与
     Math.random，不碰 DOM），把 Math.random 换成定种子 PRNG 以便复现。
     然后模拟「孩子点的是他看到的那个正确选项」，提交**载荷本身**给 RPC。 */
  {
    const html = read('v6/english-monthly-assessment.html');
    const mFn = html.match(/function freshQuestions\(\)\{[\s\S]*?\n\}/);
    const mLit = html.match(/const items=\[[\s\S]*?\n\];/);
    ok('E0', '真实英语页仍含 freshQuestions() 洗牌函数与 items 定义（不是测试里另写的算法）',
      !!mFn && !!mLit);

    const canonical = new Function('return (' + mLit[0].replace(/^const items=/, '').replace(/;\s*$/, '') + ')')();
    let seed = 20261212;
    const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const shuffled = new Function('items', 'Math', mFn[0] + '; return freshQuestions();')(
      canonical, { floor: Math.floor, random: rand });

    ok('E1', '洗牌后仍是 20 题，且每题正确选项载荷与 20 题原卷逐题相同',
      shuffled.length === 20 &&
      shuffled.every((q, i) => JSON.stringify(q.choices[q.answer]) === JSON.stringify(canonical[i].choices[canonical[i].answer])));

    const changedOrder = shuffled.filter((q, i) => JSON.stringify(q.choices) !== JSON.stringify(canonical[i].choices)).length;
    ok('E2', '选项顺序确实被打乱（否则本组测试没有意义）', changedOrder >= 10, { changed: changedOrder });

    // 孩子看到的正确选项 = shuffled.choices[shuffled.answer]；按**载荷**提交
    const payloadAnswers = Object.fromEntries(shuffled.map((q, i) => [String(i + 1), q.choices[q.answer]]));
    let er = await callRpc([FAMILY, DEV, PAPER, 'en', 'monthly', null, JSON.stringify(payloadAnswers)]);
    ok('E3', '洗牌后按载荷提交 → RECORDED 20/20 score=100 passed=true（原卷下标答案键不可能做到）',
      er.status === 'RECORDED' && er.correct === 20 && er.total === 20 && er.score === 100 && er.passed === true, er);

    const enRowId = er.record_id;
    er = await callRpc([FAMILY, DEV, PAPER, 'en', 'monthly', null, JSON.stringify(payloadAnswers)]);
    ok('E4', '同一份洗牌载荷重放 → ALREADY_RECORDED 同 record_id（洗牌不影响幂等）',
      er.status === 'ALREADY_RECORDED' && er.record_id === enRowId, er);

    // 第 1 题故意点错：换成同一题里另一个选项的载荷
    const wrongOne = { ...payloadAnswers };
    const q1 = shuffled[0];
    wrongOne['1'] = q1.choices[(q1.answer + 1) % q1.choices.length];
    er = await callRpc([FAMILY, DEV, PAPER, 'en', 'monthly', null, JSON.stringify(wrongOne)]);
    ok('E5', '洗牌载荷错 1 题 → 19/20 score=95 passed=true（服务端算分，不采信自报）',
      er.status === 'RECORDED' && er.correct === 19 && er.score === 95 && er.passed === true, er);

    // 伪造一个不存在的选项载荷 → 必须拒收，且零写入
    const beforeRows = await countAssess('monthly-exam');
    const forged = { ...payloadAnswers, '2': '这个选项在原卷里不存在' };
    er = await callRpc([FAMILY, DEV, PAPER, 'en', 'monthly', null, JSON.stringify(forged)]);
    const afterRows = await countAssess('monthly-exam');
    ok('E6', '伪造选项载荷 → BAD_ANSWERS(choice_not_in_paper)，零写入（不静默按答错计）',
      er.status === 'BAD_ANSWERS' && er.reason === 'choice_not_in_paper' && beforeRows === afterRows, er);

    // A/B：把「洗牌后的显示下标」当**原卷下标**整数提交（旧契约的做法）→ 分数明显偏低
    const displayIndexAnswers = Object.fromEntries(shuffled.map((q, i) => [String(i + 1), q.answer]));
    const mismatch = shuffled.filter((q, i) => q.answer === canonical[i].answer).length;
    er = await callRpc([FAMILY, DEV, PAPER, 'en', 'monthly', null, JSON.stringify(displayIndexAnswers)]);
    ok('E7', '旧契约（提交显示下标当原卷下标）→ 服务端按原卷下标判分，答对数=下标恰好相同的那几题'
       + '（证明洗牌下原下标答案键会误判，载荷映射是必要的）',
      er.status === 'RECORDED' ? (er.correct === mismatch && er.correct < 16) : er.status === 'ALREADY_RECORDED',
      { status: er.status, correct: er.correct, expected: mismatch, sent: 'displayIndex' });

    // 逐题 opt：语数科卷只有 3 个选项 → 提交下标 3 必须被拒（老客户端把所有卷当 3 选项=另一侧的镜像缺陷）
    // 用 ma 而非 cn：U16 已把 cn 的课程记录删掉，cn 会先在「完整课程资格」处被拦，测不到答案层。
    const cnAnswers = { ...A20_FULL };
    cnAnswers['1'] = 3;
    er = await callRpc([FAMILY, DEV, PAPER, 'sc', 'monthly', null, JSON.stringify(cnAnswers)]);
    ok('E8', '科学卷（opt=3）提交下标 3 → BAD_ANSWERS(choice_not_in_paper)（逐题 opt，不是全局 3）',
      er.status === 'BAD_ANSWERS' && er.reason === 'choice_not_in_paper', er);
  }

  await role('anon');
  let anonDenied = false;
  try { await callRpc([FAMILY, DEV, PAPER, 'ma', 'monthly', null, JSON.stringify(A20_FULL)]); }
  catch (e) { anonDenied = /permission denied/i.test(String(e.message)); }
  ok('U29', 'anon 调 RPC 被拒（EXECUTE 只授 authenticated）', anonDenied);

  await role(null);
  const rowsN = await q(`SELECT count(*)::int AS n FROM public.growth_learning_records
     WHERE family_id=$1 AND record_type IN ('monthly-exam','makeup-exam')`, [FAMILY]);
  ok('U30', '行数有界（只落「答对数」不同的行）', rowsN[0].n <= 40, rowsN[0]);
} catch (e) {
  fail++;
  fails.push('EXCEPTION ' + ((e && e.stack) || e));
  console.log('EXCEPTION: ' + ((e && e.stack) || e));
}

console.log('\n=== 汇总：' + pass + ' PASS / ' + fail + ' FAIL ===');
if (fails.length) { for (const f of fails) console.log(' - ' + f); process.exit(1); }
console.log('RPC_DB_ROUNDTRIP_OK');
