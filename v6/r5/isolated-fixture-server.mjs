/**
 * v6/r5/isolated-fixture-server.mjs — REVIEW-D 候选（隔离，未合并）
 *
 * 独立回环 origin 的可运行 fixture：
 *   - 静态：从 --www 提供完整真实页面与依赖（build-isolated-real-pages.mjs 产物）；
 *   - 网关：仅 /isolated-r5/... 提供 save/get / fragment/claim / pending-list /
 *     archive/restore / storage/set|get；A/B 家庭余额不同，严格校验 family_id + x-r5-device；
 *   - 默认拒绝：任何其它 /v1/... 或生产网关路径一律 403 ISOLATED_GATEWAY_DENIED；
 *   - 延迟注入：?delay=<ms> 可让响应真实在途，供 stop/切换家庭竞态测试；
 *   - 不写生产：只在进程内 Map 保存状态；进程退出即消失。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };

function familyState(family) {
  // 不同测试家庭给出明显不同余额，供 A/B 严格身份断言；正式余额永远来自服务端 fixture，
  // 客户端不缓存、不取最大值。
  const sum = String(family).split('').reduce((a, c) => a + c.charCodeAt(0), 0);
  return {
    fragments: { frag_common: 3 + (sum % 2) * 5 }, archive: 11, pity: 0,
    claimed: new Set(),
    storage: {},
  };
}

export function createFixture({ www = '.', port = 0, host = '127.0.0.1', delayMs = 0 } = {}) {
  const root = path.resolve(www);
  const states = new Map();
  const requests = [];
  const hits = { denied: 0, redirectTarget: 0, prod: 0 };
  const getState = (f) => {
    if (!states.has(f)) states.set(f, familyState(f));
    return states.get(f);
  };
  const server = http.createServer((req, res) => {
    let u;
    try { u = new URL(req.url, 'http://' + host); } catch { res.writeHead(400); return res.end(); }
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      let json = {};
      try { json = JSON.parse(body || '{}'); } catch { /* 空 */ }
      requests.push({ url: u.pathname, family_id: json.family_id === undefined ? null : String(json.family_id),
        device: req.headers['x-r5-device'] || null, method: req.method });
      const send = (obj, code = 200) => {
        if (res.writableEnded) return;
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(obj));
      };
      const finish = (fn) => delayMs ? setTimeout(fn, delayMs) : fn();

      // 静态资源：仅生成目录内的真实依赖；路径穿越拒绝。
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
          res.writeHead(200, { 'content-type': type }); res.end(req.method === 'HEAD' ? undefined : data);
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
      const st = getState(fam);
      const p = u.pathname.slice('/isolated-r5/'.length);

      if (p === 'redirect' || p === 'prod-sim/target') { hits.redirectTarget++; return send({ status: 'TARGET_HIT' }); }
      if (p === '302') { res.writeHead(302, { location: '/v1/racing/save/get' }); return res.end(); }

      if (p === 'storage/set') {
        return finish(() => {
          const key = String(json.key || '');
          if (json.op === 'remove') delete st.storage[key];
          else if (json.op === 'clear') { for (const k of Object.keys(st.storage)) if (k.indexOf('iso:' + fam + ':') === 0) delete st.storage[k]; }
          else st.storage[key] = String(json.value || '');
          return send({ status: 'OK' });
        });
      }
      if (p === 'storage/get') {
        return finish(() => send({ status: 'OK', family_id: fam, storage: { ...st.storage } }));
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
        if (st.claimed.has(id)) return finish(() => send({ status: 'ALREADY_CLAIMED',
          granted: { normal: 0, rare: 0 }, fragment: { fragments: { ...st.fragments }, pity_points: st.pity } }));
        return finish(() => {
          st.claimed.add(id);
          const grant = /数学|科学/.test(id) ? 1 : 0;   // 桩掉落，不验证真实 60% 概率算法
          if (grant) st.fragments.frag_common += 1; else st.pity += 1;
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

  return { server, root, states, requests, hits,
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
