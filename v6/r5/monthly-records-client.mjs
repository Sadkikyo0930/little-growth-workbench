/**
 * AGO-WB-REAL-002 / PLAN-A / 2026-12-11 — 月测成绩跨设备同步（正式表契约适配）
 *
 * 响应 SUPERVISOR 7608613057：
 *   「在隔离候选实现方案 A 的最小真实接线适配（不授权生产写入或部署），复用既有认证家庭身份；
 *     月测记录与日课键独立；若既有服务端契约无法支持独立月测记录，明确最小服务端变更需求待授权。」
 *
 * 契约核对（仓库内可读证据）：
 *   · `db/isolated/schema.sql:141-150`：growth_learning_records(record_id PK, family_id, record_type **text**,
 *     subject, learning_day **integer NULL**, record_data jsonb, created_by, created_at)；
 *   · `v6/family-auto-sync.js:178`：正式客户端就是 `db.from('growth_learning_records').insert(row)`，
 *     授权走家长 JWT + RLS（同一套 RLS 在 `db/isolated/schema.sql:153` 有同形选择策略）；
 *   · record_type 无 CHECK 约束、learning_day 可空 → **无需任何表结构变更**即可承载独立月测记录。
 *   唯一无法在仓库内证实的是「生产插入触发器对未知 record_type 的处理」——本轮如实列为
 *   最小服务端确认项（见交付说明），不自建旁路、不写生产验证。
 *
 * CONTRACT-LOCK（2026-12-11 补）：仓库内可证的那部分契约已锁进
 * `tests/monthly-record-server-contract.test.mjs`——插入列必须 ⊆ SQL 里 GRANT 的列白名单、
 * 不出现 UPDATE/DELETE（正式表只授 INSERT）、created_by 必须带、行 id 与分数绑定（有界增长）。
 * 只读预检见 `db/preflight/20261211_monthly_exam_contract_readonly.sql`（本轮未执行）。
 *
 * 本模块只写 record_type='monthly-exam' 的行，月测记录落在
 * `v6-<subject>-monthly-exam-v1:<month>:<family>` 键；**永不写 v6Course.subjects 日课键**。
 */
export const MONTHLY_RECORD_TYPE = 'monthly-exam';
export const KEY_PREFIX = 'v6-';
export const RECORD_SUFFIX = '-monthly-exam-v1';
/** V6 既有 80% 达标线：读回时按「答对数/总题数」重算，不采信 record_data 里的自报值。 */
export const PASS_RATIO = 0.8;
/** 单页拉取行数；每科每月最多 total+1 行，正常远小于此值。 */
export const PULL_PAGE_SIZE = 200;
export const PULL_MAX_PAGES = 5;
export const SUBJECT_IDS = ['cn', 'ma', 'en', 'sc'];
export const SUBJECT_CN = { cn: '语文', ma: '数学', en: '英语', sc: '科学' };
const FAMILY_RE = /^[A-Za-z0-9_-]{4,60}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

import { register as registerTransport, isRevoked } from './transport-registry.mjs';

/** 已撤销的传输：push/pull 一律拒绝（拒绝身份后不给「已建立的通道继续写」的机会）。 */
function assertLive(t) {
  const code = (t && t.revoked && (t.revokeCode || 'REVOKED')) || isRevoked();
  if (code) {
    const err = new Error('TRANSPORT_REVOKED:' + code);
    err.code = 'TRANSPORT_REVOKED';
    throw err;
  }
}

function pad(n) { return String(n).padStart(2, '0'); }
function validMonth(m) { return typeof m === 'string' && MONTH_RE.test(m); }
function rowKey(subject, month, fid) { return KEY_PREFIX + subject + RECORD_SUFFIX + ':' + month + ':' + fid; }

/**
 * 稳定且可读的 row id：家庭+月+科+「答对数 of 总题数」（≤160 字符，字符集 [A-Za-z0-9-]）。
 *
 * 为什么不用「设备+保存时间」：
 *   · 正式表只授 `INSERT`（`v6/family-member-insert-policy.sql:35-37` 撤销 UPDATE/DELETE），
 *     覆盖高分只能「新增一条更高分的行，读取时取最高」，所以 id 必须随分数变化；
 *   · 若再把「设备+时间」放进 id，每次交卷都新增一行且永不合并 → 行数随答题次数无界增长；
 *   · 改为「分数入 id」后：同分重传命中主键 → 走 23505 幂等跳过（跨设备同分自动合并），
 *     更高分才是新行 → 每科每月最多 total+1 行（20 题卷 ≤21 行），有界。
 * 设备信息仍在 record_data.device_id 里，只做审计不参与主键。
 */
export function monthlyRowId({ familyId, month, subject, correct, total }) {
  if (!FAMILY_RE.test(String(familyId || ''))) return null;
  if (!validMonth(month)) return null;
  if (!SUBJECT_IDS.includes(subject)) return null;
  if (!Number.isInteger(correct) || !Number.isInteger(total) || total <= 0) return null;
  if (correct < 0 || correct > total) return null;
  return ('v6-monthly-' + familyId + '-' + month + '-' + subject + '-' + correct + 'of' + total).slice(0, 160);
}

/** 月测记录 → growth_learning_records 行（learning_day 不填：月测不是「第 N 日」）。 */
export function toRow(record, { familyId, month, deviceId, createdBy }) {
  if (!record || record.familyId !== familyId || record.month !== month) return null;
  if (!SUBJECT_IDS.includes(record.subject)) return null;
  const rowId = monthlyRowId({
    familyId, month, subject: record.subject,
    correct: Number(record.correct), total: Number(record.total),
  });
  if (!rowId) return null;
  return {
    record_id: rowId,
    family_id: familyId,
    record_type: MONTHLY_RECORD_TYPE,
    subject: SUBJECT_CN[record.subject],
    learning_day: null,
    record_data: {
      version: 1, source: 'v6-monthly', month: record.month, subject: record.subject,
      correct: record.correct, total: record.total,
      score: deriveScore(Number(record.correct), Number(record.total)) ?? record.score,
      savedAt: record.savedAt, familyId, device_id: deviceId || null,
      passGate: record.passGate === undefined ? null : record.passGate,
      note: '独立月测记录；不覆盖学习记录/周测/游戏存档',
    },
    created_by: createdBy || null,
  };
}

/** 月测行 id 前缀：`v6-monthly-<家庭>-<月>-`，用于服务端按月份过滤（不扫全部历史）。 */
export function rowIdPrefix(familyId, month) {
  if (!FAMILY_RE.test(String(familyId || ''))) return null;
  if (!validMonth(month)) return null;
  return KEY_PREFIX + 'monthly-' + familyId + '-' + month + '-';
}

/** 分数只由「答对数/总题数」推导（保留 2 位小数），不采信调用方或 record_data 的自报分数。 */
export function deriveScore(correct, total) {
  if (!Number.isInteger(correct) || !Number.isInteger(total) || total <= 0) return null;
  if (correct < 0 || correct > total) return null;
  return Math.round((correct / total) * 10000) / 100;
}

/** 行 → 月测记录（严格校验；任何字段不符就丢弃，不臆造）。 */
export function fromRow(row, { familyId, month }) {
  if (!row || row.record_type !== MONTHLY_RECORD_TYPE) return null;
  if (row.family_id !== familyId) return null;
  // 月测不是「第 N 日」：learning_day 必须为空（family-auto-sync 旧的英语月测行带 learning_day=30，
  // 形状不同，交给它自己的读取路径，不能混进独立月测记录）。
  if (row.learning_day !== null && row.learning_day !== undefined) return null;
  let d = row.record_data;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { d = null; } }
  if (!d || typeof d !== 'object') return null;
  if (d.familyId !== familyId || d.month !== month) return null;
  if (!SUBJECT_IDS.includes(d.subject)) return null;
  // 科目必须与行上的科目一致（行 subject 写的是中文名）；不一致视为脏行丢弃，不做「以谁为准」的猜测。
  if (row.subject !== null && row.subject !== undefined && row.subject !== ''
      && row.subject !== SUBJECT_CN[d.subject]) return null;
  const total = Number(d.total), correct = Number(d.correct);
  if (!Number.isInteger(total) || total <= 0) return null;
  if (!Number.isInteger(correct) || correct < 0 || correct > total) return null;
  if (typeof d.savedAt !== 'string' || !Number.isFinite(Date.parse(d.savedAt))) return null;
  // 分数与达标一律重算：record_data.score / passGate 只是历史留痕，不能当权威
  // （否则一条 score:100、correct:5、total:6 的脏行会被当成满分）。
  const score = deriveScore(correct, total);
  if (score === null) return null;
  const ratio = correct / total;
  return {
    kind: undefined, month, subject: d.subject, correct, total,
    score, ratio: Math.round(ratio * 10000) / 10000,
    passed: ratio >= PASS_RATIO, passGate: PASS_RATIO,
    savedAt: d.savedAt, familyId, familyScope: 'v6-family-scope:' + familyId,
    note: '独立月测记录；不改写学习记录、周测成绩或游戏存档',
    derived: {scoreFrom: 'correct/total', gate: PASS_RATIO,
      ignoredRecordData: ['score', 'passGate']},
  };
}

/**
 * 正式环境传输：rdb 为 `v6/r5/rdb-client.mjs#makeRdb(auth)` 的实例。
 * 只在显式开启（发布授权后置 `window.__V6_MONTHLY_PROD_SYNC__=true`）且拿到已验证家庭身份时构建。
 */
export function createProductionMonthlyTransport({ rdb, familyId, month, deviceId, createdBy }) {
  if (!rdb || typeof rdb.from !== 'function') return { available: false, reason: 'RDB_NOT_READY' };
  if (!FAMILY_RE.test(String(familyId || ''))) return { available: false, reason: 'FAMILY_ID_REQUIRED' };
  if (!validMonth(month)) return { available: false, reason: 'MONTH_INVALID' };
  // 身份已被明确拒绝 → 不得再建正式传输（撤销后的 realm 内禁止「重建即复活」）。
  if (isRevoked()) return { available: false, reason: 'TRANSPORT_REVOKED:' + isRevoked() };
  // RLS 的 WITH CHECK 要求 `created_by = auth.jwt()->>'sub'`（family-member-insert-policy.sql:46-
  // 49）；created_by 缺失时行一定被 42501 拒绝，这里提前 fail-closed，避免把权限错误当成网络错。
  if (!createdBy || typeof createdBy !== 'string') return { available: false, reason: 'CREATED_BY_REQUIRED' };
  const transport = {
    available: true, mode: 'production', familyId, month, createdBy,
    revoked: false, revokeCode: null,
    /** 显式撤销：被拒绝后即使调用方还握着这个对象也写不进去。 */
    revoke(code) { this.revoked = true; this.revokeCode = String(code || 'REVOKED'); return true; },
    async push(records, m) {
      assertLive(this);
      const mo = m || month;
      const rows = [];
      for (const r of (records || [])) {
        const row = toRow(r, { familyId, month: mo, deviceId, createdBy });
        if (row) rows.push(row);
      }
      let inserted = 0;
      for (const row of rows) {
        assertLive(this);
        const out = await rdb.from('growth_learning_records').insert(row);
        if (out && out.error) {
          const code = String(out.error.code || '');
          if (code === '23505') continue; // 主键冲突 = 已经上传过，幂等跳过
          throw new Error('MONTHLY_ROW_INSERT_FAILED:' + (out.error.message || code));
        }
        inserted++;
      }
      return { ok: true, transmitted: inserted, familyId, month: mo };
    },
    async pull(m) {
      assertLive(this);
      const mo = m || month;
      const prefix = rowIdPrefix(familyId, mo);
      const columns = 'record_id,family_id,record_type,subject,learning_day,record_data,created_at';
      const data = [];
      // 按月份过滤 + 分页：只取本家庭本月的月测行，不依赖「一次 select 就拿到全部历史」。
      // 旧实现只按 family+record_type 拉，生产历史行超过 PostgREST 默认上限时，
      // 新月份的成绩会被旧行挤掉（表现为「刚考的分数同步不回来」）。
      for (let page = 0; page < PULL_MAX_PAGES; page++) {
        const from = page * PULL_PAGE_SIZE;
        let q = rdb.from('growth_learning_records')
          .select(columns)
          .eq('family_id', familyId)
          .eq('record_type', MONTHLY_RECORD_TYPE);
        if (prefix && typeof q.like === 'function') q = q.like('record_id', prefix + '%');
        else q = q.eq('record_data->>month', mo); // 没有 like 的旧客户端：至少按 JSON 月份过滤
        if (typeof q.order === 'function') q = q.order('record_id', { ascending: true });
        if (typeof q.range === 'function') q = q.range(from, from + PULL_PAGE_SIZE - 1);
        else if (typeof q.limit === 'function') q = q.limit(PULL_PAGE_SIZE);
        const out = await q;
        if (!out || out.error) throw new Error('MONTHLY_ROW_SELECT_FAILED:' + (out && out.error && out.error.message));
        const batch = out.data || [];
        for (const row of batch) data.push(row);
        if (batch.length < PULL_PAGE_SIZE) break;
        if (typeof q.range !== 'function') break; // 不支持分页的旧客户端：只能取一页
      }
      const records = [];
      for (const row of data) {
        const rec = fromRow(row, { familyId, month: mo });
        if (rec) records.push(rec);
      }
      return { ok: true, familyId, month: mo, records, scanned: data.length };
    },
    /** 只写月测键；按「首次写入 / 更高分覆盖 / 低分不降级」合并，永不触碰日课键。 */
    async restoreToStorage(storage, m, mergePaperRecord) {
      const pulled = await this.pull(m);
      const mo = pulled.month;
      let restored = 0, kept = 0;
      for (const rec of pulled.records) {
        const key = rowKey(rec.subject, mo, familyId);
        let prior = [];
        try { prior = JSON.parse((storage && storage.getItem(key)) || '[]'); } catch { prior = []; }
        if (!Array.isArray(prior)) prior = [];
        const plan = typeof mergePaperRecord === 'function'
          ? mergePaperRecord(prior, rec) : { action: prior.length ? 'keep_higher' : 'insert' };
        if (plan.action === 'insert' || plan.action === 'replace') {
          prior.push(rec); storage.setItem(key, JSON.stringify(prior)); restored++;
        } else kept++;
      }
      return { ok: true, restored, kept, familyId, month: mo, records: pulled.records.length };
    },
  };
  return registerTransport(transport);
}

/**
 * 页面统一取传输：
 *   · 隔离（`__V6_TEST_BASE_URL__` 命中白名单）→ core 的隔离 HTTP 传输，行为不变；
 *   · 正式（显式开启 + rdb 就绪）→ 本轮新增的 growth_learning_records 适配；
 *   · 其余 → fail-closed（只本机），绝不回退到生产。
 */
export function pickMonthlyTransport({ core, baseUrl, fetchImpl, allowedBases, familyId, month, rdb, prodEnabled, deviceId, createdBy, uploadAllowed }) {
  const allowed = Array.isArray(allowedBases) ? allowedBases : [];
  const base = (baseUrl || '').replace(/\/$/, '');
  // 上传闸门（7614017595）：必须是**本轮在线身份验证成功**后显式传 `uploadAllowed: true`。
  // 旧实现在「未传参 + 全局标记不存在」时默认放行 —— 等价于「没验证也能建传输」，现改为默认拒绝。
  const canUpload = uploadAllowed === true;
  if (!canUpload) return { available: false, reason: 'OFFLINE_NO_UPLOAD' };
  if (isRevoked()) return { available: false, reason: 'TRANSPORT_REVOKED:' + isRevoked() };
  if (base && allowed.includes(base) && core && typeof core.createCloudTransport === 'function') {
    return registerTransport(core.createCloudTransport({ baseUrl: base, fetchImpl, allowedBases: allowed, familyId, month }));
  }
  // 配了隔离 base 但不在白名单：直接失败，**不允许静默改道生产**（否则一次配置错误就会写正式表）。
  if (base) return { available: false, reason: 'ISOLATED_BASE_NOT_ALLOWED' };
  if (prodEnabled === true && rdb) {
    return createProductionMonthlyTransport({ rdb, familyId, month, deviceId, createdBy });
  }
  return { available: false, reason: 'MONTHLY_SYNC_NOT_ENABLED' };
}
