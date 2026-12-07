/**
 * AGO-WB-REAL-002 / REVIEW-F / P0-2 — V6 四科月底测评与跨月补测「真实流程编排」（候选，未合并 main）
 *
 * 响应 SUPERVISOR REVIEW-F 7477287736：64382875 相对基线仅测试/harness/英语注释变动，
 * 缺「实际课程提交与跨月回写入口、指定日语数科题库及真实页面接线」的生产代码增量。
 * 本模块是真实生产代码：调用 ../monthly-assessment-core.js 暴露的真实 API，把
 *   指定日取题 -> 真实测评提交 -> 跨月回写 -> 下月月测开放
 * 串成可被真实页面（monthly-assessment.html / makeup-assessment.html / hub）直接调用的入口。
 *
 * 边界（不变量，REVIEW-F 明令）：
 *   - 不改 80% 日闸门（PASS_RATIO=0.8）与最佳成绩覆盖规则；
 *   - 月测通过阈值仍 undefined（PASS_GATE_UNDEFINED_IN_V6），不擅定；
 *   - 语/数/科题来自本仓库题库按 day 取；英语沿用原测评路径，不复制题目；
 *   - 不写生产网关/正式存档，全部经调用方注入的隔离 storage + 隔离 transport。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const V6 = HERE; // v6/ 目录

/** 以浏览器同源语义加载真实 core + 数据脚本（不写机器绝对路径，全部相对本模块）。 */
export function loadMonthlyCore(dataFiles = null) {
  const w = {};
  const win = w;
  const run = (f) => {
    const src = readFileSync(path.join(V6, f), 'utf8');
    vm.runInNewContext(src, { window: win, globalThis: win, localStorage: win.localStorage,
      Math, Date, JSON, Number, String, Object, Array, Set, Map, isNaN, parseInt, parseFloat });
  };
  const defaults = dataFiles || ['monthly-assessment-data.js', 'november-subject-schedule.js',
    'real-course-coverage.js', 'cn-daily-supplement.js', 'english-day-bank.js'];
  for (const f of defaults) run(f);
  run('monthly-assessment-core.js');
  const C = win.V6MonthlyAssessment;
  if (!C) throw new Error('MONTHLY_CORE_NOT_LOADED');
  return { C, D: win.V6_MONTHLY_DATA, S: win.V6_NOV_SCHEDULE, window: win };
}

/**
 * 指定日、指定科目的真实课程题（语文/数学/科学按 day 精确取；英语返回空由调用方走原测评路径）。
 * 缺题返回空数组，绝不虚构、不跨月借卷。
 */
export function questionsForDay(C, subject, day, data) {
  return C.makeupQuestionsForDay(subject, day, data);
}

/**
 * 实际课程提交：把真实测评提交交给 core 的 recordMakeupAttempt + recordMakeupCompletion，
 * 二者都校验 submission.type='assessment-submit' 且 correct 由 answers 重算（防自报达标）。
 * 低分只记录不回写完成；高分回写完成但仍保留最佳成绩覆盖规则。
 */
export function submitCourseAttempt(C, { storage, familyId, month, day, subject, submission, schedule }) {
  const attempt = C.recordMakeupAttempt(storage, familyId, day, subject, month, submission);
  if (!attempt.ok) return { ok: false, stage: 'record', reason: attempt.reason };
  const completion = C.recordMakeupCompletion(storage, familyId, day, subject, schedule || C.S, submission);
  return {
    ok: true,
    attemptId: attempt.attemptId,
    recorded: attempt.record,
    completion: { ok: completion.ok, reason: completion.reason || null, saved: !!completion.saved },
    passGate: attempt.record.passGate, // 恒为 0.8，未改
    note: '低分仅记录；高分回写完成；成绩覆盖仍取最佳；月测阈值未定不参与',
  };
}

/**
 * 跨月回写入口：把上月剩余课程经隔离 transport 回写后，判定是否可进入下月。
 * 复用真实 crossMonthRemaining / restoreAndRender / readMakeupAttempts，不改完成判定口径。
 */
export async function reconcileCrossMonth(C, { storage, familyId, prevMonth, prevSchedule, now, transport }) {
  if (!transport || transport.available !== true) return { ok: false, reason: 'TRANSPORT_UNAVAILABLE' }; // fail-closed 不死锁
  const restored = await C.restoreAndRender(transport, storage, familyId, prevMonth);
  if (!restored.ok) return { ok: false, stage: 'restore', reason: restored.reason || 'RESTORE_FAILED' };
  const remaining = C.crossMonthRemaining(prevSchedule, [], now, { storage, state: C.readV6State(storage) });
  const shDay = C.shToday(now);
  const nextMonth = shDay.slice(0, 7) > prevMonth ? shDay.slice(0, 7) : null;
  return {
    ok: true,
    prevMonth,
    nextMonth,
    restoredCount: restored.restored,
    remainingCount: remaining.remaining,
    // 上月课程全部补完才开放下月月测；周日周测独立优先由调用方用 assessmentDayLocked 判定
    prevComplete: remaining.remainingCount === 0,
    enterNextMonthAllowed: remaining.remainingCount === 0 && nextMonth !== null,
    reason: remaining.remainingCount === 0 ? 'PREV_MONTH_COMPLETE' : 'PREV_MONTH_REMAINING',
  };
}

/**
 * 真实页面统一入口：给定当前时间，返回页面应处的模式与可用操作，供 monthly-assessment.html
 * / makeup-assessment.html / hub 的按钮显隐接线。全部判定来自真实 core，不复刻规则。
 */
export function pageMode(C, { now, schedule, state, familyId }) {
  const lock = C.assessmentDayLocked(now, { schedule, state });
  const sunday = C.isSundayShanghai(now);
  const weekly = C.weeklyExamAvailable(now);
  let mode = 'LEARNING_DAY';
  if (sunday && weekly) mode = 'WEEKLY_EXAM';            // 周日周测独立优先
  else if (lock.monthlyUnlocked === true) mode = 'MONTHLY_ASSESSMENT';
  else if (lock.crossMonthMakeupOpen === true) mode = 'CROSS_MONTH_MAKEUP';
  return { mode, sunday, weekly, lock, familyId: familyId || null,
    note: '月底非周日且课程未完=正常学习日；周日未完=周测；全部完成才进月测；阈值未定不影响' };
}
