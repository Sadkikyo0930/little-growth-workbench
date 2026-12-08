/**
 * AGO-WB-REAL-002 / REVIEW-G / P0-2 — V6 月测「浏览器纯模块」（候选，未合并 main）
 *
 * 响应 SUPERVISOR REVIEW-G 7478892814：f86c5e6 的 monthly-flow-reviewf.mjs 直接
 * import node:fs / node:vm，浏览器不能直接加载，也无 HTML 接线。本模块把纯流程逻辑
 * （指定日取题 / 实际提交 / 跨月回写 / 页面模式）拆成浏览器可直接 import 的 ESM，
 * 不依赖任何 node 内置模块；Node 侧由 monthly-flow-reviewf.mjs 作为测试加载器
 * （loadMonthlyCore 负责 node:fs/vm 装载真实 core），调用同一个纯模块。
 *
 * 不变量（REVIEW-F/G 明令，全部不改）：
 *   - 80% 日闸门 PASS_RATIO=0.8、最佳成绩覆盖规则不变；
 *   - 月测通过阈值未定（PASS_GATE_UNDEFINED_IN_V6），不擅定；
 *   - 语/数/科题来自本仓库题库，英语走原路径；缺题返回空不虚构。
 */

/** 指定日、指定科目的真实课程题；调用方必须先判空（数学 every 空数组会通过，不能只靠 every）。 */
export function questionsForDay(C, subject, day, data) {
  return C.makeupQuestionsForDay(subject, day, data);
}

/** 题库非空断言：语数科在排期覆盖日必须有真实课程题，禁止用空数组蒙混。 */
export function requireSubjectQuestions(C, subject, day, data, opts = {}) {
  const q = questionsForDay(C, subject, day, data);
  if (!Array.isArray(q) || q.length === 0) return { ok: false, reason: 'NO_QUESTIONS', count: 0, questions: [] };
  if (!q.every(x => Number(x.day) === day)) return { ok: false, reason: 'DAY_MISMATCH', count: q.length, questions: q };
  return { ok: true, count: q.length, questions: q, passGate: opts.passGate === undefined ? 0.8 : opts.passGate };
}

/** 实际课程提交：real core 的 recordMakeupAttempt + recordMakeupCompletion。 */
export function submitCourseAttempt(C, { storage, familyId, month, day, subject, submission, schedule }) {
  const attempt = C.recordMakeupAttempt(storage, familyId, day, subject, month, submission);
  if (!attempt.ok) return { ok: false, stage: 'record', reason: attempt.reason };
  const completion = C.recordMakeupCompletion(storage, familyId, day, subject, schedule || C.S, submission);
  return {
    ok: true,
    attemptId: attempt.attemptId,
    recorded: attempt.record,
    // REVIEW-L 7510791476 第1项：原实现只回传 {ok,reason,saved}，丢掉真实 core 的完成标识
    // key/already/iso/completedAt，页面渲染成「已回写指定日完成：undefined。」且永不显示
    // 「该课次已完成，保留最佳成绩」。此处按 real core 原样透传，不自造标识、不改闸门。
    completion: { ok: completion.ok, reason: completion.reason || null, saved: !!completion.saved,
      already: completion.already === true,
      key: typeof completion.key === 'string' ? completion.key : null,
      iso: typeof completion.iso === 'string' ? completion.iso : null,
      completedAt: typeof completion.completedAt === 'string' ? completion.completedAt : null,
      best: completion.best || null },
    passGate: attempt.record.passGate,
    note: '低分仅记录；高分回写完成；成绩覆盖仍取最佳；月测阈值未定不参与',
  };
}

/** 跨月回写：transport 不可用 fail-closed；实际 push/restore 后精确计算剩余。 */
export async function reconcileCrossMonth(C, { storage, familyId, prevMonth, prevSchedule, now, transport }) {
  if (!transport || transport.available !== true) return { ok: false, reason: 'TRANSPORT_UNAVAILABLE' };
  // 先把本设备已完成的补课记录真实推送到隔离云（此前只 pull 不 push）。
  // 按真实 core 的 MAKEUP_KEY_PREFIX 前缀扫描本机全部补课记录（core 无全量读取 API）。
  const rows = [];
  const prefix = C.MAKEUP_KEY_PREFIX || 'v6-makeup-attempt-v1:';
  if (storage && typeof storage.getItem === 'function') {
    // 兼容三种 storage：Map 型（_map）、普通对象型、可枚举键型。
    let keys = [];
    const backing = storage._map || storage.__map;
    if (backing instanceof Map) keys = Array.from(backing.keys());
    else if (backing && typeof backing === 'object') keys = Object.keys(backing);
    else keys = Object.keys(storage).filter(k => !/^(getItem|setItem|removeItem|_map|__map)$/.test(k));
    for (const k of keys) {
      if (String(k).indexOf(prefix) !== 0) continue;
      let arr = [];
      try { arr = JSON.parse(storage.getItem(k) || '[]'); } catch { arr = []; }
      for (const r of (Array.isArray(arr) ? arr : [])) if (r && r.familyId === familyId && r.month === prevMonth) rows.push(r);
    }
  }
  const pushed = typeof transport.push === 'function'
    ? await transport.push(rows, familyId, prevMonth) : { ok: false, reason: 'NO_PUSH' };
  if (!pushed || pushed.ok === false) return { ok: false, stage: 'push', reason: pushed && pushed.reason || 'PUSH_FAILED' };
  const restored = await C.restoreAndRender(transport, storage, familyId, prevMonth);
  if (!restored.ok) return { ok: false, stage: 'restore', reason: restored.reason || 'RESTORE_FAILED' };
  const remaining = C.crossMonthRemaining(prevSchedule, [], now, { storage, state: C.readV6State(storage) });
  // REVIEW-G: 字段口径统一——真实 core 返回 remainingCount 与 remaining[]，断言两者一致。
  const remainingCount = Number(remaining.remainingCount);
  const remainingArr = Array.isArray(remaining.remaining) ? remaining.remaining.length : -1;
  if (!Number.isInteger(remainingCount) || remainingCount < 0 || remainingCount !== remainingArr) {
    return { ok: false, stage: 'remaining', reason: 'REMAINING_FIELD_INCONSISTENT', remainingCount, remainingArr };
  }
  const shDay = C.shToday(now);
  const nextMonth = shDay.slice(0, 7) > prevMonth ? shDay.slice(0, 7) : null;
  const prevComplete = remainingCount === 0;
  return {
    ok: true,
    prevMonth,
    nextMonth,
    pushedCount: pushed.transmitted === undefined ? rows.length : pushed.transmitted,
    restoredCount: restored.restored === undefined ? 0 : restored.restored,
    remainingCount,
    remaining: remaining.remaining,
    remainingFieldConsistent: true,
    prevComplete,
    enterNextMonthAllowed: prevComplete && nextMonth !== null,
    reason: prevComplete ? 'PREV_MONTH_COMPLETE' : 'PREV_MONTH_REMAINING',
  };
}

/** 页面模式：沿用真实 core，不复制规则。 */
export function pageMode(C, { now, schedule, state, familyId }) {
  const lock = C.assessmentDayLocked(now, { schedule, state });
  const sunday = C.isSundayShanghai(now);
  const weekly = C.weeklyExamAvailable(now);
  // REVIEW-M 7513762717 真实缺陷修正：core 返回的是 locked（无 monthlyUnlocked 字段），
  // 旧代码判 lock.monthlyUnlocked === true 恒为 undefined → mode 永远不是 MONTHLY_ASSESSMENT，
  // 月测入口在导航闸门下永不可点。这里按真实字段归一，不改解锁条件本身。
  const unlocked = lock.monthlyUnlocked === true || lock.locked === false || lock.reason === 'UNLOCKED';
  let mode = 'LEARNING_DAY';
  if (sunday && weekly) mode = 'WEEKLY_EXAM';
  else if (unlocked) mode = 'MONTHLY_ASSESSMENT';
  else if (lock.crossMonthMakeupOpen === true) mode = 'CROSS_MONTH_MAKEUP';
  return { mode, sunday, weekly, lock, monthlyUnlocked: unlocked, familyId: familyId || null,
    note: '月底非周日且课程未完=正常学习日；周日未完=周测；全部完成才进月测；阈值未定不影响' };
}
