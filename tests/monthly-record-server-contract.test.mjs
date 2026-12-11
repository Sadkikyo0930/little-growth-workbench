/**
 * 月测记录「服务端契约锁」测试（AGO-WB-REAL-002 / CONTRACT-LOCK / 2026-12-11）
 *
 * 背景：PLAN-A（582330d2）把月测成绩写进正式表 growth_learning_records，但当时只由浏览器探针
 * 在隔离宿主里跑通，**没有任何断言把「客户端发的行」和「仓库里能读到的服务端契约」绑在一起**。
 * 一旦有人改了 GRANT 列、或客户端悄悄加了 UPDATE（正式表根本没授 UPDATE），线上才会以
 * 42501 / column privilege 的形式暴露，而这类错误最容易被误读成网络问题。
 *
 * 本测试只锁「仓库内可证」的部分，不臆造生产行为：
 *   · 列白名单来自 `v6/family-member-insert-policy.sql`（真实授权脚本），逐字解析，不手抄；
 *   · RLS 条件来自同一脚本的 WITH CHECK；
 *   · 表形状（learning_day 可空、record_type 为 text 无 CHECK）来自 `db/isolated/schema.sql`；
 *   · 生产触发器 r5_guard_record_write 的真实函数体**不在仓库内**（仓库只有测试桩），
 *     因此本文件**不对它做任何断言**，只由 db/preflight/20261211_monthly_exam_contract_readonly.sql
 *     在有只读权限时读取——不猜、不假设为放行。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

const GRANT_SQL = read('v6/family-member-insert-policy.sql');
const SCHEMA_SQL = read('db/isolated/schema.sql');
const CLIENT_PATH = 'v6/r5/monthly-records-client.mjs';
const CLIENT_SRC = read(CLIENT_PATH);
const mrc = await import('../v6/r5/monthly-records-client.mjs');
const core = await import('../v6/monthly-assessment-core.js').then(m => m.default || globalThis.V6MonthlyAssessment);

const FID = 'm80flow20261210';
const MONTH = '2026-11';

/** 从授权脚本里解析 `GRANT INSERT (a, b, ...) ON TABLE public.growth_learning_records TO authenticated;` */
function grantedInsertColumns(sql) {
  const m = sql.match(/GRANT\s+INSERT\s*\(([^)]*)\)\s*\n?\s*ON\s+TABLE\s+public\.growth_learning_records\s+TO\s+authenticated\s*;/i);
  assert.ok(m, '未在授权脚本里找到 INSERT 列级授权语句（契约来源变了，先确认再改测试）');
  return m[1].split(',').map(s => s.trim()).filter(Boolean).sort();
}

function policyBlock(sql, name) {
  const re = new RegExp('CREATE POLICY ' + name + '[\\s\\S]*?;', 'i');
  const m = sql.match(re);
  assert.ok(m, '未找到策略 ' + name);
  return m[0];
}

/** 假 rdb：记录调用，返回预设结果；只实现客户端实际用到的最小接口。 */
function fakeRdb({insertResults = [], pullRows = [], pullError = null} = {}) {
  const calls = {insert: [], select: [], eq: []};
  let i = 0;
  return {
    calls,
    from(table) {
      assert.equal(table, 'growth_learning_records');
      const api = {
        insert(row) {
          calls.insert.push(row);
          const out = insertResults[i++] || {error: null};
          return Promise.resolve(out);
        },
        select(cols) {
          calls.select.push(cols);
          const chain = {
            eq(col, val) {
              calls.eq.push([col, val]);
              return chain;
            },
            then(resolve) { return Promise.resolve(pullError ? {error: pullError} : {data: pullRows, error: null}).then(resolve); },
          };
          return chain;
        },
      };
      return api;
    },
  };
}

const pad2 = v => String(v).padStart(2, '0');
const rec = (subject, correct, total, savedAt, month = MONTH) => ({
  subject, familyId: FID, month, correct, total, score: correct * 5,
  savedAt: savedAt || ('2026-12-11T01:' + pad2(correct) + ':00Z'),
});

function memStorage(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    get length() { return m.size; },
    key(i) { return Array.from(m.keys())[i] ?? null; },
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { m.set(k, String(v)); },
    removeItem(k) { m.delete(k); },
    _map: m,
  };
}

// ---------------------------------------------------------------- R1 契约来源
test('R1 GRANT 的 INSERT 列白名单与客户端写入列完全一致（多一列即线上 42501）', () => {
  const granted = grantedInsertColumns(GRANT_SQL);
  assert.deepEqual(granted, ['created_by', 'family_id', 'learning_day', 'record_data', 'record_id', 'record_type', 'subject']);
  const row = mrc.toRow(rec('cn', 16, 20), {familyId: FID, month: MONTH, deviceId: 'devA', createdBy: 'uid-1'});
  assert.ok(row, '合法记录应能构造行');
  const keys = Object.keys(row).sort();
  assert.deepEqual(keys, granted, '客户端列必须与 GRANT 列白名单逐项相等');
  // 明确否定：正式表没有 created_at/updated_at 的插入授权
  assert.equal('created_at' in row, false);
  assert.equal('updated_at' in row, false);
});

test('R2 正式表对 authenticated 撤销 UPDATE/DELETE（覆盖高分只能靠新增行，不靠改行）', () => {
  assert.match(GRANT_SQL, /REVOKE\s+INSERT,\s*UPDATE,\s*DELETE\s+ON\s+TABLE\s+public\.growth_learning_records\s+FROM\s+authenticated\s*;/i);
  assert.match(GRANT_SQL, /REVOKE\s+UPDATE\s*\([^)]*\)\s*ON\s+TABLE\s+public\.growth_learning_records\s+FROM\s+authenticated\s*;/i);
  // 客户端源码层面也不允许出现改行/删行调用
  assert.equal(/\.update\s*\(/.test(CLIENT_SRC), false, '月测客户端不得调用 update');
  assert.equal(/\.delete\s*\(/.test(CLIENT_SRC), false, '月测客户端不得调用 delete');
  assert.equal(/method\s*:\s*['"](PATCH|PUT|DELETE)['"]/.test(CLIENT_SRC), false, '月测客户端不得直接发 PATCH/PUT/DELETE');
});

test('R3 RLS WITH CHECK 要求家庭成员 + created_by = 会话 sub，客户端必须带同一 uid', () => {
  const policy = policyBlock(GRANT_SQL, 'growth_learning_member_insert');
  assert.match(policy, /growth_is_family_member\(family_id\)/);
  assert.match(policy, /created_by\s*=\s*\(SELECT auth\.jwt\(\)\s*->>\s*'sub'\)/i);
  const row = mrc.toRow(rec('ma', 17, 20), {familyId: FID, month: MONTH, createdBy: 'uid-parent-owner'});
  assert.equal(row.created_by, 'uid-parent-owner');
  // created_by 缺失 → 必然 42501，客户端应提前 fail-closed（R6）
  const bad = mrc.toRow(rec('ma', 17, 20), {familyId: FID, month: MONTH});
  assert.equal(bad.created_by, null);
});

// ---------------------------------------------------------------- R4/R5 表形状
test('R4 表形状：record_type 为 text 无 CHECK、learning_day 可空、record_data 非空 jsonb', () => {
  const def = SCHEMA_SQL.match(/CREATE TABLE public\.growth_learning_records\s*\(([\s\S]*?)\);/i);
  assert.ok(def, '未找到 growth_learning_records 表定义');
  const body = def[1];
  assert.match(body, /record_type\s+text\s+NOT NULL/i);
  assert.match(body, /learning_day\s+integer/i);
  assert.equal(/learning_day\s+integer\s+NOT NULL/i.test(body), false, 'learning_day 必须可空，月测才不需要编造「第 N 日」');
  assert.equal(/record_type[^,\n]*CHECK/i.test(body), false, '仓库内不应存在 record_type 的 CHECK 白名单（若有则必须同步扩表）');
  assert.match(body, /record_data\s+jsonb\s+NOT NULL/i);
});

test('R5 行值形状：learning_day=null、record_type=monthly-exam、record_data 自描述且不含日课键', () => {
  const row = mrc.toRow(rec('sc', 18, 20), {familyId: FID, month: MONTH, deviceId: 'ipad', createdBy: 'uid-1'});
  assert.equal(row.record_type, 'monthly-exam');
  assert.equal(row.learning_day, null);
  assert.equal(row.subject, '科学');
  assert.equal(row.record_data.month, MONTH);
  assert.equal(row.record_data.subject, 'sc');
  assert.equal(row.record_data.familyId, FID);
  assert.equal(row.record_data.device_id, 'ipad');
  assert.equal(row.record_data.correct, 18);
  assert.equal(row.record_data.total, 20);
  // 月测行绝不携带日课/学习日字段
  assert.equal('day' in row.record_data, false);
  assert.equal('day_index' in row.record_data, false);
  assert.equal('learning_day' in row.record_data, false);
});

test('R6 created_by 缺失/为空 → 传输层直接 CREATED_BY_REQUIRED（不把 RLS 42501 当网络错）', () => {
  const rdb = fakeRdb();
  for (const createdBy of [undefined, null, '']) {
    const t = mrc.createProductionMonthlyTransport({rdb, familyId: FID, month: MONTH, createdBy});
    assert.equal(t.available, false);
    assert.equal(t.reason, 'CREATED_BY_REQUIRED');
  }
  const okT = mrc.createProductionMonthlyTransport({rdb, familyId: FID, month: MONTH, createdBy: 'uid-1'});
  assert.equal(okT.available, true);
  assert.equal(okT.mode, 'production');
  // 家庭/月份非法同样 fail-closed
  assert.equal(mrc.createProductionMonthlyTransport({rdb, familyId: 'x', month: MONTH, createdBy: 'u'}).reason, 'FAMILY_ID_REQUIRED');
  assert.equal(mrc.createProductionMonthlyTransport({rdb, familyId: FID, month: '2026-13-01', createdBy: 'u'}).reason, 'MONTH_INVALID');
  assert.equal(mrc.createProductionMonthlyTransport({rdb: null, familyId: FID, month: MONTH, createdBy: 'u'}).reason, 'RDB_NOT_READY');
});

// ---------------------------------------------------------------- R7 行 id 有界
test('R7 行 id 与分数绑定：同分重复交卷只有一行（有界），更高分才新增一行', () => {
  const id = (subject, correct, total = 20) => mrc.monthlyRowId({familyId: FID, month: MONTH, subject, correct, total});
  // 30 次同分重传 → 仍然同一个 id（跨设备同分自动合并，主键冲突走 23505 幂等）
  const sameScoreIds = new Set();
  for (let i = 0; i < 30; i++) sameScoreIds.add(id('cn', 16));
  assert.equal(sameScoreIds.size, 1);
  assert.equal([...sameScoreIds][0], 'v6-monthly-' + FID + '-' + MONTH + '-cn-16of20');
  // 分数变化 → 新行；每科每月最多 total+1 行
  const allIds = new Set();
  for (let c = 0; c <= 20; c++) allIds.add(id('cn', c));
  assert.equal(allIds.size, 21, '同一科同一月最多 21 行（0..20 分），行数有界');
  // 月份 / 家庭 / 科目 维度互不相撞
  assert.notEqual(id('cn', 16), id('ma', 16));
  assert.notEqual(id('cn', 16), mrc.monthlyRowId({familyId: 'other-fam-1', month: MONTH, subject: 'cn', correct: 16, total: 20}));
  assert.notEqual(id('cn', 16), mrc.monthlyRowId({familyId: FID, month: '2026-12', subject: 'cn', correct: 16, total: 20}));
  // 形态约束：≤160 字符、仅 [A-Za-z0-9-]
  for (const v of allIds) {
    assert.ok(v.length <= 160);
    assert.match(v, /^[A-Za-z0-9-]+$/);
  }
  // 非法输入一律 null，不造半个 id
  assert.equal(id('cn', 21), null);
  assert.equal(id('cn', -1), null);
  assert.equal(id('cn', 1.5), null);
  assert.equal(mrc.monthlyRowId({familyId: FID, month: '2026-11-01', subject: 'cn', correct: 1, total: 20}), null);
  assert.equal(mrc.monthlyRowId({familyId: 'x', month: MONTH, subject: 'cn', correct: 1, total: 20}), null);
  assert.equal(mrc.monthlyRowId({familyId: FID, month: MONTH, subject: 'xx', correct: 1, total: 20}), null);
});

// ---------------------------------------------------------------- R8 幂等 / 错误
test('R8 push：主键冲突 23505 计为幂等跳过；其它错误必须抛出（不静默吞掉）', async () => {
  const rdb = fakeRdb({insertResults: [{error: null}, {error: {code: '23505', message: 'duplicate key'}}, {error: {code: '42501', message: 'permission denied'}}]});
  const t = mrc.createProductionMonthlyTransport({rdb, familyId: FID, month: MONTH, createdBy: 'uid-1'});
  const first = await t.push([rec('cn', 16, 20)]);
  assert.equal(first.ok, true);
  assert.equal(first.transmitted, 1);
  const dup = await t.push([rec('cn', 16, 20)]);
  assert.equal(dup.transmitted, 0, '23505 只跳过，不计入 transmitted');
  await assert.rejects(() => t.push([rec('en', 17, 20)]), /MONTHLY_ROW_INSERT_FAILED:permission denied/);
  // 非法记录（月份不符/科目未知）不产生行
  const nothing = await t.push([{...rec('cn', 10, 20), month: '2026-12'}, {...rec('cn', 10, 20), subject: 'zz'}]);
  assert.equal(nothing.transmitted, 0);
  assert.equal(rdb.calls.insert.length, 3, '只有三次真实插入请求，非法记录一条都没发');
});

test('R9 pull：家庭 + record_type + 月份三重过滤，异构/异家/异月的行全部丢弃', async () => {
  const good = mrc.toRow(rec('cn', 16, 20), {familyId: FID, month: MONTH, createdBy: 'uid-1'});
  const pullRows = [
    good,
    {...good, record_type: 'answer'},                                  // 异构：日课答题
    {...good, record_id: 'x2', family_id: 'other-fam-1'},               // 异家
    {...good, record_id: 'x3', record_data: {...good.record_data, month: '2026-10'}}, // 异月
    {...good, record_id: 'x4', record_data: {...good.record_data, total: 0}},         // 脏值
  ];
  const rdb = fakeRdb({pullRows});
  const t = mrc.createProductionMonthlyTransport({rdb, familyId: FID, month: MONTH, createdBy: 'uid-1'});
  const out = await t.pull();
  assert.equal(out.ok, true);
  assert.equal(out.records.length, 1, '五条里只有一条合法月测记录');
  assert.equal(out.records[0].subject, 'cn');
  assert.equal(out.records[0].correct, 16);
  // 2026-12-11（7610862634）：pull 必须**按月份**过滤，否则历史行上限会把新月成绩挤掉。
  // fakeRdb 没有 like/range 能力 → 走 `record_data->>month` 等价月份过滤（同一语义的降级路径）。
  assert.deepEqual(rdb.calls.eq, [['family_id', FID], ['record_type', 'monthly-exam'], ['record_data->>month', MONTH]],
    '查询必须带家庭 + record_type + 月份三重过滤');
  // 拉取失败必须抛出，不能当成功返回空
  const bad = mrc.createProductionMonthlyTransport({rdb: fakeRdb({pullError: {message: 'boom'}}), familyId: FID, month: MONTH, createdBy: 'uid-1'});
  await assert.rejects(() => bad.pull(), /MONTHLY_ROW_SELECT_FAILED:boom/);
});

test('R10 恢复：低分不降级、更高分覆盖、同分保留首次（复用真实 mergePaperRecord 口径）', async () => {
  assert.equal(typeof core.mergePaperRecord, 'function');
  const key = 'v6-cn-monthly-exam-v1:' + MONTH + ':' + FID;
  const localHigh = mrc.fromRow(mrc.toRow(rec('cn', 18, 20), {familyId: FID, month: MONTH, createdBy: 'u'}), {familyId: FID, month: MONTH});

  // 远端只有 16 分 → 本地 18 分必须保留
  let storage = memStorage({[key]: JSON.stringify([localHigh])});
  let t = mrc.createProductionMonthlyTransport({
    rdb: fakeRdb({pullRows: [mrc.toRow(rec('cn', 16, 20), {familyId: FID, month: MONTH, createdBy: 'u'})]}),
    familyId: FID, month: MONTH, createdBy: 'u',
  });
  let out = await t.restoreToStorage(storage, MONTH, core.mergePaperRecord);
  assert.equal(out.restored, 0);
  assert.equal(out.kept, 1);
  assert.equal(JSON.parse(storage.getItem(key)).length, 1, '低分不得追加到本地');

  // 远端 19 分 → 覆盖本地
  storage = memStorage({[key]: JSON.stringify([localHigh])});
  t = mrc.createProductionMonthlyTransport({
    rdb: fakeRdb({pullRows: [mrc.toRow(rec('cn', 19, 20), {familyId: FID, month: MONTH, createdBy: 'u'})]}),
    familyId: FID, month: MONTH, createdBy: 'u',
  });
  out = await t.restoreToStorage(storage, MONTH, core.mergePaperRecord);
  assert.equal(out.restored, 1);
  const after = JSON.parse(storage.getItem(key));
  assert.equal(after.length, 2);
  assert.equal(after[1].correct, 19);

  // 同分 → 保留首次（不追加重复行）
  storage = memStorage({[key]: JSON.stringify([localHigh])});
  t = mrc.createProductionMonthlyTransport({
    rdb: fakeRdb({pullRows: [mrc.toRow(rec('cn', 18, 20), {familyId: FID, month: MONTH, createdBy: 'u'})]}),
    familyId: FID, month: MONTH, createdBy: 'u',
  });
  out = await t.restoreToStorage(storage, MONTH, core.mergePaperRecord);
  assert.equal(out.restored, 0);
  assert.equal(out.kept, 1);
  assert.equal(storage.getItem('v6Course.subjects'), null, '恢复过程绝不写日课键');
});

test('R11 跨月：record.month 与目标月份不符即不产行（补测写回原月份，不串月）', () => {
  const t = {familyId: FID, month: MONTH, createdBy: 'u'};
  assert.equal(mrc.toRow(rec('cn', 16, 20, null, '2026-12'), t), null);
  assert.ok(mrc.toRow(rec('cn', 16, 20, null, MONTH), t));
});

test('R12 生产传输默认关闭：未显式开启时 pickMonthlyTransport 一律 fail-closed', () => {
  // 2026-12-11（7614017595）：uploadAllowed 必须显式 true（本轮在线身份验证成功）才建传输，
  // 故这三个「看 prodEnabled 语义」的用例显式带 uploadAllowed: true。

  const coreLike = {createCloudTransport: () => ({available: true, mode: 'isolated'})};
  const off = mrc.pickMonthlyTransport({core: coreLike, baseUrl: '', fetchImpl: null, allowedBases: [], familyId: FID, month: MONTH, rdb: fakeRdb(), prodEnabled: false, createdBy: 'u', uploadAllowed: true});
  assert.equal(off.available, false);
  assert.equal(off.reason, 'MONTHLY_SYNC_NOT_ENABLED');
  // 隔离 base 未在白名单 → 不得回退到生产
  const notAllowed = mrc.pickMonthlyTransport({core: coreLike, baseUrl: 'https://evil.example', fetchImpl: null, allowedBases: ['http://127.0.0.1:8787'], familyId: FID, month: MONTH, rdb: fakeRdb(), prodEnabled: true, createdBy: 'u', uploadAllowed: true});
  assert.equal(notAllowed.available, false);
  assert.equal(notAllowed.reason, 'ISOLATED_BASE_NOT_ALLOWED');
  const on = mrc.pickMonthlyTransport({core: coreLike, baseUrl: '', fetchImpl: null, allowedBases: [], familyId: FID, month: MONTH, rdb: fakeRdb(), prodEnabled: true, createdBy: 'u', uploadAllowed: true});
  assert.equal(on.available, true);
  assert.equal(on.mode, 'production');
});
