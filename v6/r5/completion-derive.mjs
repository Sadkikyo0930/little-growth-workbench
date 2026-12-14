/**
 * v6/r5/completion-derive.mjs —— 设备通道「课程完成态」派生计划（v2，课程日记账）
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
 * 2026-12-14 老板裁决 OWNER-RULING-COURSE-DAYS-NO-MAKEUP（Issue30 `7691739472`）后的口径修正：
 *   · **取消「必须课程当天完成」**：课程日按课程自己的序号（learning_day，第 1..30 天）识别，
 *     不要求完成时间等于该课程日的日历日期；
 *   · 完成记录绑定**这次真实答题**的 subject + 原课程 learning_day，
 *     以及该课程日所属月份（round 自己的 attempt_date 的月，不是「今天」）；
 *     绝不改写成今天的课程日、也不拿当前日期冒充原课程日；
 *   · 只有「服务端核验通过（ok=true）的整轮」才派生；家长密码放行 / 手动跳过不产生完成态。
 *
 * 本模块只做「计划 + 去重 + 到期」三件纯计算，不发请求、不写存储、不含业务规则：
 *   · 每条整轮用它自己的 subject / learning_day / month（全部取服务端回显，不用本机推测）；
 *   · 幂等：同一 attempt_id 只排一次；服务端按 record_id 冲突不重复插行；
 *   · 过期：队列条目按**自己的课程日期**算账龄，超龄作废（避免无限重试旧队列）；
 *   · 完成与否、概率/上限/保底全部在服务端决定，本模块不参与奖励结算。
 */

/** 本机待派生队列的键（只存「还没拿到服务端确认」的整轮）。 */
export const PENDING_KEY = 'v6-r5-complete-pending-v1';

/** 队列上限：一天最多四科，允许跨科重试，16 条足够且不会无限增长。 */
export const MAX_QUEUE = 16;

/** 队列账龄上限（天）：超过即作废。真实核验过的轮次仍可由下一次上传重建。 */
export const MAX_AGE_DAYS = 3;

const str = v => String(v == null ? '' : v).trim();

/** 上海日期串（YYYY-MM-DD）。服务端 attempt_date 就是这个形状。 */
export function isShanghaiDate(s) {
  return /^20\d{2}-\d{2}-\d{2}$/.test(str(s));
}

/** 课程日所属月（YYYY-MM）：直接取 attempt_date 前 7 位，不做时区换算。 */
export function monthOf(dateSh) {
  const d = str(dateSh);
  return isShanghaiDate(d) ? d.slice(0, 7) : '';
}

/** 上海「今天」的 YYYY-MM-DD。 */
export function shanghaiToday(now) {
  const t = now instanceof Date ? now : new Date();
  const ms = t.getTime() + 8 * 3600 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** 两个 YYYY-MM-DD 相差的天数（b - a）。 */
function daysBetween(a, b) {
  const pa = Date.parse(str(a) + 'T00:00:00Z');
  const pb = Date.parse(str(b) + 'T00:00:00Z');
  if (!Number.isFinite(pa) || !Number.isFinite(pb)) return NaN;
  return Math.round((pb - pa) / 86400000);
}

/**
 * 从「本批上传的服务端回显」里挑出可以派生完成态的整轮。
 *
 * 与 v1 的唯一区别：**不再要求 attempt_date 等于上海今天**（老板裁决第 1 条）。
 * 但仍然是「服务端核验通过」+「整轮自己的科目/课程日」+「整轮自己的月份」，
 * 所以既往日补传只会记在它自己的课程日/月上，不会伪装成今天。
 *
 * @param {Array} verified 服务端 r5_child_upload_rounds_v2 返回的 rounds[]
 * @param {string} [nowSh] 上海当天（仅用于剔除未来日期，可省）
 * @returns {Array<{attempt_id:string,subject:string,day:number,date:string,month:string}>}
 */
export function planDerive(verified, nowSh) {
  const out = [];
  const today = str(nowSh);
  const seen = new Set();
  for (const v of Array.isArray(verified) ? verified : []) {
    if (!v || v.ok !== true) continue;                    /* 只认服务端核验通过的整轮 */
    const aid = str(v.attempt_id);
    if (!aid || seen.has(aid)) continue;
    const date = str(v.attempt_date);
    if (!isShanghaiDate(date)) continue;                  /* 无日期回显则不派生（不猜今天） */
    if (today && isShanghaiDate(today) && date > today) continue;  /* 未来日期不派生 */
    const subject = str(v.subject);
    const lday = Number(v.day);
    if (!subject || !Number.isInteger(lday) || lday < 1) continue;
    seen.add(aid);
    out.push({ attempt_id: aid, subject: subject, day: lday, date: date, month: monthOf(date) });
  }
  return out;
}

/** v1 名称保留（只做同名转发）：老调用点仍可用，语义已是 v2。 */
export function planToday(verified, nowSh) {
  return planDerive(verified, nowSh);
}

/**
 * 队列清理：按条目**自己的课程日期**算账龄，超过 MAX_AGE_DAYS 或日期非法即作废。
 * （v1 是「非当天一律作废」，与「既往课程日也要记账」冲突，已按裁决改掉。）
 */
export function pruneQueue(queue, nowSh, maxAgeDays) {
  const today = str(nowSh);
  const age = Number.isInteger(maxAgeDays) ? maxAgeDays : MAX_AGE_DAYS;
  const out = [];
  for (const it of Array.isArray(queue) ? queue : []) {
    if (!it) continue;
    const aid = str(it.attempt_id);
    if (!aid || !isShanghaiDate(str(it.date))) continue;
    if (isShanghaiDate(today)) {
      const gap = daysBetween(str(it.date), today);
      if (!Number.isFinite(gap) || gap > age || gap < -1) continue;   /* 超龄 / 未来 */
    }
    const subject = str(it.subject);
    const lday = Number(it.day);
    if (!subject || !Number.isInteger(lday) || lday < 1) continue;
    out.push({
      attempt_id: aid, subject: subject, day: lday,
      date: str(it.date), month: monthOf(str(it.date)),
    });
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
    const date = str(it.date);
    if (!subject || !Number.isInteger(lday) || lday < 1 || !isShanghaiDate(date)) continue;
    have.add(aid);
    list.push({ attempt_id: aid, subject: subject, day: lday, date: date, month: monthOf(date) });
  }
  return list.slice(0, MAX_QUEUE);
}

/** 服务端已确认（含「已存在」）的条目出队。 */
export function settle(queue, attemptId) {
  const aid = str(attemptId);
  return (Array.isArray(queue) ? queue : []).filter(i => i && str(i.attempt_id) !== aid);
}
