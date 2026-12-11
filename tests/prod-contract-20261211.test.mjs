/**
 * prod-contract-20261211.test.mjs
 * 生产契约形状锁（SUPERVISOR-1717 `7615812740` 第 1/3 项）。
 *
 * ⚠️ 这不是数据库往返测试。本文件断言的是「客户端产出的形状」与生产函数体的**可推导约束**
 *    是否一致；它不连接 PostgREST、不经过 RLS、不触发 `r5_record_write_guard`。
 *    生产往返的唯一证据是只读核查文档 docs/v6-prod-contract-readonly-20261211.md
 *    （CloudBase MCP `queryPgDatabase` 实测，2026-12-11T10:0xZ）。
 *
 * 被锁定的生产事实（逐字来自 `pg_proc.prosrc` 只读读取，非仓库推测）：
 *
 *   F1 `r5_guard_record_write`：
 *        anchor := r5_record_anchor_date(record_type, record_data)
 *        —— 'answer' 取 `answer.date`；**其它类型一律取 `completed_at`**。
 *        故月测/补测行一旦携带 `completed_at`，anchor 非空 →
 *          · learning_day 非空且 > prog_day → R5_RECORD_DAY_MISMATCH
 *          · anchor = 今天且 learning_day ≠ 当日计划日 → 需 parent_correction_advance
 *            审计，缺失即 R5_RECORD_DAY_MISMATCH（实测 r5_late_day_evidence 返回
 *            'NOT_SUPERSEDED_DAY' / 'NO_CORRECTION_AUDIT'）
 *        ⇒ 独立测评类行的**唯一安全形状**是：learning_day = NULL 且**不带 completed_at**。
 *
 *   F2 表约束：只有 PRIMARY KEY(record_id)，**没有** (family, type, day, subject) 唯一约束；
 *        去重全靠触发器 `r5_dedupe_by_attempt`（只覆盖 answer / course-attempt）与
 *        `r5_record_write_guard` 的条件分支。⇒ 「前五段不变」不构成任何可落库保证。
 *
 *   F3 权限：`information_schema.role_table_grants` 中 authenticated 对
 *        growth_learning_records **只有 SELECT**；RLS 已启用且 `pg_policy` 为空。
 *        ⇒ 客户端**不能**直插该表，任何写入必须走 SECURITY DEFINER 的 RPC。
 *        这条直接否掉「客户端直插月测行」的设计。
 */
import {strict as a} from 'node:assert';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const monthly = await import('../v6/r5/monthly-records-client.mjs');

const FAMILY = 'little-growth-family-001';
const MONTH = '2026-11';
const rec = (o = {}) => ({
  familyId: FAMILY, month: MONTH, subject: 'ma',
  correct: 12, total: 15, savedAt: '2026-11-30T10:00:00.000Z',
  passGate: 0.8, ...o,
});

test('PC-1 月测行 learning_day 必须为 NULL（月测不是第 N 日）', () => {
  const row = monthly.toRow(rec(), { familyId: FAMILY, month: MONTH, deviceId: 'dev1' });
  a.equal(row.learning_day, null, 'learning_day 必须为空，否则触发当日计划日比对');
  a.equal(row.record_type, 'monthly-exam');
});

test('PC-2 月测行**不得**携带 completed_at（否则 anchor 非空 → 触发器拒绝）', () => {
  const row = monthly.toRow(rec(), { familyId: FAMILY, month: MONTH, deviceId: 'dev1' });
  a.equal(Object.prototype.hasOwnProperty.call(row.record_data, 'completed_at'), false,
    'F1：completed_at 会让 r5_record_anchor_date 返回非空，而 learning_day=NULL 永远 ≠ 当日计划日');
  a.equal(row.record_data.savedAt, '2026-11-30T10:00:00.000Z', '只保留 savedAt 作为审计时间');
});

test('PC-3 月测 record_id 有界且幂等：同分同 id、更高分新 id、不随设备/时间变化', () => {
  const idA = monthly.monthlyRowId({ familyId: FAMILY, month: MONTH, subject: 'ma', correct: 12, total: 15 });
  const idA2 = monthly.monthlyRowId({ familyId: FAMILY, month: MONTH, subject: 'ma', correct: 12, total: 15 });
  const idB = monthly.monthlyRowId({ familyId: FAMILY, month: MONTH, subject: 'ma', correct: 13, total: 15 });
  a.equal(idA, idA2, '重试/换设备必须得到同一 id，否则每次交卷新增一行');
  a.notEqual(idA, idB, '更高分必须落新行（表上只有 INSERT，没有 UPDATE 权限）');
  a.match(idA, /-12of15$/, '答对数与总题数必须进 id，去重才不依赖时间戳');
  a.equal(idA.includes(MONTH), true, '月份必须进 id，否则跨月同科互相覆盖');
});

test('PC-4 月测行 id 空间有界：每科每月 ≤ total+1 行（无时间戳 → 无无界增长）', () => {
  const ids = new Set();
  for (let c = 0; c <= 15; c++) {
    ids.add(monthly.monthlyRowId({ familyId: FAMILY, month: MONTH, subject: 'ma', correct: c, total: 15 }));
  }
  a.equal(ids.size, 16, '0..total 共 total+1 个合法 id');
  a.equal(ids.has(null), false);
});

test('PC-5 读回拒收 learning_day 非空的行（历史英语月测 learning_day=30 不得混入）', () => {
  const bad = {
    record_id: 'v6-x-montly', record_type: 'monthly-exam', subject: '英语',
    learning_day: 30, record_data: { savedAt: '2026-11-30T10:00:00.000Z', month: MONTH },
  };
  a.equal(monthly.fromRow(bad, { familyId: FAMILY, month: MONTH }), null,
    'learning_day=30 的旧英语月测行必须被拒收，避免与「第 N 日」语义混淆');
});

test('PC-6 评分口径：5/6 = 83.33% ≥ 80% 达标；4/6 < 80%（阈值 0.8 不变）', () => {
  a.equal(monthly.deriveScore(5, 6), 83.33);
  a.equal(monthly.PASS_RATIO, 0.8, '80% 闸门不得改动');
  a.equal(5 * 100 >= 80 * 6, true);
  a.equal(4 * 100 >= 80 * 6, false);
});

test('PC-7 SW 版本必须覆盖跨月恢复模块（否则已装设备永远拿旧恢复逻辑）', () => {
  const sw = read('../v6/sw.js');
  const version = (sw.match(/const VERSION='([^']+)'/) || [])[1];
  a.ok(version, 'SW 必须有 VERSION');
  // 原先断言版本号含字面量 20261212，任何后续升版都会误报（字面量断言的老毛病）。
  // 真正要锁的是「相对上一版必须升过」，而不是某个具体日期串。
  a.equal(/^2026\d{4}-v6-[a-z0-9-]+$/.test(version), true, `SW VERSION 形状不符，实际=${version}`);
  a.notEqual(version, '20261212-v6-makeup-detail', 'SW VERSION 未升版：已装设备会继续用旧缓存');

  const coreList = (sw.match(/const CORE_FILES=\[([\s\S]*?)\];/) || [])[1] || '';
  a.equal(coreList.includes('./family-progress-merge.mjs'), true,
    '恢复模块必须进预缓存，否则离线首屏缺模块');

  const freshSync = (sw.match(/const freshSync = ([\s\S]*?);/) || [])[1] || '';
  a.equal(freshSync.includes('/family-progress-merge.mjs'), true,
    '恢复逻辑必须走网络优先，否则 RUNTIME 缓存会长期压住修复');
  a.equal(freshSync.includes('/family-auto-sync.js'), true);
});

test('PC-8 跨月日课上传形状：作用域键 → learning_day=日号 + record_id 带月份段', () => {
  const sync = read('../v6/family-auto-sync.js');
  a.equal(sync.includes('courseDayOf'), true, '必须用 courseDayOf 解析三种键形状');
  a.equal(sync.includes('"-m"+pos.month.replace("-","")') || sync.includes("'-m'+pos.month.replace('-','')"),
    true, '跨月 id 必须在末尾追加 -mYYYYMM（前 5 段序位不变，避开服务端 split_part）');
  a.equal(/scoped\s*\?/.test(sync), true, '月份段只对跨月/历史作用域键追加，当月数字键 id 逐字不变');
});
