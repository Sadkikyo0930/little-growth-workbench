/**
 * server.mjs —— 外网 HTTPS 隔离试玩服务（SUPERVISOR-REMOTE-PREVIEW-20261213 `7665150555`）
 *
 * 目的：老板不在家（LAN 192.168.10.2:8088 不可达），用**已授权的 WorkBuddy 隔离 HTTPS 分享**提供
 * 手机蜂窝网络可直接打开的三科补测试玩，且**能真实交卷、出分**（不是纯审阅）。
 *
 * 与生产的硬隔离（逐条可核）：
 *   · 不连任何数据库、不读任何生产凭据；`data/day-papers.json` 是仓库里已落库的题卷注册表副本（含答案键），
 *     只在服务端读，**不经任何静态路径下发**（static 白名单 + `/data` 显式 403）。
 *   · 判分只在服务端：客户端只提交「第 i 题选了第 j 个选项」，服务端按答案键逐题对比，
 *     返回 correct/total/score/passed；页面只显示服务端返回（与生产 `r5_child_record_assessment` 同一口径）。
 *   · 成绩只落内存（进程重启即清空）；家庭/设备是**合成身份** `preview-family-0001` / `preview-device-a001`，
 *     不写任何生产存档、金币、碎片、ledger。
 *   · HTML 响应带 CSP `connect-src 'self'`：浏览器**无法**向 static.cloudbase.net / api.tcloudbasegateway.com
 *     等生产端点发任何请求（页面里的 CloudBase SDK 请求被浏览器自身拦掉）。
 *   · 3 处响应时适配（文件本身与候选树逐字节一致，请求时才改写，见 `/__preview` 的 `adaptations`）：
 *       1. `r5/rdb-client.mjs` 的 `RDB_BASE` → 同源 `/isolated-r5/v1/rdb/rest`
 *       2. `r5/assessment-page-rpc.mjs` 的 `isolatedBase()` → 允许「同源 + /isolated-r5 前缀」
 *          （原函数只允许 http + 回环；生产闸门 `prodBase()` 未改，生产页面不会命中本改写）
 *       3. `makeup-assessment.html` 注入 `__V6_ASSESSMENT_RPC__` / 合成身份 / 11 月课程状态
 *
 * 明确不是生产语义（如实标注，不冒充）：
 *   · 没有 PGlite/Postgres，`r5_assert_member`、`r5_record_write_guard`、RLS、触发器都不存在；
 *   · 没有「补测资格派生」（真实历史缺课）与「月测课程资格」判定 —— 数学/科学/语文三科日卷直接可交卷；
 *   · 幂等只按 record_id（family+month+subject+day+correct/total）在内存里去重。
 *
 * 监听：`process.env.PORT`（缺省 3000），绑定 0.0.0.0。
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');
const REG = JSON.parse(fs.readFileSync(path.join(HERE, 'data', 'day-papers.json'), 'utf8'));
const PORT = Number(process.env.PORT || 3000);
const FAMILY = 'preview-family-0001';
const DEVICE = 'preview-device-a001';
const MONTH = '2026-11';
const GATE = 0.8;

/* 课程状态夹具：与 db/isolated/run-browser-mobile-acceptance.mjs 同口径（11 月全排课日已上课） */
const COURSE_STATE = (() => {
  try {
    const ctx = { window: {} };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(PUBLIC, 'november-subject-schedule.js'), 'utf8'), ctx);
    const S = ctx.window.V6_NOV_SCHEDULE;
    const state = { v6Course: { subjects: {} } };
    for (const d of S.days) {
      const iso = S.month + '-' + String(d.day).padStart(2, '0');
      const bySubject = {};
      for (const cn of d.subjects) bySubject[cn] = iso + 'T09:00:00+08:00';
      state.v6Course.subjects[iso] = bySubject;
    }
    return JSON.stringify(state);
  } catch (e) {
    console.error('COURSE_STATE_FAILED ' + e.message);
    return '{"v6Course":{"subjects":{}}}';
  }
})();

const papers = new Map();      // `${paper_id}|${subject}` -> paper
for (const p of REG.papers || []) papers.set(p.paper_id + '|' + p.subject, p);
const ledger = new Map();      // record_id -> row
const attempts = new Map();    // `${family}|${month}|${subject}|${kind}` -> [row]

const EXTS = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
}));

const CPS = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
  + "img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; "
  + "font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'none'";

const json = (res, code, body, extra = {}) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra });
  res.end(JSON.stringify(body));
};

const readBody = (req) => new Promise((resolve) => {
  let b = '';
  req.on('data', (c) => { b += c; if (b.length > 2e6) req.destroy(); });
  req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { resolve(null); } });
});

/* ---------------- 服务端判分（与 db/candidates/20261211_r5_assessment_rpc.sql 同口径的最小实现） ---------------- */
function grade({ familyId, deviceId, paperId, subject, kind, sourceDay, digest, picks }) {
  if (!familyId || familyId !== FAMILY) return { status: 'FORBIDDEN_FAMILY', zero_write: true };
  if (deviceId !== DEVICE) return { status: 'DEVICE_REVOKED', zero_write: true };
  if (kind !== 'makeup') return { status: 'BAD_KIND', zero_write: true, reason: 'preview_only_makeup' };
  const m = /^day-(\d{4}-\d{2})-(\d{2})$/.exec(String(paperId || ''));
  if (!m) return { status: 'BAD_PAPER', reason: 'not_day_namespace', zero_write: true };
  if (m[1] !== MONTH) return { status: 'UNKNOWN_PAPER', paper: paperId, zero_write: true };
  if (Number(sourceDay) !== Number(m[2])) return { status: 'BAD_SOURCE_DAY', reason: 'source_day_mismatch_paper', zero_write: true };
  const paper = papers.get(paperId + '|' + subject);
  if (!paper) return { status: 'UNKNOWN_PAPER', paper: paperId, subject, zero_write: true };
  if (String(paper.day).padStart(2, '0') !== m[2]) return { status: 'UNKNOWN_PAPER', paper: paperId, zero_write: true };
  if (!digest) return { status: 'PAPER_VERSION_REQUIRED', reason: 'makeup_must_carry_paper_digest', zero_write: true };
  if (digest !== REG.registry_digest) {
    return { status: 'PAPER_VERSION_MISMATCH', current_digest: REG.registry_digest, submitted_digest: digest, zero_write: true };
  }
  if (!picks || typeof picks !== 'object' || Array.isArray(picks)) return { status: 'BAD_ANSWERS', zero_write: true };
  const items = paper.answers || [];
  const total = items.length;
  if (Object.keys(picks).length !== total) {
    return { status: 'BAD_ANSWERS', reason: 'answer_count_mismatch', expected: total, actual: Object.keys(picks).length, zero_write: true };
  }
  let correct = 0;
  for (let i = 1; i <= total; i += 1) {
    const item = items[i - 1];
    const v = picks[String(i)];
    if (v === undefined) return { status: 'BAD_ANSWERS', reason: 'missing_answer', index: i, zero_write: true };
    const choices = Array.isArray(item.choices) ? item.choices : [];
    if (!choices.includes(String(v))) {
      return { status: 'BAD_ANSWERS', reason: 'choice_not_in_paper', index: i, zero_write: true };
    }
    if (String(v) === String(item.correct)) correct += 1;
  }
  const passed = correct * 100 >= total * 80;
  const score = Math.round((correct * 10000) / total) / 100;
  const recordId = 'v6-assess-makeup-' + familyId + '-' + MONTH + '-' + subject + '-d'
    + String(m[2]).padStart(2, '0') + '-' + correct + 'of' + total;
  const row = {
    status: 'RECORDED', month: MONTH, source_day: Number(m[2]), paper: paperId, subject,
    correct, total, score, passed, gate: GATE, record_id: recordId,
    paper_digest: digest, device: deviceId,
  };
  const prior = ledger.get(recordId);
  if (prior) return { ...prior, status: 'ALREADY_RECORDED' };
  ledger.set(recordId, row);
  const k = familyId + '|' + MONTH + '|' + subject + '|makeup';
  const list = attempts.get(k) || [];
  list.push(row);
  attempts.set(k, list);
  return row;
}

function bestOf(familyId, month, subject, kind) {
  const list = attempts.get(familyId + '|' + month + '|' + subject + '|' + kind) || [];
  if (!list.length) return { status: 'OK', best: null, attempts: 0, gate: GATE };
  let best = null;
  for (const r of list) {
    if (!best || r.correct * best.total > best.correct * r.total) {
      best = { correct: r.correct, total: r.total, score: r.score, passed: r.passed };
    }
  }
  return { status: 'OK', best, attempts: list.length, gate: GATE };
}

/* ---------------- 响应时适配（只改响应，不改文件） ---------------- */
function adaptModule(rel, src, origin) {
  if (rel === 'r5/rdb-client.mjs') {
    const a = src.replace(/export const RDB_BASE = `[^`]*`;/,
      "export const RDB_BASE = globalThis.location.origin + '/isolated-r5/v1/rdb/rest';");
    /* 部署侧反向代理会剥掉 Authorization 头 → 令牌同时以查询参数携带（只影响本预览服务） */
    return a.replace(/const url = `\$\{RDB_BASE\}\/rpc\/\$\{encodeURIComponent\(name\)\}`;/,
      'const url = `${RDB_BASE}/rpc/${encodeURIComponent(name)}?__t=` + encodeURIComponent(token);');
  }
  if (rel === 'r5/assessment-page-rpc.mjs') {
    return src.replace(
      /export function isolatedBase\(value\) \{[\s\S]*?\n\}/,
      `export function isolatedBase(value) {\n`
      + `  try {\n`
      + `    const u = new URL(String(value || ''));\n`
      + `    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;\n`
      + `    if (u.username || u.password) return null;\n`
      + `    if (!/^\\/isolated-r5(\\/|$)/.test(u.pathname)) return null;\n`
      + `    if (u.origin !== globalThis.location.origin) return null;\n`
      + `    return u.origin + u.pathname.replace(/\\/$/, '');\n`
      + `  } catch { return null; }\n`
      + `}`);
  }
  return null;
}

function injectPage(src, origin) {
  const inject = '<script>'
    + 'globalThis.__V6_PREVIEW_ISOLATED__=true;'
    + 'globalThis.__V6_ASSESSMENT_RPC__=true;'
    + 'globalThis.__V6_ASSESSMENT_RPC_BASE__=location.origin+"/isolated-r5/v1/rdb/rest";'
    + 'globalThis.__V6_R5_TOKEN__=function(fid){return fid?("isolated:"+fid):null;};'
    + 'try{localStorage.setItem("v6-family-id","' + FAMILY + '");'
    + 'localStorage.setItem("v6-device-id","' + DEVICE + '");'
    + 'localStorage.setItem("growth-workbench-v6-adaptive-2",' + JSON.stringify(COURSE_STATE) + ');'
    + '}catch(e){}'
    + '</script>';
  return src.replace(/<head>/i, '<head>' + inject);
}

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.replace(/^\/+/, ''));
  if (!rel) rel = 'preview.html';
  if (rel.split('/').includes('..')) { res.writeHead(400); res.end('bad path'); return; }
  if (/^(data|__)/.test(rel)) { res.writeHead(403); res.end('forbidden'); return; }
  if (!EXTS.has(path.extname(rel).toLowerCase())) { res.writeHead(404); res.end('not found'); return; }
  const abs = path.join(PUBLIC, rel);
  if (!abs.startsWith(PUBLIC)) { res.writeHead(403); res.end('forbidden'); return; }
  let buf;
  try { buf = fs.readFileSync(abs); } catch { res.writeHead(404); res.end('not found'); return; }
  const ext = path.extname(rel).toLowerCase();
  const type = EXTS.get(ext);
  const origin = 'http://' + (req.headers.host || '127.0.0.1');
  const head = { 'content-type': type, 'cache-control': 'no-store, must-revalidate', 'x-v6-preview': 'isolated-remote' };
  if (type.startsWith('text/html')) head['content-security-policy'] = CPS;
  if (rel === 'makeup-assessment.html') {
    res.writeHead(200, head);
    res.end(injectPage(buf.toString('utf8'), origin));
    return;
  }
  if (type.startsWith('text/javascript')) {
    const adapted = adaptModule(rel, buf.toString('utf8'), origin);
    res.writeHead(200, head);
    res.end(adapted === null ? buf : adapted);
    return;
  }
  res.writeHead(200, head);
  res.end(buf);
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const p = u.pathname;

  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
    res.writeHead(405, { allow: 'GET, HEAD, POST' }); res.end(); return;
  }

  if (p === '/__preview') {
    json(res, 200, {
      mode: 'isolated remote preview (no production deploy)',
      candidate_sha: '2eb3cfb60695ed381073495c3ee84dccc220db7e',
      candidate_tree: '67f8e13de63c917baa635102f46be6e6b6e6c8e9',
      family: FAMILY, device: DEVICE, month: MONTH,
      grading: 'server-side, in-memory, synthetic family; same 80% integer rule as r5_child_record_assessment',
      not_production: ['no postgres/pglite', 'no r5_assert_member', 'no trigger', 'no RLS',
        'no makeup qualification derivation', 'no monthly qualification'],
      papers: (REG.papers || []).map((x) => ({ id: x.paper_id, subject: x.subject, items: x.item_count })),
      registry_digest: REG.registry_digest,
      adaptations: [
        'r5/rdb-client.mjs: RDB_BASE -> same-origin /isolated-r5/v1/rdb/rest (response-time)',
        'r5/assessment-page-rpc.mjs: isolatedBase() allows same-origin + /isolated-r5 prefix (response-time; prodBase untouched)',
        'r5/rdb-client.mjs: callRpc appends ?__t=<isolated token> (deploy proxy strips Authorization) (response-time)',
        'makeup-assessment.html: inject __V6_ASSESSMENT_RPC__ + synthetic identity + Nov course state (response-time)',
      ],
      csp: CPS,
      ledger_rows: ledger.size,
    });
    return;
  }

  /* 审阅题卷（答案键剥离）：与 tools/v6-lan-candidate.mjs 的 /__day-paper 同形状 */
  const rev = /^\/__day-paper\/2026-11\/(cn|ma|sc)\/(\d{1,2})$/.exec(p);
  if (rev) {
    const subject = rev[1];
    const day = Number(rev[2]);
    const paper = (REG.papers || []).find((x) => x.subject === subject && Number(x.day) === day);
    if (!paper) { json(res, 404, { error: 'PAPER_NOT_FOUND' }); return; }
    const body = {
      paper_id: paper.paper_id, subject, day, item_count: paper.item_count,
      source_digest: REG.registry_digest, review_mode: true,
      note: '题面/朗读/图示核对用：不含 answer/correct/tip，不参与判分',
      items: paper.answers.map((a) => ({
        q: a.stem, stem: a.stem, choices: a.choices, opt: a.opt,
        kind: a.kind || null, visual: a.visual || null, point: a.point || null, source: a.src || null,
      })),
    };
    const raw = JSON.stringify(body);
    for (const bad of ['"answer"', '"correct"', '"tip"']) {
      if (raw.includes(bad)) { json(res, 500, { error: 'ANSWER_KEY_LEAK_BLOCKED', key: bad }); return; }
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(raw);
    return;
  }

  const rpc = /^\/isolated-r5\/v1\/rdb\/rest\/rpc\/([A-Za-z0-9_]+)$/.exec(p);
  if (rpc) {
    if (req.method !== 'POST') { json(res, 405, { code: 'METHOD_NOT_ALLOWED' }); return; }
    const auth = String(req.headers.authorization || '');
    let fam = null;
    const t = /^Bearer\s+isolated:(.+)$/i.exec(auth);
    if (t) fam = t[1];
    else {
      const q = String(u.searchParams.get('__t') || '');
      const qm = /^isolated:(.+)$/.exec(q);
      if (qm) fam = qm[1];
      else if (req.headers['x-v6-r5-token']) {
        const hm = /^isolated:(.+)$/.exec(String(req.headers['x-v6-r5-token']));
        if (hm) fam = hm[1];
      }
    }
    if (!fam) { json(res, 401, { code: 'NO_SESSION', message: 'missing isolated bearer' }); return; }
    if (fam !== FAMILY) { json(res, 401, { code: 'BAD_SESSION', message: 'unknown isolated family' }); return; }
    const body = await readBody(req);
    if (!body) { json(res, 400, { code: 'BAD_JSON' }); return; }
    const name = rpc[1];
    if (name === 'r5_day_paper_public') {
      const paperId = String(body.p_paper || body.p_paperId || '');
      const subject = String(body.p_subject || '');
      const paper = papers.get(paperId + '|' + subject);
      if (!paper) { json(res, 200, null); return; }
      json(res, 200, {
        paper_id: paper.paper_id, subject, item_count: paper.item_count,
        source_digest: REG.registry_digest,
        items: paper.answers.map((a) => ({
          q: a.stem, stem: a.stem, choices: a.choices, opt: Number(a.opt),
          kind: a.kind || null, visual: a.visual || null, point: a.point || null, source: a.src || null,
        })),
      });
      return;
    }
    if (name === 'r5_child_record_assessment') {
      const answers = body.p_answers;
      let digest = null; let picks = null;
      if (answers && typeof answers === 'object' && 'picks' in answers) {
        digest = answers.paper_digest || null; picks = answers.picks;
      } else { picks = answers; }
      const out = grade({
        familyId: body.p_family, deviceId: body.p_device, paperId: body.p_paper,
        subject: body.p_subject, kind: body.p_kind, sourceDay: body.p_source_day,
        digest, picks,
      });
      json(res, 200, out);
      return;
    }
    if (name === 'r5_child_assessment_best') {
      json(res, 200, bestOf(body.p_family, body.p_month, body.p_subject, body.p_kind || 'makeup'));
      return;
    }
    json(res, 404, { code: 'PGRST202', message: 'function not found: ' + name });
    return;
  }

  if (p.startsWith('/isolated-r5/')) { json(res, 404, { error: 'ISOLATED_PATH_UNKNOWN' }); return; }

  if (req.method === 'POST') { res.writeHead(405); res.end(); return; }
  serveStatic(req, res, p);
});

server.headersTimeout = 20000;
server.listen(PORT, '0.0.0.0', () => {
  console.log('PREVIEW_READY ' + PORT);
  console.log('papers ' + papers.size + '  digest ' + REG.registry_digest);
});
