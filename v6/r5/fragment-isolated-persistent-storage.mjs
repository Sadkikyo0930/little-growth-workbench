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
  let seq = 0;
  const writeThrough = (op, k, v) => {
    const rec = { family: fam, op, key: String(k), value: v == null ? null : String(v), at: Date.now(), seq: ++seq };
    writes.push(rec);
    const gw = target.__v6IsolationGuard;
    // 只在隔离网关 arm 时回写 fixture；没有网关（纯单元测试）不影响本地语义。
    if (gw && gw.isArmed && gw.isArmed()) {
      const base = gw.allowedBase && gw.allowedBase();
      if (base) {
        // REVIEW-D：回写同样走隔离网关白名单，必须带虚拟设备凭证（fixture 严格校验 identity）。
        let device = '';
        try { device = new URLSearchParams(target.location && target.location.search || '').get('d') || ''; } catch { /* noop */ }
        Promise.resolve(target.fetch(base + '/storage/set', {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-r5-device': device },
          body: JSON.stringify({ ...rec, family_id: fam }), redirect: 'error',
        })).then((res) => {
          writeResults.push({ seq: rec.seq, key: rec.key, op: rec.op, ok: !!(res && res.ok) });
        }).catch((e) => {
          // 不吞错：如实记录失败原因；内存值仍保留（fail-safe，不伪造成功）。
          writeResults.push({ seq: rec.seq, key: rec.key, op: rec.op, ok: false,
            error: String(e && e.code || e && e.message || e) });
        });
      }
    }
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
