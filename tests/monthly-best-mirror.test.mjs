import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

import { mirrorServerResult, restoreMonthlyBest, localKey, bestOf, savedAtOf } from '../v6/r5/monthly-best-mirror.mjs';
import { evaluatePapers, monthly80Decision, MONTHLY_80_RULE } from '../v6/monthly-80-gate.mjs';
import { loadMonthlyCore } from '../v6/monthly-flow-reviewf.mjs';

/**
 * 月测成绩「服务端确认后镜像 + 首页读云端 best」契约（SUPERVISOR-1419 `7646214181`）
 *
 * 主管裁定：F7e 原来「把缺陷存在当 PASS」必须改成实际首页解锁断言——
 * 「先低分后达标、再低分仍解锁」，不用手造聚合替代。
 *
 * 本测试全部用**真实模块**：
 *   · 真实 core（vm 装载 monthly-assessment-core.js）的 `mergePaperRecord` / `readMonthlyScores`；
 *   · 真实 `evaluatePapers` / `monthly80Decision`（80% 规则唯一来源，不复制、不改）；
 *   · 真实镜像模块 `v6/r5/monthly-best-mirror.mjs`。
 * 服务端返回体按 `db/candidates/20261211_r5_assessment_rpc.sql` 的真实字段构造
 * （status/record_id/correct/total/score/passed/best_score），不发明字段。
 */

const V6 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../v6');
const FAM = 'mirror-family-a01';
const MONTH = '2026-11';

/** 真实 core 需要的 storage 形状（getItem/setItem/length/key）。 */
class Store {
  constructor(seed = {}) { this.m = new Map(Object.entries(seed)); }
  get length() { return this.m.size; }
  key(i) { return Array.from(this.m.keys())[i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(String(k), String(v)); }
  keys() { return Array.from(this.m.keys()); }
}

const { C } = loadMonthlyCore();

/** 服务端「交卷返回」真实形状（RECORDED / ALREADY_RECORDED）。 */
function serverRecorded(subject, correct, total, extra = {}) {
  const score = Math.round((correct / total) * 10000) / 100;
  return {
    status: 'RECORDED', zero_write: false,
    record_id: 'v6-assess-monthly-' + FAM + '-' + MONTH + '-' + subject + '-' + correct + 'of' + total,
    kind: 'monthly', month: MONTH, paper: 'month-' + MONTH, paper_kind: 'month',
    source_day: null, subject, correct, total, score, ratio: correct / total,
    gate: 0.8, passed: (correct / total) >= 0.8, best_score: score, grant_id: null,
    recorded_at: '2026-12-12T14:30:00', ...extra,
  };
}

const write = (store, subject, correct, total, nowIso) => mirrorServerResult({
  storage: store, core: C, familyId: FAM, month: MONTH, subject,
  server: serverRecorded(subject, correct, total), savedAt: nowIso || '2026-12-12T14:30:00+08:00',
});

function papersOf(store) {
  return evaluatePapers(C, { storage: store, familyId: FAM, month: MONTH });
}

test('MIRROR-1 先低分、后达标、再低分：本机键按「仅更高覆盖」保留最佳', () => {
  const s = new Store();
  const low1 = write(s, 'en', 13, 20, '2026-12-12T14:20:00+08:00');
  assert.equal(low1.ok, true);
  assert.equal(low1.wrote, true);
  assert.equal(low1.action, 'insert');
  assert.equal(low1.score, 65);

  const high = write(s, 'en', 20, 20, '2026-12-12T14:25:00+08:00');
  assert.equal(high.wrote, true);
  assert.equal(high.action, 'replace');
  assert.equal(high.bestScore, 100);

  const low2 = write(s, 'en', 13, 20, '2026-12-12T14:30:00+08:00');
  assert.equal(low2.ok, true, '低分不是错误：服务端确实记了这次尝试');
  assert.equal(low2.wrote, false, '低分不得覆盖既有最佳');
  assert.equal(low2.reason, 'LOWER_SCORE_REJECTED');
  assert.equal(low2.bestScore, 100);

  const rows = JSON.parse(s.getItem(localKey('en', MONTH, FAM)));
  assert.equal(rows.length, 2, '只保留「首次 + 更高分」两条，不随重考次数增长');
  assert.deepEqual(rows.map((r) => r.score), [65, 100]);
  // 真实 core 的读取口径：本科记录里最佳可用（末条 = 最佳）
  const scores = C.readMonthlyScores(s, FAM, MONTH);
  assert.equal(scores.en.correct, 20);
});

test('MIRROR-2 首页解锁（真实 evaluatePapers + monthly80Decision）：低分不放行 → 达标放行 → 再低分仍放行', () => {
  const s = new Store();
  // 语文/数学/科学先达标
  for (const sub of ['cn', 'ma', 'sc']) write(s, sub, 20, 20, '2026-12-12T14:10:00+08:00');
  // 英语先低分（先低分）
  write(s, 'en', 13, 20, '2026-12-12T14:20:00+08:00');

  const p1 = papersOf(s);
  assert.equal(p1.ok, true);
  assert.equal(p1.allPassed, false);
  assert.deepEqual(p1.below, ['en']);
  const d1 = monthly80Decision({ courseComplete: true, papers: p1, nextMonth: '2026-12' });
  assert.equal(d1.allowed, false);
  assert.equal(d1.reason, 'MONTHLY_SUBJECT_BELOW_80');
  assert.equal(d1.threshold, MONTHLY_80_RULE.paperThreshold, '阈值仍是被裁决的 0.8，未改');

  // 达标（补考）
  write(s, 'en', 20, 20, '2026-12-12T14:25:00+08:00');
  const p2 = papersOf(s);
  assert.equal(p2.allPassed, true);
  assert.deepEqual(p2.passed.sort(), ['cn', 'en', 'ma', 'sc']);
  const d2 = monthly80Decision({ courseComplete: true, papers: p2, nextMonth: '2026-12' });
  assert.equal(d2.allowed, true);
  assert.equal(d2.reason, 'ALLOWED');

  // 再低分（同一科再考差一次）→ 首页仍解锁
  write(s, 'en', 9, 20, '2026-12-12T14:30:00+08:00');
  const p3 = papersOf(s);
  assert.equal(p3.allPassed, true, '既有最佳不被低分覆盖');
  const d3 = monthly80Decision({ courseComplete: true, papers: p3, nextMonth: '2026-12' });
  assert.equal(d3.allowed, true);
});

test('MIRROR-3 失败不伪成功：非确认状态 / core 缺失 / 存储写失败 一律不写', () => {
  const s = new Store();
  for (const status of ['MONTH_NOT_QUALIFIED', 'UNKNOWN_PAPER', 'BAD_ANSWERS', 'UNAUTHENTICATED', '', null]) {
    const r = mirrorServerResult({ storage: s, core: C, familyId: FAM, month: MONTH, subject: 'en',
      server: { status, correct: 20, total: 20 }, savedAt: '2026-12-12T14:30:00+08:00' });
    assert.equal(r.ok, false, 'status=' + String(status) + ' 必须拒绝');
    assert.equal(r.wrote, false);
    assert.match(r.reason, /^NOT_CONFIRMED/);
  }
  assert.equal(s.keys().length, 0, '拒绝分支零写入');

  const noCore = mirrorServerResult({ storage: s, core: null, familyId: FAM, month: MONTH, subject: 'en',
    server: serverRecorded('en', 20, 20), savedAt: '2026-12-12T14:30:00+08:00' });
  assert.equal(noCore.ok, false);
  assert.equal(noCore.reason, 'CORE_MISSING');
  assert.equal(s.keys().length, 0, 'core 未装载时不写（不做「看起来像成功」的兜底）');

  const broken = new Store();
  broken.setItem = () => { throw new Error('QuotaExceededError'); };
  const quota = mirrorServerResult({ storage: broken, core: C, familyId: FAM, month: MONTH, subject: 'en',
    server: serverRecorded('en', 20, 20), savedAt: '2026-12-12T14:30:00+08:00' });
  assert.equal(quota.ok, false);
  assert.equal(quota.reason, 'STORAGE_WRITE_FAILED');
  assert.equal(quota.wrote, false, '写失败必须如实返回 false，页面据此显示「未写入」');
});

test('MIRROR-4 只写月测键：不碰 v6Course 日课键、不碰旧英语键、不碰游戏存档', () => {
  const s = new Store({
    'growth-workbench-v6-adaptive-2': JSON.stringify({ v6Course: { subjects: {} } }),
    'v6-english-monthly-exam-v1': '[]',
  });
  const before = s.getItem('growth-workbench-v6-adaptive-2');
  write(s, 'en', 20, 20);
  write(s, 'cn', 18, 20);
  assert.equal(s.getItem('growth-workbench-v6-adaptive-2'), before, '日课/存档状态逐字节不变');
  assert.equal(s.getItem('v6-english-monthly-exam-v1'), '[]', '旧英语键不被改写');
  const added = s.keys().filter((k) => !['growth-workbench-v6-adaptive-2', 'v6-english-monthly-exam-v1'].includes(k));
  assert.deepEqual(added.sort(), [localKey('cn', MONTH, FAM), localKey('en', MONTH, FAM)].sort());
});

test('MIRROR-5 家庭/月份隔离：不同家庭写不同键，旧行不被清、不参与比较', () => {
  const s = new Store();
  const other = 'mirror-family-b02';
  mirrorServerResult({ storage: s, core: C, familyId: other, month: MONTH, subject: 'en',
    server: { ...serverRecorded('en', 20, 20), month: MONTH }, savedAt: '2026-12-12T14:00:00+08:00' });
  const r = write(s, 'en', 13, 20);
  assert.equal(r.ok, true);
  assert.equal(r.wrote, true, '别的家庭 100 分不能挡住本家庭的首次写入');
  assert.equal(r.bestScore, 65, '比较只看本家庭本月的行');
  const dec = mirrorServerResult({ storage: s, core: C, familyId: 'bad', month: MONTH, subject: 'en',
    server: serverRecorded('en', 20, 20), savedAt: '2026-12-12T14:30:00+08:00' });
  assert.equal(dec.reason, 'FAMILY_ID_REQUIRED');
  const dec2 = mirrorServerResult({ storage: s, core: C, familyId: FAM, month: '2026-13', subject: 'en',
    server: serverRecorded('en', 20, 20) });
  assert.equal(dec2.reason, 'MONTH_INVALID');
});

test('MIRROR-6 不采信服务端自报 score：一律按 correct/total 重算', () => {
  const s = new Store();
  const r = mirrorServerResult({ storage: s, core: C, familyId: FAM, month: MONTH, subject: 'cn',
    server: { status: 'RECORDED', correct: 13, total: 20, score: 100, passed: true },
    savedAt: '2026-12-12T14:30:00+08:00' });
  assert.equal(r.ok, true);
  assert.equal(r.score, 65, '正确的计数是 13/20，score=100 的自报值必须被忽略');
  const rows = JSON.parse(s.getItem(localKey('cn', MONTH, FAM)));
  assert.equal(rows[0].score, 65);
  assert.equal(rows[0].passed, false, 'passed 也按计数重算（13/20 < 80%）');
});

test('MIRROR-7 首页恢复读云端 best：四科逐科镜像，某科读取失败则整体 ok=false 且该科零写入', async () => {
  const s = new Store();
  const bests = {
    cn: { correct: 20, total: 20, score: 100, passed: true, recorded_at: '2026-12-12T14:05:00' },
    ma: { correct: 18, total: 20, score: 90, passed: true, recorded_at: '2026-12-12T14:06:00' },
    sc: { correct: 16, total: 20, score: 80, passed: true, recorded_at: '2026-12-12T14:07:00' },
    // en：云端读取抛错
  };
  const out = await restoreMonthlyBest({
    storage: s, core: C, familyId: FAM, month: MONTH, savedAt: '2026-12-12T14:35:00+08:00',
    readBest: async ({ subject }) => {
      if (subject === 'en') throw new Error('RPC_FAILED');
      return { ok: true, status: 'OK', best: bests[subject], attempts: 1 };
    },
  });
  assert.equal(out.ok, false, '有一科没读成 → 整体不成功（不得把部分成功当整体成功）');
  assert.equal(out.restored, 3);
  assert.equal(out.subjects.en.ok, false);
  assert.match(out.subjects.en.reason, /^READ_FAILED/);
  assert.equal(s.getItem(localKey('en', MONTH, FAM)), null, '失败的那一科不写');
  assert.equal(JSON.parse(s.getItem(localKey('cn', MONTH, FAM)))[0].score, 100);

  // 四科全部读成功（含「云端确实没有成绩」= 未交卷，属正常态）
  const s2 = new Store();
  const okOut = await restoreMonthlyBest({
    storage: s2, core: C, familyId: FAM, month: MONTH, savedAt: '2026-12-12T14:35:00+08:00',
    readBest: async ({ subject }) => (subject === 'en'
      ? { ok: true, status: 'OK', best: null, attempts: 0 }
      : { ok: true, status: 'OK', best: bests[subject], attempts: 2 }),
  });
  assert.equal(okOut.ok, true);
  assert.equal(okOut.subjects.en.hasBest, false);
  assert.equal(s2.getItem(localKey('en', MONTH, FAM)), null, '云端没有成绩就不造一条');
  assert.equal(papersOf(s2).missing.includes('en'), true, '首页仍如实显示英语未交卷');
});

test('MIRROR-8 源码锁：补测（kind=makeup）不得镜像进月测键；hub 首页恢复在渲染之前', () => {
  const rpc = readFileSync(path.join(V6, 'r5/assessment-page-rpc.mjs'), 'utf8');
  assert.ok(rpc.includes("if (kind === 'monthly') {"), 'submitPicks 必须按 kind 分流镜像');
  assert.ok(rpc.indexOf("if (kind === 'monthly') {") < rpc.indexOf('mirrorServerResult({'),
    'kind 闸门必须在镜像调用之前');

  const hub = readFileSync(path.join(V6, 'monthly-assessment-hub.html'), 'utf8');
  const restore = hub.indexOf('restoreMonthlyBest');
  const render = hub.indexOf('renderMonthly80({');
  assert.ok(restore > 0 && render > 0, 'hub 必须有云端 best 恢复与 80% 渲染');
  assert.ok(restore < render, '首页恢复必须发生在 80% 判定渲染之前');
  assert.ok(hub.includes("globalThis.__V6_ASSESSMENT_RPC__ === true"),
    'home 恢复只在该开关打开时发生（默认零请求）');
});

test('MIRROR-9 savedAtOf：服务端无时区字符串按 +08:00 解释，非法则退回调用方时间', () => {
  assert.equal(savedAtOf('2026-12-12T14:30:00'), '2026-12-12T14:30:00+08:00');
  assert.equal(savedAtOf('2026-12-12T06:30:00Z'), '2026-12-12T06:30:00Z');
  assert.equal(savedAtOf(null, '2026-12-12T14:35:00+08:00'), '2026-12-12T14:35:00+08:00');
  assert.equal(savedAtOf('not-a-time', 'fallback'), 'fallback');
  assert.equal(bestOf([{ correct: 13, total: 20 }, { correct: 18, total: 20 }]).correct, 18);
});
