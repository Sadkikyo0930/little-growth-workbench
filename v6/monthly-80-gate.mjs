/**
 * AGO-WB-REAL-002 / MONTHLY-80 / 2026-12-10 — V6 四科月测「每科 ≥80% 才进下月」隔离门
 * 响应 SUPERVISOR 7571170481（2026-12-10T01:00:30Z / 老板 2026-12-10 明确裁决）：
 *   语文 / 数学 / 英语 / 科学 每科月测均 ≥80% 且当月课程全部完成，才解锁下月；
 *   不以平均分或仅交卷代替；未达标科目保留跨月补测入口、允许重考；
 *   沿用「首次上传、后续仅更高分覆盖、已达标不被低分覆盖」；
 *   月份归属按原待补测月份，不误写新月；保留旧档、日常 80% 闸门、周测不可重复。
 *
 * 边界（严格不做）：
 *   - 不改 daily 80% 闸门（core.PASS_RATIO 用于逐课达标，语义不同，不合并）；
 *   - 不改周测取最佳 / 不可重复规则，不改成绩最佳覆盖；
 *   - 不复制题库、不重写流程：读取一律走真实 core 的 readMonthlyScores，
 *     写入一律走真实 core 的 mergePaperRecord（同一份合并实现，不双重实现）；
 *   - 月测阈值只此一处定义，且标注来源为老板裁决，非自行设定。
 *
 * 零 node 内置依赖，浏览器可直接 import；Node 侧注入 C/storage 跑同一份逻辑。
 */

export const MONTHLY_80_API = 'v6-monthly-80-gate-v1';

/** 唯一阈值来源：老板 2026-12-10 裁决（SUPERVISOR 7571170481）。不是实现者自定。 */
export const MONTHLY_80_RULE = Object.freeze({
  paperThreshold: 0.8,
  numerator: 4,
  denominator: 5,
  appliesTo: 'monthly-paper-next-month-unlock',
  decidedBy: 'OWNER',
  decision: 'MONTHLY-80-20261210',
  supervisorCommentId: 7571170481,
  decidedAt: '2026-12-10T01:00:30Z',
  note: '四科分别 ≥80%；不以平均分或仅交卷代替；不改日常 80% 闸门与周测取最佳。',
});

const SUBJECT_IDS_DEFAULT = ['cn', 'ma', 'en', 'sc'];
const SUBJECT_CN = { cn: '语文', ma: '数学', en: '英语', sc: '科学' };

function subjectIds(C) {
  const ids = C && Array.isArray(C.SUBJECT_IDS) ? C.SUBJECT_IDS : null;
  return ids && ids.length ? ids : SUBJECT_IDS_DEFAULT;
}

function subjectName(C, id) {
  const map = (C && C.SUBJECT_CN) || SUBJECT_CN;
  return map[id] || SUBJECT_CN[id] || id;
}

export function safeFamilyId(v) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{4,60}$/.test(v) ? v : null;
}

/** 精确百分比文本：5/6 → '83.33%'（不是 80%）。最多两位小数，去掉多余的 0。 */
export function percentText(correct, total) {
  const c = Number(correct);
  const t = Number(total);
  if (!Number.isFinite(c) || !Number.isFinite(t) || t <= 0 || c < 0) return null;
  const p = Math.round((c / t) * 10000) / 100;
  return (Number.isInteger(p) ? String(p) : p.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')) + '%';
}

/**
 * 单科成绩的达标判定。用整数比较 c*5 >= t*4 避免浮点误差
 * （0.8 在二进制里不可精确表示，15.999999 会把 80% 判成不达标）。
 */
export function paperOutcome(record, rule = MONTHLY_80_RULE) {
  if (!record || typeof record !== 'object') {
    return { hasRecord: false, correct: null, total: null, ratio: null, percent: null,
      percentText: null, passed: false, status: 'MISSING' };
  }
  const total = Number.isInteger(Number(record.total)) ? Number(record.total) : null;
  let correct = Number.isInteger(Number(record.correct)) ? Number(record.correct) : null;
  if (correct === null && total && Number.isFinite(Number(record.score))) {
    // 旧档兼容：只有 score 没有 correct 时，按 100 分制折算（core.maxScore 默认 100）。
    correct = Math.round((Number(record.score) / 100) * total);
  }
  if (!total || total <= 0 || correct === null || correct < 0 || correct > total) {
    return { hasRecord: true, correct: null, total: total || null, ratio: null, percent: null,
      percentText: null, passed: false, status: 'UNREADABLE' };
  }
  const passed = correct * rule.denominator >= total * rule.numerator;
  return {
    hasRecord: true, correct, total,
    ratio: correct / total,
    percent: Math.round((correct / total) * 10000) / 100,
    percentText: percentText(correct, total),
    passed, status: passed ? 'PASS' : 'BELOW',
  };
}

/**
 * 四科试卷评估：读取真实 core 的月测记录（唯一读取口径），逐科判定 ≥80%。
 * 缺记录 ≠ 0 分，单独列为 MISSING，避免把「没交卷」说成「考了 0 分」。
 */
export function evaluatePapers(C, { storage, familyId, month, rule = MONTHLY_80_RULE } = {}) {
  const ids = subjectIds(C);
  const fid = safeFamilyId(familyId);
  const m = month || (C && C.MONTH) || null;
  if (!fid) {
    return { ok: false, reason: 'FAMILY_ID_REQUIRED', month: m, subjects: {},
      allPassed: false, passed: [], below: [], missing: [], unreadable: [],
      threshold: rule.paperThreshold, thresholdSource: rule.decision };
  }
  const scores = C && typeof C.readMonthlyScores === 'function'
    ? C.readMonthlyScores(storage, fid, m) : null;
  if (!scores || scores.error) {
    return { ok: false, reason: (scores && scores.error) || 'READ_FAILED', month: m, subjects: {},
      allPassed: false, passed: [], below: [], missing: [], unreadable: [],
      threshold: rule.paperThreshold, thresholdSource: rule.decision };
  }
  const subjects = {};
  const passed = []; const below = []; const missing = []; const unreadable = [];
  for (const id of ids) {
    const o = paperOutcome(scores[id], rule);
    subjects[id] = { id, name: subjectName(C, id), record: scores[id] || null, ...o };
    if (o.status === 'PASS') passed.push(id);
    else if (o.status === 'BELOW') below.push(id);
    else if (o.status === 'UNREADABLE') unreadable.push(id);
    else missing.push(id);
  }
  return {
    ok: true,
    month: m,
    subjects, passed, below, missing, unreadable,
    allPassed: passed.length === ids.length,
    threshold: rule.paperThreshold,
    thresholdSource: rule.decision,
    note: '每科分别 ≥80%；缺记录单列，不折算为 0 分。',
  };
}

/**
 * 下月准入（唯一判定）：上月课次全部完成 **且** 四科月测分别 ≥80% **且** 存在下一个月份。
 * 交卷不再足够——这是 MONTHLY-80 与既有「仅交卷」口径的唯一差异点。
 */
export function monthly80Decision({ courseComplete, papers, nextMonth, rule = MONTHLY_80_RULE } = {}) {
  const courseOk = courseComplete === true;
  const papersOk = !!(papers && papers.allPassed === true);
  const hasNext = typeof nextMonth === 'string' && /^\d{4}-\d{2}$/.test(nextMonth);
  const allowed = courseOk && papersOk && hasNext;
  const below = (papers && papers.below) || [];
  const missing = (papers && papers.missing) || [];
  const unreadable = (papers && papers.unreadable) || [];
  let reason = 'ALLOWED';
  if (!courseOk) reason = 'PREV_MONTH_COURSE_REMAINING';
  else if (below.length) reason = 'MONTHLY_SUBJECT_BELOW_80';
  else if (missing.length) reason = 'MONTHLY_PAPER_MISSING';
  else if (unreadable.length) reason = 'MONTHLY_PAPER_UNREADABLE';
  else if (!hasNext) reason = 'NO_NEXT_MONTH';
  return {
    allowed, courseComplete: courseOk, papersAllPassed: papersOk,
    belowSubjects: below, missingSubjects: missing, unreadableSubjects: unreadable,
    nextMonth: hasNext ? nextMonth : null,
    threshold: rule.paperThreshold, thresholdSource: rule.decision,
    reason,
    note: '下月准入 = 课程全完成 + 四科各 ≥80% + 存在下月；仅交卷不足以放行。',
  };
}

/**
 * 成绩写入计划（沿用老板既有规则）：首次上传；后续仅更高分覆盖；已达标不被低分覆盖；
 * 同分保留首次（不重复占位）。返回动作而非直接写，便于 core/页面共用同一判定。
 */
export function planPaperWrite(priorRecords, incoming, rule = MONTHLY_80_RULE) {
  const prior = Array.isArray(priorRecords) ? priorRecords.filter(Boolean) : [];
  const next = paperOutcome(incoming, rule);
  if (!next.hasRecord || next.status === 'UNREADABLE') {
    return { action: 'reject', reason: 'INCOMING_UNREADABLE', keepsPrior: true, incoming: next };
  }
  if (!prior.length) {
    return { action: 'insert', reason: 'FIRST_UPLOAD', keepsPrior: false, incoming: next };
  }
  const best = prior.reduce((a, b) => {
    const oa = paperOutcome(a, rule); const ob = paperOutcome(b, rule);
    if (!oa.hasRecord) return b;
    if (!ob.hasRecord) return a;
    // 同分保留更早的一条，保证「首次上传」稳定。
    return (ob.correct * oa.total) > (oa.correct * ob.total) ? b : a;
  }, prior[0]);
  const b = paperOutcome(best, rule);
  if (!b.hasRecord) {
    return { action: 'insert', reason: 'PRIOR_UNREADABLE', keepsPrior: false, incoming: next, best: null };
  }
  // 整数比较：new/total_new vs best/total_best
  const cmp = next.correct * b.total - b.correct * next.total;
  if (cmp > 0) {
    return {
      action: 'replace', reason: b.passed && !next.passed ? 'HIGHER_SCORE' : 'HIGHER_SCORE',
      keepsPrior: true, incoming: next, best: b, supersedes: best,
    };
  }
  return {
    action: 'keep_higher', reason: cmp === 0 ? 'EQUAL_SCORE_KEEP_FIRST' : 'LOWER_SCORE_REJECTED',
    keepsPrior: true, incoming: next, best: b,
  };
}

/**
 * 月份归属：跨月补测必须写回「原待补测月份」，绝不因当前日期滚到新月。
 * 无有效月份时 fail-closed，不猜。
 */
export function attributeMonth({ requestedMonth, pendingMonth, allowedMonth, today } = {}) {
  const isMonth = v => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
  const nowMonth = typeof today === 'string' && /^\d{4}-\d{2}/.test(today) ? today.slice(0, 7) : null;
  if (isMonth(pendingMonth)) {
    // 有原待补测月份 → 一律用它；请求里写新月则拒绝（防误写）。
    if (isMonth(requestedMonth) && requestedMonth !== pendingMonth) {
      return { ok: false, month: pendingMonth, reason: 'MONTH_MISMATCH_WOULD_MISATTRIBUTE',
        expected: pendingMonth, requested: requestedMonth };
    }
    return { ok: true, month: pendingMonth, reason: 'KEEP_PENDING_MONTH', nowMonth };
  }
  // 无待补测月份：只允许本应用配置的月份（D.month）。其他月份既无排课也无记录 → 不放行。
  if (isMonth(allowedMonth)) {
    const req = isMonth(requestedMonth) ? requestedMonth : allowedMonth;
    if (req !== allowedMonth) {
      return { ok: false, month: allowedMonth, reason: 'MONTH_NOT_AVAILABLE',
        expected: allowedMonth, requested: req };
    }
    return { ok: true, month: allowedMonth, reason: 'CONFIGURED_MONTH', nowMonth };
  }
  if (isMonth(requestedMonth)) return { ok: true, month: requestedMonth, reason: 'REQUESTED_MONTH', nowMonth };
  return { ok: false, month: null, reason: 'MONTH_UNKNOWN' };
}

/**
 * 未达标 / 缺考的跨月补测入口。允许重考，但必须先有家庭身份、且原月份课程已完成
 * （课程没学完不给补测入口，避免用补测替代学习）。
 */
export function retestEntry(C, { papers, familyId, month, courseComplete, page = './monthly-assessment.html' } = {}) {
  const fid = safeFamilyId(familyId);
  if (!fid) return { ok: false, reason: 'FAMILY_ID_REQUIRED', entries: [] };
  if (courseComplete !== true) return { ok: false, reason: 'PREV_MONTH_COURSE_REMAINING', entries: [] };
  if (!papers || papers.ok !== true) {
    return { ok: false, reason: (papers && papers.reason) || 'PAPERS_UNKNOWN', entries: [] };
  }
  const ids = [...(papers.below || []), ...(papers.missing || []), ...(papers.unreadable || [])];
  const entries = ids.map(id => ({
    subject: id,
    name: subjectName(C, id),
    status: papers.subjects[id] ? papers.subjects[id].status : 'MISSING',
    percentText: papers.subjects[id] ? papers.subjects[id].percentText : null,
    url: page + '?subject=' + encodeURIComponent(id) + '&month=' + encodeURIComponent(month || '') + '&retest=1',
    label: (papers.subjects[id] && papers.subjects[id].status === 'BELOW' ? '重考（当前 '
      + (papers.subjects[id].percentText || '') + '）' : '补考'),
  }));
  return { ok: entries.length > 0, reason: entries.length ? 'RETEST_AVAILABLE' : 'NO_RETEST_NEEDED',
    month: month || null, entries };
}

/**
 * 直接 URL 校验：手输试卷地址也必须过同一套身份 + 月份 + 课程闸门。
 * 缺记录或身份一律拒绝（不放行、不静默跳过）。
 */
export function directUrlDecision(C, { subject, month, familyId, now, schedule, storage, preview, defaultMonth } = {}) {
  const id = String(subject || '');
  if (subjectIds(C).indexOf(id) < 0) {
    return { ok: false, reason: 'UNKNOWN_SUBJECT', blocksStart: true, subject: id || null };
  }
  if (preview === true) {
    return { ok: false, reason: 'PREVIEW_NO_SAVE', blocksStart: false, saveAllowed: false, subject: id };
  }
  const fid = safeFamilyId(familyId);
  if (!fid) return { ok: false, reason: 'FAMILY_ID_REQUIRED', blocksStart: true, subject: id };
  const pending = C && typeof C.pendingMonth === 'function'
    ? C.pendingMonth(storage, fid, { scheduleMonth: defaultMonth || (schedule && schedule.month) }) : null;
  const attr = attributeMonth({ requestedMonth: month, pendingMonth: pending,
    allowedMonth: defaultMonth || (schedule && schedule.month) });
  if (!attr.ok) {
    return { ok: false, reason: attr.reason, blocksStart: true, subject: id,
      expectedMonth: attr.expected || null, requestedMonth: month || null };
  }
  const lock = C.assessmentDayLocked(now || new Date(), { schedule, storage });
  const unlocked = lock && (lock.locked === false || lock.reason === 'UNLOCKED');
  if (!unlocked) {
    return { ok: false, reason: (lock && lock.reason) || 'NOT_UNLOCKED', blocksStart: true, subject: id,
      month: attr.month, lock };
  }
  return { ok: true, reason: 'UNLOCKED', blocksStart: false, saveAllowed: true, subject: id,
    month: attr.month, lock };
}

/** 汇总一句话（给 hub / 验收页显示，避免页面各写一套文案）。 */
export function summaryLine(C, papers, decision) {
  if (!papers || papers.ok !== true) return '四科月测状态读取失败：' + ((papers && papers.reason) || 'UNKNOWN');
  const parts = subjectIds(C).map(id => {
    const s = papers.subjects[id];
    if (!s) return subjectName(C, id) + ' 未知';
    if (s.status === 'MISSING') return subjectName(C, id) + ' 未交卷';
    return subjectName(C, id) + ' ' + s.correct + '/' + s.total + ' ' + (s.percentText || '') +
      (s.passed ? ' 达标' : ' 未达标');
  });
  const tail = decision && decision.allowed ? '→ 可进入 ' + decision.nextMonth
    : ('→ 暂不可进入下月（' + ((decision && decision.reason) || 'PENDING') + '）');
  return parts.join('；') + ' ' + tail;
}
