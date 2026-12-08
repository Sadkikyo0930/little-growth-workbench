/**
 * AGO-WB-REAL-002 / REVIEW-H / P0-2 — V6 月测「实际接线」浏览器模块（候选，未合并 main）
 *
 * 响应 SUPERVISOR REVIEW-H 7480391627：
 *   cb15a486 的三个 HTML 仅在原 IIFE 之后 import 并挂 window.V6MonthlyFlow，
 *   没有任何实际调用新函数。本模块把真实「交卷 / hub 初始化 / 跨月回写」接到页面：
 *     - 等待恢复后再判锁：先 reconcileCrossMonth（真实 push/restore），再 pageMode/assessmentDayLocked；
 *     - 真实交卷：把页面交卷按钮接线到 V6Flow.submitCourseAttempt（80% 闸门/最佳覆盖不变）；
 *     - 英语跳转、科学指定日非空、全月逐日题量、补测完成后才开放下月，全部实际调用并落 DOM。
 *
 * 零 node 内置依赖，浏览器可直接 import；Node 侧用注入的 C/D/S/storage/doc 跑同一份逻辑。
 * 不变量：80% 日闸门、成绩取最佳覆盖、月测阈值未定（不擅定），全部沿用真实 core。
 */
import * as V6Flow from './monthly-flow-browser.mjs';

/**
 * 全月逐日题量：以真实逐日覆盖清单 V6_REAL_COVERAGE（由真实课程题库程序化生成）为准，
 * 逐日核对排课里每个 cn/ma/sc 课次都有 COVERED/FILLED 的真实题，en 走原测评路径不复制题目。
 * 不用整月卷（D.subjects[].questions 仅 20 题）误当逐日题库。
 */
export function fullMonthQuestionCounts(C, S, D, coverage) {
  const covRows = coverage && Array.isArray(coverage.coverage) ? coverage.coverage : [];
  const byKey = new Map(covRows.map(r => [r.day + ':' + r.subject, r]));
  const rows = [];
  for (const d of (S.days || [])) {
    const day = Number(d.day);
    for (const cn of (d.subjects || [])) {
      const id = C.SUBJECT_IDS.find(x => C.SUBJECT_CN[x] === cn);
      if (!id) continue;
      if (id === 'en') { rows.push({ day, subject: id, route: 'EXISTING_PAPER', ok: true }); continue; }
      const c = byKey.get(day + ':' + id);
      const ok = !!c && (c.status === 'COVERED' || c.status === 'FILLED') && c.count > 0;
      rows.push({ day, subject: id, ok, count: c ? c.count : 0, status: c ? c.status : 'GAP',
        source: c ? c.source : null, reason: ok ? null : 'NO_COURSE_QUESTIONS' });
    }
  }
  const missing = rows.filter(x => x.subject !== 'en' && !x.ok);
  return { rows, total: rows.length, missing, allCovered: missing.length === 0 && (!coverage || (coverage.remainingGaps || []).length === 0) };
}

/** hub 初始化：真实跨月回写（先 push 再 restore），恢复完成后再判锁/定模式。 */
export async function initHub(C, { storage, familyId, prevMonth, prevSchedule, now, transport, D, realCoverage }) {
  if (!familyId) return { ok: false, reason: 'NO_FAMILY', note: '未识别家庭身份，拒绝读取/保存。' };
  const coverage = fullMonthQuestionCounts(C, prevSchedule, D, realCoverage);
  // 先真实跨月回写；transport 不可用则 fail-closed，只按本机状态判锁，不写生产。
  const reconcile = await V6Flow.reconcileCrossMonth(C, { storage, familyId, prevMonth, prevSchedule, now, transport });
  const state = C.readV6State(storage);
  const mode = V6Flow.pageMode(C, { now, schedule: prevSchedule, state, familyId });
  const lock = C.assessmentDayLocked(now, { schedule: prevSchedule, state, storage });
  return {
    ok: true, coverage, reconcile, mode, lock,
    // 补测完成后才开放下月：以真实 reconcile 的 enterNextMonthAllowed 为唯一来源。
    enterNextMonthAllowed: reconcile.ok ? reconcile.enterNextMonthAllowed === true : false,
    nextMonthOpenOnlyAfterMakeup: true,
    note: '等待跨月恢复完成后再判锁；80% 闸门/最佳覆盖/阈值未定均不变。',
  };
}

/** 真实交卷：把页面交卷结果接到 V6Flow.submitCourseAttempt；供 HTML 按钮 onclick 调用。 */
export function submitMakeupAttempt(C, { storage, familyId, month, day, subject, submission, schedule, D }) {
  if (subject === 'en') return { ok: false, reason: 'ENGLISH_EXISTING_PAPER', note: '英语走原测评路径，不复制题目。' };
  const gate = V6Flow.requireSubjectQuestions(C, subject, day, D);
  if (!gate.ok) return { ok: false, stage: 'questions', reason: gate.reason, count: gate.count };
  // REVIEW-J-ADDENDUM 7504488197：严格校验真实题数/答案与计分来源。
  // 原缺陷：core 只校验 answers.length===submission.total（调用方自报，二者可同时伪造为 6），
  // 而指定日真实题数只有 2 → 6 答案/2 题仍按 5/6=83% 达标，属伪造分数。
  // 本闸要求 answers 与 total 都严格等于真实题库题数 gate.count，否则拒绝、零写入。
  const answers = submission && submission.answers;
  const total = submission && Number(submission.total);
  if (!Array.isArray(answers) || answers.length !== gate.count || total !== gate.count) {
    return { ok: false, stage: 'answer-integrity', reason: 'ANSWER_COUNT_MISMATCH',
      expected: gate.count, answers: Array.isArray(answers) ? answers.length : null, total };
  }
  const r = V6Flow.submitCourseAttempt(C, { storage, familyId, month, day, subject, submission, schedule });
  return { ...r, questionCount: gate.count };
}

/**
 * 把上述真实调用装到页面 window 上，供三类页面 module script 调用。
 * 返回 window.__V6_FLOW_WIRING__ 供测试断言「确实调用了新函数」。
 */
export function installWiring({ window, C, D, S, storage, familyId, month, doc, now, transport, realCoverage }) {
  const api = {
    C, D, S,
    fullMonthQuestionCounts: () => fullMonthQuestionCounts(C, S, D, realCoverage),
    initHub: () => initHub(C, { storage, familyId, prevMonth: month, prevSchedule: S, now, transport, D, realCoverage }),
    submitMakeupAttempt: (args) => submitMakeupAttempt(C, { storage, familyId, month, schedule: S, D, ...args }),
  };
  if (window) window.__V6_FLOW_WIRING__ = api;
  return api;
}

export const WIRING_API = 'v6-monthly-flow-wiring-v1';
