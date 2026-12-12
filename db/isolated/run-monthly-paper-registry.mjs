/**
 * db/isolated/run-monthly-paper-registry.mjs —— 月测题库注册表的**真实数据库往返**验证（PGlite）
 *
 * 依据 SUPERVISOR-2213 `7623200409`：「仅隔离验证，正式 DDL 另批」。
 * 本脚本在**一次性内存库**里把 `db/candidates/20261211_r5_monthly_paper_registry.sql` 真跑一遍：
 *   · DDL 能否建起来（CHECK / 触发器 / 权限一句不落）；
 *   · 生成物里 4 行（month-2026-11 × 四科）能否插进去，题号是否严格 1..18 连续；
 *   · 非法行是否真被拒：`01` 题号、重复题号、answer 越界、item_count 与键长不一致、
 *     周测日期 id 当 paper_id、kind 写 'weekly'；
 *   · 权限：authenticated / anon 调 `r5_exam_paper_key()` 必须被拒（答案键不经客户端泄露）。
 *
 * 不连生产、不读密钥、不装软件。PGlite 不在本机时打印 UNAVAILABLE 并 exit 2（=未验，不是通过）。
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
  console.log('=> 注册表 DDL 本轮视为**未验**；请在具备该依赖的环境重跑。');
  process.exit(2);
}
const { PGlite } = loaded;
const db = new PGlite();
console.log('PGlite: ' + loaded.from);

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name}${extra ? ' :: ' + extra : ''}`); }
};

// ---- 前置最小桩：auth schema（注册表 DDL 本身不依赖它，但保持与本目录其它脚本同环境）----
await db.exec(`CREATE SCHEMA IF NOT EXISTS auth;`);
await db.exec(`CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"sub":"u-owner"}'::jsonb $$;`);
await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;`);

// ---- R1: DDL ----
const SQL = read('db/candidates/20261211_r5_monthly_paper_registry.sql');
try {
  await db.exec(SQL);
  ok('R1 注册表 DDL 可执行（表+触发器+函数+权限）', true);
} catch (e) {
  ok('R1 注册表 DDL 可执行（表+触发器+函数+权限）', false, String(e).slice(0, 400));
}

// ---- R2: 生成物 4 行 ----
const rowsRes = await db.query(
  `SELECT paper_id, subject, item_count, jsonb_array_length(answer_key) AS n
     FROM public.r5_exam_papers ORDER BY subject`);
const rows = rowsRes.rows;
ok('R2 生成物 4 行（month-2026-11 × 四科）', rows.length === 4, JSON.stringify(rows));
ok('R2b 每科 20 题（真实 20 题原卷）且键长==item_count',
  rows.every((r) => r.item_count === 20 && r.n === 20), JSON.stringify(rows));
ok('R2c paper_id 全部是 month- 命名空间',
  rows.every((r) => r.paper_id === 'month-2026-11'), JSON.stringify(rows.map((r) => r.paper_id)));

// ---- R3: 题号严格 1..N ----
const qRes = await db.query(
  `SELECT subject,
          (SELECT array_agg((e->>'q')::int ORDER BY (e->>'q')::int) FROM jsonb_array_elements(answer_key) e) AS qs
     FROM public.r5_exam_papers ORDER BY subject`);
const contiguous = qRes.rows.every((r) => {
  const qs = r.qs;
  return Array.isArray(qs) && qs.length === 20 && qs.every((v, i) => v === i + 1);
});
ok('R3 每科题号严格 1..20 连续', contiguous, JSON.stringify(qRes.rows.map((r) => r.qs)));

// ---- R4: 逐题溯源（src 指回已验收的真实月测原卷）----
// 语数科 → v6/monthly-assessment-data.js#<科>/<题号>；英语 → v6/english-monthly-assessment.html#<题号>（<分区>）
const srcRes = await db.query(
  `SELECT count(*)::int AS n,
          count(*) FILTER (WHERE e->>'src' ~ '^v6/monthly-assessment-data\\.js#(cn|ma|sc)/[0-9]{1,2}$')::int AS from_data,
          count(*) FILTER (WHERE e->>'src' ~ '^v6/english-monthly-assessment\\.html#[0-9]{1,2}（[a-z]+）$')::int AS from_en
     FROM public.r5_exam_papers p, jsonb_array_elements(p.answer_key) e`);
ok('R4 每题 src 都指回已验收真实月测原卷（语数科 60 / 英语 20，合计 80）',
  srcRes.rows[0].n === 80 && srcRes.rows[0].from_data === 60 && srcRes.rows[0].from_en === 20,
  JSON.stringify(srcRes.rows[0]));

// ---- R8: 选项数逐题不同（英语 4 / 语数科 3）——旧版全局「三选一」是硬编码缺陷 ----
const optRes = await db.query(
  `SELECT subject, (e->>'opt')::int AS opt, count(*)::int AS n
     FROM public.r5_exam_papers p, jsonb_array_elements(p.answer_key) e
    GROUP BY subject, (e->>'opt')::int ORDER BY subject, opt`);
const optMap = Object.fromEntries(optRes.rows.map((r) => [`${r.subject}:${r.opt}`, r.n]));
ok('R8a 英语每题 4 选项（20/20）', optMap['en:4'] === 20 && !optMap['en:3'], JSON.stringify(optMap));
ok('R8b 语数科每题 3 选项（各 20/20）',
  optMap['cn:3'] === 20 && optMap['ma:3'] === 20 && optMap['sc:3'] === 20, JSON.stringify(optMap));

// ---- R9: 洗牌映射的数据前提——correct 必须就是 choices[answer]，且逐选项指纹长度=opt ----
const mapRes = await db.query(
  `SELECT count(*)::int AS n,
          count(*) FILTER (WHERE (e->'choices'->((e->>'answer')::int)) = (e->'correct'))::int AS consistent,
          count(*) FILTER (WHERE jsonb_array_length(e->'choice_sha256') = (e->>'opt')::int)::int AS fp_ok
     FROM public.r5_exam_papers p, jsonb_array_elements(p.answer_key) e`);
ok('R9 全部 80 题 correct == choices[answer] 且逐选项指纹齐全',
  mapRes.rows[0].n === 80 && mapRes.rows[0].consistent === 80 && mapRes.rows[0].fp_ok === 80,
  JSON.stringify(mapRes.rows[0]));

// ---- R5: 非法行必须被拒（触发器 + CHECK）----
// 夹具按**新 item 形状**（含 choices / correct / choice_sha256）：只补哈希的旧夹具在
// 「correct 必须等于 choices[answer]」这条校验下会被拒，这是预期（R5h 对照组的失败正是旧夹具）。
const items = (n) => Array.from({ length: n }, (_, i) => ({
  q: i + 1, src: 'v6/monthly-assessment-data.js#cn/1', opt: 3, answer: 0,
  choices: ['A', 'B', 'C'], correct: 'A', choice_sha256: ['a', 'b', 'c'],
  stem_sha256: 'x', explain_sha256: 'y',
}));
const insert = async (over) => {
  const base = {
    paper_id: 'month-2026-12', kind: 'monthly', month: '2026-12', subject: 'cn',
    item_count: 2, answer_key: items(2),
  };
  const r = { ...base, ...over };
  try {
    await db.query(
      `INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,'d')`,
      [r.paper_id, r.kind, r.month, r.subject, r.item_count, JSON.stringify(r.answer_key)]);
    return null;
  } catch (e) { return String(e); }
};

const mk = (over) => {
  const q = items(2).map((x, i) => ({ ...x, ...(over.items?.[i] || {}) }));
  return { ...over, answer_key: q };
};

ok('R5a 题号 "01" 被拒', !!(await insert(mk({ items: [{ q: '01' }, {}] }))));
ok('R5b 题号重复（1,1）被拒', !!(await insert(mk({ items: [{ q: 1 }, { q: 1 }] }))));
ok('R5c answer 越界（answer=3,opt=3）被拒', !!(await insert(mk({ items: [{ answer: 3 }, {}] }))));
ok('R5d item_count 与键长不一致被拒', !!(await insert({ item_count: 3 })));
ok('R5e 周测日期 id（2026-11-15）被拒', !!(await insert({ paper_id: '2026-11-15' })));
ok('R5f kind=weekly 被拒（类型绑定）', !!(await insert({ kind: 'weekly' })));
ok('R5g 未来月 plan 无约束但 id/月必须一致（month 与 id 不一致被拒）',
  !!(await insert({ paper_id: 'month-2026-12', month: '2026-11' })));

// 合法插入应成功（证明上面的拒绝不是「一律拒绝」）
const good = await insert({ paper_id: 'month-2026-12', month: '2026-12' });
ok('R5h 合法月测行可插入（对照组）', good === null, String(good));

// 洗牌映射相关的新拒绝路径
ok('R5i 同一题内选项载荷重复被拒（否则按载荷判分二义）',
  !!(await insert(mk({ items: [{ choices: ['A', 'A', 'C'], correct: 'A' }, {}] }))));
ok('R5j correct 与 choices[answer] 不一致被拒',
  !!(await insert(mk({ items: [{ correct: 'B' }, {}] }))));
ok('R5k choices 长度 != opt 被拒',
  !!(await insert(mk({ items: [{ choices: ['A', 'B'], correct: 'A' }, {}] }))));
ok('R5l opt 越界（opt=7）被拒', !!(await insert(mk({ items: [{ opt: 7 }, {}] }))));
ok('R5m 缺 correct 字段被拒', !!(await insert(mk({ items: [{ correct: undefined }, {}] }))));

// ---- R6: 权限（authenticated/anon 拿不到答案键）----
const callAs = async (role) => {
  try {
    await db.exec(`SET ROLE ${role};`);
    const r = await db.query(`SELECT public.r5_exam_paper_key('month-2026-11','cn') AS k`);
    await db.exec(`RESET ROLE;`);
    return { ok: true, k: r.rows[0].k };
  } catch (e) {
    try { await db.exec(`RESET ROLE;`); } catch {}
    return { ok: false, err: String(e).slice(0, 160) };
  }
};
const asAuth = await callAs('authenticated');
const asAnon = await callAs('anon');
ok('R6 authenticated 不能执行 r5_exam_paper_key', asAuth.ok === false, asAuth.k ? 'leaked' : '');
ok('R6b anon 不能执行 r5_exam_paper_key', asAnon.ok === false, asAnon.k ? 'leaked' : '');
ok('R6c authenticated 不能直接 SELECT r5_exam_papers',
  await (async () => {
    try { await db.exec(`SET ROLE authenticated;`); await db.query(`SELECT count(*) FROM public.r5_exam_papers`); await db.exec(`RESET ROLE;`); return false; }
    catch { try { await db.exec(`RESET ROLE;`); } catch {} return true; }
  })());

// ---- R7: 课程计划注册表 ----
const planRes = await db.query(
  `SELECT subject, count(*)::int AS n FROM public.r5_course_month_plan
    WHERE month='2026-11' GROUP BY subject ORDER BY subject`);
const expected = { cn: 17, en: 17, ma: 17, sc: 9 };
const planOk = planRes.rows.length === 4 && planRes.rows.every((r) => r.n === expected[r.subject]);
ok('R7 2026-11 排课日 = 语文17/数学17/英语17/科学9', planOk, JSON.stringify(planRes.rows));

console.log(`\nRESULT pass=${pass} fail=${fail}`);
if (fail > 0) process.exit(1);
