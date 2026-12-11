/**
 * 补测分数明细跨设备同步测试（AGO-WB-REAL-002 / MAKEUP-DETAIL / 2026-12-11）
 *
 * 响应 SUPERVISOR-1717（7615812740）：「补测分数明细须跨设备可见（含未达标，后续仅更高分覆盖），
 * 沿用月测独立记录方式做候选，80% 不变，不改旧档。」
 *
 * 锁什么（每条都对应一个可复现的真实行为，不是形式断言）：
 *   M1 行契约与正式表 INSERT 列白名单逐项相等，且 record_type 与月测互斥；
 *   M2 未达标（<80%）的作答也必须上传与恢复（只是不标达标）；
 *   M3 同分重传走 23505 幂等（跨设备同分自动合并），不同分才新增行；
 *   M4/M5 「仅更高分覆盖」只动最佳指针，绝不删除/改写任何一次作答；
 *   M6 恢复只写 v6-makeup-attempt-v1:*，不写月测键、不写 v6Course 日课键（不改旧档）；
 *   M7 跨月同日号不互相覆盖；M8 80% 与月测同源；M9 撤销后拒写；M10 两个月测通道互不串读；
 *   M11 页面与 SW 真的接上了（不是只导出函数）。
 *
 * 明确范围声明：本测试是**纯内存 + 假 rdb**，不是数据库往返；生产触发器对
 * record_type='makeup-exam' 的处理仍需在有只读/隔离库权限时核对（见交付说明的待裁决项）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

const mk = await import('../v6/r5/makeup-records-client.mjs');
const mrc = await import('../v6/r5/monthly-records-client.mjs');
const GRANT_SQL = read('v6/family-member-insert-policy.sql');
const PAGE = read('v6/makeup-assessment.html');
const SW = read('v6/sw.js');
const MK_SRC = read('v6/r5/makeup-records-client.mjs');
/** 去掉注释后的代码主体：注释里提到「不写 v6Course」是说明，不是行为。 */
const MK_CODE = MK_SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const FID = 'm80flow20261210';
const MONTH = '2026-11';
const UID = 'uid-parent-1';

const pad2 = v => String(v).padStart(2, '0');
const attempt = (day, subject, correct, total, submittedAt, month = MONTH) => ({
  kind: 'makeup-attempt',
  attemptId: 'mk-' + month + '-' + day + '-' + subject + '-' + correct + 'of' + total,
  familyId: FID, month, day, subject,
  answers: Array.from({ length: total }, (_, i) => i < correct),
  correct, total, score: correct * 5,
  pass: (correct / total) >= 0.8, passGate: 0.8,
  submittedAt: submittedAt || ('2026-12-11T0' + (correct % 9) + ':00:00.000Z'),
});

/** 假 rdb：只实现客户端实际调用到的链式接口；记录每次 insert / select。 */
function fakeRdb({ insertPlan = [], pullRows = [], selectError = null } = {}) {
  const calls = { insert: [], select: [], eq: [], like: [], range: [] };
  let n = 0;
  return {
    calls,
    from(table) {
      assert.equal(table, 'growth_learning_records', '只允许写正式成绩表');
      return {
        insert(row) {
          calls.insert.push(row);
          const step = insertPlan[n++];
          return Promise.resolve(step === undefined ? { error: null } : step);
        },
        select(cols) {
          calls.select.push(cols);
          const chain = {
            eq(col, val) { calls.eq.push([col, val]); return chain; },
            like(col, val) { calls.like.push([col, val]); return chain; },
            order(col, opt) { chain._order = [col, opt]; return chain; },
            range(a, b) { calls.range.push([a, b]); chain._range = [a, b]; return chain; },
            then(resolve) {
              const rows = chain._range
                ? pullRows.slice(chain._range[0], chain._range[1] + 1)
                : pullRows.slice();
              return Promise.resolve(selectError ? { error: selectError } : { data: rows, error: null }).then(resolve);
            },
          };
          return chain;
        },
      };
    },
  };
}

function memStorage(seed = {}) {
  const m = new Map(Object.entries(seed));
  const api = {
    length: 0,
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { m.set(k, String(v)); },
    removeItem(k) { m.delete(k); },
    key(i) { return Array.from(m.keys())[i] ?? null; },
    _map: m,
  };
  Object.defineProperty(api, 'length', { get() { return m.size; } });
  // 页面用 Object.keys(localStorage) 枚举键，这里让假 storage 的键可枚举
  for (const k of m.keys()) api[k] = m.get(k);
  const setItem = api.setItem;
  api.setItem = (k, v) => { setItem(k, v); api[k] = String(v); };
  return api;
}

function grantedInsertColumns(sql) {
  const m = sql.match(/GRANT\s+INSERT\s*\(([^)]*)\)\s*\n?\s*ON\s+TABLE\s+public\.growth_learning_records\s+TO\s+authenticated\s*;/i);
  assert.ok(m, '未找到 INSERT 列级授权语句（契约来源变了，先确认再改测试）');
  return m[1].split(',').map(s => s.trim()).filter(Boolean).sort();
}

// ---------------------------------------------------------------- M1 行契约
test('M1 行形状与正式表 INSERT 列白名单一致，且 record_type 与月测互斥', () => {
  const granted = grantedInsertColumns(GRANT_SQL);
  const row = mk.toRow(attempt(5, 'cn', 4, 6), { familyId: FID, month: MONTH, deviceId: 'ipad', createdBy: UID });
  assert.ok(row, '合法补测记录应能构造行');
  assert.deepEqual(Object.keys(row).sort(), granted, '客户端列必须与 GRANT 列白名单逐项相等');
  assert.equal(row.record_type, 'makeup-exam');
  assert.notEqual(row.record_type, mrc.MONTHLY_RECORD_TYPE, '补测行不得复用月测 record_type');
  assert.equal(row.learning_day, null, '补测不是第 N 日：learning_day 必须为空');
  assert.equal('completed_at' in row, false, '不得带 completed_at（会触发当日归属校验）');
  assert.equal(mk.makeupRowId({ familyId: FID, month: MONTH, day: 5, subject: 'cn', correct: 4, total: 6 }),
    'v6-makeup-' + FID + '-2026-11-d5-cn-4of6');
});

// ---------------------------------------------------------------- M2 未达标
test('M2 未达标作答（<80%）同样上传与恢复，只是不标达标', async () => {
  const low = attempt(5, 'cn', 4, 6); // 66.67%
  const row = mk.toRow(low, { familyId: FID, month: MONTH, deviceId: 'mama', createdBy: UID });
  assert.equal(row.record_data.passed, false);
  assert.equal(row.record_data.correct, 4);
  assert.equal(row.record_data.total, 6);
  assert.equal(row.record_data.score, 66.67, '分数由 4/6 推导，不采信自报 score');
  const rdb = fakeRdb();
  const t = mk.createProductionMakeupTransport({ rdb, familyId: FID, month: MONTH, createdBy: UID });
  const out = await t.push([low]);
  assert.equal(out.transmitted, 1, '未达标作答必须真实上传，不能被过滤');
  assert.equal(rdb.calls.insert.length, 1);
  // 恢复侧：未达标行不会被 fromRow 丢弃
  const back = mk.fromRow(rdb.calls.insert[0], { familyId: FID, month: MONTH });
  assert.ok(back, '未达标行必须能被恢复');
  assert.equal(back.passed, false);
  assert.equal(back.correct, 4);
});

// ---------------------------------------------------------------- M3 幂等/有界
test('M3 同分重传命中主键走幂等跳过；不同分才新增一行（行数有界）', async () => {
  const a = attempt(5, 'cn', 4, 6);
  const rdb = fakeRdb({ insertPlan: [{ error: null }, { error: { code: '23505', message: 'duplicate key' } }] });
  const t = mk.createProductionMakeupTransport({ rdb, familyId: FID, month: MONTH, createdBy: UID });
  const first = await t.push([a]);
  assert.equal(first.transmitted, 1);
  const second = await t.push([a]);
  assert.equal(second.transmitted, 0, '同分重传不应新增行');
  assert.equal(second.deduped, 1, '23505 应计为幂等跳过而不是失败');
  // 不同分 → 不同 id
  const ids = new Set();
  for (let c = 0; c <= 6; c++) ids.add(mk.makeupRowId({ familyId: FID, month: MONTH, day: 5, subject: 'cn', correct: c, total: 6 }));
  assert.equal(ids.size, 7, '同一 (日,科) 最多 total+1 个 id，有界');
});

// ---------------------------------------------------------------- M4/M5 更高分覆盖
test('M4 恢复合并：全部作答保留，最佳只取更高分（含未达标明细）', async () => {
  const rows = [
    mk.toRow(attempt(5, 'cn', 3, 6), { familyId: FID, month: MONTH, createdBy: UID }),
    mk.toRow(attempt(5, 'cn', 5, 6), { familyId: FID, month: MONTH, createdBy: UID }),
  ];
  const rdb = fakeRdb({ pullRows: rows });
  const t = mk.createProductionMakeupTransport({ rdb, familyId: FID, month: MONTH, createdBy: UID });
  const store = memStorage();
  const res = await t.restoreToStorage(store);
  assert.equal(res.ok, true);
  assert.equal(res.restored, 2, '两次作答都要恢复（含未达标的那次）');
  const key = mk.makeupStorageKey(MONTH, FID, 5, 'cn');
  const stored = JSON.parse(store.getItem(key));
  assert.equal(stored.length, 2);
  const best = JSON.parse(store.getItem(key + ':best'));
  assert.equal(best.correct, 5, '最佳成绩应为更高分 5/6');
  assert.equal(best.passed, true);
  const sum = mk.summarize(stored);
  assert.equal(sum['5:cn'].attempts, 2);
  assert.equal(sum['5:cn'].below, 1, '未达标次数必须可统计（含未达标）');
});

test('M5 低分后到不降级：最佳指针保持更高分，低分只作为明细追加', async () => {
  const key = mk.makeupStorageKey(MONTH, FID, 5, 'cn');
  const high = mk.fromRow(mk.toRow(attempt(5, 'cn', 6, 6), { familyId: FID, month: MONTH, createdBy: UID }),
    { familyId: FID, month: MONTH });
  const store = memStorage({ [key]: JSON.stringify([high]), [key + ':best']: JSON.stringify(high) });
  const rows = [
    mk.toRow(attempt(5, 'cn', 6, 6), { familyId: FID, month: MONTH, createdBy: UID }),
    mk.toRow({ ...attempt(5, 'cn', 2, 6), attemptId: 'mk-late-low' }, { familyId: FID, month: MONTH, createdBy: UID }),
  ];
  const rdb = fakeRdb({ pullRows: rows });
  const t = mk.createProductionMakeupTransport({ rdb, familyId: FID, month: MONTH, createdBy: UID });
  const res = await t.restoreToStorage(store);
  assert.equal(res.existed, 1, '同分同 id 不重复追加');
  assert.equal(res.restored, 1, '低分明细仍追加一行');
  const best = JSON.parse(store.getItem(key + ':best'));
  assert.equal(best.correct, 6, '低分不得覆盖最佳');
  assert.equal(res.bestUpdated, 0, '最佳未被改写');
  const sum = mk.summarize(JSON.parse(store.getItem(key)));
  assert.equal(sum['5:cn'].best.correct, 6);
  assert.equal(sum['5:cn'].attempts, 2);
});

// ---------------------------------------------------------------- M6 不改旧档
test('M6 恢复只写补测键：不写月测键、不写 v6Course 日课键（不改旧档）', async () => {
  const rows = [mk.toRow(attempt(5, 'cn', 5, 6), { familyId: FID, month: MONTH, createdBy: UID })];
  const rdb = fakeRdb({ pullRows: rows });
  const t = mk.createProductionMakeupTransport({ rdb, familyId: FID, month: MONTH, createdBy: UID });
  const store = memStorage({ 'v6Course': JSON.stringify({ subjects: { 5: { 语文: '2026-11-05T01:00:00Z' } } }) });
  const before = store.getItem('v6Course');
  const keysBefore = new Set(Array.from(store._map.keys()));
  await t.restoreToStorage(store);
  const added = Array.from(store._map.keys()).filter(k => !keysBefore.has(k));
  assert.ok(added.length > 0, '应当真的写入了补测记录');
  for (const k of added) {
    assert.ok(String(k).indexOf('v6-makeup-attempt-v1:') === 0, '恢复只能写补测键，实际写了 ' + k);
  }
  assert.equal(store.getItem('v6Course'), before, '日课完成状态不得被补测同步改写');
  assert.equal(Array.from(store._map.keys()).some(k => /monthly-exam/.test(k)), false, '不得写月测键');
  assert.equal(/v6Course/.test(MK_CODE), false, '模块代码不得触碰 v6Course');
  assert.equal(/monthly-exam-v1/.test(MK_CODE), false, '模块代码不得写月测键');
});

// ---------------------------------------------------------------- M7 跨月
test('M7 跨月同日号（11-05 与 12-05）id 与键都不冲突', async () => {
  const nov = mk.toRow(attempt(5, 'cn', 4, 6, null, '2026-11'), { familyId: FID, month: '2026-11', createdBy: UID });
  const dec = mk.toRow(attempt(5, 'cn', 4, 6, null, '2026-12'), { familyId: FID, month: '2026-12', createdBy: UID });
  assert.notEqual(nov.record_id, dec.record_id);
  assert.equal(nov.record_data.month, '2026-11');
  assert.equal(dec.record_data.month, '2026-12');
  assert.notEqual(mk.makeupStorageKey('2026-11', FID, 5, 'cn'), mk.makeupStorageKey('2026-12', FID, 5, 'cn'));
  // 恢复侧按行内月份校验：12 月的行不能落到 11 月的恢复里
  assert.equal(mk.fromRow(dec, { familyId: FID, month: '2026-11' }), null);
});

// ---------------------------------------------------------------- M8 80% 同源
test('M8 80% 阈值与月测同源（单一常量），不新增阈值', () => {
  assert.equal(mk.PASS_RATIO, mrc.PASS_RATIO);
  assert.equal(mk.PASS_RATIO, 0.8);
  assert.match(MK_SRC, /import\s*\{\s*PASS_RATIO[^}]*\}\s*from\s*'\.\/monthly-records-client\.mjs'/,
    '阈值必须 import 月测模块，不得复制数值');
  assert.equal(/(0\.9|90\s*分|95\s*分)/.test(MK_CODE), false, '不得引入新阈值');
  const row = mk.toRow(attempt(5, 'cn', 4, 5), { familyId: FID, month: MONTH, createdBy: UID });
  assert.equal(row.record_data.score, 80);
  assert.equal(row.record_data.passed, true, '正好 80% 仍算达标（阈值未变）');
});

// ---------------------------------------------------------------- M9 撤销
test('M9 身份被拒后通道立即失效，push 与 restore 都拒绝', async () => {
  const rdb = fakeRdb({ pullRows: [] });
  const t = mk.createProductionMakeupTransport({ rdb, familyId: FID, month: MONTH, createdBy: UID });
  assert.equal(t.available, true);
  t.revoke('IDENTITY_REJECTED');
  await assert.rejects(() => t.push([attempt(5, 'cn', 5, 6)]), /TRANSPORT_REVOKED/);
  await assert.rejects(() => t.pull(), /TRANSPORT_REVOKED/);
  assert.equal(rdb.calls.insert.length, 0, '撤销后不得再写任何行');
});

// ---------------------------------------------------------------- M10 两通道互不串读
test('M10 月测与补测两条通道互不串读（record_type 互为边界）', () => {
  const mkRow = mk.toRow(attempt(5, 'cn', 5, 6), { familyId: FID, month: MONTH, createdBy: UID });
  const moRow = mrc.toRow({ subject: 'cn', familyId: FID, month: MONTH, correct: 16, total: 20,
    savedAt: '2026-12-11T02:00:00Z' }, { familyId: FID, month: MONTH, createdBy: UID });
  assert.equal(mk.fromRow(moRow, { familyId: FID, month: MONTH }), null, '月测行不得被当成补测记录');
  assert.equal(mrc.fromRow(mkRow, { familyId: FID, month: MONTH }), null, '补测行不得被当成月测成绩');
  // 补测明细长度异常（answerTrace 与 total 不符）视为脏行丢弃，不臆造
  const dirty = JSON.parse(JSON.stringify(mkRow));
  dirty.record_data.answerTrace = [true, false];
  assert.equal(mk.fromRow(dirty, { familyId: FID, month: MONTH }), null);
});

// ---------------------------------------------------------------- M11 真实接线
test('M11 页面与 SW 真的接上了（超过只导出函数的程度）', () => {
  assert.match(PAGE, /import\s*\{\s*pickMakeupTransport\s*\}\s*from\s*'\.\/r5\/makeup-records-client\.mjs'/);
  assert.match(PAGE, /openProductionMakeupSync/);
  assert.match(PAGE, /__V6_MAKEUP_TRANSPORT__/);
  assert.match(PAGE, /restoreToStorage\(localStorage\)/);
  assert.match(PAGE, /id="xdev"/, '页面必须有跨设备明细的回显位置');
  // SW：新增模块进首屏缓存（否则已装设备永远拿不到），且版本必须升版
  assert.match(SW, /'\.\/r5\/makeup-records-client\.mjs'/, 'CORE_FILES 缺少补测同步模块');
  const version = (SW.match(/const VERSION='([^']+)'/) || [])[1];
  assert.ok(version && version !== '20261212-v6-cross-month', 'SW 版本必须随新模块升版，否则 cache-first 拿到旧脚本');
  // 未启用正式通道时必须 fail-closed，不得静默回退生产
  assert.match(PAGE, /fail-closed/);
});

// ---------------------------------------------------------------- M12 拒绝脏输入
test('M12 非法输入一律拒绝构造（不写半条行）', () => {
  assert.equal(mk.toRow(null, { familyId: FID, month: MONTH, createdBy: UID }), null);
  assert.equal(mk.toRow(attempt(5, 'cn', 7, 6), { familyId: FID, month: MONTH, createdBy: UID }), null, '答对数不得大于总题数');
  assert.equal(mk.toRow({ ...attempt(5, 'cn', 4, 6), familyId: 'otherfamily' },
    { familyId: FID, month: MONTH, createdBy: UID }), null, '家庭不符拒绝');
  assert.equal(mk.toRow(attempt(5, 'cn', 4, 6, null, '2026-12'),
    { familyId: FID, month: MONTH, createdBy: UID }), null, '月份不符拒绝');
  assert.equal(mk.toRow({ ...attempt(5, 'xx', 4, 6) }, { familyId: FID, month: MONTH, createdBy: UID }), null, '未知科目拒绝');
  assert.equal(mk.toRow({ ...attempt(0, 'cn', 4, 6) }, { familyId: FID, month: MONTH, createdBy: UID }), null, '非法日号拒绝');
  // created_by 缺失 → fail-closed（RLS 会 42501，提前拒绝）
  const noUid = mk.createProductionMakeupTransport({ rdb: fakeRdb(), familyId: FID, month: MONTH });
  assert.equal(noUid.available, false);
  assert.equal(noUid.reason, 'CREATED_BY_REQUIRED');
});

// ---------------------------------------------------------------- M13 原课程月归属
test('M13 补测归属用原课程月：课表 month 权威，数据文件 month 仅兜底且冲突显式暴露', () => {
  // ① 正常：课表与数据文件一致
  let r = mk.resolveCourseMonth({ schedule: { month: '2026-11', days: [] }, data: { month: '2026-11' } });
  assert.deepEqual(r, { month: '2026-11', source: 'schedule.month', conflict: false });

  // ② 数据文件已升级到 12 月、课表仍是 11 月 → 归属仍为 11 月，并标记冲突（这是本轮要修的那个坑）
  r = mk.resolveCourseMonth({ schedule: { month: '2026-11', days: [] }, data: { month: '2026-12' } });
  assert.equal(r.month, '2026-11', '11 月补测不得被写成 12 月');
  assert.equal(r.source, 'schedule.month');
  assert.equal(r.conflict, true, '月份冲突必须暴露给页面，不能静默二选一');

  // ③ 课表没写 month，但逐日给了绝对日期 → 用日期前缀
  r = mk.resolveCourseMonth({ schedule: { days: [{ day: 1, date: '2026-11-03' }] }, data: { month: '2026-12' } });
  assert.equal(r.month, '2026-11');
  assert.equal(r.source, 'schedule.days[].date');

  // ④ 只有数据文件（旧行为兜底），但显式 courseMonth 优先于 month
  r = mk.resolveCourseMonth({ data: { month: '2026-12', courseMonth: '2026-11' } });
  assert.equal(r.month, '2026-11');
  assert.equal(r.source, 'data.courseMonth');
  r = mk.resolveCourseMonth({ data: { month: '2026-12' } });
  assert.equal(r.month, '2026-12');
  assert.equal(r.source, 'data.month');

  // ⑤ 一个合法月份都没有 → month=null（调用方必须 fail-closed，不得拼行）
  r = mk.resolveCourseMonth({ schedule: { month: 'November' }, data: { month: '2026-13' } });
  assert.equal(r.month, null);
  assert.equal(r.source, 'none');
  assert.equal(mk.makeupRowId({ familyId: FID, month: r.month, day: 5, subject: 'ma', correct: 5, total: 6 }), null,
    '归属月无效时不得生成行 id');
});

test('M14 补测页把归属月接到原课程月解析，且不再硬写数据文件月份', () => {
  assert.match(PAGE, /import\s*\{\s*resolveCourseMonth\s*\}\s*from\s*'\.\/r5\/makeup-records-client\.mjs'/);
  assert.match(PAGE, /resolveCourseMonth\(\{\s*schedule:\s*S,\s*data:\s*D\s*\}\)/);
  assert.ok(!/D\.month\s*\|\|\s*'2026-11'/.test(PAGE), '页面不得再用数据文件月份硬兜底写库');
  assert.match(PAGE, /__V6_MAKEUP_MONTH__/);
  assert.match(PAGE, /COURSE_MONTH_UNRESOLVED/, '归属月无法确定时必须拒绝读写，不能按旧默认月静默写入');
  assert.match(PAGE, /resolvedMonth\.conflict/);
});
