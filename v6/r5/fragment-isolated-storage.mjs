/**
 * v6/r5/fragment-isolated-storage.mjs — REVIEW-C 候选（隔离，未合并）
 *
 * 解决 REVIEW-C 指出的「隔离页须独立存储命名空间/独立 origin，不读写正式 localStorage」：
 *   - 隔离页的安装/启动阶段把 globalThis.localStorage 换成 scoped storage；
 *   - scoped storage 的 backing 是独立 Map，键统一加 iso:<family>: 前缀；
 *   - 与正式 localStorage 完全物理隔离：正式队列键、r5_family、r5_device、
 *     家长会话/凭证哨兵一律不被隔离页读写、删除或枚举到。
 *
 * 默认（非隔离）页面不 import 本模块，行为零变化。
 */
const SCOPE = 'iso:';
const stores = new Map(); // family -> Map（进程内；仅隔离测试/试玩使用）

function keyOf(family, key) {
  return SCOPE + String(family) + ':' + String(key);
}

/** 返回某个测试家庭的独立 Storage-like 对象；底层与 globalThis.localStorage 无关联。 */
export function scopedStorage(family) {
  const fam = String(family || '');
  if (!fam) throw new Error('SCOPED_STORAGE_FAMILY_REQUIRED');
  if (!stores.has(fam)) stores.set(fam, new Map());
  const backing = stores.get(fam);
  const prefix = SCOPE + fam + ':';
  return {
    _family: fam,
    _prefix: prefix,
    get length() { return backing.size; },
    key(i) { const keys = [...backing.keys()]; return keys[Number(i)] || null; },
    getItem(k) { const full = keyOf(fam, k); return backing.has(full) ? backing.get(full) : null; },
    setItem(k, v) { backing.set(keyOf(fam, k), String(v)); },
    removeItem(k) { backing.delete(keyOf(fam, k)); },
    clear() { backing.clear(); },
  };
}

/** 只读快照，供测试断言命名空间边界（不提供写入口）。 */
export function inspectScopedStorage(family) {
  const fam = String(family || '');
  const backing = stores.get(fam) || new Map();
  const prefix = SCOPE + fam + ':';
  const keys = [...backing.keys()].filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length));
  const snapshot = {};
  for (const k of keys) snapshot[k] = backing.get(prefix + k);
  return { family: fam, keys, snapshot, foreignKeys: [...backing.keys()].filter(k => !k.startsWith(prefix)) };
}

/**
 * 把 target.localStorage 临时替换为 scoped storage；返回 restore()。
 * restore 幂等，stop 后一定恢复正式 localStorage 引用。
 */
export function installScopedStorage(target, family) {
  const previous = target.localStorage;
  const scoped = scopedStorage(family);
  target.localStorage = scoped;
  let restored = false;
  return {
    family: scoped._family,
    storage: scoped,
    restore() {
      if (restored) return;
      restored = true;
      if (target.localStorage !== scoped) return;
      // 若 classic inline guard 已保存正式存储引用，stop 必须恢复「正式」localStorage，
      // 而不是恢复 classic guard 安装的那个隔离 store（否则 stop 后仍残留隔离存储）。
      target.localStorage = target.__v6FormalLocalStorage || previous;
    },
  };
}

/** 仅供隔离测试复位，避免跨场景残留。 */
export function resetScopedStores() { stores.clear(); }
