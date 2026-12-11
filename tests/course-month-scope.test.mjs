/**
 * 跨月日课记录：写入（family-auto-sync.build）与恢复（family-progress-merge）的月份作用域契约。
 *
 * 背景缺陷（生产只读核查 2026-12-11 实测）：
 *   1) build() 用 `Number(day)` 过滤 subjects 的键，`'2026-12:5'` / `'2026-11-24'` 一律 NaN 丢弃
 *      → 12 月日课与历史 ISO 补课记录**永不上传**（本机有、云端 0 条）。
 *   2) course-complete 的 record_id 不含月份 → 12 月第 5 天与 11 月第 5 天同 id
 *      → 云端 PK 冲突返回 23505，push 当幂等跳过 = 静默丢失。
 *   3) planMerge/applyMerge 只认 1..30 数字日 → 云端跨月行无法恢复到正确月份键，
 *      会被塞进当月同号日（11-05 被 12-05 覆盖）。
 *
 * 本测试直接运行真实代码（vm 载入 v6/family-auto-sync.js，注入 build 探针），
 * 用 V6_SYNC_SRC 可指向父版文件做 A/B 对照，不改生产导出、不改存档形状。
 *
 * ⚠️ 范围声明（SUPERVISOR-1717 `7615812740` 第 3 项要求，勿误解）：
 *   本文件全部断言都是 **纯内存链路** — build() 产出记录数组 → 内存里的"云端行" →
 *   family-progress-merge 的纯函数合并。它**没有**、也**不能**证明这些行在生产库里
 *   真的落得下：不经过 PostgREST、不经过 RLS、不经过 `r5_record_write_guard` 触发器、
 *   不经过 `r5_child_upload_rounds_v2` 的服务端算分与幂等校验。
 *   → 结论只能表述为"客户端产出的形状正确"，**不得**表述为"数据库往返已验证"。
 *   → 真正跨库往返的最小链路见 tests/prod-contract-20261211.test.mjs（仍是形状契约，
 *     生产往返证据只有只读核查文档 docs/v6-prod-contract-readonly-20261211.md）。
 */
import {strict as a} from 'node:assert';
import {readFileSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
import vm from 'node:vm';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const SRC = process.env.V6_SYNC_SRC
  ? readFileSync(process.env.V6_SYNC_SRC, 'utf8')
  : read('../v6/family-auto-sync.js');
// Windows 绝对路径必须转成 file:// URL，否则 ESM 加载器会报 ERR_UNSUPPORTED_ESM_URL_SCHEME。
const MERGE_SRC = process.env.V6_MERGE_SRC
  ? pathToFileURL(process.env.V6_MERGE_SRC)
  : new URL('../v6/family-progress-merge.mjs', import.meta.url);

const STATE_KEY = 'growth-workbench-v6-adaptive-2';
const BASELINE_KEY = 'v6-family-sync-baseline-20261105';
const DEVICE = '0102030405060708';           // 固定桩随机数 → 固定设备号
const BASE = '2026-11-01T00:00:00Z';         // 正式同步起点（baseline）
const NOW = '2026-12-05T02:00:00Z';          // 完成时间（晚于起点）

function makeStorage(init) {
  const m = new Map(Object.entries(init || {}));
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: k => { m.delete(k); },
    key: i => [...m.keys()][i] || null,
    get length() { return m.size; }
  };
}

/** 把真实文件最后一条 IIFE 收尾替换成「先挂 build 探针再收尾」，不改任何业务语句。 */
function instrument(src) {
  const i = src.lastIndexOf('})();');
  if (i < 0) throw new Error('未找到 IIFE 收尾，无法挂载探针');
  return src.slice(0, i) + 'window.__V6_AUTO_SYNC_BUILD__=build;' + src.slice(i);
}

function loadBuild(state) {
  const storage = makeStorage({
    [STATE_KEY]: JSON.stringify(state),
    [BASELINE_KEY]: JSON.stringify({answerCount: 0, start: BASE})
  });
  const win = {
    addEventListener() {}, removeEventListener() {},
    setInterval() { return 0; }, clearInterval() {},
    crypto: {
      getRandomValues(arr) { for (let i = 0; i < arr.length; i++) arr[i] = i + 1; return arr; }
    },
    navigator: {onLine: false},
    document: {
      readyState: 'complete', hidden: true,
      addEventListener() {},
      createElement: () => ({style: {}, set src(_) {}, set onload(_) {}, set onerror(_) {}}),
      head: {appendChild() {}}
    }
  };
  const ctx = vm.createContext({
    window: win,
    document: win.document,
    navigator: win.navigator,
    localStorage: storage,
    crypto: win.crypto,
    fetch: () => Promise.reject(new Error('offline')),
    console,
    setTimeout,
    Intl, Date, JSON, Math, Promise, Number, String, Array, Object, Error, RegExp, encodeURIComponent
  });
  win.window = win;
  new vm.Script(instrument(SRC), {filename: 'family-auto-sync.js'}).runInContext(ctx);
  assertBuildSeam(win);
  return {build: () => win.__V6_AUTO_SYNC_BUILD__(state, {answerCount: 0, start: BASE}), storage};
}

function assertBuildSeam(win) {
  if (typeof win.__V6_AUTO_SYNC_BUILD__ !== 'function') {
    throw new Error('探针未挂载：build 未被暴露（源码结构可能变化）');
  }
}

/** 只含课程完成标记的最小状态；subjects 的键形状由用例指定。 */
function courseState(subjects, extra) {
  return Object.assign({records: [], v6Course: {subjects}, weeklyExams: {}}, extra || {});
}

const ids = rows => Array.from(rows, r => String(r.record_id));
const byId = (rows, id) => Array.from(rows).find(r => String(r.record_id) === id);
const courseRows = rows => Array.from(rows).filter(r => r.record_type === 'course-complete');

let pass = 0, fail = 0;
const failures = [];
function check(name, fn) {
  try { fn(); pass++; }
  catch (e) { fail++; failures.push(name + ' :: ' + (e && e.message || e)); }
}

/* ---------------------------------------------------------------- 写入侧 */

check('CM-1 数字日键（排课月 2026-11）id 与父版逐字一致', () => {
  const {build} = loadBuild(courseState({26: {语文: NOW}}));
  const rows = courseRows(build());
  a.equal(rows.length, 1);
  a.equal(rows[0].record_id, 'v6-' + DEVICE + '-course-26-cn');
  a.equal(rows[0].learning_day, 26);
  a.equal(rows[0].subject, '语文');
  a.equal(rows[0].record_data.day, 26);
  a.equal(rows[0].record_data.completed_at, NOW);
  a.ok(!('month' in rows[0].record_data), '排课月行不额外带 month，保持既有载荷形状');
});

check('CM-2 跨月作用域键 2026-12:5 必须上传（父版丢弃）', () => {
  const {build} = loadBuild(courseState({'2026-12:5': {数学: NOW}}));
  const rows = courseRows(build());
  a.equal(rows.length, 1, '跨月日课完成必须产生 1 条 course-complete');
  a.equal(rows[0].record_id, 'v6-' + DEVICE + '-course-5-ma-m202612');
  a.equal(rows[0].learning_day, 5);
  a.equal(rows[0].subject, '数学');
  a.equal(rows[0].record_data.month, '2026-12');
});

check('CM-3 历史 ISO 日键 2026-11-24 必须上传（父版丢弃）', () => {
  const {build} = loadBuild(courseState({'2026-11-24': {英语: NOW}}));
  const rows = courseRows(build());
  a.equal(rows.length, 1, 'ISO 日键的补课记录必须上传');
  a.equal(rows[0].record_id, 'v6-' + DEVICE + '-course-24-en');
  a.equal(rows[0].learning_day, 24);
  a.ok(!('month' in rows[0].record_data));
});

check('CM-4 2026-12:5 与 2026-12-05 是同一天 → 只上传一条', () => {
  const {build} = loadBuild(courseState({'2026-12:5': {科学: NOW}, '2026-12-05': {科学: NOW}}));
  const rows = courseRows(build());
  a.equal(rows.length, 1, '两种键形状指向同日同科，不得重复上传');
  a.equal(rows[0].record_id, 'v6-' + DEVICE + '-course-5-sc-m202612');
});

check('CM-5 12 月 5 日与 11 月 5 日 id 不同（避免 23505 静默丢失）', () => {
  const {build} = loadBuild(courseState({5: {语文: NOW}, '2026-12:5': {语文: NOW}}));
  const rows = courseRows(build());
  a.equal(rows.length, 2, '同号日不同月必须各上传一条');
  const list = ids(rows);
  a.ok(list.includes('v6-' + DEVICE + '-course-5-cn'));
  a.ok(list.includes('v6-' + DEVICE + '-course-5-cn-m202612'));
  a.equal(new Set(list).size, 2, 'id 必须互不相同');
});

check('CM-6 跨月行 learning_day 仍是日号、月份只进 record_data', () => {
  const {build} = loadBuild(courseState({'2026-12:31': {语文: NOW}}));
  const rows = courseRows(build());
  a.equal(rows.length, 1, '12 月 31 日也是合法日号');
  a.equal(rows[0].learning_day, 31);
  a.equal(rows[0].record_data.month, '2026-12');
});

check('CM-7 幂等：同一状态构建两次 id 集合完全一致', () => {
  const state = courseState({5: {语文: NOW}, '2026-12:5': {数学: NOW}, '2026-11-24': {英语: NOW}});
  const first = ids(loadBuild(state).build()).sort();
  const second = ids(loadBuild(state).build()).sort();
  a.deepEqual(first, second);
  a.equal(first.length, 3);
});

check('CM-8 非法月份/日号一律丢弃（不臆造）', () => {
  const {build} = loadBuild(courseState({
    '2026-13:5': {语文: NOW}, '2026-12:0': {语文: NOW}, '2026-12:99': {语文: NOW},
    '2026-12:': {语文: NOW}, abc: {语文: NOW}, '2026-00:3': {语文: NOW}, '2026-12-00': {语文: NOW}
  }));
  a.equal(courseRows(build()).length, 0);
});

check('CM-9 起点之前的跨月完成记录不上传', () => {
  const {build} = loadBuild(courseState({'2026-12:5': {语文: '2026-10-01T00:00:00Z'}}));
  a.equal(courseRows(build()).length, 0);
});

check('CM-10 已从云端恢复的作用域键不再回传', () => {
  const state = courseState({'2026-12:5': {语文: NOW}},
    {v6Course: {subjects: {'2026-12:5': {语文: NOW}}, remoteRestored: {'2026-12:5': {语文: 'v6-x-course-5-cn-m202612'}}}});
  const {build} = loadBuild(state);
  a.equal(courseRows(build()).length, 0);
});

/* ---------------------------------------------------------------- 恢复侧 */

const FAMILY = 'little-growth-family-001';
function cloudRow(id, day, subject, completedAt, extra) {
  return {
    record_id: id, family_id: FAMILY, record_type: 'course-complete',
    subject, learning_day: day,
    record_data: Object.assign({version: 1, source: 'v6', day, completed_at: completedAt}, extra || {})
  };
}

const merge = await import(MERGE_SRC);

check('PM-1 跨月行恢复到 2026-12:5，不动当月 5 号', () => {
  const local = courseState({5: {语文: NOW}});
  const plan = merge.planMerge(local, [cloudRow('v6-' + DEVICE + '-course-5-ma-m202612', 5, '数学', NOW, {month: '2026-12'})], FAMILY);
  a.equal(plan.additions.length, 1, '跨月行必须形成一条恢复项');
  a.equal(plan.additions[0].month, '2026-12');
  a.equal(plan.additions[0].key, '2026-12:5');
  const out = merge.applyMerge(local, plan).state;
  a.equal(out.v6Course.subjects['2026-12:5']['数学'], NOW);
  a.equal(out.v6Course.subjects[5]['语文'], NOW, '当月 5 号的语文不得被改动');
  a.equal(out.v6Course.remoteRestored['2026-12:5']['数学'], 'v6-' + DEVICE + '-course-5-ma-m202612');
});

check('PM-2 历史行（无 month 字段）仍写数字键，行为不变', () => {
  const local = courseState({});
  const plan = merge.planMerge(local, [cloudRow('v6-' + DEVICE + '-course-24-en', 24, '英语', NOW)], FAMILY);
  a.equal(plan.additions.length, 1);
  a.equal(plan.additions[0].day, 24);
  const out = merge.applyMerge(local, plan).state;
  a.equal(out.v6Course.subjects[24]['英语'], NOW);
  a.equal(out.v6Course.remoteRestored[24]['英语'], 'v6-' + DEVICE + '-course-24-en');
});

check('PM-3 本地已有该跨月键 → 不重复恢复（幂等）', () => {
  const local = courseState({'2026-12:5': {数学: NOW}});
  const plan = merge.planMerge(local, [cloudRow('v6-' + DEVICE + '-course-5-ma-m202612', 5, '数学', NOW, {month: '2026-12'})], FAMILY);
  a.equal(plan.additions.length, 0);
});

check('PM-4 同号日不同月的两行可同时恢复，互不覆盖', () => {
  const local = courseState({});
  const rows = [
    cloudRow('v6-' + DEVICE + '-course-5-cn', 5, '语文', NOW),
    cloudRow('v6-' + DEVICE + '-course-5-cn-m202612', 5, '语文', '2026-12-06T02:00:00Z', {month: '2026-12'})
  ];
  const out = merge.applyMerge(local, merge.planMerge(local, rows, FAMILY)).state;
  a.equal(out.v6Course.subjects[5]['语文'], NOW);
  a.equal(out.v6Course.subjects['2026-12:5']['语文'], '2026-12-06T02:00:00Z');
});

check('PM-5 跨月行 month 与日号自洽校验：月份非法则跳过', () => {
  const local = courseState({});
  const rows = [
    cloudRow('v6-a-course-5-cn-m202613', 5, '语文', NOW, {month: '2026-13'}),
    cloudRow('v6-b-course-5-cn-m', 5, '语文', NOW, {month: 'December'})
  ];
  a.equal(merge.planMerge(local, rows, FAMILY).additions.length, 0);
});

check('PM-6 跨月行 day/month 与 record_id 不一致时跳过（防伪造）', () => {
  const local = courseState({});
  const rows = [cloudRow('v6-' + DEVICE + '-course-9-cn-m202612', 5, '语文', NOW, {month: '2026-12'})];
  a.equal(merge.planMerge(local, rows, FAMILY).additions.length, 0, 'id 里的日号/月份与载荷不一致，拒绝恢复');
});

/* --------------------------------------------------- 碎片领取正则（耦合点） */

const HOOK = read('../v6/r5/reward-hook.mjs');
const hookRe = (() => {
  const m = /export const RECORD = (\/[\s\S]*?\/);/.exec(HOOK);
  a.ok(m, '未能从 reward-hook.mjs 提取 RECORD 正则');
  return new Function('return ' + m[1])();
})();

check('RE-1 reward-hook RECORD 接受跨月 id、仍拒畸形', () => {
  a.ok(hookRe.test('v6-' + DEVICE + '-course-5-cn-m202612'), '跨月 course id 必须能入队领取');
  a.ok(hookRe.test('v6-' + DEVICE + '-course-24-en'), '历史 id 仍必须接受');
  a.ok(hookRe.test('v6c-abc123-complete-语文-d9'), '服务端派生 id 仍必须接受');
  a.ok(!hookRe.test('v6-' + DEVICE + '-course-5-cn-m20261'), '月份位数不对不得接受');
  a.ok(!hookRe.test('v6-' + DEVICE + '-course-5-xx-m202612'), '非法科目码不得接受');
});

const BRIDGE = read('../v6/r5-bridge.js');
const bridgeRe = (() => {
  const m = /var R5_FRAGMENT_RECORD = (\/[\s\S]*?\/);/.exec(BRIDGE);
  a.ok(m, '未能从 r5-bridge.js 提取 R5_FRAGMENT_RECORD');
  return new Function('return ' + m[1])();
})();

check('RE-2 r5-bridge R5_FRAGMENT_RECORD 同步接受跨月 id', () => {
  a.ok(bridgeRe.test('v6-' + DEVICE + '-course-5-cn-m202612'));
  a.ok(bridgeRe.test('v6-' + DEVICE + '-course-24-en'));
  a.ok(!bridgeRe.test('v6-' + DEVICE + '-course-5-cn-m2026'));
});

/* ------------------------------------------------- 写入→云端→恢复 全链路 */

const asCloud = r => ({
  record_id: String(r.record_id), family_id: FAMILY, record_type: r.record_type,
  subject: r.subject, learning_day: r.learning_day,
  record_data: JSON.parse(JSON.stringify(r.record_data))
});

check('RT-1 A 设备上传的跨月记录，B 设备恢复后落在同一作用域键且不再回传', () => {
  const devA = loadBuild(courseState({'2026-12:5': {数学: NOW}}));
  const pushed = courseRows(devA.build()).map(asCloud);
  a.equal(pushed.length, 1, 'A 设备必须真的上传');
  const local = courseState({});
  const out = merge.applyMerge(local, merge.planMerge(local, pushed, FAMILY)).state;
  a.equal(out.v6Course.subjects['2026-12:5']['数学'], NOW, 'B 设备必须恢复到 12 月 5 日，而不是 11 月 5 日');
  a.equal(out.v6Course.subjects[5], undefined, '不得凭空写入当月 5 号');
  const b = loadBuild(out);
  a.equal(courseRows(b.build()).length, 0, 'B 设备不得把刚恢复的记录再传一遍');
});

check('RT-2 11 月 5 日与 12 月 5 日在往返中都不丢、不互相覆盖', () => {
  const devA = loadBuild(courseState({5: {语文: NOW}, '2026-12:5': {语文: '2026-12-06T02:00:00Z'}}));
  const pushed = courseRows(devA.build()).map(asCloud);
  a.equal(pushed.length, 2);
  const local = courseState({});
  const out = merge.applyMerge(local, merge.planMerge(local, pushed, FAMILY)).state;
  a.equal(out.v6Course.subjects[5]['语文'], NOW, '11 月 5 日保留原时间');
  a.equal(out.v6Course.subjects['2026-12:5']['语文'], '2026-12-06T02:00:00Z', '12 月 5 日独立保存');
});

/* ------------------------------- 真实写入器（core）→ 真实上传器（build） */

check('E2E-1 core.recordMakeupCompletion 写的 12 月达标键，build 必须真的上传', () => {
  const state = courseState({});
  globalThis.V6_MONTHLY_DATA = {
    month: '2026-11', pointsPerQuestion: 5,
    schedule: {month: '2026-11', days: [{day: 5, subjects: ['语文'], lesson: {chinese: 1}}]},
    subjects: {cn: {name: '语文', id: 'cn', questions: []}}
  };
  const corePath = fileURLToPath(new URL('../v6/monthly-assessment-core.js', import.meta.url));
  delete require.cache[corePath];
  const core = require(corePath);
  const storage = makeStorage({[STATE_KEY]: JSON.stringify(state)});
  const submission = {
    type: 'assessment-submit', subject: 'cn',
    answers: [true, true, true, true, true], correct: 5, total: 5,
    score: 25, submittedAt: NOW
  };
  const res = core.recordMakeupCompletion(storage, FAMILY, 5, 'cn',
    {month: '2026-12', days: [{day: 5, subjects: ['语文'], lesson: {chinese: 1}}]}, submission);
  a.equal(res.ok, true, '真实达标回写必须成功：' + (res.reason || ''));
  const written = JSON.parse(storage.getItem(STATE_KEY));
  a.equal(written.v6Course.subjects['2026-12:5']['语文'], NOW, 'core 必须写月份作用域键 2026-12:5');
  const rows = courseRows(loadBuild(written).build());
  a.equal(rows.length, 1, 'core 刚写的 12 月达标必须产生 1 条可上传记录（父版这里恒为 0）');
  a.equal(rows[0].record_id, 'v6-' + DEVICE + '-course-5-cn-m202612');
  a.equal(rows[0].record_data.month, '2026-12');
});

console.log(failures.map(x => 'FAIL ' + x).join('\n'));
console.log(`course-month-scope: ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
