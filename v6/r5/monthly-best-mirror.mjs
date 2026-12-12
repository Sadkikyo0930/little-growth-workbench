/**
 * v6/r5/monthly-best-mirror.mjs —— 月测成绩「服务端确认后镜像到本机」的最小契约
 *
 * 依据 SUPERVISOR-1419 `7646214181`：
 *   「月测优先收尾，批准服务端确认后按既有 family/month/subject 最高分镜像契约写入并在首页恢复时
 *     读云端 best，失败不伪成功；F7e 当前把缺陷存在当 PASS，必须改为实际首页解锁断言，
 *     先低分后达标、再低分仍解锁，不用手造聚合替代。」
 *
 * 为什么需要这个模块：
 *   · RPC 交卷（`r5_child_record_assessment`）只写正式表，**不写**本机月测键
 *     `v6-<科>-monthly-exam-v1:<月>:<家庭>`；首页/月测 entry 的 80% 判定读的是本机键
 *     （`core.readMonthlyScores`），于是「云端已确认 100 分，首页仍显示未交卷」（F7e 实测缺口）。
 *   · 修法不是另立一套规则，而是：**服务端确认成功后，用既有 core 的 `mergePaperRecord`
 *     把该成绩镜像进本机键**（首次写入 / 更高分覆盖 / 低分不降级 / 同分保留首次），
 *     首页恢复时先读云端 best 再判锁。
 *
 * 不变量（不改任何既有规则）：
 *   · 80% 达标线、成绩覆盖（仅更高覆盖）、四科联合、日课闸门、周测取最佳 —— 一律不动；
 *   · 只写 `v6-<cn|ma|en|sc>-monthly-exam-v1:*` 键，**永不**写 `v6Course.subjects` 日课键、
 *     不写 `v6-english-monthly-exam-v1`（英语旧键保留原路径）、不碰游戏存档；
 *   · 合并判定**必须**来自真实 core 的 `mergePaperRecord`（同一份契约实现，不复制规则）；
 *     core 未装载 → 直接 fail-closed 拒绝写入，不做「看起来像成功」的兜底。
 */

export const KEY_PREFIX = 'v6-';
export const RECORD_SUFFIX = '-monthly-exam-v1';
export const SUBJECT_IDS = ['cn', 'ma', 'en', 'sc'];
export const PASS_RATIO = 0.8;
export const MIRROR_SOURCE = 'r5-rpc-mirror';
const FAMILY_RE = /^[A-Za-z0-9_-]{4,60}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const NAIVE_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

export function localKey(subject, month, familyId) {
  return KEY_PREFIX + subject + RECORD_SUFFIX + ':' + month + ':' + familyId;
}

/** 服务端 `recorded_at` 是 Asia/Shanghai 的「无时区」字符串；补 +08:00，非法则退回调用方给的时间。 */
export function savedAtOf(recordedAt, fallbackIso) {
  if (typeof recordedAt === 'string') {
    if (NAIVE_TS_RE.test(recordedAt)) return recordedAt + '+08:00';
    if (Number.isFinite(Date.parse(recordedAt))) return recordedAt;
  }
  return fallbackIso || null;
}

function validMonth(m) {
  if (typeof m !== 'string' || !MONTH_RE.test(m)) return false;
  const mo = Number(m.slice(5, 7));
  return mo >= 1 && mo <= 12;   // '2026-13' 不是一个月（不能因为「四位-两位」就放行）
}

function deriveScore(correct, total) {
  if (!Number.isInteger(correct) || !Number.isInteger(total) || total <= 0) return null;
  if (correct < 0 || correct > total) return null;
  return Math.round((correct / total) * 10000) / 100;
}

function coreOf(explicit) {
  const C = explicit || (typeof globalThis !== 'undefined' ? globalThis.V6MonthlyAssessment : null);
  if (!C || typeof C.mergePaperRecord !== 'function') return null;
  return C;
}

/**
 * 把「服务端已确认的成绩」构造成本机月测记录。
 * 分数一律由 correct/total 重算（与 monthly-records-client.mjs 的 fromRow 同口径），
 * 不采信调用方传入的 score —— 即使服务端 score 与 correct/total 不一致，也以计数为准。
 */
export function buildMirrorRecord({ familyId, month, subject, correct, total, passed, savedAt, deviceId, recordId, paper }) {
  const c = Number(correct), t = Number(total);
  const score = deriveScore(c, t);
  if (score === null) return null;
  return {
    familyId, month, subject,
    correct: c, total: t, score,
    ratio: Math.round((c / t) * 10000) / 10000,
    // passed 一律按计数重算：服务端/调用方自报的 passed 与 correct/total 冲突时以计数为准
    passed: (c / t) >= PASS_RATIO,
    passGate: PASS_RATIO,
    savedAt: savedAt || null,
    source: MIRROR_SOURCE,
    recordId: recordId || null,
    paper: paper || null,
    deviceId: deviceId || null,
    note: '服务端已确认的成绩镜像；不改日课/周测/游戏存档；仅更高覆盖',
  };
}

/**
 * 镜像一条「交卷返回」或「best 读取」的服务端结果到本机月测键。
 *
 * @param {object} o
 * @param {object} o.storage  localStorage 兼容对象（getItem/setItem）
 * @param {object} [o.core]   真实 core（默认取 globalThis.V6MonthlyAssessment）
 * @param {string} o.familyId o.month o.subject
 * @param {object} o.server   服务端返回：交卷返回体（status=RECORDED/ALREADY_RECORDED）或 best 行
 * @param {string} o.savedAt  本次真实时间（ISO），服务端 recorded_at 非法时兜底
 * @returns {{ok:boolean, action?:string, reason?:string, score?:number, key?:string, rows?:number, bestScore?:number|null, wrote?:boolean}}
 */
export function mirrorServerResult({ storage, core, familyId, month, subject, server, savedAt, deviceId }) {
  if (!FAMILY_RE.test(String(familyId || ''))) return { ok: false, reason: 'FAMILY_ID_REQUIRED', wrote: false };
  if (!validMonth(String(month || ''))) return { ok: false, reason: 'MONTH_INVALID', wrote: false };
  if (!SUBJECT_IDS.includes(subject)) return { ok: false, reason: 'SUBJECT_UNKNOWN', wrote: false };
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    return { ok: false, reason: 'STORAGE_UNAVAILABLE', wrote: false };
  }
  if (!server || typeof server !== 'object') return { ok: false, reason: 'NO_SERVER_RESULT', wrote: false };
  // 只接受「服务端确认」的结果；错误状态一律不写（失败不伪成功）。
  const st = String(server.status || '');
  const confirmed = st === 'RECORDED' || st === 'ALREADY_RECORDED'
    || (st === 'OK' && server.best && typeof server.best === 'object');
  if (!confirmed) return { ok: false, reason: 'NOT_CONFIRMED:' + (st || 'EMPTY'), wrote: false };
  const row = (st === 'OK' && server.best && typeof server.best === 'object') ? server.best : server;
  const C = coreOf(core);
  if (!C) return { ok: false, reason: 'CORE_MISSING', wrote: false };

  const rec = buildMirrorRecord({
    familyId, month, subject,
    correct: row.correct, total: row.total, passed: row.passed,
    savedAt: savedAtOf(row.recorded_at, savedAt),
    deviceId, recordId: row.record_id, paper: row.paper,
  });
  if (!rec) return { ok: false, reason: 'BAD_COUNTS', wrote: false };

  const key = localKey(subject, month, familyId);
  let prior = [];
  try {
    const raw = storage.getItem(key);
    prior = raw ? JSON.parse(raw) : [];
  } catch { return { ok: false, reason: 'STORAGE_UNREADABLE', wrote: false, key }; }
  if (!Array.isArray(prior)) return { ok: false, reason: 'STORAGE_SHAPE_INVALID', wrote: false, key };
  // 家庭/月份不符的旧行不参与比较（也不清掉人家的行）。
  const scoped = prior.filter((r) => r && r.familyId === familyId && r.month === month);

  let plan;
  try {
    plan = C.mergePaperRecord(scoped, rec);
  } catch { return { ok: false, reason: 'MERGE_FAILED', wrote: false, key }; }
  if (!plan || (plan.action !== 'insert' && plan.action !== 'replace')) {
    const best = bestOf(scoped);
    return { ok: true, action: (plan && plan.action) || 'keep_higher', reason: (plan && plan.reason) || null,
      score: rec.score, key, rows: prior.length, bestScore: best ? best.score : null, wrote: false };
  }
  prior.push(rec);
  try {
    storage.setItem(key, JSON.stringify(prior));
  } catch { return { ok: false, reason: 'STORAGE_WRITE_FAILED', wrote: false, key }; }
  const best = bestOf(prior.filter((r) => r && r.familyId === familyId && r.month === month));
  return { ok: true, action: plan.action, reason: plan.reason || null, score: rec.score,
    key, rows: prior.length, bestScore: best ? best.score : null, wrote: true };
}

/** 本机该键内的最佳成绩（cross-multiply 比较，避免浮点）。 */
export function bestOf(rows) {
  let best = null;
  for (const r of (Array.isArray(rows) ? rows : [])) {
    if (!r) continue;
    const c = Number(r.correct), t = Number(r.total);
    if (!Number.isInteger(c) || !Number.isInteger(t) || t <= 0 || c < 0 || c > t) continue;
    if (!best || c * best.total > best.correct * t) best = { correct: c, total: t, score: Math.round((c / t) * 10000) / 100 };
  }
  return best;
}

/**
 * 首页/月测入口恢复：逐科读云端 best 再镜像（`readBest` 由调用方注入，便于隔离/生产同一路径）。
 * 任何一科读取失败 → 该科 `ok:false` 且**不写**；整体 `ok` 为「四科全部读到」，
 * 调用方不得把部分成功当整体成功（失败不伪成功）。
 */
export async function restoreMonthlyBest({ readBest, storage, core, familyId, month, subjects = SUBJECT_IDS, savedAt, deviceId, kind = 'monthly' }) {
  if (typeof readBest !== 'function') return { ok: false, reason: 'READ_BEST_UNAVAILABLE', restored: 0, subjects: {} };
  const out = {}; let restored = 0; let confirmed = 0; let wrote = 0;
  for (const subject of subjects) {
    let r;
    try {
      r = await readBest({ familyId, month, subject, kind });
    } catch (e) {
      out[subject] = { ok: false, reason: 'READ_FAILED:' + String((e && e.message) || e), wrote: false };
      continue;
    }
    if (!r || r.ok !== true || !r.best) {
      // 云端没有该科成绩（best=null）= 未交卷，正常态，不是错误。
      out[subject] = { ok: true, hasBest: false, wrote: false, reason: (r && r.status) || 'NO_BEST' };
      confirmed += 1;
      continue;
    }
    const m = mirrorServerResult({ storage, core, familyId, month, subject,
      server: { status: 'OK', best: r.best }, savedAt, deviceId });
    out[subject] = { ...m, hasBest: true, attemptCount: r.attempts === undefined ? null : r.attempts };
    if (m.ok) confirmed += 1;
    if (m.wrote) { restored += 1; wrote += 1; }
  }
  return {
    ok: Object.keys(out).length === subjects.length && subjects.every((s) => out[s] && out[s].ok === true),
    restored, wrote, confirmed, familyId, month, kind,
    subjects: out,
    note: '服务端 best → 本机月测键（仅更高覆盖）；读取失败不写入，不伪成功',
  };
}
