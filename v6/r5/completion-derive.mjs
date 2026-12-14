/**
 * v6/r5/completion-derive.mjs —— 设备通道「当天课程完成态」派生计划
 *
 * 为什么需要它（2026-12-14 生产只读核查，独立复核后的结论）：
 *   · 生产函数 r5_child_upload_rounds_v2 源码注释写明「不再单独写 course-complete」，
 *     完成态必须由**一次核验通过的整轮**另外调用 r5_child_complete_course 派生；
 *   · 家长会话那条同步路径（v6/r5-bridge.js 的 r5_child_complete_course rpc 循环）
 *     会调用它；孩子设备走的 deviceUpload() 只上传整轮，从不调用 ⇒
 *     该家庭 course-complete 停在 2026-11-20，且全库 0 条 v6c- 前缀（派生函数从未成功执行）；
 *   · 月测资格（r5_course_day_covered_basis）第一口径就是 course-complete，
 *     所以「孩子每天都能过赛车闸门」与「月测整月覆盖不动」并不矛盾：
 *     闸门读的是 r5_round_score_v5 / 凭据（按整轮逐题核验），与完成态是两套证据。
 *
 * 本模块只做「计划 + 去重 + 到期」三件纯计算，不发请求、不写存储、不含业务规则：
 *   · 只认服务端回显的 attempt_date 等于上海当天的整轮（往日补传一律不派生）；
 *   · 每条整轮用它自己的 subject 与 learning_day（不使用「今天第几天」套给所有科目）；
 *   · 幂等：同一 attempt_id 只排一次；服务端按 record_id 冲突不重复插行；
 *   · 完成与否、概率/上限/保底全部在服务端决定，本模块不参与奖励结算。
 */

/** 本机待派生队列的键（只存「今天还没拿到服务端确认」的整轮）。 */
export const PENDING_KEY = 'v6-r5-complete-pending-v1';

/** 队列上限：一天最多四科，各科允许一次重试，12 条足够且不会无限增长。 */
export const MAX_QUEUE = 12;

const str = v => String(v == null ? '' : v).trim();

/** 上海日期串（YYYY-MM-DD）。服务端 attempt_date 就是这个形状。 */
export function isShanghaiDate(s) {
  return /^20\d{2}-\d{2}-\d{2}$/.test(str(s));
}

/**
 * 从「本批上传的服务端回显」里挑出可以在今天派生完成态的整轮。
 *
 * @param {Array} verified 服务端 r5_child_upload_rounds_v2 返回的 rounds[]（每项是 r5_round_verify_v5 的结果）
 * @param {string} todaySh 上海当天日期
 * @returns {Array<{attempt_id:string,subject:string,day:number,date:string}>}
 */
export function planToday(verified, todaySh) {
  const day = str(todaySh);
  const out = [];
  if (!isShanghaiDate(day)) return out;
  const seen = new Set();
  for (const v of Array.isArray(verified) ? verified : []) {
    if (!v || v.ok !== true) continue;                    /* 只认服务端核验通过的整轮 */
    const aid = str(v.attempt_id);
    if (!aid || seen.has(aid)) continue;
    if (str(v.attempt_date) !== day) continue;            /* 只认上海当天：往日补传不派生 */
    const subject = str(v.subject);
    const lday = Number(v.day);
    if (!subject || !Number.isInteger(lday) || lday < 1) continue;
    seen.add(aid);
    out.push({ attempt_id: aid, subject: subject, day: lday, date: day });
  }
  return out;
}

/** 队列里只保留「今天」的条目：过了当天的自动作废，不追发。 */
export function pruneQueue(queue, todaySh) {
  const day = str(todaySh);
  const out = [];
  for (const it of Array.isArray(queue) ? queue : []) {
    if (!it) continue;
    const aid = str(it.attempt_id);
    if (!aid || str(it.date) !== day) continue;
    const subject = str(it.subject);
    const lday = Number(it.day);
    if (!subject || !Number.isInteger(lday) || lday < 1) continue;
    out.push({ attempt_id: aid, subject: subject, day: lday, date: day });
  }
  return out;
}

/** 合并（按 attempt_id 去重，保持先到先得），并截断到 MAX_QUEUE。 */
export function enqueue(queue, planned) {
  const list = (Array.isArray(queue) ? queue : []).slice();
  const have = new Set(list.map(i => str(i && i.attempt_id)).filter(Boolean));
  for (const it of Array.isArray(planned) ? planned : []) {
    if (!it) continue;
    const aid = str(it.attempt_id);
    if (!aid || have.has(aid)) continue;
    const subject = str(it.subject);
    const lday = Number(it.day);
    if (!subject || !Number.isInteger(lday) || lday < 1) continue;
    have.add(aid);
    list.push({ attempt_id: aid, subject: subject, day: lday, date: str(it.date) });
  }
  return list.slice(0, MAX_QUEUE);
}

/** 服务端已确认（含「已存在」）的条目出队。 */
export function settle(queue, attemptId) {
  const aid = str(attemptId);
  return (Array.isArray(queue) ? queue : []).filter(i => i && str(i.attempt_id) !== aid);
}
