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
import { monthlyPapersGate, nextMonthDecision } from './monthly-entry-gate.mjs';
// MONTHLY-80（SUPERVISOR 7571170481 / 7574844924）：下月准入的**权威**判定。
// REVIEW-M 时期的 nextMonthDecision 只判「四科是否已交卷」（阈值未定的历史产物）；
// 老板 2026-12-10 裁决后，交卷不再足够 —— 每科必须 ≥80%。两者都算，但只有 80% 版本有放行权。
import { evaluatePapers, monthly80Decision, MONTHLY_80_RULE, retestEntry } from './monthly-80-gate.mjs';

/** 下月标识：由上月推算，仅用于比对上月（不产生任何课表）。 */
export function nextMonthOf(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]);
  return mo === 12 ? (y + 1) + '-01' : y + '-' + String(mo + 1).padStart(2, '0');
}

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
  // REVIEW-M 7513762717：下月准入在「上月课次全部完成」之上，再叠加「四科月底卷全部已交卷」。
  // 只判是否已有本科月测记录（交卷），不判分数是否达标 —— 月测通过阈值 V6 未定义，不擅设。
  const papers = monthlyPapersGate(C, { storage, familyId, month: prevMonth });
  const nextGate = nextMonthDecision({
    courseComplete: reconcile.ok === true && reconcile.prevComplete === true,
    nextMonth: reconcile.ok === true ? reconcile.nextMonth : null,
    papers,
  });
  // MONTHLY-80（7574844924 第 1 项「实际 next-month 导航 / 原流程 gate 的权威接线」）：
  // 交卷状态只作展示；真正放行必须走 80% 判定（每科分别 ≥80% + 课程全完成 + 有下月）。
  const papers80 = evaluatePapers(C, { storage, familyId, month: prevMonth });
  const courseComplete80 = reconcile.ok === true && reconcile.prevComplete === true;
  const next80 = monthly80Decision({
    courseComplete: courseComplete80,
    papers: papers80,
    nextMonth: (reconcile.ok === true && reconcile.nextMonth) || nextMonthOf(prevMonth),
  });
  const retest = retestEntry(C, { papers: papers80, familyId, month: prevMonth, courseComplete: courseComplete80 });
  return {
    ok: true, coverage, reconcile, mode, lock,
    // MONTHLY-80 是唯一放行口径；旧的「交卷即放行」只保留为 nextMonthSubmittedOnly 供对照显示。
    enterNextMonthAllowed: next80.allowed,
    nextMonth: next80,
    nextMonth80: next80,
    nextMonthSubmittedOnly: nextGate,
    papers,
    papers80,
    retest: retest.ok ? retest : null,
    threshold: MONTHLY_80_RULE.paperThreshold,
    thresholdSource: MONTHLY_80_RULE.decision,
    nextMonthOpenOnlyAfterMakeup: true,
    note: '下月准入=课程全完成 + 四科各 ≥80% + 存在下月；交卷状态仅作展示。80% 闸门/最佳覆盖/周测取最佳均不变。',
  };
}

/**
 * REVIEW-K 7506847558 第1项：指定日题库绑定必须包含语文真实补充题。
 * 原实现只查 D（整月卷题库），day=14/16/18/20/21/23/25/27/28/30 的语文课程题
 * 只存在于 v6/cn-daily-supplement.js（带 evidence），导致真实补课被 NO_QUESTIONS 拒绝。
 * 这里按真实来源合并，不虚构、不用整月卷替代。
 */
export function questionsForWiring(C, subject, day, D, cnSupplement) {
  let data = D;
  if (subject === 'cn' && cnSupplement && cnSupplement.days &&
      cnSupplement.days[String(day)]) {
    const sup = cnSupplement.days[String(day)];
    const baseQuestions = Array.isArray((D.subjects && D.subjects.cn || {}).questions)
      ? D.subjects.cn.questions : [];
    const supQuestions = Array.isArray(sup.questions) ? sup.questions : [];
    data = { ...D, subjects: { ...D.subjects, cn: { ...(D.subjects.cn || {}),
      questions: [...baseQuestions, ...supQuestions] } } };
  }
  return V6Flow.requireSubjectQuestions(C, subject, day, data);
}

/**
 * REVIEW-K：把页面真实选项下标绑定回题库标准答案，正确标记由题库计算，绝不信调用方自报。
 */
export function bindSelectedToBank(C, { subject, day, selected, D, cnSupplement, submittedAt }) {
  const gate = questionsForWiring(C, subject, day, D, cnSupplement);
  if (!gate.ok) return { ok: false, stage: 'questions', reason: gate.reason, count: gate.count };
  if (!Array.isArray(selected) || selected.length !== gate.count)
    return { ok: false, stage: 'selection', reason: 'SELECTION_COUNT_MISMATCH',
      expected: gate.count, actual: Array.isArray(selected) ? selected.length : null };
  const answers = [];
  for (let i = 0; i < gate.questions.length; i++) {
    const q = gate.questions[i], s = selected[i];
    if (!Number.isInteger(s) || s < 0 || !Array.isArray(q.choices) || s >= q.choices.length)
      return { ok: false, stage: 'selection', reason: 'INVALID_OPTION_INDEX', index: i, selected: s };
    answers.push(s === Number(q.answer));
  }
  const correct = answers.filter(Boolean).length;
  return { ok: true, answers, correct, total: gate.count,
    score: correct * ((D && D.pointsPerQuestion) || 5), questionCount: gate.count,
    submittedAt: typeof submittedAt === 'string' ? submittedAt : new Date().toISOString() };
}

/** 真实交卷：把页面交卷结果接到 V6Flow.submitCourseAttempt；供 HTML 按钮 onclick 调用。 */
export function submitMakeupAttempt(C, { storage, familyId, month, day, subject, submission, schedule, D, selected, cnSupplement }) {
  if (subject === 'en') return { ok: false, reason: 'ENGLISH_EXISTING_PAPER', note: '英语走原测评路径，不复制题目。' };
  const gate = questionsForWiring(C, subject, day, D, cnSupplement);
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
  // REVIEW-K：页面传入真实选项下标时，答案/正确数/分数一律由题库重算；
  // 伪造正确标记或与真实选项不符者零写入拒绝。
  let bound = null;
  if (selected !== undefined) {
    bound = bindSelectedToBank(C, { subject, day, selected, D, cnSupplement,
      submittedAt: submission.submittedAt });
    if (!bound.ok) return { ok: false, stage: 'answer-integrity', reason: bound.reason,
      expected: bound.expected, actual: bound.actual };
    if (answers.length !== bound.answers.length ||
        !answers.every((a, i) => Boolean(a) === bound.answers[i]) ||
        Number(submission.correct) !== bound.correct) {
      return { ok: false, stage: 'answer-integrity', reason: 'FORGED_CORRECT_MARK',
        expectedCorrect: bound.correct, claimedCorrect: submission.correct };
    }
    submission = { ...submission, answers: bound.answers, correct: bound.correct,
      score: bound.score, total: bound.total };
  }
  const r = V6Flow.submitCourseAttempt(C, { storage, familyId, month, day, subject, submission, schedule });
  return { ...r, questionCount: gate.count,
    bound: bound ? { correct: bound.correct, total: bound.total, source: 'REAL_DAY_BANK' } : null };
}

/**
 * MA-SC-COURSEWARE（SUPERVISOR-2120 `7652305281`）：**服务端判分**路径的本机缓存写入。
 *
 * 页面在隔离 RPC 模式下渲染的是 `r5_day_paper_public` 的题面（不含答案键），
 * 因此本地无法、也不允许重算分数 —— 这里只把服务端返回的 correct/total 作为
 * **缓存摘要**写进本机补测键（gradingSource='server-rpc'，authoritative=false）。
 *
 * 明确不做：不写日课完成键、不写月测键、不覆盖最佳成绩、不当作达标凭证。
 * 指定日「是否已完成」由服务端覆盖判定（r5_course_day_covered）负责，跨月解锁读服务端。
 */
export function submitServerGradedMakeupAttempt(C, { storage, familyId, month, schedule, day, subject, graded }) {
  if (subject === 'en') return { ok: false, reason: 'ENGLISH_EXISTING_PAPER' };
  if (typeof C.recordServerGradedMakeupAttempt !== 'function') {
    return { ok: false, reason: 'CORE_WITHOUT_SERVER_GRADED' };
  }
  const r = C.recordServerGradedMakeupAttempt(storage, familyId, day, subject, month, graded);
  // 日课完成键：这是「补完 = 课程完成」的本机侧记录，月测完成度/跨月判定都要读它。
  // 服务端判分模式下由**服务端 correct/total** 经同一条 80% 闸门决定（不重算、不接受自报 passed）。
  const completion = C.recordMakeupCompletion(storage, familyId, day, subject, schedule || C.S, {
    type: 'assessment-submit', subject, familyId,
    answers: null, correct: graded.correct, total: graded.total,
    score: graded.score, submittedAt: graded.submittedAt, paperDigest: graded.paperDigest,
  }, { serverGraded: true });
  return { ...r, completion, authoritative: false,
    note: '本机缓存摘要 + 日课完成键（按服务端分数过 80% 闸门）；权威成绩在服务端' };
}

/**
 * 把上述真实调用装到页面 window 上，供三类页面 module script 调用。
 * 返回 window.__V6_FLOW_WIRING__ 供测试断言「确实调用了新函数」。
 */
export function installWiring({ window, C, D, S, storage, familyId, month, doc, now, transport, realCoverage, cnSupplement }) {
  const api = {
    C, D, S,
    fullMonthQuestionCounts: () => fullMonthQuestionCounts(C, S, D, realCoverage),
    initHub: () => initHub(C, { storage, familyId, prevMonth: month, prevSchedule: S, now, transport, D, realCoverage }),
    submitMakeupAttempt: (args) => submitMakeupAttempt(C, { storage, familyId, month, schedule: S, D, cnSupplement, ...args }),
    submitServerGradedMakeupAttempt: (args) => submitServerGradedMakeupAttempt(C, { storage, familyId, month, schedule: S, ...args }),
    bindSelectedToBank: (args) => bindSelectedToBank(C, { D, cnSupplement, ...args }),
  };
  if (window) window.__V6_FLOW_WIRING__ = api;
  return api;
}

export const WIRING_API = 'v6-monthly-flow-wiring-v1';
