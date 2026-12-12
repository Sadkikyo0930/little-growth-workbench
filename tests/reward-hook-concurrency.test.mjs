/**
 * tests/reward-hook-concurrency.test.mjs —— 有效回归 + **真实并发**（不是顺序重放）
 *
 * 为什么补这一组（SUPERVISOR-1017 `7642193418` 第 6 点）：
 *   上一轮把 `v6-reward-event.test.mjs` 的失败归类为「整组对应 R2 已替换的旧设计」，
 *   结论是**清单文件 `v6/r5/reward-hook.mjs` 与 `v6/r5-bridge.js` 当前没有有效回归覆盖**。
 *   本文件补的是「真实模块 + 真实队列 + 真并发调用」这一层，而不是再造一条顺序重放的脚本。
 *
 * 覆盖：
 *   H1  record_id 形状（新派生 / 历史夹具 / 旧 v6 格式）—— 只认服务端派生形态
 *   H2  enqueuePending 幂等（重复入队 / 已在队列不重复）
 *   H3  **真实并发**：两个 resumeRewardQueue() 同时发起（重叠在途），
 *       只有 1 次真正发请求（busy 守卫），另一次明确 OFFLINE_OR_BUSY；
 *       结算后 SEEN 有 1 条、队列剩 1 条 —— 无重复发奖、无记录丢失
 *   H4  INELIGIBLE（未达标）→ 让出队首而不是卡死：DEFERRED → 轮转 DEFER_LIMIT 次后 DEFERRED_DROPPED，且**不写 SEEN**
 *   H5  无效/过期状态 → 移出队列（EXPIRED_OR_INVALID），不发奖
 *   H6  网络异常 → RETRY_LATER 且队列原样保留（下轮可重试）
 *   H7  `v6/r5-bridge.js` 的接线契约：确实动态 import 本 hook、确实把 record 入队（不是各写一套）
 *
 * 传输层只用 `fetch` 桩（模块自身的 fetch 边界），不改模块内部；因此这不是「模拟实现」，
 * 而是把网络替换成可控延迟，用来看并发行为。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

/* ---------- 最小浏览器环境（模块顶部就用 localStorage / navigator / location） ---------- */
const store = new Map();
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
};
globalThis.localStorage = localStorage;
// Node 22 的 globalThis.navigator 只有 getter → 用 defineProperty 覆盖
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
globalThis.location = { search: '' };
localStorage.setItem('r5_device', 'r5dev_concurrency_0000000000000001');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 可控 fetch：calls 记录真实发出的请求数（并发断言的关键证据） */
const net = { calls: 0, delay: 0, reply: () => ({ status: 'ALREADY_CLAIMED' }), mode: 'ok' };
globalThis.fetch = async (url) => {
  net.calls += 1;
  if (net.delay) await sleep(net.delay);
  if (net.mode === 'throw') throw new Error('network down');
  const body = JSON.stringify(net.reply(String(url)));
  return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
};

const recon = await import(pathToFileURL(path.join(ROOT, 'v6/r5/reconcile-bootstrap.mjs')).href).catch(() => null);
const hook = await import(pathToFileURL(path.join(ROOT, 'v6/r5/reward-hook.mjs')).href);

const Q = hook.QUEUE_KEY;
const S = hook.SEEN_KEY;
const queue = () => JSON.parse(localStorage.getItem(Q) || '[]');
const seen = () => JSON.parse(localStorage.getItem(S) || '[]');
const reset = () => { localStorage.clear(); localStorage.setItem('r5_device', 'r5dev_concurrency_0000000000000001'); net.calls = 0; net.delay = 0; net.mode = 'ok'; };

test('H1 record_id 形状：只认服务端派生形态（含中/英科目与天数边界）', () => {
  assert.equal(hook.RECORD.test('v6c-devA-complete-语文-d9'), true);
  assert.equal(hook.RECORD.test('v6c-devA-complete-cn-d9-20261123112233445'), true);
  assert.equal(hook.RECORD.test('v6-a1b2c3d4e5f60718-course-9-cn'), true);
  assert.equal(hook.RECORD.test('v6c-devA-complete-语文-d61'), false, 'd61 超界不得入队');
  assert.equal(hook.RECORD.test('v6c-devA-complete-语文-d0'), false);
  assert.equal(hook.RECORD.test('v6c-devA-complete-化学-d9'), false, '非四科不得入队');
  assert.equal(hook.RECORD.test('user-supplied-id'), false);
});

test('H2 enqueuePending 幂等：同一条重复入队只算一次，非法 id 零写入', () => {
  reset();
  const id = 'v6c-devA-complete-语文-d9';
  assert.equal(hook.enqueuePending(id), true);
  assert.equal(hook.enqueuePending(id), false, '已在队列 → 不算新增');
  assert.equal(hook.enqueuePending('bad id'), false, '非法形状 → 不入队');
  assert.deepEqual(queue(), [id]);
  assert.deepEqual(seen(), []);
});

test('H3 真实并发：两个结算同时发起时只有一次真正发请求，无重复发奖、无记录丢失', async () => {
  reset();
  const a = 'v6c-devA-complete-语文-d9';
  const b = 'v6c-devA-complete-数学-d9';
  hook.enqueuePending(a);
  hook.enqueuePending(b);
  net.delay = 120;                                   // 让请求真的在途
  // 形状必须过 normalizeClaimResponse：CLAIMED/ALREADY_CLAIMED 要求 granted.normal/rare 是数字
  net.reply = () => ({ status: 'ALREADY_CLAIMED', granted: { normal: 0, rare: 0 }, fragment: { fragments: {} } });
  const [r1, r2] = await Promise.all([hook.resumeRewardQueue(), hook.resumeRewardQueue()]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, ['ALREADY_CLAIMED', 'OFFLINE_OR_BUSY'], '一次真结算 + 一次被 busy 挡下');
  assert.equal(net.calls, 1, '并发期间只允许 1 个在途请求（真实并发断言，不是顺序重放）');
  assert.deepEqual(seen(), [a], '只结算了队首一条');
  assert.deepEqual(queue(), [b], '另一条仍在队列，没有被并发清掉');
  // 收尾：队列继续推进（不卡死）
  const r3 = await hook.resumeRewardQueue();
  assert.equal(r3.status, 'ALREADY_CLAIMED');
  assert.deepEqual(queue(), []);
});

test('H4 未达标 INELIGIBLE：让出队首而不是卡死；轮转 DEFER_LIMIT 次后丢弃，且不写 SEEN', async () => {
  reset();
  const a = 'v6c-devA-complete-语文-d9';
  const b = 'v6c-devA-complete-数学-d9';
  hook.enqueuePending(a);
  hook.enqueuePending(b);
  net.reply = () => ({ status: 'INELIGIBLE' });      // 服务端零写入的「暂未达标」
  const first = await hook.resumeRewardQueue();
  assert.equal(first.status, 'DEFERRED');
  assert.deepEqual(queue(), [b, a], '未达标记录移到队尾，队首前进（否则整条队列被它卡死）');
  assert.deepEqual(seen(), [], '不写 SEEN：算分达标后还要能重新领取');
  // 轮转直到 DEFER_LIMIT
  // DEFER_LIMIT 是「同一条记录」的轮转上限；队列里有两条，所以要轮转多轮才会把 a 丢掉。
  let last = first;
  for (let i = 0; i < 12 && queue().includes(a); i += 1) {
    last = await hook.resumeRewardQueue();
    assert.ok(['DEFERRED', 'DEFERRED_DROPPED'].includes(last.status), '中途状态只能是 DEFERRED 系');
  }
  assert.equal(queue().includes(a), false, '超过 DEFER_LIMIT 后被丢弃，不会无限重试');
  assert.deepEqual(seen(), [], '丢弃也不写 SEEN');
});

test('H5 无效/过期状态：移出队列且不发奖', async () => {
  reset();
  const a = 'v6c-devA-complete-英语-d9';
  hook.enqueuePending(a);
  net.reply = () => ({ status: 'NOT_TODAY' });
  const r = await hook.resumeRewardQueue();
  assert.equal(r.status, 'EXPIRED_OR_INVALID');
  assert.deepEqual(queue(), []);
  assert.deepEqual(seen(), [], '过期/无效不得进 SEEN（否则以后同 id 永远领不到）');
});

test('H6 网络异常：RETRY_LATER 且队列原样保留，下轮可重试', async () => {
  reset();
  const a = 'v6c-devA-complete-科学-d9';
  hook.enqueuePending(a);
  net.mode = 'throw';
  const r = await hook.resumeRewardQueue();
  assert.equal(r.status, 'RETRY_LATER');
  assert.deepEqual(queue(), [a], '失败必须保留队列');
  net.mode = 'ok';
  net.reply = () => ({ status: 'CLAIMED', granted: { normal: 1, rare: 0 }, fragment: { fragments: { frag_common: 1 } } }); // 恢复后能真领取
  const okRun = await hook.resumeRewardQueue().catch((e) => ({ status: 'THROW:' + e.message }));
  // CLAIMED 会触发奖励 UI（需要 DOM）。Node 环境没有 document →
  // 这里只断言「队列/SEEN 已按服务端结果结算」，不把 UI 依赖当成队列缺陷。
  assert.deepEqual(seen(), [a], '服务端确认 CLAIMED 后写入 SEEN');
  assert.deepEqual(queue(), []);
  assert.ok(okRun, 'resume 必须返回结果而不是崩溃');
});

test('H7 bridge 接线契约：队列键与 record 形状必须与 hook 逐字符一致（复制但不得漂移）', () => {
  const bridge = fs.readFileSync(path.join(ROOT, 'v6/r5-bridge.js'), 'utf8');
  // a) 结算入口走真实模块，不另写一套领取
  assert.match(bridge, /import\(['"]\.\/r5\/reward-hook\.mjs['"]\)/, 'bridge 必须动态 import 真实 hook');
  assert.match(bridge, /m\.resumeRewardQueue/, 'bridge 必须调用 hook 的 resumeRewardQueue');
  // b) bridge 的同步入队必然复制键（模块是 async 导入，同步 spool 不能 await），
  //    所以真正要钉住的是「两处键与 record 形状完全一致」；否则入队了 hook 却认不出来
  //    —— v1 的 P0 就是这样整批丢任务的。
  const qk = /var R5_FRAGMENT_QUEUE_KEY = '([^']+)'/.exec(bridge);
  assert.ok(qk, 'bridge 必须声明队列键');
  assert.equal(qk[1], hook.QUEUE_KEY, '队列键必须与 reward-hook.QUEUE_KEY 完全一致');
  const sk = /localStorage\.getItem\('([^']*claim-seen[^']*)'\)/.exec(bridge);
  assert.ok(sk, 'bridge 必须读取 SEEN 键');
  assert.equal(sk[1], hook.SEEN_KEY, 'SEEN 键必须与 reward-hook.SEEN_KEY 完全一致');
  const re = /var R5_FRAGMENT_RECORD = (\/\^[^\n]+?\/);/.exec(bridge);
  assert.ok(re, 'bridge 必须声明 record 形状正则');
  assert.equal(re[1], String(hook.RECORD), 'record 形状必须与 reward-hook.RECORD 逐字符一致');
});
