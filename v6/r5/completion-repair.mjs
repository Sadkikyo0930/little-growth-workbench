/**
 * v6/r5/completion-repair.mjs —— 家长会话侧「今天缺完成态」的定点补派生
 *
 * 为什么需要它（2026-12-13 生产只读核查结论）：
 *   · 孩子的设备没有家长会话，走的是设备通道 deviceUpload()，那条路只上传整轮
 *     成绩，**从不调用 r5_child_complete_course**，因此「完成态」从未派生；
 *   · 生产 growth_learning_records 中 derived_from=r5_round_verify_v5 的行数为 0，
 *     course-complete 最后一条停在 2026-11-20，而 course-attempt/answer 一直正常落库；
 *   · 碎片结算只认 course-complete，于是 r5_fragment_drops 最后一条也停在 2026-11-20。
 *   即：不是抽不到，是**没有可结算的记录**。
 *
 * 本模块只做一件事：在**家长会话**里，把「今天已经有整轮成绩、但还没有完成态」的科目
 * 补一次服务端派生（r5_child_complete_course 幂等、按整轮证据判定），派生成功后交给
 * 既有 reward-hook 入队领取。边界：
 *   · 只处理「今天（上海日期）」的轮次，往日一律不补 —— 不追发历史碎片；
 *   · 完成态、掉落概率、每日上限全部由服务端决定，客户端不自算、不改 60%；
 *   · 只用只读已读到的云端行做判断，不新增查询、不改成绩、不改学习日；
 *   · 任一科目失败只影响该科目，不中断同步主流程。
 */

export const SUBJECTS = ['语文', '数学', '英语', '科学'];

const str = v => String(v == null ? '' : v);

/**
 * 记录时刻 → 上海日期。
 *
 * 为什么不能直接 `at.startsWith(date)`：`at` 是 UTC ISO（例：2026-12-12T20:30:00Z），
 * 而 date 是上海日期（= 2026-12-13）。北京时间 00:00–08:00 之间产生的记录，
 * 两者前缀必然不同 —— 旧写法会把「今天的轮次」判成「不是今天」，
 * 也会把「昨天的轮次」判成「今天」，补派生就会错配日期。
 * 优先用上传时服务端已确认的 `date` 字段（上海日期），否则按 Asia/Shanghai 换算。
 */
export function shDateOf(recordData, fallbackTs) {
  const d = recordData || {};
  const explicit = str(d.date);
  if (/^20\d{2}-\d{2}-\d{2}$/.test(explicit)) return explicit;
  const ts = str(fallbackTs || d.at || d.completed_at || '');
  if (!ts) return '';
  /* completed_at 是服务端按 Asia/Shanghai 写出的本地时间串（无时区），前缀即上海日期。 */
  if (/^20\d{2}-\d{2}-\d{2}T/.test(ts) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(ts)) return ts.slice(0, 10);
  const dt = new Date(ts);
  if (isNaN(dt.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(dt);
  } catch {
    return ts.slice(0, 10);
  }
}

/** 每一轮「今天已有整轮成绩」的科目 → { attemptId, day, date }（同科取最新一轮，按时间序）。 */
export function attemptPlan(rows, opts = {}) {
  const wantDay = Number(opts.day);
  const onlyDay = Number.isInteger(wantDay) && wantDay > 0 ? wantDay : null;
  const date = str(opts.date);
  const out = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || r.record_type !== 'course-attempt') continue;
    const d = r.record_data || {};
    const aid = str(d.attempt_id);
    if (!aid) continue;
    const day = Number(r.learning_day);
    if (!Number.isInteger(day) || day <= 0) continue; /* 没有学习日就无法保证 attempt 与日一致 */
    if (onlyDay !== null && day !== onlyDay) continue;
    const recDate = shDateOf(d, d.at);
    if (!recDate || !date || recDate !== date) continue; /* 只认今天这一轮，严格相等 */
    if (!SUBJECTS.includes(str(r.subject))) continue;
    const at = str(d.at);
    const prev = out.get(str(r.subject));
    /* 同一科目多轮：取 at 最新的一轮（显式比较时间，不依赖行的读入顺序）。 */
    if (!prev || str(prev.at) <= at) out.set(str(r.subject), { subject: str(r.subject), attemptId: aid, day, date: recDate, at });
  }
  return [...out.values()];
}

/** 从云端已读行里挑出「今天有整轮成绩」的科目 → attempt_id（同科取最新一轮）。 */
export function todayAttempts(rows, opts = {}) {
  const map = new Map();
  for (const it of attemptPlan(rows, opts)) map.set(it.subject, it.attemptId);
  return map;
}

/** 今天已经有完成态的科目（避免重复派生）。 */
export function completedToday(rows, opts = {}) {
  const want = Number(opts.day);
  const day = Number.isInteger(want) && want > 0 ? want : null;
  const date = str(opts.date);
  const done = new Set();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || r.record_type !== 'course-complete') continue;
    if (day !== null && Number(r.learning_day) !== day) continue;
    const at = str((r.record_data || {}).completed_at);
    if (date && at && !at.startsWith(date)) continue;
    done.add(str(r.subject));
  }
  return done;
}

/** 纯规划：今天还需要补派生哪些科目（每条带自己的学习日，绝不跨日错配）。 */
export function pendingRepairs(rows, opts = {}) {
  const entries = attemptPlan(rows, opts);
  if (!entries.length) return [];
  /* 只对「整轮自带的学习日」去重判断完成态：不同学习日不能互相抵消。 */
  const out = [];
  const seen = new Set();
  for (const it of entries) {
    const key = it.day + '|' + it.subject;
    if (seen.has(key)) continue;
    seen.add(key);
    const done = completedToday(rows, { day: it.day, date: it.date });
    if (done.has(it.subject)) continue;
    out.push({ subject: it.subject, attemptId: it.attemptId, day: it.day, date: it.date });
  }
  return out;
}

/**
 * 执行补派生。
 * @param {object} o
 * @param {Array} o.rows            家长会话已读到的云端行
 * @param {number} o.day            今天的学习日
 * @param {string} o.date           'YYYY-MM-DD'（上海）
 * @param {string} o.familyId
 * @param {Function} o.rpc          async (name, params) => jsonb
 * @param {Function} o.onDerived    (recordId, subject) => void|boolean（入碎片队列）
 * @param {Function} o.onKick       () => void
 * @returns {Promise<{planned:number,derived:number,skipped:number,failed:Array}>}
 */
export async function repairTodayCompletions(o = {}) {
  const res = { planned: 0, derived: 0, skipped: 0, failed: [] };
  const rows = Array.isArray(o.rows) ? o.rows : [];
  const opts = { day: o.day, date: o.date };
  const plan = pendingRepairs(rows, opts);
  res.planned = plan.length;
  if (!plan.length || typeof o.rpc !== 'function') return res;

  let derivedAny = false;
  for (const item of plan) {
    try {
      const r = await o.rpc('r5_child_complete_course', {
        p_family_id: o.familyId,
        p_subject: item.subject,
        p_day: Number(item.day || o.day),
        p_attempt_id: item.attemptId,
      });
      if (r && r.ok && r.completed && r.record_id) {
        res.derived++;
        derivedAny = true;
        /* 必须 await：入队（持久化）要先于领取完成，否则刷新一次这条奖励就丢。 */
        if (typeof o.onDerived === 'function') await o.onDerived(String(r.record_id), item.subject);
      } else {
        res.skipped++;
      }
    } catch (e) {
      res.failed.push({ subject: item.subject, code: str(e && (e.code || e.message)) || 'UNKNOWN' });
    }
  }
  if (derivedAny && typeof o.onKick === 'function') {
    try { o.onKick(); } catch { /* 领取失败不影响同步 */ }
  }
  return res;
}
