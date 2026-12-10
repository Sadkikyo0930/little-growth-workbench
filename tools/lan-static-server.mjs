#!/usr/bin/env node
/**
 * 局域网隔离静态服务（测试侧共用模块）
 *
 * 响应 SUPERVISOR-CLOSEOUT-REVIEW-7580021639（`7581049666`）第 1 项：
 *   「ICE / V6 两个 LAN 静态服务改显式白名单 + 真实路径边界（非字符串 startsWith）
 *     + 拒绝 .git/配置/非媒体文件」。
 *
 * 旧实现的两个真实缺陷（本模块即为修复）：
 *   1. `path.resolve(f).startsWith(root)` 是**字符串前缀**判断：`/repo/docs` 的兄弟目录
 *      `/repo/docs_secret/...` 同样以 `/repo/docs` 开头 → 越界可读；`..` 段只是被
 *      normalize 掉，判断依据仍是字符串，不是「相对路径不逃逸」。
 *   2. 以仓库根为站点根 → `.git/`、`package.json`、`tools/*.mjs`、`tests/` 全在可读范围，
 *      无扩展名白名单、无目录列表拦截。
 *
 * 本模块的口径（全部可在 tools/*-lan-boundary-probe.mjs 里逐条实测）：
 *   · 只服务**显式挂载**的前缀（mount），未挂载一律 404；
 *   · 路径边界用 `path.relative()` 判定：结果不得为空、不得以 `..` 开头、不得是绝对路径；
 *   · 任何段以 `.` 开头（`.git`/`.env`/`.npmrc`/`.`/`..`）一律拒绝；
 *   · 扩展名白名单（每个 mount 可各自指定）；非白名单扩展 403；
 *   · 可给 `files` 显式文件清单（如证据媒体）：清单外一律 404，连路径解析都不做；
 *   · 只发普通文件（stat.isFile），不发目录、不列目录、**不跟随符号链接/Windows junction 到界外**；
 *   · 只接受 GET/HEAD；其余 405；
 *   · 每次请求都记入 log（含状态与拒绝原因），供「零外发/零越界」证据使用。
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

/** 通用可服务扩展名（各 mount 可再收窄）。刻意不含 .map/.ts/.md/.yml/.toml/.ini/.log。 */
export const WEB_EXTS = Object.freeze([
  '.html', '.htm', '.js', '.mjs', '.css', '.json', '.webmanifest',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico',
  '.mp4', '.webm', '.mp3', '.m4a', '.ogg',
  '.woff', '.woff2', '.ttf', '.otf',
  '.glb', '.gltf', '.bin', '.ktx2', '.hdr', '.wasm', '.txt',
]);

/** 永远拒绝的文件名（即使挂在白名单目录里）。 */
export const DENY_NAMES = Object.freeze([
  '.git', '.gitignore', '.gitattributes', '.env', '.npmrc', '.yarnrc', '.netrc',
  'package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock',
  'tsconfig.json', 'jsconfig.json', 'credentials.json', 'secrets.json',
]);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream', '.ktx2': 'image/ktx2', '.hdr': 'image/vnd.radiance',
  '.wasm': 'application/wasm',
};

/** 真实路径（解析符号链接 / Windows junction / 8.3 短名）；不可解析返回 null。 */
export function realpathOrNull(p) {
  try {
    return fs.realpathSync.native ? fs.realpathSync.native(p) : fs.realpathSync(p);
  } catch { return null; }
}

/**
 * 真实路径边界（SUPERVISOR 7582756843 要求的最小修复）：
 *   词法层（`path.relative`）**必须**同时通过，且目标**必须**能解析出真实路径，
 *   其真实路径相对「挂载根的真实路径」也不得逃逸 —— 这样界外符号链接 / Windows junction
 *   即使用普通文件名挂在白名单目录里，也会被拒。返回 {abs, reason}：
 *     · reason='PATH_OUTSIDE_ROOT'：词法或真实路径越界（含指向界外的链接）
 *     · reason='NOT_FOUND'：目标不存在/不可解析（不区分「不存在」与「断链」，避免信息泄露）
 */
export function resolveWithinStatus(rootDir, relPath) {
  const outside = {abs: null, reason: 'PATH_OUTSIDE_ROOT'};
  if (typeof relPath !== 'string') return outside;
  if (relPath.includes('\0')) return outside;
  const raw = relPath.replace(/\\/g, '/');
  if (raw.split('/').some(seg => seg === '..')) return outside;        // 显式拒绝上跳段
  const rel = raw.replace(/^\/+/, '');
  if (rel === '') return outside;                                     // 目录本身：不列目录
  const segments = rel.split('/').filter(s => s.length > 0);
  if (segments.length === 0) return outside;
  for (const seg of segments) {
    if (seg.startsWith('.')) return outside;                          // .git / .env / . 等
    if (DENY_NAMES.includes(seg.toLowerCase())) return outside;        // 配置与凭据文件名
  }
  const lexicalRoot = path.resolve(rootDir);
  const abs = path.resolve(lexicalRoot, segments.join(path.sep));
  const relative = path.relative(lexicalRoot, abs);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) return outside;
  const realRoot = realpathOrNull(lexicalRoot);
  if (!realRoot) return outside;
  const realAbs = realpathOrNull(abs);
  if (!realAbs) return {abs: null, reason: 'NOT_FOUND'};
  const realRel = path.relative(realRoot, realAbs);
  if (realRel === '' || realRel.startsWith('..') || path.isAbsolute(realRel)) return outside;
  // 逐段复核：祖先目录若是指向界外的链接，其真实路径已在上一步暴露；再确认最终段也是普通文件。
  return {abs: realAbs, reason: null};
}

/** 兼容旧调用：只返回 abs（越界/不可解析一律 null）。 */
export function resolveWithin(rootDir, relPath) {
  return resolveWithinStatus(rootDir, relPath).abs;
}

function extOf(file) {
  return path.extname(file).toLowerCase();
}

function sendPlain(res, status, text, extra) {
  res.writeHead(status, Object.assign({
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  }, extra || {}));
  res.end(text);
}

function serveFile(req, res, file, log, meta, transform) {
  let st;
  try { st = fs.statSync(file); } catch { return sendPlain(res, 404, 'NOT_FOUND'); }
  if (!st.isFile()) return sendPlain(res, 404, 'NOT_FOUND');           // 目录不列
  const type = MIME[extOf(file)] || 'application/octet-stream';
  const head = {
    'content-type': type, 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes',
  };
  let buf;
  try { buf = fs.readFileSync(file); } catch { return sendPlain(res, 404, 'NOT_FOUND'); }
  // HTML 注入（仅测试侧入口用：给老板手机试玩预置隔离课程状态与提示条）。二进制文件不走这里。
  if (typeof transform === 'function' && type.indexOf('text/html') === 0) {
    try { buf = Buffer.from(transform(buf.toString('utf8'), meta && meta.path), 'utf8'); }
    catch { /* 注入失败就按原文返回，不阻断页面 */ }
  }
  if (type === 'video/mp4' && req.headers.range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range).trim());
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
      if (start <= end && start < buf.length) {
        res.writeHead(206, Object.assign({}, head, {
          'content-range': `bytes ${start}-${end}/${buf.length}`,
          'content-length': end - start + 1,
        }));
        res.end(req.method === 'HEAD' ? undefined : buf.subarray(start, end + 1));
        log.push(Object.assign({status: 206, bytes: end - start + 1}, meta));
        return;
      }
    }
    res.writeHead(416, Object.assign({}, head, {'content-range': `bytes */${buf.length}`}));
    res.end();
    log.push(Object.assign({status: 416, bytes: 0}, meta));
    return;
  }
  res.writeHead(200, Object.assign({}, head, {'content-length': buf.length}));
  res.end(req.method === 'HEAD' ? undefined : buf);
  log.push(Object.assign({status: 200, bytes: buf.length}, meta));
}

/**
 * 建立静态服务。
 * @param {object} opts
 * @param {Array<{prefix:string, dir:string, exts?:string[], files?:string[]|Set<string>, index?:string}>} opts.mounts
 *        显式挂载表。prefix 必须以 '/' 开头且以 '/' 结尾（根挂载用 '/'）。
 * @param {Array<{path:string, handler:(req,res)=>any}>} [opts.routes] 精确路由（如 /media/ 索引页）
 * @param {(req,res,info)=>boolean} [opts.onRequest] 返回 true 表示已处理
 */
export function createLanStaticServer(opts) {
  const mounts = (opts.mounts || []).map(m => {
    const lexical = path.resolve(m.dir);
    return {
      prefix: m.prefix.endsWith('/') ? m.prefix : m.prefix + '/',
      dir: realpathOrNull(lexical) || lexical,
      exts: m.exts ? m.exts.map(e => e.toLowerCase()) : null,
      files: m.files ? new Set(Array.from(m.files).map(f => f.replace(/\\/g, '/'))) : null,
      index: m.index || 'index.html',
    };
  }).sort((a, b) => b.prefix.length - a.prefix.length);
  const routes = opts.routes || [];
  const baseHeaders = opts.headers || {};
  const log = [];
  const stats = {requests: 0, denied: 0, served: 0, bytes: 0};

  const handler = (req, res) => {
    stats.requests += 1;
    for (const k of Object.keys(baseHeaders)) res.setHeader(k, baseHeaders[k]);
    const method = req.method || 'GET';
    const rawPath = (req.url || '/').split('?')[0];
    const meta = {t: Date.now(), method, path: rawPath};

    if (method !== 'GET' && method !== 'HEAD') {
      stats.denied += 1;
      log.push(Object.assign({status: 405, reason: 'METHOD_NOT_ALLOWED', bytes: 0}, meta));
      return sendPlain(res, 405, 'METHOD_NOT_ALLOWED', {allow: 'GET, HEAD'});
    }
    if (rawPath.includes('\0')) {
      stats.denied += 1;
      log.push(Object.assign({status: 400, reason: 'NUL_IN_PATH', bytes: 0}, meta));
      return sendPlain(res, 400, 'BAD_PATH');
    }
    let p;
    try { p = decodeURIComponent(rawPath); } catch {
      stats.denied += 1;
      log.push(Object.assign({status: 400, reason: 'BAD_ENCODING', bytes: 0}, meta));
      return sendPlain(res, 400, 'BAD_ENCODING');
    }
    if (p.includes('\0') || p.includes('\\')) {
      stats.denied += 1;
      log.push(Object.assign({status: 400, reason: 'BAD_CHARS', bytes: 0}, meta));
      return sendPlain(res, 400, 'BAD_PATH');
    }

    const exact = routes.find(r => r.path === p);
    if (exact) {
      stats.served += 1;
      log.push(Object.assign({status: 200, reason: 'ROUTE', bytes: 0}, meta));
      return exact.handler(req, res);
    }

    const mount = mounts.find(m => m.prefix === '/' ? p === '/' || p.startsWith('/') : (p === m.prefix.slice(0, -1) || p.startsWith(m.prefix)));
    if (!mount) {
      stats.denied += 1;
      log.push(Object.assign({status: 404, reason: 'NOT_MOUNTED', bytes: 0}, meta));
      return sendPlain(res, 404, 'NOT_MOUNTED');
    }

    let rel = p.slice(mount.prefix === '/' ? 1 : mount.prefix.length);
    if (rel === '' || rel.endsWith('/')) rel += mount.index;

    if (mount.files) {
      const key = rel.replace(/^\/+/, '');
      if (!mount.files.has(key)) {
        stats.denied += 1;
        log.push(Object.assign({status: 404, reason: 'NOT_IN_WHITELIST', bytes: 0}, meta));
        return sendPlain(res, 404, 'NOT_IN_WHITELIST');
      }
    }
    const resolved = resolveWithinStatus(mount.dir, rel);
    if (!resolved.abs) {
      const notFound = resolved.reason === 'NOT_FOUND';
      stats.denied += 1;
      log.push(Object.assign({status: notFound ? 404 : 403,
        reason: notFound ? 'NOT_FOUND' : 'PATH_OUTSIDE_ROOT', bytes: 0}, meta));
      return sendPlain(res, notFound ? 404 : 403, notFound ? 'NOT_FOUND' : 'PATH_OUTSIDE_ROOT');
    }
    const file = resolved.abs;
    if (mount.exts && !mount.exts.includes(extOf(file))) {
      // 先判存在与类型：目录/不存在一律 404，避免把「目录存在性」当信息泄露；
      // 只有确实存在的普通文件才按扩展名白名单判 403。
      let st = null;
      try { st = fs.statSync(file); } catch { st = null; }
      if (!st) {
        stats.denied += 1;
        log.push(Object.assign({status: 404, reason: 'NOT_FOUND', bytes: 0}, meta));
        return sendPlain(res, 404, 'NOT_FOUND');
      }
      if (st.isDirectory()) {
        stats.denied += 1;
        log.push(Object.assign({status: 404, reason: 'IS_DIRECTORY', bytes: 0}, meta));
        return sendPlain(res, 404, 'NOT_FOUND');
      }
      stats.denied += 1;
      log.push(Object.assign({status: 403, reason: 'EXT_NOT_ALLOWED', bytes: 0}, meta));
      return sendPlain(res, 403, 'EXT_NOT_ALLOWED');
    }
    const before = log.length;
    serveFile(req, res, file, log, Object.assign({mount: mount.prefix}, meta), opts.htmlTransform);
    if (log.length > before) {
      const rec = log[log.length - 1];
      stats.bytes += rec.bytes || 0;
      if ((rec.status || 0) >= 400) stats.denied += 1; else stats.served += 1;
    }
  };

  const server = http.createServer(handler);
  server.on('clientError', (err, socket) => { try { socket.destroy(); } catch { /* ignore */ } });

  return {server, handler, mounts, log, stats};
}

/** 起服务并返回实际端口。 */
export function listen(server, host, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server.address().port));
  });
}

/** 列出本机非回环 IPv4（仅用于打印局域网地址，不做任何监听决策）。 */
export function lanIPv4(osmod) {
  const out = [];
  const os = osmod || null;
  const nets = os ? os.networkInterfaces() : {};
  for (const list of Object.values(nets)) {
    for (const ni of list || []) {
      if (ni && ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}
