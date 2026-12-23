/* V6 周测正式卷统一规则（2026-12-16，SUPERVISOR-WEEKLY-PARENT-REVIEW 7758291176）。
 * 所有上传 / 闸门 / 奖励入口（weekly-exam.js、family-auto-sync.js、family-sync.html）
 * 必须共用本文件校验：正式考试日（周日且不早于 2026-11-22）、卷周（与服务端
 * r5_weekly_paper_for_exam 同规则）、可信已发布题库（与生产 r5_weekly_answer_key_all()
 * 的键集合逐字一致）。
 * 卷周规则：
 *   exam 2026-11-22 -> paper 2026-11-15
 *   exam 2026-11-29 -> paper 2026-11-22
 *   exam 2026-12-06 -> paper 2026-11-29
 *   其余            -> examDate - 7 天
 * 注意：PUBLISHED_WEEKLY_PAPERS 是 fail-closed 开关；服务端增卷 SQL 未应用前不得提前加入，
 * 否则新卷会被误判为已发布并被服务端以 UNKNOWN_PAPER 拒绝。
 */
(function (root) {
  'use strict';
  var FIRST_SUNDAY = '2026-11-15';
  var SECOND_SUNDAY = '2026-11-22';
  var THIRD_SUNDAY = '2026-11-29';
  var DEC13_PAPER = '2026-12-13';
  var DEC20_PAPER = '2026-12-20';
  var OFFICIAL_FIRST_DATE = '2026-11-22';
  var OFFICIAL_SECOND_DATE = '2026-11-29';
  var OFFICIAL_THIRD_DATE = '2026-12-06';
  var PUBLISHED_WEEKLY_PAPERS = [FIRST_SUNDAY, SECOND_SUNDAY, THIRD_SUNDAY, DEC13_PAPER, DEC20_PAPER];
  var OFFICIAL_ROUND_ANCHOR = OFFICIAL_FIRST_DATE;

  /* 2026-12-16 指令 7760575183：统一用 UTC getter 输出日期，
     避免与 Date.parse('...T12:00:00Z') 的上海/UTC 运算混用后在非 UTC+8 时区偏移一天。 */
  function dayString(d) {
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
  }

  function paperWeekForExam(examDate) {
    if (examDate === OFFICIAL_FIRST_DATE) return FIRST_SUNDAY;
    if (examDate === OFFICIAL_SECOND_DATE) return SECOND_SUNDAY;
    if (examDate === OFFICIAL_THIRD_DATE) return THIRD_SUNDAY;
    var t = Date.parse(String(examDate) + 'T12:00:00Z');
    return Number.isFinite(t) ? dayString(new Date(t - 7 * 86400000)) : String(examDate);
  }

  function isSundayDate(date) {
    var s = String(date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var t = Date.parse(s + 'T12:00:00Z');
    if (!Number.isFinite(t)) return false;
    var d = new Date(t);
    if (d.toISOString().slice(0, 10) !== s) return false;
    return d.getUTCDay() === 0;
  }

  function roundNoForExam(examDate) {
    var a = Date.parse(OFFICIAL_ROUND_ANCHOR + 'T12:00:00Z');
    var t = Date.parse(String(examDate) + 'T12:00:00Z');
    if (!Number.isFinite(a) || !Number.isFinite(t) || t < a) return null;
    return Math.round((t - a) / 604800000) + 1;
  }

  function weeklyPaperPublished(paperWeek) {
    return PUBLISHED_WEEKLY_PAPERS.indexOf(paperWeek) >= 0;
  }

  function bankOfPaper(paperWeek) {
    if (paperWeek === FIRST_SUNDAY) return 'base';
    if (paperWeek === SECOND_SUNDAY) return 'week2';
    if (paperWeek === THIRD_SUNDAY) return 'week3';
    if (paperWeek === DEC13_PAPER) return 'week4';
    if (paperWeek === DEC20_PAPER) return 'week5';
    return 'none';
  }

  /* 统一身份校验：正式考试日 + 卷周映射一致 + 可信已发布题库（bank 不得为 none）。 */
  function officialExamOk(examDate, paperWeek) {
    var d = String(examDate || '');
    if (!isSundayDate(d) || d < OFFICIAL_FIRST_DATE) return false;
    var pw = paperWeek === undefined ? paperWeekForExam(d) : String(paperWeek || '');
    if (pw !== paperWeekForExam(d)) return false;
    return weeklyPaperPublished(pw) && bankOfPaper(pw) !== 'none';
  }

  /* 2026-12-16 指令 7761876330：卷题身份校验。
     build() 按 [cn,ma,en,sc] 逐轮生成 24 题：
       · week4 / week2 / week3：每科 6 题、idx 0..5，顺序与 build 完全一致；
       · base（首卷）：历史按周种子取 idx，保留旧合法卷兼容——仍要求逐轮顺序、
         每科 6 个互不重复的 idx、无 bank 标记；
     空题、错题库、越界、重复题、未发布卷一律拒绝；规则缺失时由调用方 fail-closed。 */
  var PAPER_SUBJECT_ORDER = ['cn', 'ma', 'en', 'sc'];
  function paperIdentityOk(questions, paperWeek) {
    var bank = bankOfPaper(paperWeek);
    if (bank === 'none') return false;
    if (!Array.isArray(questions) || questions.length !== 24) return false;
    var seen = {};
    for (var i = 0; i < 24; i++) {
      var q = questions[i];
      if (!q || typeof q !== 'object') return false;
      var id = PAPER_SUBJECT_ORDER[i % 4];
      if (q.id !== id) return false;
      var idx = q.idx;
      if (typeof idx !== 'number' || !isFinite(idx) || Math.floor(idx) !== idx || idx < 0) return false;
      var qb = String(q.bank || '');
      if (bank === 'base') {
        if (qb !== '') return false;
        if (idx > 99) return false;
      } else {
        if (qb !== bank) return false;
        if (idx !== Math.floor(i / 4)) return false;
      }
      var key = id + ':' + idx;
      if (seen[key]) return false;
      seen[key] = 1;
    }
    return true;
  }

  /* 已完成 24 题：0..23 每格都有作答，且答案科目与该位置题目一致。 */
  function answersCompleteOk(answers, questions) {
    if (!answers || typeof answers !== 'object') return false;
    if (!Array.isArray(questions) || questions.length !== 24) return false;
    for (var i = 0; i < 24; i++) {
      var a = answers[i];
      if (!a || typeof a !== 'object') return false;
      if (a.subject !== questions[i].id) return false;
    }
    return true;
  }

  /* 上传 / 同步 / 最佳成绩统一校验：已交卷时间 + 正式考试身份 + 卷题身份 + 已完成 24 题。 */
  function weeklyExamValid(exam) {
    if (!exam || typeof exam !== 'object') return false;
    var finished = Date.parse(exam.finishedAt);
    if (!exam.finishedAt || !Number.isFinite(finished)) return false;
    if (!officialExamOk(exam.examDate, exam.week)) return false;
    if (!paperIdentityOk(exam.questions, exam.week)) return false;
    if (!answersCompleteOk(exam.answers, exam.questions)) return false;
    return true;
  }

  var api = {
    FIRST_SUNDAY: FIRST_SUNDAY,
    SECOND_SUNDAY: SECOND_SUNDAY,
    THIRD_SUNDAY: THIRD_SUNDAY,
    DEC13_PAPER: DEC13_PAPER,
    DEC20_PAPER: DEC20_PAPER,
    OFFICIAL_FIRST_DATE: OFFICIAL_FIRST_DATE,
    OFFICIAL_SECOND_DATE: OFFICIAL_SECOND_DATE,
    OFFICIAL_THIRD_DATE: OFFICIAL_THIRD_DATE,
    OFFICIAL_ROUND_ANCHOR: OFFICIAL_ROUND_ANCHOR,
    PUBLISHED_WEEKLY_PAPERS: PUBLISHED_WEEKLY_PAPERS.slice(),
    paperWeekForExam: paperWeekForExam,
    isSundayDate: isSundayDate,
    roundNoForExam: roundNoForExam,
    weeklyPaperPublished: weeklyPaperPublished,
    bankOfPaper: bankOfPaper,
    officialExamOk: officialExamOk,
    paperIdentityOk: paperIdentityOk,
    answersCompleteOk: answersCompleteOk,
    weeklyExamValid: weeklyExamValid
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.V6WeeklyPaperRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
