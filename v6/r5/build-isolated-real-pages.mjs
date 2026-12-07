/**
 * v6/r5/build-isolated-real-pages.mjs — REVIEW-D 候选（隔离，未合并）
 *
 * 相对 REVIEW-C 的关键修复：
 *   1. classic guard 的 arm(base) 之后不再裸 native.call —— 与 fragment-isolation-guard.mjs
 *      同规则：逐条 URL 白名单（http + loopback + /isolated-r5 路径边界 + 无 userinfo/query/
 *      编码穿越）+ 强制 redirect:'error' + 响应 3xx/redirected 再拒；
 *   2. 原页面所有 <script> 先变成 inert text/plain，只有参数齐全、网关 arm 成功、
 *      隔离持久存储安装成功后才按原顺序重新注入执行 —— 缺参/异常绝不启动原脚本；
 *   3. 交付完整依赖：把真实 v6 目录（--src 指向真实仓库检出）整份复制到 --out/www，
 *      再用生成页覆盖 index/assemble-center；配套 isolated-fixture-server.mjs 在独立回环
 *      origin 提供可运行 fixture（静态依赖 + 隔离网关 + 持久存储），默认拒绝非隔离路径；
 *   4. 页面跳转保身份：goGarage/backLink/内部锚点自动带上 isolated/gw/family/d；
 *   5. 不入库大文件：只保留本脚本 + manifest，www/ 由构建产物提供。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const SRC = path.resolve(arg('--src', '.real-pages'));
const OUT = path.resolve(arg('--out', '.isolated-build'));
const WWW = path.join(OUT, 'www');

const GUARD = `<script>
/* REVIEW-D isolated adapter: default-deny fetch; arm 后仍严格白名单，禁止生产访问。 */
(function () {
  var g = globalThis, native = g.fetch;
  var state = { armed: false, allowedBase: '', native: native, denied: [] };
  var LOOPBACK = { '127.0.0.1': 1, 'localhost': 1, '[::1]': 1 };
  function err(d) { var e = new Error('ISOLATED_GATEWAY_DENIED' + (d ? ':' + d : '')); e.code = 'ISOLATED_GATEWAY_DENIED'; return e; }
  function strictPath(u) {
    var p = u.pathname;
    try { p = decodeURIComponent(p); } catch (e) { return false; }
    if (p.indexOf('..') >= 0 || p.indexOf('\\\\') >= 0 || p.indexOf('\\0') >= 0) return false;
    return p === '/isolated-r5' || p.indexOf('/isolated-r5/') === 0;
  }
  function baseOf(raw) {
    var u; try { u = new URL(String(raw || '')); } catch (e) { throw err('BAD_URL'); }
    if (u.protocol !== 'http:' || !LOOPBACK[u.hostname] || u.username || u.password || u.search || u.hash || !strictPath(u)) throw err('BAD_BASE');
    return u.origin + u.pathname.replace(/\\/$/, '');
  }
  function allowed(value, base, here) {
    try {
      if (!base) return false;
      var u = (value instanceof URL) ? value : new URL(String(value && value.url || value), here);
      if (u.protocol !== 'http:' || !LOOPBACK[u.hostname] || u.username || u.password || u.search || u.hash || !strictPath(u)) return false;
      return (u.origin + u.pathname.replace(/\\/$/, '')) === base || u.href.indexOf(base + '/') === 0;
    } catch (e) { return false; }
  }
  var here = 'http://127.0.0.1/';
  try { here = g.location && g.location.href || here; } catch (e) {}
  var guard = {
    state: state,
    isArmed: function () { return state.armed === true; },
    allowedBase: function () { return state.allowedBase; },
    assertArmed: function () { if (state.armed !== true) throw err('NOT_ARMED'); },
    arm: function (b) { state.allowedBase = baseOf(b); state.armed = true; },
    disarm: function () { state.armed = false; state.allowedBase = ''; },
    defaultFetch: function (input, init) {
      var raw = String((input && input.url) || input || '');
      if (state.armed !== true) { state.denied.push(raw); return Promise.reject(err('NOT_ARMED')); }
      if (!allowed(raw, state.allowedBase, here)) { state.denied.push(raw); return Promise.reject(err('URL_NOT_ALLOWED:' + raw)); }
      var next = Object.assign({}, init || {}, { redirect: 'error' });
      return native.call(g, input, next).then(function (res) {
        if (res && (res.redirected || (res.status >= 300 && res.status < 400))) throw err('REDIRECT_FORBIDDEN');
        return res;
      });
    }
  };
  g.fetch = guard.defaultFetch; g.__v6IsolationGuard = guard;
  try {
    var p = new URLSearchParams(g.location && g.location.search || '');
    g.__v6IsoParams = { isolated: p.get('isolated') || '', gw: p.get('gw') || '',
      family: p.get('family') || '', device: p.get('d') || '' };
    g.__v6IsoNavParams = new URLSearchParams({ isolated: '1', gw: g.__v6IsoParams.gw,
      family: g.__v6IsoParams.family, d: g.__v6IsoParams.device }).toString();
    // 关键（REVIEW-D）：在任何 module import 之前，参数齐全才替换 localStorage。
    // config.mjs 在导入期就会写 r5_family；缺参时原脚本保持 inert，正式存储零触碰。
    if (p.get('isolated') === '1' && p.get('family') && p.get('gw') && p.get('d')) {
      var fam = p.get('family');
      if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(fam) || fam === 'little-growth-family-001') throw err('FAMILY_FORBIDDEN');
      var store = new Map(), prefix = 'iso:' + fam + ':';
      var scoped = {
        _family: fam, _prefix: prefix,
        get length() { return store.size; },
        key: function (i) { return Array.from(store.keys())[Number(i)] || null; },
        getItem: function (k) { var f = prefix + String(k); return store.has(f) ? store.get(f) : null; },
        setItem: function (k, v) { store.set(prefix + String(k), String(v)); },
        removeItem: function (k) { store.delete(prefix + String(k)); },
        clear: function () { for (var k of Array.from(store.keys())) if (k.indexOf(prefix) === 0) store.delete(k); },
        _snapshot: function () { return Object.fromEntries(Array.from(store.entries())); }
      };
      if (!g.__v6FormalLocalStorage) g.__v6FormalLocalStorage = g.localStorage;
      g.localStorage = scoped;
    }
  } catch (e) { g.__v6IsoParams = null; g.__v6IsoParamError = String(e && e.code || e.message || e); }
})();
</script>`;

const BOOT = `<script type="module">
(async function () {
  function block(reason) { globalThis.__v6IsoBlocked = String(reason || 'ISOLATION_BLOCKED'); }
  var g = globalThis, p = g.__v6IsoParams;
  if (!p || p.isolated !== '1' || !p.gw || !p.family || !p.device) { block('ISOLATED_PARAMS_REQUIRED'); return; }
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(p.family) || p.family === 'little-growth-family-001') { block('FAMILY_FORBIDDEN'); return; }
  var gw;
  try {
    var m = await import('./r5/fragment-isolated-gateway.mjs');
    gw = m.enableIsolatedGateway({ gateway: p.gw, family: p.family });
  } catch (e) { block((e && e.code) || (e && e.message) || 'ISOLATED_GATEWAY_DENIED'); return; }
  var st;
  try {
    // 从 fixture 回读已持久化的隔离存储，再升级 classic scope 为持久 scope。
    // REVIEW-E：hydrate 失败不再静默吞掉，如实记录；首次无快照允许启动，但结果可断言。
    g.__v6IsoHydrateResults = g.__v6IsoHydrateResults || [];
    try {
      var hyd = await fetch(gw.base + '/storage/get', { method: 'POST',
        headers: { 'content-type': 'application/json', 'x-r5-device': p.device },
        body: JSON.stringify({ family_id: p.family }), redirect: 'error' });
      if (!hyd.ok) throw new Error('HYDRATE_HTTP_' + hyd.status);
      var hj = await hyd.json();
      g.__v6IsoHydrate = g.__v6IsoHydrate || {}; g.__v6IsoHydrate[p.family] = hj.storage || {};
      g.__v6IsoHydrateResults.push({ family: p.family, ok: true, keys: Object.keys(hj.storage || {}).length });
    } catch (e) {
      g.__v6IsoHydrateResults.push({ family: p.family, ok: false,
        error: String(e && e.code || e && e.message || e) });
    }
    var ps = await import('./r5/fragment-isolated-persistent-storage.mjs');
    st = ps.installPersistentScopedStorage(g, p.family);
  } catch (e) { gw.dispose(); block('SCOPED_STORAGE_FAILED:' + (e && e.message || '')); return; }
  g.__v6IsoFixture = { gateway: gw, storage: st, navParams: g.__v6IsoNavParams };
  var scripts = Array.from(document.querySelectorAll('script[data-v6-iso-orig]'));
  for (var s of scripts) {
    var real = document.createElement('script');
    var t = s.getAttribute('data-v6-iso-type');
    var src = s.getAttribute('data-v6-iso-src');
    if (t) real.type = t;
    if (src) real.src = src; else real.textContent = s.textContent;
    real.async = false;
    s.parentNode.replaceChild(real, s);
  }
  document.querySelectorAll('a[href^="./"]').forEach(function (a) {
    var u = new URL(a.getAttribute('href'), location.href);
    if (u.origin === location.origin) u.search = (u.search ? u.search + '&' : '') + g.__v6IsoNavParams;
    a.href = u.href;
  });
})();
</script>`;

// REVIEW-E：浏览器级网络闸门，覆盖 fetch/XHR/外部资源/表单/导航，而非仅入口页的 fetch guard。
// 全部可达页面都注入；connect-src 'self' 阻止向任何生产 origin 发请求。
const CSP_META = '<meta http-equiv="Content-Security-Policy" content="'
  + 'default-src \'self\' data: blob:; script-src \'self\' \'unsafe-inline\'; '
  + 'style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob:; media-src \'self\' data: blob:; '
  + 'connect-src \'self\'; form-action \'self\'; base-uri \'none\'; object-src \'none\'">';

function injectCsp(html) {
  if (/http-equiv=["']Content-Security-Policy["']/i.test(html)) return html;
  const m = html.search(/<head[^>]*>/i);
  if (m < 0) return html;
  const hc = html.indexOf('>', m) + 1;
  return html.slice(0, hc) + '\n' + CSP_META + '\n' + html.slice(hc);
}

function inject(html) {
  if (/__v6IsolationGuard/.test(html)) return html;
  let out = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (_, attrs, body) => {
    const tm = attrs.match(/type\s*=\s*["']?([^"'\s>]+)/i);
    const sm = attrs.match(/\bsrc\s*=\s*["']([^"']+)/i);
    const typ = tm ? tm[1] : '';
    // 关键：保留外部脚本 src，否则闸门放行后无法加载真实依赖（REVIEW-D 完整依赖要求）。
    return '<script type="text/plain" data-v6-iso-orig="1"'
      + (typ ? ' data-v6-iso-type="' + typ + '"' : '')
      + (sm ? ' data-v6-iso-src="' + sm[1] + '"' : '')
      + '>' + body.replace(/<\/script/gi, '<\\/script') + '</script>';
  });
  out = out.replace(/const p=new URLSearchParams\(\);const d=new URLSearchParams\(location\.search\)\.get\('d'\)/,
    "const p=new URLSearchParams(globalThis.__v6IsoNavParams||'');const d=new URLSearchParams(location.search).get('d')");
  out = out.replace(/\$\('backLink'\)\.href\s*=\s*'\.\/index\.html\?d='\s*\+\s*encodeURIComponent\(d\);/,
    "$('backLink').href='./index.html?d='+encodeURIComponent(d)+(globalThis.__v6IsoNavParams?'&'+globalThis.__v6IsoNavParams:'');");
  const hi = out.search(/<head[^>]*>/i);
  if (hi < 0) throw new Error('NO_HEAD');
  const hc = out.indexOf('>', hi) + 1;
  out = out.slice(0, hc) + '\n' + GUARD + '\n' + out.slice(hc);
  const bi = out.lastIndexOf('</body>');
  if (bi < 0) throw new Error('NO_BODY');
  out = out.slice(0, bi) + '\n' + BOOT + '\n' + out.slice(bi);
  return out;
}

fs.mkdirSync(WWW, { recursive: true });
const copyTree = (src, dst) => {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copyTree(s, d); }
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
};
copyTree(SRC, WWW);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const ENTRY_PAGES = ['index.html', 'assemble-center.html'];
const manifest = [];
for (const name of ['index.html', 'assemble-center.html']) {
  const original = fs.readFileSync(path.join(SRC, name));
  const built = injectCsp(inject(original.toString('utf8')));
  fs.writeFileSync(path.join(WWW, name), built, 'utf8');
  const i = built.indexOf('__v6IsolationGuard');
  const firstOrig = built.search(/<script\b[^>]*data-v6-iso-orig/i);
  manifest.push({
    file: name, source_sha256: sha(original), built_sha256: sha(Buffer.from(built, 'utf8')),
    source_bytes: original.length, built_bytes: Buffer.byteLength(built, 'utf8'),
    guard_before_original_scripts: i > 0 && (firstOrig < 0 || i < firstOrig),
    original_scripts_inert_until_gate: (built.match(/data-v6-iso-orig="1"/g) || []).length > 0,
    csp_network_gate: /http-equiv=["']Content-Security-Policy["']/i.test(built),
    note: 'generated artifact, NOT committed; requires ?isolated=1&gw=loopback&family=test&d=device',
  });
}
// REVIEW-E：全部可达课程/页面都套浏览器级 CSP（connect-src 'self'），
// 覆盖 XHR/外部资源/导航，不再有「原样页面」可直连生产网络。仅记 manifest，不改原脚本。
const cspPages = [];
const walkHtml = (dir, rel = '') => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const s = path.join(dir, e.name), r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) walkHtml(s, r);
    else if (e.isFile() && e.name.toLowerCase().endsWith('.html') && !ENTRY_PAGES.includes(r)) {
      const original = fs.readFileSync(s);
      const built = injectCsp(original.toString('utf8'));
      if (built !== original.toString('utf8')) fs.writeFileSync(s, built, 'utf8');
      cspPages.push({ file: r, csp_network_gate: /http-equiv=["']Content-Security-Policy["']/i.test(built),
        sha256: sha(Buffer.from(built, 'utf8')) });
    }
  }
};
walkHtml(WWW);
const deps = [];
const walk = (dir, rel = '') => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const s = path.join(dir, e.name), r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) walk(s, r);
    else if (e.isFile()) deps.push({ path: r, bytes: fs.statSync(s).size, sha256: sha(fs.readFileSync(s)) });
  }
};
walk(WWW);
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({
  generated_at: new Date().toISOString(), source: SRC, pages: manifest,
  csp_gated_pages: cspPages.length, csp_gated: cspPages,
  full_dependency_count: deps.length, full_dependency_sha256: sha(JSON.stringify(deps)),
}, null, 2), 'utf8');
console.log(JSON.stringify({ pages: manifest, csp_gated_pages: cspPages.length, full_dependency_count: deps.length }, null, 2));
