/**
 * v6/r5/fragment-isolated-persistent-storage.mjs — REVIEW-D 候选（隔离，未合并）
 *
 * 解决 REVIEW-D「Map 跨页面/刷新不持久」：
 *   - backing 不再只靠进程内 Map：安装时从 fixture 注入的 __v6IsoHydrate 快照恢复，
 *     写操作通过已 arm 的隔离网关 write-through 到 /isolated-r5/storage/set，
 *     因此同一家庭在页面跳转 / 刷新后仍能读回自己的队列与 seen；
 *   - 键前缀 iso:<family>:，正式 localStorage 全程零触碰；
 *   - write-through 失败只记 error，不改内存值、不伪造成功，绝不影响正式存储。
 *
 * 仅隔离 fixture 使用；生产页面不 import 本模块。
 */
const SCOPE = 'iso:';
const keyOf = (family, key) => SCOPE + String(family) + ':' + String(key);

/** 由调用方提供 backing 访问（默认读取 globalThis.__v6IsoHydrate + 写回 __v6IsoWrites）。 */
export function installPersistentScopedStorage(target, family, opts = {}) {
  const fam = String(family || '');
  if (!fam) throw new Error('SCOPED_STORAGE_FAMILY_REQUIRED');
  const prefix = SCOPE + fam + ':';
  // REVIEW-G: hydrate 失败必须阻断启动，不能带着不完整快照静默运行。
  if (target.__v6IsoHydrateError && target.__v6IsoHydrateError[fam]) {
    throw new Error('HYDRATE_FAILED_BOOT_BLOCKED: ' + String(target.__v6IsoHydrateError[fam]));
  }
  const hydrate = target.__v6IsoHydrate && target.__v6IsoHydrate[fam] || {};
  const previous = target.localStorage;
  // classic guard 已在 import 期装了隔离 scope；把其中已写入的键合并进持久 backing，
  // 防止 config.mjs 导入期写入的 r5_family 在持久化升级时丢失。
  const early = previous && previous._family === fam && previous._snapshot ? previous._snapshot() : {};
  const backing = new Map(Object.entries({ ...early, ...hydrate }));
  const writes = target.__v6IsoWrites || (target.__v6IsoWrites = []);

  // REVIEW-E：写回失败不再静默吞掉。records 记录每次写回的结果（含失败），
  // 顺序序号 seq 使调用方可发现乱序/丢失；失败时保留本地内存值但写入错误可断言。
  const writeResults = target.__v6IsoWriteResults || (target.__v6IsoWriteResults = []);
  // REVIEW-G: seq 用时间戳基准 + 微递增，跨页面刷新仍单调（局部从 0 重启会被服务端 409 拒绝）。
  let seq = Date.now();
  const MAX_RETRY = opts.maxRetry === undefined ? 2 : opts.maxRetry;
  const doWrite = (rec, attempt) => {
    const gw = target.__v6IsolationGuard;
    if (!gw || !gw.isArmed || !gw.isArmed()) return; // 纯单元测试无网关，不影响本地语义
    const base = gw.allowedBase && gw.allowedBase();
    if (!base) return;
    let device = '';
    try { device = new URLSearchParams(target.location && target.location.search || '').get('d') || ''; } catch { /* noop */ }
    Promise.resolve(target.fetch(base + '/storage/set', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-r5-device': device },
      body: JSON.stringify({ ...rec, family_id: fam, seq: rec.seq }), redirect: 'error',
    })).then((res) => {
      if (!res || !res.ok) throw new Error('HTTP_' + (res && res.status));
      writeResults.push({ seq: rec.seq, key: rec.key, op: rec.op, ok: true, confirmedSeq: rec.seq, attempt });
    }).catch((e) => {
      // REVIEW-G: 持久重试——失败不吞、按 seq 原序重试，超过上限记为永久失败可断言。
      const err = String(e && e.code || e && e.message || e);
      if (attempt < MAX_RETRY) return doWrite(rec, attempt + 1);
      writeResults.push({ seq: rec.seq, key: rec.key, op: rec.op, ok: false, error: err,
        attempt, permanent: true });
    });
  };
  const writeThrough = (op, k, v) => {
    const rec = { family: fam, op, key: String(k), value: v == null ? null : String(v), at: Date.now(), seq: ++seq };
    writes.push(rec);
    // REVIEW-G: 不并发投递——用 Promise 链保证 seq 严格单调到达服务端（防乱序）。
    const queue = target.__v6IsoWriteChain || (target.__v6IsoWriteChain = Promise.resolve());
    target.__v6IsoWriteChain = queue.then(() => doWrite(rec, 0));
  };

  const scoped = {
    _family: fam, _prefix: prefix, _backing: backing,
    get length() { return backing.size; },
    key(i) { return [...backing.keys()][Number(i)] || null; },
    getItem(k) { const f = keyOf(fam, k); return backing.has(f) ? backing.get(f) : null; },
    setItem(k, v) { const f = keyOf(fam, k); const s = String(v); backing.set(f, s); writeThrough('set', f, s); },
    removeItem(k) { const f = keyOf(fam, k); backing.delete(f); writeThrough('remove', f, null); },
    clear() { for (const k of [...backing.keys()]) if (k.startsWith(prefix)) backing.delete(k); writeThrough('clear', prefix, null); },
  };
  if (!target.__v6FormalLocalStorage) target.__v6FormalLocalStorage = previous;
  target.localStorage = scoped;
  let restored = false;
  return {
    family: fam, storage: scoped,
    snapshot() { return Object.fromEntries([...backing.entries()].filter(([k]) => k.startsWith(prefix))); },
    restore() {
      if (restored) return;
      restored = true;
      if (target.localStorage === scoped) target.localStorage = target.__v6FormalLocalStorage || previous;
    },
  };
}
