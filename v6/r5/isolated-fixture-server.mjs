/**
 * v6/r5/isolated-fixture-server.mjs — REVIEW-E 候选（隔离，未合并）
 *
 * REVIEW-E 明确阻断修复：
 *   1. family/device 绑定：fixture 持有显式绑定表，device 必须与 family 匹配，
 *      跨家庭凭证一律 403 ISOLATED_DEVICE_BINDING_MISMATCH（此前仅检查 dev 非空）。
 *   2. claim 并发幂等：check-and-set 原子地放进延迟回调内（Node 单线程回调内同步
 *      check+add 不可分割），两个并发请求只有一个 CLAIMED，其余 ALREADY_CLAIMED；
 *      彻底消除「延迟回调前检查 claimed」导致的重复发放。
 *   3. 302 目标路径零请求可断言：hits.byPath 记录每个真实到达的路径，
 *      hits.redirectTarget 指向 302 location 目标（/v1/racing/save/get）的到达次数；
 *      guard 强制 redirect:error 时该计数必须为 0。
 *   4. 全路径默认拒绝 + CSP：所有 HTML 静态响应带严格 CSP（connect-src 'self'，
 *      form-action/navigate-to 'self'），生产网关路径一律 403。
 *   5. 存储写失败可注入（json.fail_write / x-inject-write-fail 头），供失败不吞错测试。
 *
 * 保留 REVIEW-D 全部 API 与行为，向后兼容既有 D1–D7 测试。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };

// family -> 唯一绑定设备；未在任何绑定中的家庭或设备一律拒绝（默认拒绝）。
const DEFAULT_BINDINGS = {
  'iso-dev-a': 'r5dev_iso_dev_a_001',
  'iso-dev-b': 'r5dev_iso_dev_b_002',
};

function familyState(family) {
  const sum = String(family).split('').reduce((a, c) => a + c.charCodeAt(0), 0);
  return {
    fragments: { frag_common: 3 + (sum % 2) * 5 }, archive: 11, pity: 0,
    claimed: new Set(), claimLog: [],
    storage: {},
  };
}

// REVIEW-J: 服务端自行计算规范化指纹，绝不信任客户端传入的 fingerprint。
// 与隔离存储客户端的 stable() 算法一致：op/key/value/family 规范化排序序列化。
// 这样即使客户端篡改 payload 却沿用旧 fingerprint，服务端重算后仍判 ID_PAYLOAD_CONFLICT。
const stableNorm = (x) => (x && typeof x === 'object' && !Array.isArray(x))
  ? '{' + Object.keys(x).sort().map(k => JSON.stringify(k) + ':' + stableNorm(x[k])).join(',') + '}'
  : JSON.stringify(x);
function serverFingerprint(json, fam) {
  return stableNorm({ op: String(json.op || ''), key: String(json.key || ''),
    value: json.value == null ? null : String(json.value), family: String(fam) });
}

const CSP = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; "
  + "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; "
  + "connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'";

export function createFixture({ www = '.', port = 0, host = '127.0.0.1', delayMs = 0, bindings = DEFAULT_BINDINGS } = {}) {
  const root = path.resolve(www);
  const states = new Map();
  const requests = [];
  const hits = { denied: 0, redirectTarget: 0, prod: 0, byPath: {}, bindingDenied: 0, writeFailures: 0 };
  const bump = (p) => { hits.byPath[p] = (hits.byPath[p] || 0) + 1; };
  const getState = (f) => {
    if (!states.has(f)) states.set(f, familyState(f));
    return states.get(f);
  };
  const server = http.createServer((req, res) => {
    let u;
    try { u = new URL(req.url, 'http://' + host); } catch { res.writeHead(400); return res.end(); }
    bump(u.pathname);
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      let json = {};
      try { json = JSON.parse(body || '{}'); } catch { /* 空 */ }
      requests.push({ url: u.pathname, family_id: json.family_id === undefined ? null : String(json.family_id),
        device: req.headers['x-r5-device'] || null, method: req.method });
      const send = (obj, code = 200) => {
        if (res.writableEnded) return;
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-security-policy': CSP });
        res.end(JSON.stringify(obj));
      };
      const finish = (fn) => delayMs ? setTimeout(fn, delayMs) : fn();

      // 静态资源：仅生成目录内的真实依赖；路径穿越拒绝；HTML 带 CSP。
      if (req.method === 'GET' || req.method === 'HEAD') {
        const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
        const file = path.resolve(root, rel);
        if (!file.startsWith(root + path.sep)) { hits.denied++; res.writeHead(403); return res.end('DENIED'); }
        return fs.readFile(file, (err, data) => {
          if (err) { res.writeHead(404); return res.end('NOT_FOUND'); }
          const ext = path.extname(file).toLowerCase();
          const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
            '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
            '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp' }[ext] || 'application/octet-stream';
          const headers = { 'content-type': type };
          if (ext === '.html') headers['content-security-policy'] = CSP;
          res.writeHead(200, headers); res.end(req.method === 'HEAD' ? undefined : data);
        });
      }

      // 默认拒绝：生产网关 / 非隔离路径永不触达。
      if (u.pathname.indexOf('/isolated-r5/') !== 0) {
        if (u.pathname.indexOf('/v1/') === 0 || u.pathname.indexOf('/r5') === 0) hits.prod++;
        hits.denied++;
        return send({ error: 'ISOLATED_GATEWAY_DENIED', path: u.pathname }, 403);
      }
      const dev = String(req.headers['x-r5-device'] || '');
      const fam = String(json.family_id || '');
      if (!dev || !fam || fam === 'little-growth-family-001') {
        return send({ status: 'DENIED', error: 'ISOLATED_IDENTITY_REQUIRED' }, 403);
      }
      // REVIEW-E #1：family/device 必须显式绑定，禁止跨家庭设备凭证。
      // REVIEW-J: 支持一家庭多设备（值为字符串或设备数组/Set）。同家庭双设备共享同一
      // familyState（getState(fam)），写同键落到同一 st.storage → 合并而非丢碎片；
      // 跨家庭凭证仍一律 403。
      const bound = bindings[fam];
      const boundDevs = Array.isArray(bound) ? bound : (bound instanceof Set ? [...bound] : [bound]);
      if (!boundDevs.includes(dev)) {
        hits.bindingDenied++;
        return send({ status: 'DENIED', error: 'ISOLATED_DEVICE_BINDING_MISMATCH', family_id: fam }, 403);
      }
      const st = getState(fam);
      const p = u.pathname.slice('/isolated-r5/'.length);

      if (p === 'redirect' || p === 'prod-sim/target') { hits.redirectTarget++; return send({ status: 'TARGET_HIT' }); }
      // REVIEW-E #3：302 指向真实生产目标；guard 强制 redirect:error 时该目标零请求。
      if (p === '302') { res.writeHead(302, { location: '/v1/racing/save/get', 'content-security-policy': CSP }); return res.end(); }

      if (p === 'storage/set') {
        return finish(() => {
          const injectFail = json.fail_write === true || req.headers['x-inject-write-fail'] === '1';
          if (injectFail) { hits.writeFailures++; return send({ status: 'ERROR', error: 'INJECTED_STORAGE_WRITE_FAILURE' }, 500); }
          // REVIEW-H: seq 按 device 隔离（家庭内不同设备各自单调，互不因时间戳互相拒绝）。
          if (!st.confirmedSeqByDevice) st.confirmedSeqByDevice = {};
          if (!st.confirmedIds) st.confirmedIds = new Set();
          const seqDevice = String(json.device || dev);
          const curSeq = st.confirmedSeqByDevice[seqDevice] || 0;
          const seq = Number(json.seq || 0);
          // REVIEW-H: 幂等确认——同一 id 已确认过（响应丢失后重试）直接返回 OK/duplicate，不重复入账。
          const id = String(json.id || '');
          if (id && st.confirmedIds.has(id)) {
            // REVIEW-I: 同 id 必须 payload 一致才算幂等重复；同 id 不同 payload 拒（ID_PAYLOAD_CONFLICT），
            // 防止确认丢失重试/重启续跑时被篡改 payload 借旧 id 二次入账。
            // REVIEW-J: 指纹由服务端按请求体自算（serverFingerprint），不信任客户端 json.fingerprint——
            // 客户端即便沿用旧 fingerprint 同时篡改 op/key/value，服务端重算仍不一致 → 拒绝。
            const fp = serverFingerprint(json, fam);
            const priorFp = st.confirmedFingerprints && st.confirmedFingerprints[id];
            if (priorFp && priorFp !== fp) {
              hits.idPayloadConflicts = (hits.idPayloadConflicts || 0) + 1;
              return send({ status: 'ERROR', error: 'ID_PAYLOAD_CONFLICT', id }, 409);
            }
            hits.idempotentConfirms = (hits.idempotentConfirms || 0) + 1;
            return send({ status: 'OK', duplicate: true, id, confirmedSeq: curSeq });
          }
          // REVIEW-G: seq 单调确认屏障——按 device 拒绝乱序写入，防止迟到覆盖新值。
          if (Number.isInteger(seq) && seq > 0) {
            if (seq <= curSeq) {
              hits.outOfOrderRejected = (hits.outOfOrderRejected || 0) + 1;
              return send({ status: 'ERROR', error: 'STALE_SEQ_REJECTED', confirmedSeq: curSeq, seq }, 409);
            }
            st.confirmedSeqByDevice[seqDevice] = seq;
            st.confirmedSeq = Math.max(st.confirmedSeq || 0, seq);
          }
          const key = String(json.key || '');
          if (json.op === 'remove') delete st.storage[key];
          else if (json.op === 'clear') { for (const k of Object.keys(st.storage)) if (k.indexOf('iso:' + fam + ':') === 0) delete st.storage[k]; }
          else st.storage[key] = String(json.value || '');
          if (id) {
            st.confirmedIds.add(id);
            // REVIEW-J: 落库指纹同样服务端自算，拒收客户端传入值。
            if (!st.confirmedFingerprints) st.confirmedFingerprints = {};
            st.confirmedFingerprints[id] = serverFingerprint(json, fam);
          }
          return send({ status: 'OK', id, confirmedSeq: st.confirmedSeqByDevice[seqDevice] || 0 });
        });
      }
      if (p === 'storage/get') {
        return finish(() => send({ status: 'OK', family_id: fam, storage: { ...st.storage }, confirmedSeq: st.confirmedSeq || 0 }));
      }
      if (p.startsWith('v1/racing/save/get')) {
        return finish(() => send({ status: 'OK', api: 'r5_racing_save',
          save: { family_id: fam, coins_balance: 100, current_vehicle: 'red', revision: 1 },
          fragment: { fragments: { ...st.fragments }, owned: {}, revision: 1, pity_points: st.pity,
            daily: { day: 'd9', normal: 0, cap: 2 } },
          fragment_program: { common_fragment_id: 'frag_common', common_fragment_name: '星星碎片',
            pity_target: 5, daily_cap: 2,
            vehicles: [{ vehicle_id: 'frag_car_common_01', name: '隔离测试车', cost: { frag_common: 5 } }] } }));
      }
      if (p.startsWith('v1/racing/fragment/pending-list')) {
        return finish(() => send({ status: 'OK', records: [
          { record_id: 'v6c-' + dev + '-complete-数学-d9', claimed: false },
          { record_id: 'v6c-' + dev + '-complete-语文-d9', claimed: true },
        ], weekly: { claimed: false } }));
      }
      if (p.startsWith('v1/racing/fragment/claim')) {
        const id = String(json.learning_record_id || '');
        // REVIEW-E #2：原子 check-and-set 放进延迟回调内。Node 单线程下回调内
        // 同步 has + add 不可分割，两个并发请求只有一个能进入 CLAIMED 分支。
        return finish(() => {
          if (st.claimed.has(id)) {
            st.claimLog.push({ id, status: 'ALREADY_CLAIMED' });
            return send({ status: 'ALREADY_CLAIMED',
              granted: { normal: 0, rare: 0 }, fragment: { fragments: { ...st.fragments }, pity_points: st.pity } });
          }
          st.claimed.add(id);
          const grant = /数学|科学/.test(id) ? 1 : 0;   // 桩掉落，不验证真实 60% 概率算法
          if (grant) st.fragments.frag_common += 1; else st.pity += 1;
          st.claimLog.push({ id, status: 'CLAIMED', grant });
          send({ status: 'CLAIMED', outcome: grant ? 'drop' : 'none', granted: { normal: grant, rare: 0 },
            fragment: { fragments: { ...st.fragments }, pity_points: st.pity } });
        });
      }
      if (p.startsWith('v1/racing/archive/restore')) {
        return finish(() => { st.fragments = { frag_common: st.archive }; st.pity = 0;
          send({ status: 'RESTORED', fragments: { ...st.fragments } }); });
      }
      return send({ status: 'NOT_FOUND' }, 404);
    });
  });

  return { server, root, states, requests, hits, bindings,
    listen() { return new Promise(r => server.listen(port, host, () => r(server.address().port))); },
    close() { return new Promise(r => server.close(r)); },
    base() { return 'http://' + host + ':' + (server.address() ? server.address().port : 0); },
  };
}

if (process.argv[1] && import.meta.url === url.pathToFileURL(process.argv[1]).href) {
  const f = createFixture({ www: arg('--www', '.isolated-build/www'), port: Number(arg('--port', '0')) || 0,
    delayMs: Number(arg('--delay', '0')) || 0 });
  f.listen().then(p => console.log('FIXTURE_ORIGIN=http://127.0.0.1:' + p + '  ROOT=' + f.root));
}
