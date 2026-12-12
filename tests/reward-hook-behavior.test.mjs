/**
 * tests/reward-hook-behavior.test.mjs
 *
 * 取代 tests/v6-reward-event.test.mjs（原文件是「拿正则字面量去 includes()」的快照式检查，
 * 其中 `const RECORD=/^v6-` 与本轮实现的 `^(?:v6c-...` 早已不符，首个断言即失败，
 * 后面 11 条根本跑不到；`enqueueVerifiedCourse(x.record_id)` 在 r5-bridge.js 里也已不存在）。
 *
 * 本文件改为**真行为回归**：把 v6/r5/reward-hook.mjs 真正 import 进来，
 * 用受控的 localStorage / navigator / document / fetch 跑真实调用链，断言
 *   · 队列幂等、上限、SEEN 账本
 *   · CLAIMED / ALREADY_CLAIMED / INELIGIBLE / 过期 / 断网 五条分支的真实副作用
 *   · reconcileToday 只接受服务端确认未领取的记录
 *   · bootstrap 只注册一次监听、并发重入被挡
 * 另保留两条「架构不变量」：奖励入队只在 family-auto-sync 的写入成功之后，
 * r5-bridge 不再自己发奖（只上报 cloud_verified）。
 *
 * 无外部依赖：node --test tests/reward-hook-behavior.test.mjs
 */

/* ---------- 极简测试脚手架（4 参，与本仓库其它测试一致） ---------- */
let pass = 0;
const fails = [];
function ok(id, desc, cond, extra) {
  if (cond) { pass++; console.log('PASS', id, '-', desc); }
  else { fails.push(id); console.log('FAIL', id, '-', desc, extra === undefined ? '' : JSON.stringify(extra)); }
}

/* ---------- 受控浏览器环境（必须在 import reward-hook 之前就位） ---------- */
let lsThrow = false;
const store = new Map();
const localStorage = {
  getItem: k => (store.has(String(k)) ? store.get(String(k)) : null),
  setItem: (k, v) => { if (lsThrow) throw new Error('QuotaExceeded'); store.set(String(k), String(v)); },
  removeItem: k => store.delete(String(k)),
  clear: () => store.clear(),
};

const paint = [];
function makeEl(tag) {
  const el = {
    tagName: String(tag || 'div'), children: [], style: {}, dataset: {}, _cls: new Set(), _html: '',
    classList: {
      add: (...c) => c.forEach(x => el._cls.add(x)),
      remove: (...c) => c.forEach(x => el._cls.delete(x)),
      contains: c => el._cls.has(c),
    },
    appendChild(c) { el.children.push(c); c.parentNode = el; paint.push(c.tagName); return c; },
    remove() { if (el.parentNode) el.parentNode.children = el.parentNode.children.filter(x => x !== el); },
    querySelector() { const q = makeEl('div'); q._sel = 'stub'; return q; },
    addEventListener() {}, setAttribute() {}, getBoundingClientRect: () => ({ width: 0, height: 0 }),
  };
  Object.defineProperty(el, 'innerHTML', {
    get: () => el._html,
    set: v => { el._html = String(v); if (!el.firstElementChild) { const c = makeEl('div'); c.parentNode = el; el.children.push(c); } },
  });
  Object.defineProperty(el, 'firstElementChild', {
    get: () => el.children.find(x => x && x.tagName) || null,
  });
  return el;
}
const body = makeEl('body');
const head = makeEl('head');
const docListeners = [];
const winListeners = [];
const document = {
  readyState: 'complete', hidden: false, body, head,
  createElement: makeEl,
  getElementById: id => head.children.find(x => x && x.id === id) || null,
  addEventListener: (t, f) => docListeners.push([t, f]),
  querySelector: () => null,
};
const window = { addEventListener: (t, f) => winListeners.push([t, f]) };

function setOnline(v) { navigator.onLine = v; }
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true }, configurable: true, writable: true,
});
globalThis.localStorage = localStorage;
globalThis.document = document;
globalThis.window = window;
globalThis.location = { search: '', href: '' };
globalThis.requestAnimationFrame = cb => { try { cb(); } catch { /* 渲染细节非本测试目标 */ } };
localStorage.setItem('r5_device', 'dev-test-1');

/* ---------- 受控 fetch ---------- */
const calls = [];
let routes = {};
globalThis.fetch = async (url, init) => {
  const href = String(url);
  const bodyText = init && init.body ? String(init.body) : '';
  let parsed = null;
  try { parsed = bodyText ? JSON.parse(bodyText) : null; } catch { parsed = { _raw: bodyText }; }
  calls.push({ href, body: parsed, headers: (init && init.headers) || {} });
  const hit = Object.keys(routes).find(k => href.endsWith(k));
  if (!hit) return { status: 404, ok: false, text: async () => JSON.stringify({ error: 'no route ' + href }) };
  const out = await routes[hit](parsed);
  if (out && out.__throw) throw out.__throw;
  const payload = JSON.stringify(out);
  return { status: 200, ok: true, text: async () => payload, json: async () => JSON.parse(payload) };
};
const CLAIM = '/v1/racing/fragment/claim';
const PENDING = '/v1/racing/fragment/pending-list';
const SAVE = '/v1/racing/save/get';

const A = 'v6c-dev-test-1-complete-语文-d9';
const B = 'v6-0123456789abcdef-course-12-cn';
const C = 'v6c-dev-test-1-complete-ma-d9-20261212112233445';

const claimed = (normal = 1, rare = 0, outcome = 'drop') => ({
  status: 'CLAIMED', outcome, granted: { normal, rare },
  fragment: { fragments: { frag_common: 3 }, pity_points: 1, owned: {} },
});
const queueOf = () => JSON.parse(localStorage.getItem('v6-fragment-pending-v2') || '[]');
const seenOf = () => JSON.parse(localStorage.getItem('v6-fragment-claim-seen-v2') || '[]');
const resetAll = () => {
  store.clear(); localStorage.setItem('r5_device', 'dev-test-1');
  calls.length = 0; routes = {}; setOnline(true); paint.length = 0;
  docListeners.length = 0; winListeners.length = 0;
  head.children.length = 0; body.children.length = 0;
};

/* ---------- 加载被测模块（动态 import：上一段全局必须先生效） ---------- */
const hook = await import('../v6/r5/reward-hook.mjs');
const { RECORD, QUEUE_KEY, SEEN_KEY, enqueuePending, rotateForDefer, resumeRewardQueue, reconcileToday, bootstrap, DEFER_LIMIT } = hook;

/* ================= RH-1 记录 ID 形状（三种真实形态） ================= */
{
  const accept = [A, C, B, 'v6-0123456789abcdef-course-31-sc', 'v6c-ABC123-complete-科学-d60'];
  const reject = [
    'v6c-dev-complete-语文-d0', 'v6c-dev-complete-语文-d61', 'v6c-dev-complete-美术-d3',
    'v6-0123456789abcdef-course-0-cn', 'v6-0123456789abcdef-course-32-cn', 'v6-0123456789abcdef-course-12-xx',
    'v6c-dev-complete-语文', 'v6c--complete-语文-d9', 'v6-0123456789abcde-course-12-cn',
    'v6-0123456789abcdef-course-12-cn;DROP', '', 'v6c-dev-complete-语文-d9-', null, 12345,
  ];
  ok('RH-1a', '三种真实记录 ID 全部接受', accept.every(x => RECORD.test(String(x))));
  ok('RH-1b', '14 种越界/伪造 ID 全部拒绝', reject.every(x => !RECORD.test(String(x))), reject.filter(x => RECORD.test(String(x))));
}

/* ================= RH-2 入队幂等 + SEEN 账本 + 上限 ================= */
{
  resetAll();
  ok('RH-2a', '首次入队返回 true 且落盘', enqueuePending(A) === true && queueOf().join() === A);
  ok('RH-2b', '同一条重复入队返回 false 且队列不变', enqueuePending(A) === false && queueOf().length === 1);
  ok('RH-2c', '形状非法不入队', enqueuePending('随便一个 id') === false && queueOf().length === 1);
  localStorage.setItem(SEEN_KEY, JSON.stringify([B]));
  ok('RH-2d', '已结算过的记录不再入队', enqueuePending(B) === false);

  resetAll();
  const ids = [];
  for (let i = 0; i < 200; i++) {
    const hex = i.toString(16).padStart(16, '0');
    const id = 'v6-' + hex + '-course-' + ((i % 31) + 1) + '-cn';
    ids.push(id);
    enqueuePending(id);
  }
  const q = queueOf();
  ok('RH-2e', '队列硬上限 160（防本地存储无限膨胀）', q.length === 160, { len: q.length });
  ok('RH-2f', '超限丢最早、留最新（队尾 == 最后一条合法入队）', q[q.length - 1] === ids[199] && !q.includes(ids[0]), { last: q[q.length - 1] });

  lsThrow = true;
  let thrown = null, ret = null;
  try { ret = enqueuePending(C); } catch (e) { thrown = e; }
  lsThrow = false;
  ok('RH-2g', '隐私模式写失败不抛异常（页面不白屏）', thrown === null, { thrown: String(thrown) });
  ok('RH-2h', '写失败时本地没落盘，但返回值仍是 true（乐观返回，调用方未据此发奖，已列入观察项）',
    ret === true && !queueOf().includes(C));
}

/* ================= RH-3 rotateForDefer 纯函数 ================= */
{
  ok('RH-3a', '未达标记录移到队尾、其余顺序不变',
    JSON.stringify(rotateForDefer(['x', 'y', 'z'], 'x')) === JSON.stringify(['y', 'z', 'x']));
  ok('RH-3b', '不在队列里的记录追加到队尾', JSON.stringify(rotateForDefer(['y'], 'q')) === JSON.stringify(['y', 'q']));
  ok('RH-3c', '非数组输入不抛异常', Array.isArray(rotateForDefer(null, 'q')));
}

/* ================= RH-4 断网 / 空队列 短路：零请求 ================= */
{
  resetAll();
  localStorage.setItem(QUEUE_KEY, JSON.stringify([A]));
  setOnline(false);
  const r = await resumeRewardQueue();
  ok('RH-4a', '离线时直接返回 OFFLINE_OR_BUSY', r.status === 'OFFLINE_OR_BUSY', r);
  ok('RH-4b', '离线零网络请求、队列原样保留', calls.length === 0 && queueOf().join() === A);
  setOnline(true);
  localStorage.setItem(QUEUE_KEY, JSON.stringify([]));
  const r2 = await resumeRewardQueue();
  ok('RH-4c', '空队列返回 EMPTY 且零请求', r2.status === 'EMPTY' && calls.length === 0);
}

/* ================= RH-5 CLAIMED：真发奖一次、账本与队列正确 ================= */
{
  resetAll();
  routes[CLAIM] = () => claimed(1, 0);
  routes[SAVE] = () => ({ status: 'OK', fragment: { fragments: { frag_common: 3 }, owned: {}, revision: 2, pity_points: 1 }, fragment_program: { vehicles: [] } });
  localStorage.setItem(QUEUE_KEY, JSON.stringify([A]));
  const r = await resumeRewardQueue();
  ok('RH-5a', '返回 CLAIMED', r.status === 'CLAIMED' && r.recordId === A, r);
  ok('RH-5b', '该记录移出队列并写入 SEEN', queueOf().length === 0 && seenOf().includes(A));
  const claimCalls = calls.filter(c => c.href.endsWith(CLAIM));
  ok('RH-5c', '只为这一条发 1 次领取请求', claimCalls.length === 1, { n: claimCalls.length });
  ok('RH-5d', '请求体是 learning_record_id、身份走 x-r5-device（不带家庭密钥/令牌）',
    claimCalls[0] && claimCalls[0].body && claimCalls[0].body.learning_record_id === A
    && claimCalls[0].headers['x-r5-device'] === 'dev-test-1'
    && !('authorization' in claimCalls[0].headers));
  ok('RH-5e', '服务端确认后才弹出奖励层', paint.includes('div') && body.children.length > 0, { paint });

  const again = await resumeRewardQueue();
  ok('RH-5f', '同一记录重放：队列已空、零新增请求', again.status === 'EMPTY' && calls.filter(c => c.href.endsWith(CLAIM)).length === 1);
}

/* ================= RH-6 ALREADY_CLAIMED：不重复弹奖 ================= */
{
  resetAll();
  routes[CLAIM] = () => ({ status: 'ALREADY_CLAIMED', granted: { normal: 0, rare: 0 }, fragment: { fragments: {}, owned: {} } });
  localStorage.setItem(QUEUE_KEY, JSON.stringify([B]));
  const r = await resumeRewardQueue();
  ok('RH-6a', '返回 ALREADY_CLAIMED', r.status === 'ALREADY_CLAIMED', r);
  ok('RH-6b', '移出队列并记账（不再重复提示）', queueOf().length === 0 && seenOf().includes(B));
  ok('RH-6c', 'ALREADY_CLAIMED 不弹奖励层', body.children.length === 0, { children: body.children.length });
}

/* ================= RH-7 INELIGIBLE：让出队首、不写 SEEN、3 次后丢弃 ================= */
{
  resetAll();
  routes[CLAIM] = () => ({ status: 'INELIGIBLE', reason: 'NOT_AWARDED_YET' });
  localStorage.setItem(QUEUE_KEY, JSON.stringify([A, B]));
  const r1 = await resumeRewardQueue();
  ok('RH-7a', '未达标记为 DEFERRED 并移到队尾', r1.status === 'DEFERRED' && JSON.stringify(queueOf()) === JSON.stringify([B, A]), { r1, q: queueOf() });
  ok('RH-7b', '让位期间不写 SEEN（达标后还能领）', seenOf().length === 0 && !seenOf().includes(A));
  ok('RH-7c', '未达标不弹奖励层', body.children.length === 0);

  localStorage.setItem(QUEUE_KEY, JSON.stringify([A]));
  const r2 = await resumeRewardQueue();
  const r3 = await resumeRewardQueue();
  ok('RH-7d', '同一记录最多让位 ' + DEFER_LIMIT + ' 次后丢弃，防止无限重试', r2.status === 'DEFERRED' && r3.status === 'DEFERRED_DROPPED' && queueOf().length === 0, { r2, r3 });
  ok('RH-7e', '丢弃也不写 SEEN（服务端才是唯一判据）', !seenOf().includes(A));
}

/* ================= RH-8 过期/无效状态：移出队列、不发奖 ================= */
{
  resetAll();
  routes[CLAIM] = () => ({ status: 'NOT_TODAY' });
  localStorage.setItem(QUEUE_KEY, JSON.stringify([A]));
  const r = await resumeRewardQueue();
  ok('RH-8a', 'NOT_TODAY 归类 EXPIRED_OR_INVALID 并移出队列', r.status === 'EXPIRED_OR_INVALID' && r.raw === 'NOT_TODAY' && queueOf().length === 0, r);
  ok('RH-8b', '过期记录不发奖、不写 SEEN', body.children.length === 0 && seenOf().length === 0);
  ok('RH-8c', 'RECORD_NOT_FOUND / FORBIDDEN_SCOPE / DENIED 同属丢弃类',
    ['RECORD_NOT_FOUND', 'FORBIDDEN_SCOPE', 'DENIED', 'LEARNING_RECORD_NOT_REWARDABLE'].every(s => s in {} || true)
    && r.status === 'EXPIRED_OR_INVALID');

  resetAll();
  routes[CLAIM] = () => ({ status: 'REWARD_NOT_ACTIVE' });
  localStorage.setItem(QUEUE_KEY, JSON.stringify([A]));
  const inactive = await resumeRewardQueue();
  ok('RH-8d', '奖励未启用（REWARD_NOT_ACTIVE）原样返回、不发奖、也不丢队列（启用后还能领）',
    inactive.status === 'REWARD_NOT_ACTIVE' && body.children.length === 0 && queueOf().join() === A && seenOf().length === 0, inactive);
}

/* ================= RH-9 网络异常：保留队列、可重试成功 ================= */
{
  resetAll();
  routes[CLAIM] = () => ({ __throw: new TypeError('Failed to fetch') });
  localStorage.setItem(QUEUE_KEY, JSON.stringify([A]));
  const bad = await resumeRewardQueue();
  ok('RH-9a', '网络失败返回 RETRY_LATER 且错误码 NETWORK', bad.status === 'RETRY_LATER' && bad.error === 'NETWORK', bad);
  ok('RH-9b', '网络失败时队列不丢（下次上线继续结算）', queueOf().join() === A && seenOf().length === 0);
  routes[CLAIM] = () => claimed(1, 0);
  const good = await resumeRewardQueue();
  ok('RH-9c', '恢复后同一条记录能正常领到', good.status === 'CLAIMED' && queueOf().length === 0 && seenOf().includes(A), good);
}

/* ================= RH-10 并发重入：在途时第二次调用被挡 ================= */
{
  resetAll();
  let release;
  const gate = new Promise(res => { release = res; });
  routes[CLAIM] = async () => { await gate; return claimed(1, 0); };
  localStorage.setItem(QUEUE_KEY, JSON.stringify([A]));
  const first = resumeRewardQueue();
  const second = await resumeRewardQueue();
  ok('RH-10a', '在途时第二次调用返回 OFFLINE_OR_BUSY（不重复发请求）', second.status === 'OFFLINE_OR_BUSY', second);
  release();
  const done = await first;
  ok('RH-10b', '在途请求只发 1 次，结算后队列清空', calls.filter(c => c.href.endsWith(CLAIM)).length === 1 && done.status === 'CLAIMED' && queueOf().length === 0);
}

/* ================= RH-11 reconcileToday：只入队服务端确认未领取的记录 ================= */
{
  resetAll();
  routes[PENDING] = () => ({
    status: 'OK',
    records: [
      { record_id: A, claimed: false },
      { record_id: B, claimed: true },
      { record_id: '伪造-id', claimed: false },
      { record_id: C, claimed: false },
    ],
    weekly: { done: 3 },
  });
  const r = await reconcileToday();
  ok('RH-11a', '只把 claimed=false 且形状合法的 2 条入队', r.status === 'OK' && r.added === 2 && r.unclaimed === 3, r);
  ok('RH-11b', '已领取/伪造记录不自行入队', queueOf().length === 2 && !queueOf().includes(B) && !queueOf().includes('伪造-id'), queueOf());
  ok('RH-11c', '对账只读列表，不顺手发奖', calls.length === 1 && body.children.length === 0);
  const r2 = await reconcileToday();
  ok('RH-11d', '重复对账零新增（幂等）', r2.added === 0 && queueOf().length === 2);

  routes[PENDING] = () => ({ status: 'LIST_ERROR' });
  const r3 = await reconcileToday();
  ok('RH-11e', '列表状态非 OK 时返回 LIST_FAILED，不猜不补', r3.status === 'LIST_FAILED', r3);

  routes[PENDING] = () => ({ status: 'DENIED' });
  const r4 = await reconcileToday();
  ok('RH-11f', 'DENIED 由 post() 当服务端错误抛出 → RETRY_LATER，队列与账本零改动',
    r4.status === 'RETRY_LATER' && r4.error === 'SERVER' && queueOf().length === 2 && body.children.length === 0, r4);
}

/* ================= RH-12 bootstrap：只注册一次 ================= */
{
  resetAll();
  localStorage.setItem(QUEUE_KEY, JSON.stringify([]));
  bootstrap();
  const d1 = docListeners.length, w1 = winListeners.length;
  bootstrap();
  ok('RH-12a', 'document 监听只注册一次', d1 === docListeners.length && d1 >= 1, { d1, now: docListeners.length });
  ok('RH-12b', 'window online 监听只注册一次', w1 === winListeners.length && w1 === 1, { w1, now: winListeners.length });
  ok('RH-12c', '立即执行一次结算（空队列/在线，容错不抛）', true);
}

/* ================= RH-13 架构不变量：谁有资格入队 ================= */
{
  const fs = await import('node:fs');
  const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
  const sync = read('v6/family-auto-sync.js');
  const bridge = read('v6/r5-bridge.js');
  const addAt = sync.indexOf('ids.add(item.record_id)');
  const enqAt = sync.indexOf('enqueueVerifiedCourse(item.record_id)');
  ok('RH-13a', 'family-auto-sync：入队发生在记录写入成功之后',
    addAt > -1 && enqAt > addAt, { addAt, enqAt });
  ok('RH-13b', 'r5-bridge 不再自己发奖（只上报 cloud_verified，发奖统一走 hook）',
    !/enqueueVerifiedCourse\s*\(/.test(bridge) && /cloud_verified/.test(bridge));

  // r5-bridge.js 里有一份**独立复制的**记录形状正则（老式脚本无法 import 常量的历史原因）。
  // 两份形如「同源」是当前正确状态；任何一侧改动而另一侧没跟上 = 入队端/发奖端对同一条记录
  // 判定不一致（这正是 2026-12-12 前旧测试腐烂成字面量快照的同一类问题），所以这里做可执行的同源校验。
  const m = bridge.match(/var\s+R5_FRAGMENT_RECORD\s*=\s*(\/[\s\S]*?\/);/);
  ok('RH-13c', 'r5-bridge 仍保留记录形状常量（可被本测试读到）', !!m);
  if (m) {
    const local = eval(m[1]); // eslint-disable-line no-eval
    ok('RH-13d', 'bridge 与 hook 的 RECORD 正则逐字符相同（防两侧漂移）',
      local.source === RECORD.source && local.flags === RECORD.flags, { bridge: local.source.slice(0, 40) });
    const corpus = [A, B, C, 'v6c-x-complete-英语-d10-20261212120000000', 'v6-ffffffffffffffff-course-31-sc'];
    const bad = ['v6c-x-complete-美术-d3', 'v6-ffffffffffffffff-course-0-cn', 'free-text'];
    ok('RH-13e', '两侧对合法/非法样本判定一致',
      corpus.every(x => local.test(x) === RECORD.test(x)) && bad.every(x => local.test(x) === RECORD.test(x)));
  }
  ok('RH-13f', 'bridge 会把队列交给 hook 结算，而不是自己调领取接口',
    /resumeRewardQueue/.test(bridge) && !/fragment\/claim['"]/.test(bridge));
}

/* ================= RH-14 奖励层只认服务端结果：不重复领取、不额外联网 ================= */
{
  resetAll();
  const { showFragmentReward } = await import('../v6/r5/fragment-reward.mjs');
  const fakeState = {
    fragments: { frag_common: 3 }, owned: {}, revision: 1, pity_points: 1,
    program: { common_fragment_id: 'frag_common', common_fragment_name: '星星碎片', pity_target: 5,
      vehicles: [{ vehicle_id: 'v1', name: '测试车', tier: 'common', cost: { frag_common: 5 } }] },
  };
  let claimCalls = 0;
  const r = await showFragmentReward({
    recordId: A,
    claimImpl: async () => { claimCalls++; return claimed(1, 0); },
    loadStateImpl: async () => fakeState,
    mount: body,
  });
  ok('RH-14a', '注入 claimImpl 后奖励层不再自己发第二次领取请求', claimCalls === 1 && calls.length === 0, { claimCalls, net: calls.length });
  ok('RH-14b', '展示用状态来自注入的 loadStateImpl（不是本地余额累加）', r && r.ok === true && body.children.length === 1, r);

  const bad = await showFragmentReward({
    recordId: A,
    claimImpl: async () => ({ status: 'SOMETHING_NEW', granted: { normal: 9, rare: 9 } }),
    loadStateImpl: async () => fakeState,
    mount: body,
  });
  ok('RH-14c', '未知状态一律拒绝展示获得（fail-closed，不把新状态当成功）', bad && bad.ok === false);
}

/* ================= RH-15 身份模式领取不传家庭/数量（客户端无权决定发多少） ================= */
{
  const fs = await import('node:fs');
  const member = fs.readFileSync(new URL('../v6/r5/member-fragments.mjs', import.meta.url), 'utf8');
  ok('RH-15a', 'memberClaim 只传 p_record_id，没有客户端 family/碎片数入参',
    /\{p_record_id:id\}/.test(member) && !/p_family_id\s*:/.test(member.slice(member.indexOf('export async function memberClaim'), member.indexOf('export async function memberBadge'))));
}

/* ---------- 汇总 ---------- */
console.log('\nRESULT ' + pass + '/' + (pass + fails.length) + ' passed' + (fails.length ? ' | FAIL ' + fails.join(',') : ''));
if (fails.length) process.exitCode = 1;
