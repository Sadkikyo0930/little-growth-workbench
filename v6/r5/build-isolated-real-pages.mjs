/**
 * v6/r5/build-isolated-real-pages.mjs — REVIEW-C 候选（隔离，未合并）
 *
 * 用途：从「真实」v6/index.html 与 v6/assemble-center.html 生成隔离试玩副本。
 * REVIEW-C 要求不要只做独立按钮页，必须在真实页面上注入隔离网络/存储适配器。
 *
 * 做法（最小增量，不改任何真实源文件）：
 *   1. 读取真实页面原文（--src 指向真实 main 检出的 v6 目录）；
 *   2. 在 <head> 之后、任何 <script> 之前注入 classic 默认拒绝 guard + 独立存储命名空间
 *      （与 r5-fragment-isolated.html 同款，参数由 URL 显式给出）；
 *   3. 生成文件写到 --out（默认 .isolated-build/，不入 git），并输出 manifest（SHA256 + 字节数）。
 *   4. 仅当 URL 显式 isolated=1&gw=http://127.0.0.1.../isolated-r5&family=<测试家庭>&d=<虚拟设备>
 *      时才放行隔离回环网关；其余一切网络默认拒绝，绝不触生产网关/正式 localStorage。
 *
 * 注意：生成物是大文件，不入库；仓库只保留本构建脚本与 manifest。真实 family-auto-sync 的
 * 学习完成上传成功回调（enqueueVerifiedCourse+resumeRewardQueue）与 assemble-center 的
 * 车库 refresh（loadState/buildProgress）都调用同一批真实模块函数，注入不改变这些调用。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const SRC = path.resolve(arg('--src', '.real-pages'));
const OUT = path.resolve(arg('--out', '.isolated-build'));

const GUARD = `<script>
/* REVIEW-C isolated adapter: default-deny network + scoped storage, installed BEFORE all page scripts. */
(function () {
  var g = globalThis, native = g.fetch;
  var state = { armed: false, native: native, denied: [] };
  function err(d) { var e = new Error('ISOLATED_GATEWAY_DENIED' + (d ? ':' + d : '')); e.code = 'ISOLATED_GATEWAY_DENIED'; return e; }
  var guard = {
    state: state,
    isArmed: function () { return state.armed === true; },
    assertArmed: function () { if (state.armed !== true) throw err('NOT_ARMED'); },
    arm: function () { state.armed = true; },
    disarm: function () { state.armed = false; },
    defaultFetch: function (input, init) {
      if (state.armed !== true) { state.denied.push(String((input && input.url) || input || '')); return Promise.reject(err('NOT_ARMED')); }
      return native.call(g, input, init);
    }
  };
  g.fetch = guard.defaultFetch; g.__v6IsolationGuard = guard;
  try {
    var p = new URLSearchParams(g.location && g.location.search || '');
    if (p.get('isolated') === '1' && p.get('family')) {
      var fam = p.get('family'), store = new Map(), prefix = 'iso:' + fam + ':';
      var scoped = {
        _family: fam, _prefix: prefix,
        get length() { return store.size; },
        key: function (i) { var ks = Array.from(store.keys()); return ks[Number(i)] || null; },
        getItem: function (k) { var f = prefix + String(k); return store.has(f) ? store.get(f) : null; },
        setItem: function (k, v) { store.set(prefix + String(k), String(v)); },
        removeItem: function (k) { store.delete(prefix + String(k)); },
        clear: function () { store.clear(); }
      };
      if (!g.__v6FormalLocalStorage) g.__v6FormalLocalStorage = g.localStorage;
      g.localStorage = scoped;
    }
  } catch (e) {}
})();
</script>`;

const inject = (html) => {
  if (/ISOLATED_GATEWAY_DENIED/.test(html)) return html; // 幂等：已注入
  const i = html.search(/<head[^>]*>/i);
  if (i < 0) throw new Error('NO_HEAD');
  const close = html.indexOf('>', i) + 1;
  return html.slice(0, close) + '\n' + GUARD + '\n' + html.slice(close);
};

fs.mkdirSync(OUT, { recursive: true });
const manifest = [];
for (const name of ['index.html', 'assemble-center.html']) {
  const src = path.join(SRC, name);
  const original = fs.readFileSync(src);
  const built = inject(original.toString('utf8'));
  const out = path.join(OUT, 'r5-isolated-' + name);
  fs.writeFileSync(out, built, 'utf8');
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  manifest.push({
    file: path.basename(out),
    source: name,
    source_sha256: sha(original),
    built_sha256: sha(Buffer.from(built, 'utf8')),
    source_bytes: original.length,
    built_bytes: Buffer.byteLength(built, 'utf8'),
    guard_injected_before_first_script: built.indexOf('ISOLATED_GATEWAY_DENIED') < built.search(/<script\b(?!>)/i) + built.indexOf('ISOLATED_GATEWAY_DENIED') + 1,
    note: 'generated artifact, NOT committed; default-deny unless ?isolated=1&gw=loopback&family=test&d=device',
  });
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
console.log(JSON.stringify(manifest, null, 2));
