/**
 * v6/r5/fragment-real-chain-fixture.mjs — REVIEW-L 第2项候选（隔离，未合并 main）
 *
 * 目的：为「真实学习完成 → 实际奖励调用 → 服务端资格与持久化 → 我的车库刷新」
 * 提供可复跑的隔离服务端。它**不是**生产实现，只实现仓库里已有的、已批准的规则语义：
 *
 *   - 完成态由服务端派生（对应生产 r5_child_complete_course，见 v6/r5-bridge.js:2195-2203）：
 *     客户端永远不自造 record_id，只把 attempt_id / subject / day 交给服务端，服务端返回
 *     record_id；本 fixture 用同一形状 v6c-<device>-complete-<科目>-d<day>-<ts>。
 *   - 领取资格由服务端判定：记录必须由服务端派生、属于今天、未领取；
 *     掉落规则取仓库已批准参数（普通 60% / 每日上限 2 / 保底 5），
 *     随机源可注入（--seed）以便边界可复现，但判定始终在服务端；
 *   - 碎片余额、pity、当日次数、领取台账以**原子文件**持久化（tmp + rename），
 *     进程重启后新浏览器仍读到同一权威余额；
 *   - 默认拒绝：只有 /isolated-r5/ 下的路径可达；任何 /v1/ 生产路径一律 403 并计数。
 *
 * 生产侧 `r5_reward_config` 的真实取值与云函数实现本机不可见 = null，本文件不声称等价，
 * 也不据此补发历史漏领。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const CSP = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; "
  + "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; "
  + "connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'";

const DROP_PERCENT = 60;      // 仓库已批准：普通碎片 60%
const DAILY_CAP = 2;          // 仓库已批准：每日最多 2 片
const PITY_TARGET = 5;        // 仓库已批准：连续 5 次未中保底

export function fnv1a(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

function initialState(day) {
  return {
    today: day,
    families: {},
  };
}
function familyState(state, family) {
  if (!state.families[family]) {
    // 起点 3 片：复现「连续两周固定 3 片」现场（老板实机反馈），随后由真实链路 +1。
    state.families[family] = {
      fragments: { frag_common: 3 },
      pity: 0,
      daily: { day: String(state.today), normal: 0 },
      ledger: {},
      revision: 1,
    };
  }
  return state.families[family];
}

export function createRealChainFixture(opts = {}) {
  const root = path.resolve(opts.www || '.');
  const host = opts.host || '127.0.0.1';
  const seed = String(opts.seed || 'iso-seed-2');
  const stateFile = opts.stateFile ? path.resolve(opts.stateFile) : '';
  const todayDay = Number(opts.day || 9);
  const bindings = opts.bindings || {};

  let state = initialState(todayDay);
  if (stateFile && fs.existsSync(stateFile)) {
    try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { state = initialState(todayDay); }
  }
  const persist = () => {
    if (!stateFile) return;
    const tmp = stateFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, stateFile);
  };

  const hits = { prod: 0, denied: 0, byPath: {}, claims: 0, completes: 0, bindingDenied: 0 };
  const bump = (p) => { hits.byPath[p] = (hits.byPath[p] || 0) + 1; };

  const server = http.createServer((req, res) => {
    let u;
    try { u = new URL(req.url, 'http://' + host); } catch { res.writeHead(400); return res.end(); }
    bump(u.pathname);
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      let json = {};
      try { json = JSON.parse(body || '{}'); } catch { /* 空体 */ }
      const send = (obj, code = 200) => {
        if (res.writableEnded) return;
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(obj));
      };

      if (req.method === 'GET' || req.method === 'HEAD') {
        const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
        const file = path.resolve(root, rel);
        if (!file.startsWith(root + path.sep)) { hits.denied++; res.writeHead(403); return res.end('DENIED'); }
        return fs.readFile(file, (err, data) => {
          if (err) { res.writeHead(404); return res.end('NOT_FOUND'); }
          const ext = path.extname(file).toLowerCase();
          const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
            '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
            '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
            '.webp': 'image/webp', '.png': 'image/png', '.mp3': 'audio/mpeg',
            '.glb': 'model/gltf-binary' }[ext] || 'application/octet-stream';
          const headers = { 'content-type': type };
          if (ext === '.html') headers['content-security-policy'] = CSP;
          res.writeHead(200, headers); res.end(req.method === 'HEAD' ? undefined : data);
        });
      }

      // 默认拒绝：隔离前缀之外一律不可达；生产 RDB / 网关路径单独计数以便断言「零请求」。
      if (u.pathname.indexOf('/isolated-r5/') !== 0) {
        if (/^\/(v1|r5)\//.test(u.pathname)) hits.prod++;
        hits.denied++;
        return send({ error: 'ISOLATED_GATEWAY_DENIED', path: u.pathname }, 403);
      }

      const p = u.pathname.slice('/isolated-r5/'.length);
      const dev = String(req.headers['x-r5-device'] || '');
      const fam = String(json.family_id || '');

      if (!dev || !fam) return send({ status: 'DENIED', error: 'ISOLATED_IDENTITY_REQUIRED' }, 403);
      if (fam === 'little-growth-family-001') return send({ status: 'DENIED', error: 'PRODUCTION_FAMILY_FORBIDDEN' }, 403);
      const bound = bindings[fam];
      const boundDevs = Array.isArray(bound) ? bound : (bound ? [bound] : []);
      if (!boundDevs.includes(dev)) {
        hits.bindingDenied++;
        return send({ status: 'DENIED', error: 'ISOLATED_DEVICE_BINDING_MISMATCH', family_id: fam }, 403);
      }
      const st = familyState(state, fam);

      // ---- 服务端派生完成态（生产 r5_child_complete_course 的语义等价物）----
      if (p === 'rpc/r5_child_complete_course') {
        const subject = String(json.p_subject || '');
        const day = Number(json.p_day || 0);
        const attemptId = String(json.p_attempt_id || '');
        if (!['语文', '数学', '英语', '科学'].includes(subject)) return send({ ok: false, error: 'SUBJECT_INVALID' });
        if (!attemptId) return send({ ok: false, error: 'ATTEMPT_REQUIRED' });
        if (!Number.isInteger(day) || day < 1) return send({ ok: false, error: 'DAY_INVALID' });
        // 服务端只对「今天」派生完成态（比照生产：往日补传不补发）。
        if (day !== Number(state.today)) return send({ ok: true, completed: false, reason: 'NOT_TODAY' });
        const existing = Object.values(st.ledger).find(r => r.attempt_id === attemptId && r.subject === subject && r.day === day);
        if (existing) return send({ ok: true, completed: true, record_id: existing.record_id, reused: true });
        hits.completes++;
        const recordId = 'v6c-' + dev + '-complete-' + subject + '-d' + day + '-' + Date.now();
        st.ledger[recordId] = { record_id: recordId, family_id: fam, subject, day,
          attempt_id: attemptId, type: 'course-complete', claimed: false, created_at: Date.now() };
        persist();
        return send({ ok: true, completed: true, record_id: recordId, derived_by: 'server' });
      }

      if (p === 'v1/racing/save/get') {
        return send({ status: 'OK', api: 'r5_racing_save',
          save: { family_id: fam, coins_balance: 100, current_vehicle: 'red',
            revision: st.revision, fragments: { ...st.fragments } },
          fragment: { fragments: { ...st.fragments }, owned: {}, revision: st.revision,
            pity_points: st.pity, pity_total: PITY_TARGET, drops_total: st.daily.normal,
            daily: { day: String(state.today), normal: st.daily.normal, rare: 0, cap: DAILY_CAP,
              remaining: Math.max(0, DAILY_CAP - st.daily.normal) } },
          fragment_program: { common_fragment_id: 'frag_common', common_fragment_name: '星星碎片',
            rare_fragment_name: '稀有碎片', pity_target: PITY_TARGET, daily_cap: DAILY_CAP,
            drop_percent: DROP_PERCENT, catalog_only: true,
            vehicles: [{ vehicle_id: 'frag_car_common_01', name: '雷霆破晓（隔离目录）', tier: 'common',
              cost: { frag_common: 12 } }] } });
      }

      if (p === 'v1/racing/fragment/pending-list') {
        const records = Object.values(st.ledger)
          .filter(r => r.day === Number(state.today))
          .map(r => ({ record_id: r.record_id, claimed: r.claimed, subject: r.subject, day: r.day }));
        return send({ status: 'OK', records, weekly: { claimed: false, days_met: 0 } });
      }

      if (p === 'v1/racing/fragment/claim') {
        const id = String(json.learning_record_id || '');
        const rec = st.ledger[id];
        if (!rec) return send({ status: 'RECORD_NOT_FOUND', error: 'LEARNING_RECORD_NOT_FOUND' }, 200);
        if (rec.claimed) return send({ status: 'ALREADY_CLAIMED', granted: { normal: 0, rare: 0 },
          fragment: { fragments: { ...st.fragments }, pity_points: st.pity } });
        if (rec.day !== Number(state.today)) return send({ status: 'NOT_TODAY', error: 'LEARNING_RECORD_NOT_TODAY' });
        if (String(st.daily.day) !== String(state.today)) st.daily = { day: String(state.today), normal: 0 };
        if (st.daily.normal >= DAILY_CAP) {
          return send({ status: 'CAPPED', error: 'DAILY_CAP_REACHED', granted: { normal: 0, rare: 0 },
            fragment: { fragments: { ...st.fragments }, pity_points: st.pity,
              daily: { day: String(state.today), normal: st.daily.normal, cap: DAILY_CAP, remaining: 0 } } });
        }
        hits.claims++;
        // 服务端判定：确定性随机源（seed 注入）→ 已批准规则；保底在连续未中达到 5 次时必发。
        const roll = fnv1a(seed + '|' + fam + '|' + rec.attempt_id + '|' + rec.subject + '|' + rec.day) % 100;
        const pityHit = (st.pity + 1) >= PITY_TARGET;
        const drop = roll < DROP_PERCENT || pityHit;
        rec.claimed = true;
        rec.claimed_at = Date.now();
        rec.claim = { roll, drop, pity_before: st.pity, pity_hit: pityHit };
        if (drop) {
          st.fragments.frag_common = Number(st.fragments.frag_common || 0) + 1;
          st.daily.normal += 1;
          st.pity = 0;
        } else {
          st.pity += 1;
        }
        st.revision += 1;
        persist();
        return send({ status: 'CLAIMED', outcome: drop ? 'drop' : 'none',
          granted: { normal: drop ? 1 : 0, rare: 0 },
          adjudication: { roll, drop_percent: DROP_PERCENT, pity_before: rec.claim.pity_before,
            pity_hit: pityHit, by: 'server' },
          fragment: { fragments: { ...st.fragments }, pity_points: st.pity, revision: st.revision,
            daily: { day: String(state.today), normal: st.daily.normal, cap: DAILY_CAP,
              remaining: Math.max(0, DAILY_CAP - st.daily.normal) } } });
      }

      // 隔离持久介质（隔离启动入口的 durable outbox 写穿目标）：同 id 幂等、按 device 单调。
      if (p === 'storage/set') {
        st.storage = st.storage || {};
        st.outbox = st.outbox || {};
        const id = String(json.id || '');
        if (id && st.outbox[id]) return send({ status: 'OK', duplicate: true, id, confirmedSeq: st.outbox[id] });
        const seq = Number(json.seq || 0);
        if (id) st.outbox[id] = seq;
        if (json.op === 'remove') delete st.storage[String(json.key || '')];
        else st.storage[String(json.key || '')] = String(json.value == null ? '' : json.value);
        persist();
        return send({ status: 'OK', id, confirmedSeq: seq });
      }
      if (p === 'storage/get') {
        return send({ status: 'OK', family_id: fam, storage: { ...(st.storage || {}) } });
      }
      if (p === '_admin/state') {
        return send({ status: 'OK', today: state.today,
          family: { fragments: { ...st.fragments }, pity: st.pity, daily: { ...st.daily },
            ledger: Object.values(st.ledger), revision: st.revision },
          hits });
      }

      return send({ status: 'NOT_FOUND', path: p }, 404);
    });
  });

  return {
    server, root, hits,
    getState: () => state,
    familyState: (f) => familyState(state, f),
    listen() { return new Promise(r => server.listen(opts.port || 0, host, () => r(server.address().port))); },
    close() { return new Promise(r => server.close(r)); },
    base() { return 'http://' + host + ':' + (server.address() ? server.address().port : 0) + '/isolated-r5'; },
    origin() { return 'http://' + host + ':' + (server.address() ? server.address().port : 0); },
  };
}

if (process.argv[1] && import.meta.url === url.pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
  const bindingArg = arg('--binding', 'iso-chain-fam-001:r5dev_chain_001');
  const [fam, dev] = bindingArg.split(':');
  const f = createRealChainFixture({
    www: arg('--www', '.isolated-chain/www'),
    port: Number(arg('--port', '0')) || 0,
    stateFile: arg('--state-file', '') || '',
    seed: arg('--seed', 'iso-seed-2'),
    day: Number(arg('--day', '9')),
    bindings: fam ? { [fam]: dev } : {},
  });
  f.listen().then(() => console.log('CHAIN_ORIGIN=' + f.origin() + '  GW=' + f.base() + '  ROOT=' + f.root));
}
