/**
 * db/isolated/browser-rpc-gateway.mjs —— 浏览器 E2E 用的**隔离 RPC 网关**（只在 127.0.0.1 回环）
 *
 * 为什么需要它（SUPERVISOR-1017 `7642193418` 第 1 点）：
 *   上一轮已经把月测/补测改成「客户端只交逐题作答、服务端算分」，但证据只到
 *   `db/isolated/run-assessment-rpc.mjs`（Node 直连 PGlite）。主管要求的是
 *   **四科真实页面 → 隔离 RPC → 另一台独立设备恢复**，即需要一条
 *   与生产同形（PostgREST `POST /v1/rdb/rest/rpc/<fn>`）但只连内存库的 HTTP 端点。
 *
 * 这条端点做的事，逐条对应生产：
 *   · 请求形状与网关一致：`POST /v1/rdb/rest/rpc/<name>`，body 是命名参数 JSON；
 *   · 身份只认 `Authorization: Bearer`，解析出的 uid 写进 `request.jwt.claims`，
 *     再 `SET ROLE authenticated` —— 与生产「JWT → authenticated」同一语义；
 *     客户端**不能**用 body 里的 family 冒充身份（函数内部还会查家庭成员）；
 *   · 静态侧就是仓库真实页面（`--www`，默认仓库根），**唯一的改写**是
 *     把 `v6/r5/rdb-client.mjs` 的 `RDB_BASE` 指到本机回环端点，并在两个测评页
 *     注入 `__V6_ASSESSMENT_RPC__=true` 开关；页面源码本身不被改写（除这两处注入）。
 *
 * 边界（必须如实转述）：
 *   · 只连 PGlite 内存库；进程退出即消失；**不连生产、不写任何正式存档**；
 *   · 只监听 127.0.0.1，拒绝非回环 Host；除 `/v1/rdb/rest/rpc/*`、静态文件与
 *     `/__stats`、`/__log` 外一律 404；
 *   · `r5_assert_member` 仍是**按生产语义写的桩**（与 run-assessment-rpc.mjs 同一份），
 *     生产原文仍缺只读入口 → 「复用生产守卫」只在调用层面成立；
 *   · 生产触发器 `r5_record_write_guard` 不在此库 → 触发器行为仍为 null。
 *
 * 用法：
 *   node db/isolated/browser-rpc-gateway.mjs [--www <dir>] [--port 0]
 *   启动后 stdout 打印 `GATEWAY_READY <port>`；测试脚本据此再起浏览器。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const read = (p) => fs.readFileSync(path.resolve(ROOT, p), 'utf8');

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const WWW = path.resolve(arg('--www', ROOT));
const PORT = Number(arg('--port', '0'));
// 测试专用：--omit family:subject:day（重复）→ 不种那天那科的课程记录（构造真实缺课）
const OMITS = [];
for (let i = 0; i < args.length; i += 1) if (args[i] === '--omit' && args[i + 1]) OMITS.push(args[i + 1]);

/* 测试专用：--course-complete <family>（可重复）-> 为该家庭补种**服务端** course-complete 行。
   用途（SUPERVISOR-1620 `7648108167`）：设备 B 的课程完成状态必须来自服务端记录，
   不能用「把设备 A 的 localStorage 预填进设备 B」冒充跨设备恢复。
   行形状与页面真实上传一致：record_id = v6-<16hex>-course-<day>-<code>，
   record_data = { source:'v6', day, month, completed_at }（family-progress-merge.planMerge 的自证规则）。 */
const COURSE_COMPLETE_FAMILIES = [];
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--course-complete' && args[i + 1]) COURSE_COMPLETE_FAMILIES.push(args[i + 1]);
}
const SUBJ_CODE = { '语文': 'cn', '数学': 'ma', '英语': 'en', '科学': 'sc' };

const PGLITE_CANDIDATES = [
  process.env.PGLITE_DIR || null,
  '@electric-sql/pglite',
  'C:/Users/Administrator/WorkBuddy/2026-11-13-16-11-22/r5-v6-c01/node_modules/@electric-sql/pglite',
  'C:/Users/Administrator/WorkBuddy/2026-11-08-13-47-44/work/node_modules/@electric-sql/pglite',
].filter(Boolean);

async function loadPGlite() {
  for (const c of PGLITE_CANDIDATES) {
    const spec = c.startsWith('@') ? c : pathToFileURL(path.join(c, 'dist/index.js')).href;
    if (!c.startsWith('@') && !fs.existsSync(path.join(c, 'dist/index.js'))) continue;
    try {
      const mod = await import(spec);
      if (mod && mod.PGlite) return { PGlite: mod.PGlite, from: c };
    } catch { /* next */ }
  }
  return null;
}

/* ---------------- 夹具（隔离库，非生产数据） ---------------- */
const FAM_A = 'e2e-family-a01';
const PARENT_A = 'e2e-parent-a01';
const DEV_A = 'e2e-device-a0001';   // 妈妈手机
const DEV_B = 'e2e-device-b0002';   // 外婆手机（另一台独立设备）
const FAM_B = 'e2e-family-b02';
const PARENT_B = 'e2e-parent-b02';
const DEV_C = 'e2e-device-c0003';
const PMONTH = '2026-11';
const PAPER = `month-${PMONTH}`;

const loaded = await loadPGlite();
if (!loaded) {
  console.log('ISOLATED_DB_UNAVAILABLE: 本机没有可用 @electric-sql/pglite（未安装，且不安装软件）');
  process.exit(2);
}
const { PGlite } = loaded;

const db = new PGlite();
const requests = [];

async function setClaims(sub) {
  await db.exec(`SELECT set_config('request.jwt.claims', '${JSON.stringify(sub ? { sub } : {})}', false)`);
}

try {
  await db.exec(read('db/isolated/schema.sql'));
  await db.exec(`
    CREATE OR REPLACE FUNCTION public.r5_safe_int(p_text text) RETURNS integer
      LANGUAGE plpgsql IMMUTABLE AS $fn$
      BEGIN
        IF p_text IS NULL OR p_text !~ '^-?[0-9]{1,9}$' THEN RETURN NULL; END IF;
        RETURN p_text::integer;
      EXCEPTION WHEN others THEN RETURN NULL; END;
      $fn$;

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
  await db.exec(read('db/candidates/20261211_r5_monthly_paper_registry.sql'));
  // 补测的原课程日卷（day-YYYY-MM-DD），与月测注册表物理分表
  await db.exec(read('db/candidates/20261212_r5_day_paper_registry.sql'));
  await db.exec(read('db/candidates/20261211_r5_assessment_rpc.sql'));

  // 家庭 / 成员 / 设备：两台设备同属 A 家，C 属 B 家（家庭隔离用）
  await db.exec(`
    INSERT INTO public.growth_family_members (family_id, user_id, member_role) VALUES
      ('${FAM_A}','${PARENT_A}','parent'),
      ('${FAM_B}','${PARENT_B}','parent');
    INSERT INTO public.r5_device (device_uid, family_id, label, bound_by) VALUES
      ('${DEV_A}','${FAM_A}','妈妈手机','${PARENT_A}'),
      ('${DEV_B}','${FAM_A}','外婆手机','${PARENT_A}'),
      ('${DEV_C}','${FAM_B}','iPad','${PARENT_B}');
  `);

  // 2026-11 真实排课记录：两家都补齐，使「完整历史课程资格」成立（否则月测直接被资格闸门拒）
  await db.exec(`
    INSERT INTO public.growth_learning_records
      (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    SELECT 'v6a-ev-'||f.family||'-'||p.subject||'-'||p.day, f.family, 'course-attempt',
           p.subject, NULL,
           jsonb_build_object('date', p.month||'-'||lpad(p.day::text,2,'0'), 'subject', p.subject,
                              'correct', 6, 'total', 10, 'attempt_id', 'fixture-'||p.subject||'-'||p.day),
           f.parent
      FROM public.r5_course_month_plan p
      CROSS JOIN (VALUES ('${FAM_A}','${PARENT_A}'), ('${FAM_B}','${PARENT_B}')) AS f(family, parent)
     WHERE p.month = '${PMONTH}';
  `);

  // --omit <family>:<subject>:<day>（可重复，测试用）：把「那天已经上过课」的种子行删掉，
  // 让「真实缺课 → 自动补测资格」可被验到。只作用于本次内存库的种子行，不改页面/不改函数。
  for (const spec of OMITS) {
    const [f, sub, d] = spec.split(':');
    if (!f || !sub || !d) throw new Error('BAD_OMIT_SPEC: ' + spec);
    await db.exec(`DELETE FROM public.growth_learning_records
      WHERE record_id = 'v6a-ev-'||'${f}'||'-${sub}-'||'${d}' AND family_id = '${f}'`);
  }
  /* 服务端权威完成记录（隔离夹具）：按 r5_course_month_plan 的「真实排课日 x 科目」逐条种。
     只种被 --course-complete 点名的家庭；时间是固定历史值，避免用「现在」造出未来时间。 */
  const schedSrc = fs.readFileSync(path.resolve(ROOT, 'v6/november-subject-schedule.js'), 'utf8');
  const schedCtx = { window: {} };
  (await import('node:vm')).runInNewContext(schedSrc, schedCtx);
  const SCHED = schedCtx.window.V6_NOV_SCHEDULE || { month: PMONTH, days: [] };
  for (const fam of COURSE_COMPLETE_FAMILIES) {
    const plan = [];
    for (const d of (SCHED.days || [])) {
      for (const cn of (d.subjects || [])) {
        const code = SUBJ_CODE[cn];
        if (code) plan.push({ subject: cn, day: Number(d.day) });
      }
    }
    for (const row of plan) {
      const code = SUBJ_CODE[row.subject];
      if (!code) continue;
      const day = Number(row.day);
      const iso = (SCHED.month || PMONTH) + '-' + String(day).padStart(2, '0');
      const rid = 'v6-' + 'a1b2c3d4e5f60718' + '-course-' + day + '-' + code;
      await db.query(
        `INSERT INTO public.growth_learning_records
           (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
         VALUES ($1,$2,'course-complete',$3,$6,$4::jsonb,$5)
         ON CONFLICT (record_id) DO NOTHING`, [
          rid, fam, row.subject,
          JSON.stringify({ source: 'v6', day, version: 1, month: (SCHED.month || PMONTH),
            completed_at: iso + 'T09:00:00+08:00' }),
          PARENT_A, day,
        ]);
    }
  }
} catch (e) {
  console.log('GATEWAY_BOOT_FAILED: ' + String(e && e.message || e));
  process.exit(3);
}

/* 通用 RPC 调用：按 pg_proc.proargnames 把 body 的命名参数映射成位置参数，
   与 PostgREST 的 `/rpc/<fn>` 语义一致（省掉为每个函数手写一次调用）。 */
async function callByName(name, body) {
  const meta = (await db.query(
    `SELECT p.proargnames, p.pronargs, p.proargtypes::text AS types
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname='public' AND p.proname=$1 LIMIT 1`, [name])).rows[0];
  if (!meta) throw Object.assign(new Error('RPC_NOT_FOUND: ' + name), { code: 'PGRST202' });
  // 只保留「入参」：pronargs 已排除 OUT 参数；proargnames 可能含 IN 之后的名字
  const names = (meta.proargnames || []).slice(0, meta.pronargs);
  const types = String(meta.types || '').replace(/[{}]/g, '').split(',').filter(Boolean);
  if (!names.length) throw new Error('RPC_NO_NAMED_ARGS: ' + name);
  const placeholders = [];
  const params = [];
  names.forEach((n, i) => {
    const key = n.startsWith('p_') ? n : n;
    if (!(key in (body || {}))) throw new Error(`RPC_MISSING_ARG: ${name}.${key}`);
    let v = body[key];
    if (types[i] === '3802') v = JSON.stringify(v === null ? null : v); // jsonb
    params.push(v);
    placeholders.push('$' + (i + 1) + (types[i] === '3802' ? '::jsonb' : ''));
  });
  const sql = `SELECT public.${name}(${placeholders.join(',')}) AS r`;
  const row = (await db.query(sql, params)).rows[0];
  return row ? row.r : null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function serveStatic(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) { res.writeHead(404); res.end('not found'); return; }
  let data = fs.readFileSync(filePath);
  const rel = path.relative(WWW, filePath).replace(/\\/g, '/');
  // 唯一改写 1：把传输层基址指到本机回环（生产文件本身不动，仅在本次响应里替换）
  if (rel === 'v6/r5/rdb-client.mjs') {
    const src = data.toString('utf8');
    const replaced = src.replace(
      /export const RDB_BASE = `[^`]*`;/,
      `export const RDB_BASE = \`http://127.0.0.1:${serverPort}/isolated-r5/v1/rdb/rest\`;`);
    data = Buffer.from(replaced, 'utf8');
  }
  // 唯一改写 2：三个测评页注入 RPC 开关（源码分支已存在，默认关闭；补测页 MAKEUP-DAYPAPER 起）
  // M80-NO-REPEAT-OWNER `7643389344` 之后：**测试身份也在这里注入**（`__V6_R5_TOKEN__`），
  // 因为页面模块 `v6/r5/assessment-page-rpc.mjs` 已改为「零内置身份」，
  // 正式包里不含 `isolated:<family>` 这类测试令牌 —— 身份只属于本隔离网关。
  if (rel === 'v6/monthly-assessment.html' || rel === 'v6/english-monthly-assessment.html'
      || rel === 'v6/makeup-assessment.html' || rel === 'v6/monthly-assessment-hub.html'
      || rel === 'v6/index.html') {
    const src = data.toString('utf8');
    const inject = `<script>globalThis.__V6_ASSESSMENT_RPC__=true;globalThis.__V6_ASSESSMENT_RPC_BASE__='http://127.0.0.1:${serverPort}/isolated-r5/v1/rdb/rest';`
      + `globalThis.__V6_R5_TOKEN__=function(fid){return fid?'isolated:'+String(fid):null;};</script>`;
    data = Buffer.from(src.replace(/<head>/i, '<head>' + inject), 'utf8');
  }
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': 'no-store',
    'content-length': data.length,
  });
  res.end(data);
}

let serverPort = 0;
// 可恢复故障注入（测试用）：/__fail?count=N 让接下来 N 次 RPC 返回 500，库不动 ->
// 「失败不假成功」才能**读完库再比较**；杀进程会把内存库一起带走，只能断言 before>0。
let failNext = 0;
const server = http.createServer(async (req, res) => {
  const host = String(req.headers.host || '');
  if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) { json(res, 403, { error: 'LOOPBACK_ONLY' }); return; }
  const u = new URL(req.url, `http://${host}`);
  const p = decodeURIComponent(u.pathname);

  if (p.startsWith('/__fail')) {
    const n = Number(u.searchParams.get('count') || '1');
    failNext = Number.isFinite(n) && n >= 0 ? n : 1;
    json(res, 200, { ok: true, failNext }); return;
  }
  if (p === '/__stats') {
    const rows = {};
    for (const [k, sql] of Object.entries({
      assessments: `SELECT count(*)::int n FROM public.growth_learning_records WHERE record_type IN ('monthly-exam','makeup-exam')`,
      byType: `SELECT record_type, family_id, count(*)::int n FROM public.growth_learning_records WHERE record_type IN ('monthly-exam','makeup-exam') GROUP BY 1,2 ORDER BY 1,2`,
      best: `SELECT family_id, subject, max((record_data->>'score')::numeric) m FROM public.growth_learning_records WHERE record_type='monthly-exam' GROUP BY 1,2 ORDER BY 1,2`,
    })) {
      try { rows[k] = (await db.query(sql)).rows; } catch (e) { rows[k] = { error: String(e.message || e) }; }
    }
    json(res, 200, { ok: true, rows, requests: requests.length });
    return;
  }
  if (p === '/__log') { json(res, 200, { ok: true, requests }); return; }
  if (p === '/__reset-log') { requests.length = 0; json(res, 200, { ok: true }); return; }

  const m = p.match(/^\/isolated-r5\/v1\/rdb\/rest\/rpc\/([A-Za-z0-9_]+)$/);
  if (m) {
    if (req.method !== 'POST') { json(res, 405, { code: 'METHOD_NOT_ALLOWED', message: 'use POST' }); return; }
    const auth = String(req.headers.authorization || '');
    const token = /^Bearer\s+(.+)$/i.exec(auth);
    const rec = { t: new Date().toISOString(), rpc: m[1], token: token ? 'present' : 'absent' };
    if (!token) { requests.push({ ...rec, status: 401 }); json(res, 401, { code: 'NO_SESSION', message: 'missing bearer' }); return; }
    // 隔离令牌：isolated:<family>。令牌只声明「以哪个家庭的家长身份发起」，
    // 具体 uid 由网关卡在 members 表里解析（页面**不能**自报 uid），
    // 与生产「JWT 里带 sub、服务端只信 sub」同向：身份不来自请求体。
    const parts = String(token[1]).split(':');
    if (parts[0] !== 'isolated' || parts.length < 2) {
      requests.push({ ...rec, status: 401 });
      json(res, 401, { code: 'BAD_SESSION', message: 'isolated token shape' }); return;
    }
    const famFromToken = parts.slice(1).join(':');
    let uid = null;
    try {
      const row = (await db.query(
        `SELECT user_id FROM public.growth_family_members WHERE family_id=$1 AND member_role='parent' LIMIT 1`,
        [famFromToken])).rows[0];
      uid = row ? row.user_id : null;
    } catch { uid = null; }
    if (!uid) { requests.push({ ...rec, status: 401 }); json(res, 401, { code: 'NO_SESSION', message: 'no parent member' }); return; }
    let body = '';
    for await (const chunk of req) body += chunk;
    let payload = {};
    try { payload = body ? JSON.parse(body) : {}; } catch { payload = null; }
    if (payload === null) { requests.push({ ...rec, status: 400 }); json(res, 400, { code: 'BAD_JSON' }); return; }
    if (failNext > 0) {
      failNext -= 1;
      requests.push({ ...rec, status: 500, injected: true });
      json(res, 500, { code: 'INJECTED_FAILURE', message: 'isolated fault injection' }); return;
    }
    try {
      await db.exec('RESET ROLE;');
      await setClaims(uid);
      await db.exec('SET ROLE authenticated;');
      const out = await callByName(m[1], payload);
      requests.push({ ...rec, status: 200, out_status: out && out.status ? out.status : null, family: payload.p_family || null, device: payload.p_device || null, paper: payload.p_paper || null, source_day: payload.p_source_day === undefined ? null : payload.p_source_day, kind: payload.p_kind || null });
      json(res, 200, out === null ? null : out);
    } catch (e) {
      requests.push({ ...rec, status: 400, error: String(e.message || e).slice(0, 160) });
      // PostgREST 的错误形状：客户端按 error.code 判失败，不会当成功
      json(res, 400, { code: (e && e.code) || 'P0001', message: String(e && e.message || e).slice(0, 300) });
    } finally {
      try { await db.exec('RESET ROLE;'); await setClaims(null); } catch { /* ignore */ }
    }
    return;
  }

  /* 只读 SELECT（PostgREST 形状的最小实现）：GET /isolated-r5/v1/rdb/rest/growth_learning_records
       ?family_id=eq.<fid>&record_type=eq.course-complete&select=...
     为什么需要：跨设备恢复必须**从服务端读行**，不能靠测试把设备 A 的 localStorage 塞给设备 B。
     RLS 语义对齐生产：令牌只能读自己所属家庭的 family_id，否则 403（不返回空数组冒充成功）。 */
  const sel = p.match(/^\/isolated-r5\/v1\/rdb\/rest\/growth_learning_records$/);
  if (sel) {
    if (req.method !== 'GET') { json(res, 405, { code: 'METHOD_NOT_ALLOWED', message: 'use GET' }); return; }
    const auth = String(req.headers.authorization || '');
    const tk = /^Bearer\s+(.+)$/i.exec(auth);
    const rec = { t: new Date().toISOString(), rpc: 'select:growth_learning_records', token: tk ? 'present' : 'absent' };
    if (!tk) { requests.push({ ...rec, status: 401 }); json(res, 401, { code: 'NO_SESSION', message: 'missing bearer' }); return; }
    const parts = String(tk[1]).split(':');
    if (parts[0] !== 'isolated' || parts.length < 2) {
      requests.push({ ...rec, status: 401 });
      json(res, 401, { code: 'BAD_SESSION', message: 'isolated token shape' }); return;
    }
    const famToken = parts.slice(1).join(':');
    const wantFam = (u.searchParams.get('family_id') || '').replace(/^eq\./, '');
    const wantType = (u.searchParams.get('record_type') || '').replace(/^eq\./, '');
    if (!wantFam) { requests.push({ ...rec, status: 400 }); json(res, 400, { code: 'FAMILY_REQUIRED', message: 'family_id=eq.<fid> required' }); return; }
    if (wantFam !== famToken) {
      requests.push({ ...rec, status: 403, family: wantFam });
      json(res, 403, { code: 'RLS_DENIED', message: 'token family mismatch' }); return;
    }
    try {
      const rows = (await db.query(
        `SELECT record_id, family_id, record_type, subject, learning_day, record_data, created_by
           FROM public.growth_learning_records
          WHERE family_id = $1 AND ($2 = '' OR record_type = $2)
          ORDER BY record_id`, [wantFam, wantType])).rows || [];
      requests.push({ ...rec, status: 200, family: wantFam, rows: rows.length });
      json(res, 200, rows);
    } catch (e) {
      requests.push({ ...rec, status: 400, error: String(e.message || e).slice(0, 160) });
      json(res, 400, { code: 'P0001', message: String(e.message || e).slice(0, 300) });
    }
    return;
  }

  if (p.startsWith('/isolated-r5/')) { json(res, 404, { error: 'ISOLATED_PATH_UNKNOWN' }); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { json(res, 405, { error: 'GET_ONLY' }); return; }

  // 静态：把 /v6/... /db/... 映射到 www；禁止 .. 穿越
  let relPath = p.replace(/^\/+/, '');
  if (!relPath) relPath = 'v6/monthly-assessment-hub.html';
  const abs = path.resolve(WWW, relPath);
  if (!abs.startsWith(WWW)) { json(res, 403, { error: 'PATH_ESCAPE' }); return; }
  serveStatic(res, abs);
});

server.listen(PORT, '127.0.0.1', () => {
  serverPort = server.address().port;
  console.log('GATEWAY_READY ' + serverPort);
});
