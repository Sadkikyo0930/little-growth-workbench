/* REWORK-03 / P0-2 — V6 monthly assessment core (isolated candidate).
 * Does NOT change the 80% daily gate, weekly best-of rule, or score overwrite
 * behaviour. Pass gate is configurable and undefined by default (V6 has none).
 */
(function (root) {
  'use strict';
  const D = root.V6_MONTHLY_DATA || {};
  const SUBJECT_IDS = ['cn','ma','en','sc'];
  const SHIFT = 8 * 3600 * 1000;
  const KEY_PREFIX = 'v6-';
  const RECORD_SUFFIX = '-monthly-exam-v1';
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
  function assessmentDayLocked(now) { return officialAllowed(now) || monthlyExamDay(now); }
  function scorePaper(subject, answers, paper) {
    const items = paper?.questions || [];
    const correct = (answers || []).filter(Boolean).length;
    return {month: D.month || '2026-11', subject, score: correct * (D.pointsPerQuestion || 5),
      correct, total: items.length, assessmentOnly: true,
      sections: {}, answers: (answers || []).map(Boolean)};
  }
  // Independent monthly record; never writes study/weekly keys. Pass gate is
  // supplied by parent config only; V6 defines no threshold, so default undefined.
  function monthlyRecord(subject, result, opts = {}) {
    const preview = opts.preview === true;
    const gate = opts.passGate; // undefined => not decided in V6
    if (preview) return {saved: false, reason: 'PREVIEW_NO_SAVE'};
    const key = KEY_PREFIX + subject + RECORD_SUFFIX;
    const out = {...result, subject, savedAt: new Date().toISOString(),
      passGate: gate === undefined || gate === null || gate === '' ? undefined : Number(gate),
      pass: gate === undefined || gate === null || gate === '' ? undefined : result.score >= Number(gate),
      note: '独立月测记录；不改写学习记录、周测成绩或游戏存档'};
    if (out.pass === undefined) out.conflict = 'PASS_GATE_UNDEFINED_IN_V6';
    if (opts.storage) {
      const prior = JSON.parse(opts.storage.getItem(key) || '[]');
      prior.push(out);
      opts.storage.setItem(key, JSON.stringify(prior));
    }
    return {saved: true, key, record: out};
  }
  function readMonthlyScores(storage) {
    const out = {};
    for (const id of SUBJECT_IDS) {
      const key = KEY_PREFIX + id + RECORD_SUFFIX;
      const rows = JSON.parse((storage && storage.getItem(key)) || '[]');
      out[id] = rows.length ? rows[rows.length - 1] : null;
    }
    return out;
  }
  // Cross-month make-up: remaining November lessons of the previous month.
  function crossMonthRemaining(schedule, completedKeys, now) {
    const days = (schedule && schedule.days) || [];
    const month = (schedule && schedule.month) || '2026-11';
    const remaining = [];
    const done = new Set(completedKeys || []);
    for (const d of days) {
      for (const [subjectEn, lessonNo] of Object.entries(d.lesson || {})) {
        const key = month + '-' + String(d.day).padStart(2, '0') + '-' + subjectEn;
        if (!done.has(key)) remaining.push({day: d.day, subject: subjectEn, lesson: lessonNo, key});
      }
    }
    return {month, remainingCount: remaining.length, remaining};
  }
  // Existing V6 weekly gate, unchanged: 4 subjects × 6 questions, >=5 each,
  // best-of attempts via Math.max; never overwritten downwards.
  function weeklyGateView(localAttempts, cloudSubjects = []) {
    const best = Object.fromEntries(SUBJECT_IDS.map(id => [id, 0]));
    for (const a of (localAttempts || [])) for (const id of SUBJECT_IDS) {
      const v = Number(a && a[id]); if (v > best[id]) best[id] = v;
    }
    for (const s of (cloudSubjects || [])) {
      const id = SUBJECT_IDS.find(x => ({cn:'语文',ma:'数学',en:'英语',sc:'科学'})[x] === s.subject);
      if (id) best[id] = Math.max(best[id], Number(s.correct) || 0);
    }
    const total = SUBJECT_IDS.reduce((n, id) => n + best[id], 0);
    return {best, total, passed: SUBJECT_IDS.every(id => best[id] >= 5), rule: '6 questions/subject, >=5 each, 80%, best-of-retry'};
  }
  const api = {SUBJECT_IDS, shToday, isSundayShanghai, monthlyExamDay, officialAllowed,
    assessmentDayLocked, scorePaper, monthlyRecord, readMonthlyScores, crossMonthRemaining, weeklyGateView};
  root.V6MonthlyAssessment = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
