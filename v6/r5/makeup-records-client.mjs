/**
 * AGO-WB-REAL-002 / MAKEUP-DETAIL / 2026-12-11 — 补测分数明细跨设备同步（正式表契约适配）
 *
 * 响应 SUPERVISOR-1717（7615812740）：
 *   「补测分数明细须跨设备可见（含未达标，后续仅更高分覆盖），沿用月测独立记录方式做候选，
 *     80% 不变，不改旧档。」
 *
 * 为什么需要单独一条通道（缺陷实测，不是设计偏好）：
 *   · 补课/补测的真实交卷只调用 `C.recordMakeupAttempt`（本机键 `v6-makeup-attempt-v1:*`）；
 *     上传走 `C.createCloudTransport({baseUrl})` —— 只认**隔离网关白名单**；
 *   · 正式路径（`__V6_MONTHLY_PROD_SYNC__`）拿到的是 `monthly-records-client` 的 transport，
 *     它只写 record_type='monthly-exam'，`restoreToStorage` 只写 `v6-<科>-monthly-exam-v1:*` 键；
 *     `classifySyncRecords(records,'makeup-attempt')` 的载荷没有任何生产出口 →
 *     换设备后 `readMakeupAttempts` 读不到，补测明细（含未达标）**只留在交卷那台设备**。
 *   · 若把补测塞进 monthly-exam 行，`fromRow` 会把它当成该科当月月测成绩（科目/月份相同）→
 *     一次补测会把未达标的补测分写进月测判定，等于用补测替代月测。故必须**独立 record_type**。
 *
 * 契约（与 monthly-records-client 同形，便于服务端只审一次）：
 *   表 growth_learning_records(record_id PK, family_id, record_type, subject, learning_day NULL,
 *   record_data jsonb, created_by, created_at)；正式表只授 INSERT（无 UPDATE/DELETE），
 *   覆盖只能「新增更高分一行，读取时取最高」。
 *   本模块写 record_type='makeup-exam'，learning_day 恒为 NULL（补测不是「第 N 日」，
 *   避免 r5_record_anchor_date 用 completed_at 做当日计划日校验把跨月补测判成 NOT_SUPERSEDED_DAY）。
 *
 * 行数有界：id 里带「答对数 of 总题数」→ 同一 (月,日,科) 最多 total+1 行；同分重传命中主键
 * 走 23505 幂等跳过（跨设备同分自动合并），只有更高分才新增一行。
 *
 * 边界：
 *   · 只写 makeup-exam 行与本机 `v6-makeup-attempt-v1:*` 键；
 *   · **永不**写月测键 `v6-<科>-monthly-exam-v1:*`、**永不**写 `v6Course.subjects` 日课键、不碰游戏存档；
 *   · 80% 阈值直接 import 月测模块的 PASS_RATIO（单一来源，不新增阈值、不放宽）；
 *   · 未达标记录照常上传与恢复（只是不标达标），不补发、不改历史行。
 */
import { PASS_RATIO, SUBJECT_IDS, SUBJECT_CN } from './monthly-records-client.mjs';
import { register as registerTransport, isRevoked } from './transport-registry.mjs';

export const MAKEUP_RECORD_TYPE = 'makeup-exam';
export const MAKEUP_KIND = 'makeup-attempt';
export const KEY_PREFIX = 'v6-makeup-attempt-v1:';
export const PULL_PAGE_SIZE = 200;
export const PULL_MAX_PAGES = 5;
/** 补测 80% 与月测同源（同一常量对象，非复制数值）。 */
export { PASS_RATIO };

const FAMILY_RE = /^[A-Za-z0-9_-]{4,60}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function assertLive(t) {
  const code = (t && t.revoked && (t.revokeCode || 'REVOKED')) || isRevoked();
  if (code) {
    const err = new Error('TRANSPORT_REVOKED:' + code);
    err.code = 'TRANSPORT_REVOKED';
    throw err;
  }
}
function validMonth(m) { return typeof m === 'string' && MONTH_RE.test(m); }
function validDay(d) { return Number.isInteger(d) && d >= 1 && d <= 31; }

/**
 * 补测归属的「原课程月」（SUPERVISOR-2116：「补测归属用原课程月」）。
 *
 * 为什么不能直接用月测数据文件的 `D.month`：
 *   数据文件（`monthly-assessment-data.js`）会随月份升级；一旦它升到 2026-12，
 *   孩子在 12 月补 11 月 21 日的课时，页面会把这条记录写成 12 月 —— 于是
 *   ①服务端补测授权（按 11 月授权）对不上题卷月份；②换设备的恢复页按 11 月读不到；
 *   ③12 月的月度统计被塞进一条 11 月的补课。
 *
 * 判据顺序（先到先用，全部来自页面自身的排课数据，不猜）：
 *   ① 排课表自带的 `month`（`november-subject-schedule.js` 的 `month: '2026-11'`）—— 权威；
 *   ② 课表 `days[n].date` 前缀（若排课表按日给了绝对日期）；
 *   ③ 月测数据的 `courseMonth`（显式原课程月字段）；
 *   ④ 最后才退回 `D.month`（与旧行为一致，仅为兜底）。
 *
 * 返回 `{ month, source, conflict }`：
 *   · `month` 非法（不是 YYYY-MM）时返回 `month: null` —— 调用方必须 fail-closed，不得拼行上传；
 *   · `conflict` 为 true 表示「课表月」与「数据文件月」不一致（数据文件已升级但课表未换），
 *     页面应显式提示，而不是静默按其中一个写库。
 */
export function resolveCourseMonth({ schedule, data } = {}) {
  const fileMonth = (data && typeof data.month === 'string' && validMonth(data.month)) ? data.month : null;
  const schedMonth = (schedule && typeof schedule.month === 'string' && validMonth(schedule.month)) ? schedule.month : null;
  const dayPrefix = (() => {
    const days = (schedule && Array.isArray(schedule.days)) ? schedule.days : [];
    for (const d of days) {
      const v = d && (typeof d.date === 'string' ? d.date : null);
      if (v && /^\d{4}-\d{2}/.test(v) && validMonth(v.slice(0, 7))) return v.slice(0, 7);
    }
    return null;
  })();
  const courseMonth = (data && typeof data.courseMonth === 'string' && validMonth(data.courseMonth)) ? data.courseMonth : null;
  const month = schedMonth || dayPrefix || courseMonth || fileMonth || null;
  const source = schedMonth ? 'schedule.month' : (dayPrefix ? 'schedule.days[].date'
    : (courseMonth ? 'data.courseMonth' : (fileMonth ? 'data.month' : 'none')));
  return { month, source, conflict: Boolean(schedMonth && fileMonth && schedMonth !== fileMonth) };
}

/** 本机键（与 core 的 MAKEUP_KEY_PREFIX 同形，换设备恢复后 readMakeupAttempts 直接可读）。 */
export function makeupStorageKey(month, familyId, day, subject) {
  if (!validMonth(month) || !FAMILY_RE.test(String(familyId || ''))) return null;
  if (!validDay(day) || !SUBJECT_IDS.includes(subject)) return null;
  return KEY_PREFIX + month + ':' + familyId + ':' + day + ':' + subject;
}

/**
 * 稳定行 id：家庭+月+日+科+「答对数 of 总题数」。
 * 分数入 id 的理由同月测：正式表只授 INSERT，只能靠「新增更高分」表达覆盖；
 * 若把设备/时间放进 id，每次交卷都新增一行 → 行数随重考次数无界增长。
 */
export function makeupRowId({ familyId, month, day, subject, correct, total }) {
  if (!FAMILY_RE.test(String(familyId || ''))) return null;
  if (!validMonth(month)) return null;
  if (!validDay(Number(day))) return null;
  if (!SUBJECT_IDS.includes(subject)) return null;
  if (!Number.isInteger(correct) || !Number.isInteger(total) || total <= 0) return null;
  if (correct < 0 || correct > total) return null;
  return ('v6-makeup-' + familyId + '-' + month + '-d' + day + '-' + subject + '-' + correct + 'of' + total).slice(0, 160);
}

export function rowIdPrefix(familyId, month) {
  if (!FAMILY_RE.test(String(familyId || ''))) return null;
  if (!validMonth(month)) return null;
  return 'v6-makeup-' + familyId + '-' + month + '-';
}

/** 分数只由「答对数/总题数」推导（保留 2 位），不采信调用方或 record_data 自报分。 */
export function deriveScore(correct, total) {
  if (!Number.isInteger(correct) || !Number.isInteger(total) || total <= 0) return null;
  if (correct < 0 || correct > total) return null;
  return Math.round((correct / total) * 10000) / 100;
}

/** core 的 makeup-attempt 记录 → growth_learning_records 行。 */
export function toRow(record, { familyId, month, deviceId, createdBy }) {
  if (!record || record.kind !== MAKEUP_KIND) return null;
  if (record.familyId !== familyId || record.month !== month) return null;
  if (!SUBJECT_IDS.includes(record.subject)) return null;
  const day = Number(record.day);
  if (!validDay(day)) return null;
  const correct = Number(record.correct), total = Number(record.total);
  const score = deriveScore(correct, total);
  if (score === null) return null;
  const rowId = makeupRowId({ familyId, month, day, subject: record.subject, correct, total });
  if (!rowId) return null;
  const answers = Array.isArray(record.answers)
    ? record.answers.map(a => a === true).slice(0, total) : null;
  return {
    record_id: rowId,
    family_id: familyId,
    record_type: MAKEUP_RECORD_TYPE,
    subject: SUBJECT_CN[record.subject],
    learning_day: null,
    record_data: {
      version: 1, source: 'v6-makeup', kind: MAKEUP_KIND,
      month, subject: record.subject, day,
      correct, total, score,
      passGate: PASS_RATIO,
      passed: (correct / total) >= PASS_RATIO,
      attemptId: record.attemptId || rowId,
      savedAt: record.submittedAt || null,
      familyId, device_id: deviceId || null,
      // 逐题对错只存布尔（不含题干/选项文本），用于「分数明细」展示，不含可泄露答案的文本。
      answerTrace: answers,
      note: '独立补测记录；不覆盖月测成绩/学习记录/游戏存档',
    },
    created_by: createdBy || null,
  };
}

/** 行 → 补测记录（严格校验，任何字段不符即丢弃，不臆造）。 */
export function fromRow(row, { familyId, month }) {
  if (!row || row.record_type !== MAKEUP_RECORD_TYPE) return null;
  if (row.family_id !== familyId) return null;
  // 补测不是「第 N 日」：learning_day 必须为空，否则说明它不是本模块写的行。
  if (row.learning_day !== null && row.learning_day !== undefined) return null;
  let d = row.record_data;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { d = null; } }
  if (!d || typeof d !== 'object') return null;
  if (d.kind !== MAKEUP_KIND) return null;
  if (d.familyId !== familyId || d.month !== month) return null;
  if (!SUBJECT_IDS.includes(d.subject)) return null;
  if (row.subject !== null && row.subject !== undefined && row.subject !== ''
      && row.subject !== SUBJECT_CN[d.subject]) return null;
  const day = Number(d.day), total = Number(d.total), correct = Number(d.correct);
  if (!validDay(day)) return null;
  if (!Number.isInteger(total) || total <= 0) return null;
  if (!Number.isInteger(correct) || correct < 0 || correct > total) return null;
  if (typeof d.savedAt !== 'string' || !Number.isFinite(Date.parse(d.savedAt))) return null;
  const score = deriveScore(correct, total);
  if (score === null) return null;
  const ratio = Math.round((correct / total) * 10000) / 10000;
  const answers = Array.isArray(d.answerTrace) ? d.answerTrace.map(a => a === true) : null;
  if (answers && answers.length !== total) return null; // 明细长度必须与总题数一致，否则不认
  return {
    kind: MAKEUP_KIND, attemptId: String(d.attemptId || row.record_id),
    familyId, month, day, subject: d.subject,
    correct, total, score, ratio,
    passed: (correct / total) >= PASS_RATIO, passGate: PASS_RATIO,
    submittedAt: d.savedAt, answers,
    note: '独立补测记录；不覆盖月测成绩/学习记录/游戏存档',
    derived: { scoreFrom: 'correct/total', gate: PASS_RATIO, ignoredRecordData: ['score', 'passed'] },
  };
}

/**
 * 「后续仅更高分覆盖」的判定：只决定**最佳成绩指针**，绝不删除/改写任何一次作答。
 * 未达标作答同样保留（含未达标即指这件事）。
 */
export function betterAttempt(next, best) {
  if (!best) return { action: 'set_best', best: next };
  const cmp = next.correct * best.total - best.correct * next.total;
  if (cmp > 0) return { action: 'replace_best', best: next, supersedes: best };
  return { action: 'keep_best', best, reason: cmp === 0 ? 'EQUAL_SCORE_KEEP_FIRST' : 'LOWER_SCORE_KEPT_AS_DETAIL' };
}

/** 一组记录 → 按 (day,subject) 的最佳成绩 + 明细计数（供页面展示跨设备分数明细）。 */
export function summarize(records) {
  const byPaper = {};
  for (const r of (records || [])) {
    if (!r || r.kind !== MAKEUP_KIND) continue;
    const k = r.day + ':' + r.subject;
    const slot = byPaper[k] || (byPaper[k] = { day: r.day, subject: r.subject, attempts: 0, best: null, below: 0 });
    slot.attempts++;
    if (!r.passed) slot.below++;
    slot.best = betterAttempt(r, slot.best).best;
  }
  return byPaper;
}

export function createProductionMakeupTransport({ rdb, familyId, month, deviceId, createdBy }) {
  if (!rdb || typeof rdb.from !== 'function') return { available: false, reason: 'RDB_NOT_READY' };
  if (!FAMILY_RE.test(String(familyId || ''))) return { available: false, reason: 'FAMILY_ID_REQUIRED' };
  if (!validMonth(month)) return { available: false, reason: 'MONTH_INVALID' };
  if (isRevoked()) return { available: false, reason: 'TRANSPORT_REVOKED:' + isRevoked() };
  // RLS WITH CHECK 要求 created_by = auth.jwt()->>'sub'；缺失时必然 42501，提前 fail-closed。
  if (!createdBy || typeof createdBy !== 'string') return { available: false, reason: 'CREATED_BY_REQUIRED' };

  const transport = {
    available: true, mode: 'production', channel: 'makeup', familyId, month, createdBy,
    revoked: false, revokeCode: null,
    revoke(code) { this.revoked = true; this.revokeCode = String(code || 'REVOKED'); return true; },
    async push(records, m) {
      assertLive(this);
      const mo = m || month;
      let inserted = 0, dup = 0, rejected = 0;
      for (const r of (records || [])) {
        const row = toRow(r, { familyId, month: mo, deviceId, createdBy });
        if (!row) { rejected++; continue; }
        assertLive(this);
        const out = await rdb.from('growth_learning_records').insert(row);
        if (out && out.error) {
          const code = String(out.error.code || '');
          if (code === '23505') { dup++; continue; } // 同分已传过 = 幂等
          throw new Error('MAKEUP_ROW_INSERT_FAILED:' + (out.error.message || code));
        }
        inserted++;
      }
      return { ok: true, transmitted: inserted, deduped: dup, rejected, familyId, month: mo };
    },
    async pull(m) {
      assertLive(this);
      const mo = m || month;
      const prefix = rowIdPrefix(familyId, mo);
      const columns = 'record_id,family_id,record_type,subject,learning_day,record_data,created_at';
      const data = [];
      for (let page = 0; page < PULL_MAX_PAGES; page++) {
        const from = page * PULL_PAGE_SIZE;
        let q = rdb.from('growth_learning_records')
          .select(columns)
          .eq('family_id', familyId)
          .eq('record_type', MAKEUP_RECORD_TYPE);
        if (prefix && typeof q.like === 'function') q = q.like('record_id', prefix + '%');
        else q = q.eq('record_data->>month', mo);
        if (typeof q.order === 'function') q = q.order('record_id', { ascending: true });
        if (typeof q.range === 'function') q = q.range(from, from + PULL_PAGE_SIZE - 1);
        else if (typeof q.limit === 'function') q = q.limit(PULL_PAGE_SIZE);
        const out = await q;
        if (!out || out.error) throw new Error('MAKEUP_ROW_SELECT_FAILED:' + (out && out.error && out.error.message));
        const batch = out.data || [];
        for (const row of batch) data.push(row);
        if (batch.length < PULL_PAGE_SIZE) break;
        if (typeof q.range !== 'function') break;
      }
      const records = [];
      for (const row of data) {
        const rec = fromRow(row, { familyId, month: mo });
        if (rec) records.push(rec);
      }
      return { ok: true, familyId, month: mo, records, scanned: data.length };
    },
    /**
     * 恢复到本机：**只**写 `v6-makeup-attempt-v1:<月>:<家庭>:<日>:<科>`。
     * 逐条按 attemptId 去重（不按分数去重，未达标也要留下）；随后写 `:best` 指针（仅更高分覆盖）。
     * 绝不写月测键、绝不写 v6Course 日课键。
     */
    async restoreToStorage(storage) {
      const pulled = await this.pull();
      if (!pulled.ok) return pulled;
      const mo = pulled.month;
      let restored = 0, existed = 0, bestUpdated = 0;
      const grouped = {};
      for (const rec of pulled.records) {
        const key = makeupStorageKey(mo, familyId, rec.day, rec.subject);
        if (!key) continue;
        let rows = [];
        try { rows = JSON.parse((storage && storage.getItem(key)) || '[]'); } catch { rows = []; }
        if (!Array.isArray(rows)) rows = [];
        const live = rows.filter(r => r && r.kind === MAKEUP_KIND);
        if (live.some(r => r && (r.attemptId === rec.attemptId))) existed++;
        else {
          live.push(rec); restored++;
          storage.setItem(key, JSON.stringify(live));
        }
        grouped[rec.day + ':' + rec.subject] = true;
      }
      // 最佳指针：按「仅更高分覆盖」重算，回写为独立小键（不改动任何作答行）。
      for (const paper of Object.keys(grouped)) {
        const [day, subject] = paper.split(':');
        const key = makeupStorageKey(mo, familyId, Number(day), subject);
        if (!key) continue;
        let rows = [];
        try { rows = JSON.parse(storage.getItem(key) || '[]'); } catch { rows = []; }
        const sum = summarize(rows.filter(r => r && r.kind === MAKEUP_KIND));
        const slot = sum[paper];
        if (!slot || !slot.best) continue;
        const bestKey = key + ':best';
        let prior = null;
        try { prior = JSON.parse(storage.getItem(bestKey) || 'null'); } catch { prior = null; }
        const pick = betterAttempt(slot.best, prior);
        if (pick.action !== 'keep_best') {
          storage.setItem(bestKey, JSON.stringify(slot.best));
          bestUpdated++;
        }
      }
      return { ok: true, restored, existed, bestUpdated, familyId, month: mo, records: pulled.records.length };
    },
  };
  return registerTransport(transport);
}

/**
 * 页面统一取补测传输：
 *   · 隔离（`__V6_TEST_BASE_URL__` 命中白名单）→ core 的隔离 HTTP 传输（行为不变）；
 *   · 正式（显式开启 + rdb 就绪）→ 本模块的 makeup-exam 适配；
 *   · 其余 → fail-closed（只本机），绝不静默改道生产。
 */
export function pickMakeupTransport({ core, baseUrl, fetchImpl, allowedBases, familyId, month, rdb, prodEnabled, deviceId, createdBy, uploadAllowed }) {
  const allowed = Array.isArray(allowedBases) ? allowedBases : [];
  const base = (baseUrl || '').replace(/\/$/, '');
  const canUpload = uploadAllowed === true;
  if (!canUpload) return { available: false, reason: 'OFFLINE_NO_UPLOAD' };
  if (isRevoked()) return { available: false, reason: 'TRANSPORT_REVOKED:' + isRevoked() };
  if (base && allowed.includes(base) && core && typeof core.createCloudTransport === 'function') {
    return registerTransport(core.createCloudTransport({ baseUrl: base, fetchImpl, allowedBases: allowed, familyId, month }));
  }
  if (base) return { available: false, reason: 'ISOLATED_BASE_NOT_ALLOWED' };
  if (prodEnabled === true && rdb) {
    return createProductionMakeupTransport({ rdb, familyId, month, deviceId, createdBy });
  }
  return { available: false, reason: 'MAKEUP_SYNC_NOT_ENABLED' };
}
