/**
 * v6/r5/fragment-isolated-persistent-storage.mjs — REVIEW-H 候选（隔离，未合并）
 *
 * 解决链：
 *   REVIEW-D：Map 跨页面/刷新不持久 → 从 __v6IsoHydrate 快照恢复，write-through 到隔离网关。
 *   REVIEW-G：hydrate 失败阻断启动；seq 单调确认屏障；写失败重试 maxRetry。
 *   REVIEW-H（本轮）：
 *     1. doWrite 必须 return Promise 链——此前 queue.then(() => doWrite(rec,0)) 的 doWrite 无返回，
 *        链立即结束、所谓串行无效；本轮 doWrite return Promise.resolve(...).then().catch()。
 *     2. 实际确认响应校验——解析响应体 confirmedSeq/status，确认后才落 confirmed；
 *        响应丢失（无 body / 网络抖动）按 id 幂等重试，不当成功。
 *     3. 隔离持久 outbox——待确认写记录落 backing（iso:<family>:__v6IsoOutbox），随 hydrate 恢复；
 *        install 时重放未确认记录，重启/刷新后仍可继续；同 id 重试服务端幂等确认。
 *     4. 避免家庭全局时间戳 seq 跨设备互相拒绝——seq 基准按 device 维度给定（__v6IsoSeqBase[device]），
 *        服务端按 device 隔离 confirmedSeq，不同设备不共享单调计数。
 *
 * REVIEW-I（本轮，7483217015）：
 *   - saveOutbox 此前只 backing.set（内存 Map），重启测试靠手工注入旧 Map 冒充持久化。
 *     本轮 outbox 改走【隔离专属持久介质】opts.durable（read/write 同步落盘），
 *     键按家庭+设备隔离 iso:<family>:<device>:__v6IsoOutbox，写前落盘（write-through）：
 *     先 durable.setItem 再发网络写。无 durable 时退回内存 backing（纯单元测试），
 *     但真实重启/持久测试必须注入文件/存储级 durable，不得手工注入 Map。
 *   - 同一 event id 不同 payload 由 fixture 服务端拒绝（ID_PAYLOAD_CONFLICT），不重复入账。
 *
 * 键前缀 iso:<family>:，正式 localStorage 全程零触碰；失败不吞、不伪造成功；不写生产。
 * 仅隔离 fixture 使用；生产页面不 import 本模块。
 */
const SCOPE = 'iso:';
const keyOf = (family, key) => SCOPE + String(family) + ':' + String(key);
const OUTBOX = '__v6IsoOutbox';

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
  const early = previous && previous._family === fam && previous._snapshot ? previous._snapshot() : {};
  const backing = new Map(Object.entries({ ...early, ...hydrate }));
  const writes = target.__v6IsoWrites || (target.__v6IsoWrites = []);

  const writeResults = target.__v6IsoWriteResults || (target.__v6IsoWriteResults = []);
  // REVIEW-H #4: seq 基准按 device 维度；不同设备各自单调，互不拒绝。
  let device = '';
  try { device = new URLSearchParams(target.location && target.location.search || '').get('d') || ''; } catch { /* noop */ }
  const baseKey = '__v6IsoSeqBase_' + device;
  const seqBase = target.__v6IsoSeqBase && target.__v6IsoSeqBase[device];
  let seq = Number(target[baseKey]) || Number(seqBase || 0) || Date.now();
  const MAX_RETRY = opts.maxRetry === undefined ? 2 : opts.maxRetry;

  // REVIEW-I: 隔离专属持久介质（按家庭+设备隔离），写前落盘；无 durable 时退回内存 backing（仅纯单测）。
  // REVIEW-J: requireDurable=true（真实隔离启动入口强制）时，缺 durable 立即抛错阻断启动——
  // 不再静默退回内存：没有持久介质的隔离运行会让 outbox/碎片记录在刷新后丢失，必须失败关闭。
  const requireDurable = opts.requireDurable === true;
  const durable = opts.durable || null;
  if (requireDurable && !(durable && typeof durable.getItem === 'function' && typeof durable.setItem === 'function'))
    throw new Error('DURABLE_REQUIRED_BOOT_BLOCKED: 隔离持久介质缺失，拒绝以内存模式启动');
  const durableKey = SCOPE + fam + ':' + (device || 'nodev') + ':' + OUTBOX;
  const durableGet = durable && typeof durable.getItem === 'function'
    ? (k) => durable.getItem(k) : null;
  const durableSet = durable && typeof durable.setItem === 'function'
    ? (k, v) => durable.setItem(k, v) : null;
  const outboxKey = keyOf(fam, OUTBOX);
  const readRows = (raw) => { try { const a = JSON.parse(raw || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
  const loadOutbox = () => {
    // 持久介质优先；其次内存 backing（兼容 hydrate 快照/旧单测）；都不在则空。
    if (durableGet) { const raw = durableGet(durableKey); if (raw !== null && raw !== undefined) return readRows(raw); }
    return readRows(backing.get(outboxKey));
  };
  // 写前落盘：先写 durable（同步持久化），再写内存镜像；durable 写入失败直接抛（不吞、不伪造成功）。
  const saveOutbox = (rows) => {
    const raw = JSON.stringify(rows);
    if (durableSet) durableSet(durableKey, raw);
    backing.set(outboxKey, raw);
    return rows;
  };
  const markConfirmed = (id) => {
    saveOutbox(loadOutbox().map(r => r.id === id ? { ...r, confirmed: true, confirmedAt: Date.now() } : r));
  };

  // REVIEW-H #1/#2: doWrite 返回真实 Promise 链；校验确认响应；失败按 id 幂等重试。
  const doWrite = (rec, attempt) => {
    const gw = target.__v6IsolationGuard;
    if (!gw || !gw.isArmed || !gw.isArmed()) return Promise.resolve(null); // 纯单元测试无网关
    const base = gw.allowedBase && gw.allowedBase();
    if (!base) return Promise.resolve(null);
    return Promise.resolve(target.fetch(base + '/storage/set', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-r5-device': device },
      body: JSON.stringify({ ...rec, family_id: fam, seq: rec.seq, id: rec.id, device }), redirect: 'error',
    })).then(async (res) => {
      if (!res || !res.ok) throw new Error('HTTP_' + (res && res.status));
      // 实际确认响应校验：解析 confirmedSeq/status；无 body 视为响应丢失，按 id 重试。
      let body = null;
      if (typeof res.json === 'function') { try { body = await res.json(); } catch { body = null; } }
      if (!body || body.status === 'ERROR') throw new Error((body && body.error) || 'CONFIRM_RESPONSE_LOST');
      if (Number(body.confirmedSeq) < Number(rec.seq) && body.duplicate !== true) {
        throw new Error('CONFIRM_SEQ_BEHIND:' + body.confirmedSeq + '<' + rec.seq);
      }
      writeResults.push({ seq: rec.seq, id: rec.id, key: rec.key, op: rec.op, ok: true,
        confirmedSeq: Number(body.confirmedSeq), duplicate: body.duplicate === true, attempt });
      markConfirmed(rec.id);
    }).catch((e) => {
      const err = String(e && e.code || e && e.message || e);
      if (attempt < MAX_RETRY) return doWrite(rec, attempt + 1); // 同 id 重试，服务端幂等
      writeResults.push({ seq: rec.seq, id: rec.id, key: rec.key, op: rec.op, ok: false, error: err,
        attempt, permanent: true });
    });
  };
  // REVIEW-H #1: 串行链——doWrite 返回 Promise 后，链真正串行（此前立即结束）。
  const chain = (rec) => {
    const queue = target.__v6IsoWriteChain || (target.__v6IsoWriteChain = Promise.resolve());
    target.__v6IsoWriteChain = queue.then(() => doWrite(rec, 0));
    return target.__v6IsoWriteChain;
  };
  const writeThrough = (op, k, v) => {
    const rec = { id: [fam, device || 'nodev', ++seq].join(':'), family: fam, device, op,
      key: String(k), value: v == null ? null : String(v), at: Date.now(), seq, confirmed: false };
    // REVIEW-I: 稳定 payload 指纹随记录落盘，服务端按 id 校验一致；同 id 不同 payload 拒绝。
    const stable = (x) => (x && typeof x === 'object' && !Array.isArray(x))
      ? '{' + Object.keys(x).sort().map(kk => JSON.stringify(kk) + ':' + stable(x[kk])).join(',') + '}'
      : JSON.stringify(x);
    rec.fingerprint = stable({ op, key: rec.key, value: rec.value, family: fam });
    target[baseKey] = seq;
    writes.push(rec);
    saveOutbox([...loadOutbox(), rec]);
    return chain(rec);
  };

  const scoped = {
    _family: fam, _prefix: prefix, _backing: backing,
    get length() { return [...backing.keys()].filter(k => k.startsWith(prefix) && k !== outboxKey).length; },
    key(i) { return [...backing.keys()].filter(k => k.startsWith(prefix) && k !== outboxKey)[Number(i)] || null; },
    getItem(k) { const f = keyOf(fam, k); return backing.has(f) ? backing.get(f) : null; },
    setItem(k, v) { const f = keyOf(fam, k); const s = String(v); backing.set(f, s); writeThrough('set', f, s); },
    removeItem(k) { const f = keyOf(fam, k); backing.delete(f); writeThrough('remove', f, null); },
    clear() { for (const k of [...backing.keys()]) if (k.startsWith(prefix) && k !== outboxKey) backing.delete(k); writeThrough('clear', prefix, null); },
  };
  if (!target.__v6FormalLocalStorage) target.__v6FormalLocalStorage = previous;
  target.localStorage = scoped;
  let restored = false;
  // REVIEW-H #3: 安装后重放未确认 outbox（刷新/重启续跑）。
  const replay = () => {
    const pending = loadOutbox().filter(r => !r.confirmed);
    for (const r of pending) chain({ ...r, confirmed: false });
    return pending.length;
  };
  return {
    family: fam, device, durableKey, storage: scoped, outbox: loadOutbox, replay,
    snapshot() { return Object.fromEntries([...backing.entries()].filter(([k]) => k.startsWith(prefix))); },
    restore() {
      if (restored) return;
      restored = true;
      if (target.localStorage === scoped) target.localStorage = target.__v6FormalLocalStorage || previous;
    },
  };
}
