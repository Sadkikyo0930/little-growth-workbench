/* REWORK-04 / P0-2 — V6 monthly assessment core (isolated candidate).
 * REWORK-04 fixes (指令 7335700216):
 *  - assessmentDayLocked now consults REAL V6 completion records, not just
 *    Sunday || month-end. Only when ALL FOUR subjects are complete for the
 *    month may the assessment be unlocked; otherwise study continues.
 *  - crossMonthRemaining reads the real V6 completion store
 *    (growth-workbench-v6-adaptive-2 -> v6Course.subjects) and drives the
 *    hub/gate/make-up list from that, with English adapted to V6 record shape.
 *  - Unified four-subject completion state; English uses its existing paper.
 *  - URL passGate is NOT accepted as parent authorisation (removed from entry);
 *    threshold stays undefined / 家长配置 only, never auto-decided.
 *  - Monthly score records carry month + family scope + a cloud-sync adapter
 *    plan (additive, no production writes), never only a local-only key.
 * Does NOT change the 80% daily gate, weekly best-of rule, or score overwrite.
 */
(function (root) {
  'use strict';
  const D = root.V6_MONTHLY_DATA || {};
  const SUBJECT_IDS = ['cn', 'ma', 'en', 'sc'];
  const SUBJECT_CN = {cn: '语文', ma: '数学', en: '英语', sc: '科学'};
  const SUBJECT_SCHEDULE_KEY = {cn: 'chinese', ma: 'math', en: 'english', sc: 'science'};
  const STATE_KEY = 'growth-workbench-v6-adaptive-2';
  const SHIFT = 8 * 3600 * 1000;
  const KEY_PREFIX = 'v6-';
  const RECORD_SUFFIX = '-monthly-exam-v1';
  const FAMILY_SCOPE_PREFIX = 'v6-family-scope:';
  const capture = d => new Date(d instanceof Date ? d.getTime() : Date.now());
  function shToday(now) { return new Date(capture(now).getTime() + SHIFT).toISOString().slice(0, 10); }
  function isSundayShanghai(now) { return new Date(capture(now).getTime() + SHIFT).getUTCDay() === 0; }
  // Verbatim V6 monthlyExamDay(): tomorrow at 12:00 local crosses month.
  function monthlyExamDay(now) {
    const d = capture(now);
    const tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12);
    return tomorrow.getMonth() !== d.getMonth();
  }
  function officialAllowed(now) { return isSundayShanghai(now) && shToday(now) >= '2026-11-22'; }

  // ---- REAL V6 completion record reader ----------------------------------
  // V6 stores completions at STATE_KEY -> v6Course.subjects[day][中文科目].
  // Accept an injected state too (isolated harness / cloud row adapter),
  // otherwise read localStorage. Never mutates the source.
  function readV6State(storage) {
    try {
      const raw = (storage && storage.getItem(STATE_KEY)) || 'null';
      const state = JSON.parse(raw);
      return state && typeof state === 'object' ? state : null;
    } catch { return null; }
  }
  function normalizeCourseSubjects(state) {
    const v6Course = state && state.v6Course;
    const subs = v6Course && v6Course.subjects && typeof v6Course.subjects === 'object'
      ? v6Course.subjects : {};
    const out = {}; // { 'YYYY-MM-DD': Set(['语文',...]) }
    for (const [dayRaw, bySubject] of Object.entries(subs)) {
      if (!bySubject || typeof bySubject !== 'object') continue;
      const day = String(dayRaw);
      const set = new Set();
      for (const id of SUBJECT_IDS) {
        const cn = SUBJECT_CN[id];
        if (bySubject[cn] || bySubject[id]) set.add(cn);
      }
      if (set.size) out[day] = set;
    }
    return out;
  }
  function completionBySubject(state, schedule) {
    const subs = normalizeCourseSubjects(state);
    const days = (schedule && schedule.days) || [];
    const month = (schedule && schedule.month) || '2026-11';
    const counts = Object.fromEntries(SUBJECT_IDS.map(id => [id, 0]));
    const total = Object.fromEntries(SUBJECT_IDS.map(id => [id, 0]));
    const doneKeys = new Set();
    for (const d of days) {
      const iso = month + '-' + String(d.day).padStart(2, '0');
      const set = subs[iso] || new Set();
      for (const cn of set) {
        const id = SUBJECT_IDS.find(x => SUBJECT_CN[x] === cn);
        if (id) { counts[id]++; doneKeys.add(iso + '-' + id); }
      }
      for (const cn of (d.subjects || [])) {
        const id = SUBJECT_IDS.find(x => SUBJECT_CN[x] === cn);
        if (id) total[id]++;
      }
    }
    return {counts, total, doneKeys, byDay: subs};
  }
  function allSubjectsComplete(state, schedule) {
    const c = completionBySubject(state, schedule);
    const subjects = Object.fromEntries(SUBJECT_IDS.map(id => [id,
      {done: c.counts[id], total: c.total[id], complete: c.total[id] > 0 && c.counts[id] >= c.total[id]}]));
    const complete = SUBJECT_IDS.every(id => subjects[id].complete);
    return {complete, subjects, subjectIds: SUBJECT_IDS.slice()};
  }

  /**
   * REWORK-04: month assessment is locked unless BOTH the calendar rule holds
   * AND all four subjects' real V6 lessons are complete. Incomplete -> study
   * continues (locked), regardless of Sunday/month-end.
   * Returns an object (was boolean in REWORK-03); .locked is the boolean.
   */
  function assessmentDayLocked(now, opts = {}) {
    const calendar = officialAllowed(now) || monthlyExamDay(now);
    const schedule = opts.schedule || {month: D.month || '2026-11', days: (D.schedule && D.schedule.days) || []};
    const state = opts.state !== undefined
      ? opts.state
      : readV6State(opts.storage || (typeof localStorage !== 'undefined' ? localStorage : null));
    const completion = allSubjectsComplete(state, schedule);
    const locked = !(calendar && completion.complete);
    return {locked, calendar, completion, reason: locked
      ? (completion.complete ? 'NOT_ASSESSMENT_DAY' : 'COURSE_NOT_COMPLETE') : 'UNLOCKED'};
  }

  function scorePaper(subject, answers, paper) {
    const items = paper?.questions || [];
    const correct = (answers || []).filter(Boolean).length;
    return {month: D.month || '2026-11', subject, score: correct * (D.pointsPerQuestion || 5),
      correct, total: items.length, assessmentOnly: true,
      sections: {}, answers: (answers || []).map(Boolean)};
  }

  /**
   * REWORK-04: monthly record carries month + family scope + cloud-sync plan.
   * - passGate comes only from explicit opts.passGate (parent config), NEVER URL.
   * - family scope stored so records never mix across families.
   * - cloud adapter is a PLAN only (additive, family-scoped, no production write)
   *   applied by the isolated sync layer in a candidate branch, not here.
   */
  function monthlyRecord(subject, result, opts = {}) {
    const preview = opts.preview === true;
    const gate = opts.passGate;
    if (preview) return {saved: false, reason: 'PREVIEW_NO_SAVE'};
    const month = result.month || D.month || '2026-11';
    const familyId = opts.familyId || null;
    const key = KEY_PREFIX + subject + RECORD_SUFFIX;
    const passDefined = gate !== undefined && gate !== null && gate !== '';
    const out = {...result, month, subject, familyId,
      familyScope: familyId ? FAMILY_SCOPE_PREFIX + familyId : null,
      savedAt: new Date().toISOString(),
      passGate: passDefined ? Number(gate) : undefined,
      pass: passDefined ? result.score >= Number(gate) : undefined,
      cloudSyncPlan: {record_type: 'monthly-assessment', month, subject,
        family_id: familyId, additive: true, overwriteExisting: false,
        note: '隔离候选：仅声明追加式同步计划；不在本函数写生产云/权威 ledger'},
      note: '独立月测记录；不改写学习记录、周测成绩或游戏存档'};
    if (out.pass === undefined) out.conflict = 'PASS_GATE_UNDEFINED_IN_V6';
    if (opts.storage) {
      const prior = JSON.parse(opts.storage.getItem(key) || '[]');
      prior.push(out);
      opts.storage.setItem(key, JSON.stringify(prior));
      if (familyId) opts.storage.setItem(key + ':family', String(familyId));
    }
    return {saved: true, key, record: out, cloudSyncPlan: out.cloudSyncPlan};
  }

  function readMonthlyScores(storage, familyId) {
    const out = {};
    for (const id of SUBJECT_IDS) {
      const key = KEY_PREFIX + id + RECORD_SUFFIX;
      const rows = JSON.parse((storage && storage.getItem(key)) || '[]');
      const scoped = familyId ? rows.filter(r => !r.familyId || r.familyId === familyId) : rows;
      out[id] = scoped.length ? scoped[scoped.length - 1] : null;
    }
    return out;
  }

  /**
   * REWORK-04: cross-month make-up reads the REAL V6 completion store. The
   * remaining list is driven by actual completed keys from
   * v6Course.subjects[day][中文科目]; English uses its existing record shape.
   */
  function crossMonthRemaining(schedule, completedKeys, now, opts = {}) {
    const days = (schedule && schedule.days) || [];
    const month = (schedule && schedule.month) || '2026-11';
    const state = opts.state !== undefined
      ? opts.state
      : readV6State(opts.storage || (typeof localStorage !== 'undefined' ? localStorage : null));
    const real = state ? completionBySubject(state, schedule).doneKeys : new Set();
    const provided = new Set(completedKeys || []);
    const done = new Set([...real, ...provided]);
    const remaining = [];
    for (const d of days) {
      const iso = month + '-' + String(d.day).padStart(2, '0');
      for (const cn of (d.subjects || [])) {
        const id = SUBJECT_IDS.find(x => SUBJECT_CN[x] === cn);
        if (!id) continue;
        const key = iso + '-' + id;
        if (!done.has(key)) remaining.push({day: d.day, subject: id, subjectCn: cn,
          lesson: (d.lesson || {})[SUBJECT_SCHEDULE_KEY[id]], key});
      }
    }
    return {month, remainingCount: remaining.length, remaining,
      source: state ? 'v6-store' : 'provided-only'};
  }

  // Existing V6 weekly gate, unchanged: 4 subjects × 6 questions, >=5 each,
  // best-of attempts via Math.max; never overwritten downwards.
  function weeklyGateView(localAttempts, cloudSubjects = []) {
    const best = Object.fromEntries(SUBJECT_IDS.map(id => [id, 0]));
    for (const a of (localAttempts || [])) for (const id of SUBJECT_IDS) {
      const v = Number(a && a[id]); if (v > best[id]) best[id] = v;
    }
    for (const s of (cloudSubjects || [])) {
      const id = SUBJECT_IDS.find(x => SUBJECT_CN[x] === s.subject);
      if (id) best[id] = Math.max(best[id], Number(s.correct) || 0);
    }
    const total = SUBJECT_IDS.reduce((n, id) => n + best[id], 0);
    return {best, total, passed: SUBJECT_IDS.every(id => best[id] >= 5),
      rule: '6 questions/subject, >=5 each, 80%, best-of-retry'};
  }

  const api = {SUBJECT_IDS, SUBJECT_CN, STATE_KEY, shToday, isSundayShanghai,
    monthlyExamDay, officialAllowed, readV6State, normalizeCourseSubjects,
    completionBySubject, allSubjectsComplete, assessmentDayLocked,
    scorePaper, monthlyRecord, readMonthlyScores, crossMonthRemaining, weeklyGateView};
  root.V6MonthlyAssessment = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
