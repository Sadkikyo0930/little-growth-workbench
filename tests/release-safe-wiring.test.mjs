/**
 * release-safe-wiring.test.mjs
 * M80-NO-REPEAT-OWNER `7643389344` 第 2 点：把「回环专用 + 默认关闭」的 RPC 接线
 * 整理成**安全的正式候选**——正式包不得含测试身份/隔离网关，生产轨默认关闭。
 *
 * 本文件锁四类事实（全部可执行，不是文档措辞）：
 *   ① 静态：`v6/r5/assessment-page-rpc.mjs`（随正式包发布）里**没有任何**测试身份字面量
 *      （`isolated:`）、回环地址字面量（`http://127.0.0.1`）或隔离网关文件名；
 *   ② 默认关闭：没有注入任何全局时，`submitPicks` / `restore` 返回 `RPC_DISABLED`
 *      且**一次 fetch 都不发**（不是「发了被拒」）；
 *   ③ 生产轨双闸门：`__V6_ASSESSMENT_RPC_ENABLED__` 与 `__V6_MONTHLY_PROD_SYNC__` 必须同时为 true，
 *      并且端点必须 https + `*.api.tcloudbasegateway.com`；其余一律 `ENDPOINT_NOT_ALLOWED`；
 *   ④ 身份只来自注入：隔离轨没有 `__V6_R5_TOKEN__` / `__V6_R5_AUTH__` 时返回 `NO_AUTH`，
 *      绝不以匿名或内置令牌发送。
 *
 * ⚠️ 范围声明：本测试用**真实模块 + 桩 fetch**，证明的是「门禁与身份来源」；
 *    它不连生产网关、不写库，**不证明**生产 RPC 端到端可用（那需要发布授权后的真机验收）。
 */
import {strict as a} from 'node:assert';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const HERE = new URL('.', import.meta.url);
const readSrc = (p) => readFileSync(new URL(p, HERE), 'utf8');

const MODULE = '../v6/r5/assessment-page-rpc.mjs';
const mod = await import(MODULE);

const FAMILY = 'little-growth-family-001';
const DEVICE = 'dev-A1b2C3d4';
const MONTH = '2026-11';

/** 一科 2 题的最小真实形状（choices 是页面会渲染、会提交的载荷）。 */
const paper = {
  questions: [
    { q: 'Q1', choices: ['甲', '乙', '丙'], point: 'p', explain: 'e' },
    { q: 'Q2', choices: ['A', 'B', 'C'], point: 'p', explain: 'e' },
  ],
};

/** 服务端 RECORDED 的返回形状（与 assessment-client.normalizeRecord 的自证条件一致）。 */
const recorded = {
  status: 'RECORDED', correct: 2, total: 2, score: 100, passed: true, gate: 0.8,
  record_id: 'v6-monthly-x-2026-11-ma-2of2', best_score: 100, month: MONTH,
};
const bestPayload = { status: 'OK', best: { score: 100, total: 2 }, attempts: 1, gate: 0.8 };

function resetGlobals() {
  for (const k of ['__V6_ASSESSMENT_RPC__', '__V6_ASSESSMENT_RPC_BASE__', '__V6_ASSESSMENT_RPC_ENABLED__',
    '__V6_MONTHLY_PROD_SYNC__', '__V6_R5_TOKEN__', '__V6_R5_AUTH__']) {
    delete globalThis[k];
  }
}

/** 装一个计数 fetch 桩；返回 { calls, restore }。 */
function stubFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: (init && init.headers) || {}, body: (init && init.body) || '' });
    return handler(String(url), init);
  };
  const restore = () => { globalThis.fetch = original; };
  return { calls, restore };
}

const jsonRes = (obj) => ({
  ok: true, status: 200,
  text: async () => JSON.stringify(obj),
});

const submitArgs = () => ({
  familyId: FAMILY, deviceId: DEVICE, month: MONTH, subject: 'ma',
  paper, picks: [0, 1], kind: 'monthly',
});

test('RS-1 静态：正式包里没有测试身份/回环地址/隔离网关引用', () => {
  const src = readSrc(MODULE);
  a.equal(src.includes("'isolated:'"), false, '不得内置 isolated:<family> 测试身份');
  a.equal(/isolated:/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), false, '注释外不得出现 isolated: 令牌前缀');
  a.equal(src.includes('http://127.0.0.1'), false, '不得硬编码回环基址（回环只作白名单主机名比较）');
  a.equal(src.includes('browser-rpc-gateway'), false, '不得引用隔离网关文件');
  a.equal(src.includes('normal-goose'), false, '不得硬编码环境 id（基址由 rdb-client 提供）');
  // 正例：门禁函数必须在，且页面全局导出它们（可被审阅者直接调用验证）
  a.equal(typeof mod.prodBase, 'function');
  a.equal(typeof mod.resolveEndpoint, 'function');
  a.equal(typeof mod.resolveAuth, 'function');
});

test('RS-2 默认关闭：无任何注入 → RPC_DISABLED 且零请求', async () => {
  resetGlobals();
  const { calls, restore } = stubFetch(() => jsonRes(recorded));
  try {
    const r = await mod.submitPicks(submitArgs());
    a.equal(r.ok, false);
    a.equal(r.status, 'RPC_DISABLED');
    a.equal(r.record, null);
    a.equal(calls.length, 0, '默认关闭时不得发任何请求');
    const b = await mod.restore({ familyId: FAMILY, month: MONTH, subject: 'ma' });
    a.equal(b.ok, false);
    a.equal(b.status, 'RPC_DISABLED');
    a.equal(calls.length, 0, 'restore 默认关闭时也不得发请求');
  } finally { restore(); resetGlobals(); }
});

test('RS-3 生产轨只开一个闸门 → 仍然关闭（不是「发了被拒」）', async () => {
  for (const only of ['__V6_ASSESSMENT_RPC_ENABLED__', '__V6_MONTHLY_PROD_SYNC__']) {
    resetGlobals();
    globalThis[only] = true;
    const { calls, restore } = stubFetch(() => jsonRes(recorded));
    try {
      const r = await mod.submitPicks(submitArgs());
      a.equal(r.status, 'RPC_DISABLED', `只开 ${only} 必须保持关闭`);
      a.equal(calls.length, 0);
    } finally { restore(); resetGlobals(); }
  }
});

test('RS-4 生产轨端点白名单：非网关域名 / http / 带凭据 一律拒绝', async () => {
  const bad = [
    'https://evil.example.com/v1/rdb/rest',
    'http://normal-goose-d5g4qyzr8bb389a4a.api.tcloudbasegateway.com/v1/rdb/rest',
    'https://user:pass@normal-goose-d5g4qyzr8bb389a4a.api.tcloudbasegateway.com/v1/rdb/rest',
    'https://api.tcloudbasegateway.com.evil.com/v1/rdb/rest',
    'http://127.0.0.1:9999/not-isolated',
  ];
  for (const base of bad) {
    resetGlobals();
    globalThis.__V6_ASSESSMENT_RPC_ENABLED__ = true;
    globalThis.__V6_MONTHLY_PROD_SYNC__ = true;
    globalThis.__V6_ASSESSMENT_RPC_BASE__ = base;
    globalThis.__V6_R5_AUTH__ = { getAccessToken: async () => 'tok' };
    const { calls, restore } = stubFetch(() => jsonRes(recorded));
    try {
      const r = await mod.submitPicks(submitArgs());
      a.equal(r.status, 'ENDPOINT_NOT_ALLOWED', `应拒绝端点 ${base}`);
      a.equal(calls.length, 0);
      a.equal(mod.prodBase(base), null, `prodBase 必须拒绝 ${base}`);
    } finally { restore(); resetGlobals(); }
  }
});

test('RS-5 生产轨双闸门 + 网关域名 + 真实 auth → 允许，且地址来自 rdb-client 而非请求体', async () => {
  resetGlobals();
  globalThis.__V6_ASSESSMENT_RPC_ENABLED__ = true;
  globalThis.__V6_MONTHLY_PROD_SYNC__ = true;
  globalThis.__V6_R5_AUTH__ = { getAccessToken: async () => 'real-parent-token' };
  const { calls, restore } = stubFetch((url) => (
    url.includes('r5_child_record_assessment') ? jsonRes(recorded) : jsonRes(bestPayload)));
  try {
    const r = await mod.submitPicks(submitArgs());
    a.equal(r.ok, true, JSON.stringify(r).slice(0, 200));
    a.equal(r.status, 'RECORDED');
    a.equal(r.record.score, 100);
    const first = calls[0];
    a.equal(/api\.tcloudbasegateway\.com/.test(first.url), true, '必须走 rdb-client 的网关基址');
    a.equal(/\/rpc\/r5_child_record_assessment$/.test(first.url), true);
    a.equal(first.headers.authorization, 'Bearer real-parent-token', '身份只来自注入的 auth');
    a.equal(first.body.includes('p_answers'), true);
  } finally { restore(); resetGlobals(); }
});

test('RS-6 隔离轨：没有注入身份 → NO_AUTH；注入 __V6_R5_TOKEN__ 才发请求', async () => {
  resetGlobals();
  globalThis.__V6_ASSESSMENT_RPC_ENABLED__ = false;
  globalThis.__V6_ASSESSMENT_RPC_BASE__ = 'http://127.0.0.1:45871/isolated-r5/v1/rdb/rest';
  let stub = stubFetch(() => jsonRes(recorded));
  try {
    const noAuth = await mod.submitPicks(submitArgs());
    a.equal(noAuth.status, 'NO_AUTH');
    a.equal(stub.calls.length, 0, '没有身份时不得以匿名发送');
  } finally { stub.restore(); }

  globalThis.__V6_R5_TOKEN__ = (fid) => (fid ? 'isolated:' + String(fid) : null);
  stub = stubFetch((url) => (url.includes('r5_child_record_assessment') ? jsonRes(recorded) : jsonRes(bestPayload)));
  try {
    const r = await mod.submitPicks(submitArgs());
    a.equal(r.ok, true, JSON.stringify(r).slice(0, 200));
    a.equal(stub.calls[0].headers.authorization, 'Bearer isolated:' + FAMILY);
    a.equal(stub.calls.length, 2, '交卷后要回读最佳（同一路径）');
  } finally { stub.restore(); resetGlobals(); }
});

test('RS-7 回归：无 12 月月测卷 → 请求照发但服务端 UNKNOWN_PAPER 不当成功', async () => {
  resetGlobals();
  globalThis.__V6_ASSESSMENT_RPC_BASE__ = 'http://127.0.0.1:45871/isolated-r5/v1/rdb/rest';
  globalThis.__V6_R5_TOKEN__ = (fid) => (fid ? 'isolated:' + String(fid) : null);
  const { calls, restore } = stubFetch(() => jsonRes({ status: 'UNKNOWN_PAPER' }));
  try {
    const r = await mod.submitPicks({ ...submitArgs(), month: '2026-12' });
    a.equal(r.ok, false);
    a.equal(r.status, 'UNKNOWN_PAPER');
    a.equal(calls.length, 1, '被拒后不得再回读最佳');
  } finally { restore(); resetGlobals(); }
});
