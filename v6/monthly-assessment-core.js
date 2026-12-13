/* REWORK-05 / P0-2 — V6 monthly assessment core (isolated candidate, 指令 7338156791).
 * Real排课逐课 + 达标记录; 周日周测独立保留; 跨月补完立即开放原月份月测;
 * 家庭+月份双重隔离(缺身份拒绝读写); 英语统一适配; 隔离云同步为模拟实际传输;
 * 阈值仍 undefined (V6 规范未定义), UI 设置入口移除。80%/取最佳/覆盖规则未改。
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
  const PASS_RATIO = 0.8; // V6 既有 80% 达标线；不新增 90 分，不改成绩覆盖。
  /** 排课月份：数字日键 `subjects[1..30]` 的唯一归属月份（见 dayKeyFor 注释）。 */
  const COURSE_MONTH = D.month || '2026-11';
  const capture = d => new Date(d instanceof Date ? d.getTime() : Date.now());
  function shToday(now) { return new Date(capture(now).getTime() + SHIFT).toISOString().slice(0, 10); }
  function isSundayShanghai(now) { return new Date(capture(now).getTime() + SHIFT).getUTCDay() === 0; }
  function monthlyExamDay(now) {
    const d = capture(now);
    const tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12);
    return tomorrow.getMonth() !== d.getMonth();
  }
  // V6 weekly-exam.js: 正式周测自 2026-11-22 起，每周日开放；与课程完成度无关。
  function weeklyExamAvailable(now) { return isSundayShanghai(now) && shToday(now) >= '2026-11-22'; }
  function officialAllowed(now) { return weeklyExamAvailable(now); }

  function readV6State(storage) {
    try {
      const raw = (storage && storage.getItem(STATE_KEY)) || 'null';
      const state = JSON.parse(raw);
      return state && typeof state === 'object' ? state : null;
    } catch { return null; }
  }

  /**
   * 逐课达标：只认排课内 day/subject 的真实完成记录，且必须是可解析的完成时间
   * 或显式 passed/score 达标对象；任意 truthy 字符串/布尔与非排课科目一律不计。
   */
  function lessonPassed(record) {
    if (record === true || record === 1 || record === 'true' || record === 'yes') return false;
    if (typeof record === 'string') {
      const t = Date.parse(record);
      return Number.isFinite(t) && /^\d{4}-\d{2}-\d{2}T/.test(record);
    }
    if (record && typeof record === 'object') {
      if (record.passed === true) return true;
      if (Number.isFinite(Number(record.score)) && Number(record.total) > 0 &&
          Number(record.score) / Number(record.total) >= PASS_RATIO) return true;
      if (typeof record.completedAt === 'string' && Number.isFinite(Date.parse(record.completedAt))) return true;
    }
    return false;
  }
  /**
   * PLAN-A-20261211：真实日课键有两种历史形状——
   *   index.html `v6MarkSubject(d,name)` 与 family-auto-sync/family-progress-merge 用**数字日键** `subjects[24]`；
   *   本 core 早期补课回写用**ISO 日键** `subjects['2026-11-24']`。
   * 只认 ISO 会让真实每日进度在「四科是否全完成」判定里恒为 0（月测永远锁死），
   * 只认数字又读不到旧补课记录。这里统一按排课月份归一为 ISO 键（只读归一，不改存档形状）。
   * month 缺省时数字键原样保留（无法推算月份，不臆造）。
   */
  function dayKeyToIso(dayRaw, month) {
    const s = String(dayRaw);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    // 跨月补课键：`2026-12:5`（月份作用域 + 日号），与 1..30 数字键互不覆盖。
    if (/^\d{4}-\d{2}:\d{1,2}$/.test(s)) {
      const p = s.split(':');
      return p[0] + '-' + p[1].padStart(2, '0');
    }
    if (/^\d{1,2}$/.test(s) && /^\d{4}-\d{2}$/.test(String(month || ''))) {
      return month + '-' + s.padStart(2, '0');
    }
    return s;
  }
  /**
   * 数字日键 `subjects[5]` 只表示**排课月份**（D.month，当前 2026-11）的第 5 天；
   * 其它月份的补课必须写月份作用域键 `subjects['2026-12:5']`，
   * 否则 12 月第 5 天会覆盖 / 误判成 11 月第 5 天（SUPERVISOR 7610862634 第 4 项）。
   */
  function dayKeyFor(month, day) {
    const d = Number(day);
    if (!Number.isInteger(d)) return String(day);
    if (!/^\d{4}-\d{2}$/.test(String(month || ''))) return String(d);
    return month === COURSE_MONTH ? String(d) : month + ':' + d;
  }
  function normalizeCourseSubjects(state, month) {
    const v6Course = state && state.v6Course;
    const subs = v6Course && v6Course.subjects && typeof v6Course.subjects === 'object'
      ? v6Course.subjects : {};
    const out = {};
    for (const [dayRaw, bySubject] of Object.entries(subs)) {
      if (!bySubject || typeof bySubject !== 'object') continue;
      // 数字键永远归属排课月份；ISO 键与 `YYYY-MM:DD` 键自带月份。
      const day = dayKeyToIso(dayRaw, COURSE_MONTH); const set = new Set();
      for (const id of SUBJECT_IDS) {
        const cn = SUBJECT_CN[id];
        if (lessonPassed(bySubject[cn]) || lessonPassed(bySubject[id])) set.add(cn);
      }
      // 同一天可能同时存在数字键与 ISO 键（历史迁移期）：合并而不是互相覆盖。
      if (set.size) out[day] = new Set([...(out[day] || []), ...set]);
    }
    return out;
  }
  function completionBySubject(state, schedule) {
    const month = (schedule && schedule.month) || '2026-11';
    const subs = normalizeCourseSubjects(state, month);
    const days = (schedule && schedule.days) || [];
    const counts = Object.fromEntries(SUBJECT_IDS.map(id => [id, 0]));
    const total = Object.fromEntries(SUBJECT_IDS.map(id => [id, 0]));
    const doneKeys = new Set();
    for (const d of days) {
      const iso = month + '-' + String(d.day).padStart(2, '0');
      const scheduledNames = new Set(d.subjects || []);
      const set = subs[iso] || new Set();
      for (const cn of set) {
        // 非排课科目不计。
        if (!scheduledNames.has(cn)) continue;
        const id = SUBJECT_IDS.find(x => SUBJECT_CN[x] === cn);
        if (id) { counts[id]++; doneKeys.add(iso + '-' + id); }
      }
      for (const cn of scheduledNames) {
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
    return {complete: SUBJECT_IDS.every(id => subjects[id].complete), subjects, subjectIds: SUBJECT_IDS.slice()};
  }

  /**
   * REWORK-05: 周日周测独立保留，不因月课程未完成取消；月测在真实达标后开放，
   * 且跨月补完立即开放原月份月测（不再要求必须周日/月末当天）。
   */
  function assessmentDayLocked(now, opts = {}) {
    const weekly = weeklyExamAvailable(now);
    const calendar = weekly || monthlyExamDay(now);
    const schedule = opts.schedule || {month: D.month || '2026-11', days: (D.schedule && D.schedule.days) || []};
    const state = opts.state !== undefined ? opts.state
      : readV6State(opts.storage || (typeof localStorage !== 'undefined' ? localStorage : null));
    const completion = allSubjectsComplete(state, schedule);
    const month = (schedule && schedule.month) || D.month || '2026-11';
    const nowMonth = shToday(now).slice(0, 7);
    // 跨月补完：当前月份晚于原月份且四科达标 -> 立即开放原月份月测。
    const crossMonthMakeupComplete = nowMonth > month && completion.complete;
    const monthlyUnlocked = completion.complete && (calendar || crossMonthMakeupComplete);
    return {locked: !monthlyUnlocked, calendar, weeklyAvailable: weekly, completion, month,
      crossMonthMakeupComplete, reason: monthlyUnlocked ? 'UNLOCKED'
        : (completion.complete ? 'NOT_ASSESSMENT_DAY' : 'COURSE_NOT_COMPLETE')};
  }

  function scorePaper(subject, answers, paper) {
    const items = paper?.questions || [];
    const correct = (answers || []).filter(Boolean).length;
    return {month: D.month || '2026-11', subject, score: correct * (D.pointsPerQuestion || 5),
      correct, total: items.length, assessmentOnly: true,
      sections: {}, answers: (answers || []).map(Boolean)};
  }

  function familyIdOf(opts) {
    const fid = opts.familyId;
    return typeof fid === 'string' && /^[A-Za-z0-9_-]{4,60}$/.test(fid) ? fid : null;
  }

  /* MONTHLY-80（老板 2026-12-10 裁决 / SUPERVISOR 7571170481）：
   * 成绩写入沿用「首次上传、后续仅更高分覆盖、已达标不被低分覆盖」。
   * 唯一实现放在 core，页面与 monthly-80-gate.mjs 共用，不双重实现。
   * 整数比较 c*5 >= t*4，避免 0.8 浮点误差把 80% 判成未达标。 */
  const PAPER_80 = {numerator: 4, denominator: 5};
  function paperScore(rec) {
    if (!rec || typeof rec !== 'object') return null;
    const total = Number(rec.total);
    let correct = Number(rec.correct);
    if (!Number.isFinite(correct) && Number.isFinite(Number(rec.score)) && total > 0) {
      correct = Math.round((Number(rec.score) / 100) * total); // 旧档只有 score 时按百分制折算
    }
    if (!Number.isInteger(total) || total <= 0) return null;
    if (!Number.isInteger(correct) || correct < 0 || correct > total) return null;
    return {correct, total, passed: correct * PAPER_80.denominator >= total * PAPER_80.numerator};
  }
  function mergePaperRecord(prior, incoming) {
    const list = Array.isArray(prior) ? prior.filter(Boolean) : [];
    const next = paperScore(incoming);
    if (!next) return {action: 'reject', reason: 'INCOMING_UNREADABLE'};
    if (!list.length) return {action: 'insert', reason: 'FIRST_UPLOAD'};
    let best = null;
    for (const r of list) {
      const s = paperScore(r);
      if (!s) continue;
      if (!best || s.correct * best.total > best.correct * s.total) best = s;
    }
    if (!best) return {action: 'insert', reason: 'PRIOR_UNREADABLE'};
    const cmp = next.correct * best.total - best.correct * next.total;
    if (cmp > 0) return {action: 'replace', reason: 'HIGHER_SCORE', best};
    return {action: 'keep_higher', reason: cmp === 0 ? 'EQUAL_SCORE_KEEP_FIRST' : 'LOWER_SCORE_REJECTED', best};
  }

  /** 原待补测月份：已出现记录且未四科全 ≥80% 的最早月份；无记录回落排课月份。 */
  function pendingMonth(storage, familyId, opts = {}) {
    const fid = familyIdOf({familyId});
    if (!fid) return null;
    const scheduleMonth = opts.scheduleMonth || (opts.schedule && opts.schedule.month) || D.month || '2026-11';
    const months = new Set([scheduleMonth]);
    try {
      if (storage && typeof storage.length === 'number' && typeof storage.key === 'function') {
        for (let i = 0; i < storage.length; i += 1) {
          const k = storage.key(i) || '';
          const m = /^v6-(cn|ma|en|sc)-monthly-exam-v1:(\d{4}-\d{2}):/.exec(k);
          if (m && k.endsWith(':' + fid)) months.add(m[2]);
        }
      } else if (storage && typeof storage.key === 'function') {
        // 测试用 Map 存储无 length：按已知科目键探测当年月份（1..12）。
        for (const id of SUBJECT_IDS) {
          for (let mm = 1; mm <= 12; mm += 1) {
            const mo = scheduleMonth.slice(0, 4) + '-' + String(mm).padStart(2, '0');
            if (storage.getItem(KEY_PREFIX + id + RECORD_SUFFIX + ':' + mo + ':' + fid)) months.add(mo);
          }
        }
      }
    } catch { /* 只读探测失败按排课月份处理 */ }
    const sorted = [...months].sort();
    for (const mo of sorted) {
      const s = readMonthlyScores(storage, fid, mo);
      if (s && s.error) return mo;
      const allPassed = SUBJECT_IDS.every(id => {
        const p = paperScore(s && s[id]);
        return p && p.passed;
      });
      if (!allPassed) return mo;
    }
    return null;
  }

  /** 月测按真实家庭 + 月份隔离；缺身份拒绝保存/读取；不混入无 family 记录。 */
  function monthlyRecord(subject, result, opts = {}) {
    if (opts.preview === true) return {saved: false, reason: 'PREVIEW_NO_SAVE'};
    const fid = familyIdOf(opts);
    if (!fid) return {saved: false, reason: 'FAMILY_ID_REQUIRED'};
    const month = result.month || D.month || '2026-11';
    // 阈值只接受显式家长配置；无配置保持 undefined（V6 未定义阈值）。UI 设置入口已移除。
    // REWORK-06: 页面提交的是 passGate；兼容旧名 parentConfiguredPassGate。
    // 两者都来自调用方显式配置，阈值未定则保持 undefined，不自定 90 分。
    const gate = opts.passGate !== undefined ? opts.passGate : opts.parentConfiguredPassGate;
    const key = KEY_PREFIX + subject + RECORD_SUFFIX + ':' + month + ':' + fid;
    const passDefined = gate !== undefined && gate !== null && gate !== '';
    const out = {...result, month, subject, familyId: fid,
      familyScope: FAMILY_SCOPE_PREFIX + fid,
      savedAt: new Date().toISOString(),
      passGate: passDefined ? Number(gate) : undefined,
      pass: passDefined ? result.score >= Number(gate) : undefined,
      note: '独立月测记录；不改写学习记录、周测成绩或游戏存档'};
    if (out.pass === undefined) out.conflict = 'PASS_GATE_UNDEFINED_IN_V6';
    let plan = {action: 'insert', reason: 'NO_STORAGE'};
    if (opts.storage) {
      const prior = JSON.parse(opts.storage.getItem(key) || '[]');
      plan = mergePaperRecord(prior, out);
      if (plan.action === 'insert' || plan.action === 'replace') {
        prior.push(out);
        opts.storage.setItem(key, JSON.stringify(prior));
      } else if (plan.action === 'keep_higher') {
        // 保留既有更高（或首次同分）成绩：不写低分，也不改写已有记录。
        out.superseded = plan.reason;
        out.keptPrior = true;
      }
      opts.storage.setItem(key + ':family', fid);
      opts.storage.setItem(key + ':month', month);
    }
    return {saved: plan.action === 'insert' || plan.action === 'replace',
      keptHigher: plan.action === 'keep_higher', reason: plan.reason, key, record: out, plan};
  }

  function readMonthlyScores(storage, familyId, month) {
    const fid = familyIdOf({familyId});
    if (!fid) return {error: 'FAMILY_ID_REQUIRED'};
    const m = month || D.month || '2026-11';
    const out = {};
    for (const id of SUBJECT_IDS) {
      const key = KEY_PREFIX + id + RECORD_SUFFIX + ':' + m + ':' + fid;
      const rows = JSON.parse((storage && storage.getItem(key)) || '[]');
      const scoped = rows.filter(r => r && r.familyId === fid && r.month === m);
      out[id] = scoped.length ? scoped[scoped.length - 1] : null;
    }
    return out;
  }

  function crossMonthRemaining(schedule, completedKeys, now, opts = {}) {
    const days = (schedule && schedule.days) || [];
    const month = (schedule && schedule.month) || '2026-11';
    const state = opts.state !== undefined ? opts.state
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
          lesson: (d.lesson || {})[SUBJECT_SCHEDULE_KEY[id]], key,
          // REWORK-07: 入口指向真实可运行的补课测评页；点击进入不写任何完成记录，
          // 只有该页真实作答并提交达 80% 才回写。原 '#day-XX' 锚点在隔离候选目录并不存在。
          makeupUrl: './makeup-assessment.html?day=' + d.day + '&subject=' + id});
      }
    }
    return {month, remainingCount: remaining.length, remaining,
      source: state ? 'v6-store' : 'provided-only'};
  }

  /** 隔离云同步模拟：真实传输载荷（非仅声明 plan），按家庭+月份隔离，换设备恢复。 */
  function createCloudSim() {
    const store = new Map();
    return {
      push(records, familyId, month) {
        const fid = familyIdOf({familyId});
        if (!fid) return {ok: false, reason: 'FAMILY_ID_REQUIRED'};
        const key = fid + '|' + (month || D.month || '2026-11');
        const prior = store.get(key) || [];
        for (const r of (records || [])) {
          if (!r || r.familyId !== fid || r.month !== (month || D.month || '2026-11')) continue;
          if (!prior.some(x => x.subject === r.subject && x.month === r.month && x.familyId === r.familyId &&
              x.savedAt === r.savedAt)) prior.push(JSON.parse(JSON.stringify(r)));
        }
        store.set(key, prior);
        return {ok: true, transmitted: prior.length, key};
      },
      pull(familyId, month) {
        const fid = familyIdOf({familyId});
        if (!fid) return {ok: false, reason: 'FAMILY_ID_REQUIRED'};
        const key = fid + '|' + (month || D.month || '2026-11');
        return {ok: true, records: (store.get(key) || []).map(x => JSON.parse(JSON.stringify(x)))};
      },
      /**
       * RESUME-09-A: 换设备恢复按记录 kind 分流到正确 key。
       * R8 基线缺陷：所有记录都写进月测 key（-monthly-exam-v1），
       * 导致 makeup-attempt 记录换设备后 readMakeupAttempts 读不到（串到月测）。
       */
      restoreToStorage(storage, familyId, month) {
        const pulled = this.pull(familyId, month);
        if (!pulled.ok) return pulled;
        let restored = 0;
        for (const r of pulled.records) {
          const key = recordStorageKey(r);
          const rows = JSON.parse(storage.getItem(key) || '[]');
          const sig = r.attemptId || r.savedAt;
          if (!rows.some(x => (x.attemptId || x.savedAt) === sig)) {
            rows.push(r); storage.setItem(key, JSON.stringify(rows)); restored++;
          }
        }
        return {ok: true, restored, familyId, month};
      },
    };
  }

  /**
   * REWORK-07 / P0-2: 补课完成回写只接受「真实测评提交且达既有 80% 闸门」的证据。
   * 修复 REWORK-06 的紧急阻断：hub 点击进入即构造 passed:true 调用本函数 = 未答题即达标。
   * 新契约（旧契约 -> 新契约）：
   *   completion:{passed:true,completedAt} -> submission:{type:'assessment-submit',answers[],correct,total,score,submittedAt}
   *   - 点击 / 退出：页面根本不调用本函数，零完成写入。
   *   - 构造 passed:true / 未提交 / 答案为空：NOT_ASSESSMENT_SUBMIT，零写入。
   *   - correct 由 answers 重算，禁止调用方自报达标：CORRECT_MISMATCH，零写入。
   *   - 低分（correct/total < 0.8）：ASSESSMENT_NOT_PASSED，零写入，且不动既有成绩覆盖规则。
   *   - 高分（>=0.8）：回写 v6Course.subjects[原月日][中文科目]=提交时间，幂等保留最佳成绩。
   */
  function recordMakeupCompletion(storage, familyId, day, subjectId, schedule, submission, opts = {}) {
    const fid = familyIdOf({familyId});
    if (!fid) return {ok: false, saved: false, reason: 'FAMILY_ID_REQUIRED'};
    try {
      const bound = storage && storage.getItem(FAMILY_SCOPE_PREFIX + 'active');
      if (bound && bound !== fid) return {ok: false, saved: false, reason: 'FAMILY_MISMATCH'};
    } catch { return {ok: false, saved: false, reason: 'STORAGE_UNAVAILABLE'}; }
    const sched = schedule || {month: D.month || '2026-11', days: (D.schedule && D.schedule.days) || []};
    const d = Number(day);
    const entry = (sched.days || []).find(x => Number(x.day) === d);
    if (!entry) return {ok: false, saved: false, reason: 'DAY_NOT_SCHEDULED'};
    const cn = SUBJECT_CN[subjectId];
    if (!cn) return {ok: false, saved: false, reason: 'SUBJECT_UNKNOWN'};
    if (!(entry.subjects || []).includes(cn)) return {ok: false, saved: false, reason: 'SUBJECT_NOT_ON_DAY'};
    // 只接受真实测评提交结果；passed:true / completion / 点击构造一律拒绝。
    if (!submission || typeof submission !== 'object' || submission.type !== 'assessment-submit')
      return {ok: false, saved: false, reason: 'NOT_ASSESSMENT_SUBMIT'};
    if (submission.subject !== subjectId)
      return {ok: false, saved: false, reason: 'SUBJECT_MISMATCH'};
    const answers = submission.answers;
    const total = Number(submission.total);
    let recomputed;
    if (opts.serverGraded === true) {
      // MA-SC-COURSEWARE（SUPERVISOR-2120 7652305281）：服务端判分模式。
      // 题面不含答案键，本机**无法也不允许**重算逐题对错；只接受服务端响应里的 correct/total，
      // 并仍用同一条 80% 闸门判定（不放松、不新增阈值）。卷版本必须非空（与 RPC 绑定一致）。
      if (!Number.isInteger(total) || total <= 0 || total > 20)
        return {ok: false, saved: false, reason: 'SUBMISSION_INCOMPLETE'};
      const c = Number(submission.correct);
      if (!Number.isInteger(c) || c < 0 || c > total)
        return {ok: false, saved: false, reason: 'SUBMISSION_INCOMPLETE'};
      if (!/^[0-9a-f]{64}$/.test(String(submission.paperDigest || '')))
        return {ok: false, saved: false, reason: 'PAPER_DIGEST_REQUIRED'};
      recomputed = c;
    } else {
      if (!Array.isArray(answers) || answers.length === 0 || answers.length !== total || total <= 0)
        return {ok: false, saved: false, reason: 'SUBMISSION_INCOMPLETE'};
      // correct 必须由 answers 重算，禁止调用方声明达标。
      recomputed = answers.filter(a => a === true).length;
      if (Number(submission.correct) !== recomputed)
        return {ok: false, saved: false, reason: 'CORRECT_MISMATCH'};
    }
    // 既有 80% 闸门，不新增 90 分、不设有限重试。
    if (recomputed / total < PASS_RATIO)
      return {ok: false, saved: false, reason: 'ASSESSMENT_NOT_PASSED',
        correct: recomputed, total, ratio: recomputed / total};
    const at = submission.submittedAt;
    if (typeof at !== 'string' || !Number.isFinite(Date.parse(at)) || !/^\d{4}-\d{2}-\d{2}T/.test(at))
      return {ok: false, saved: false, reason: 'SUBMIT_TIME_INVALID'};
    const month = (sched.month) || D.month || '2026-11';
    const iso = month + '-' + String(d).padStart(2, '0');
    let state;
    try { state = JSON.parse((storage && storage.getItem(STATE_KEY)) || '{}'); }
    catch { return {ok: false, saved: false, reason: 'STATE_CORRUPT'}; }
    if (!plainObj(state)) state = {};
    if (!plainObj(state.v6Course)) state.v6Course = {};
    if (!plainObj(state.v6Course.subjects)) state.v6Course.subjects = {};
    // PLAN-A-20261211：日课完成键统一写成**数字日键**（与 index.html v6MarkSubject、
    // family-auto-sync、family-progress-merge 只认 1..30 的口径一致），否则补课达标
    // 既不会被月测完成度判定读到，也永远不会作为 course-complete 跨设备同步。
    // IDENTITY-REJECT-GUARD（7610862634）：数字键只代表排课月份；其它月份写月份作用域键，
    // 避免 12 月第 5 天覆盖 / 误判成 11 月第 5 天。
    const dayKey = dayKeyFor(month, d);
    if (!plainObj(state.v6Course.subjects[dayKey])) state.v6Course.subjects[dayKey] = {};
    if (!plainObj(state.v6Course.makeupAudit)) state.v6Course.makeupAudit = {};
    const key = iso + '-' + subjectId;
    const score = Number(submission.score);
    const verdict = {correct: recomputed, total, score: Number.isFinite(score) ? score : recomputed * (D.pointsPerQuestion || 5),
      submittedAt: at, source: 'assessment-submit', familyId: fid};
    // 旧档兼容：历史补课记录写在 ISO 日键下，读的时候也算「已完成」，但不再新写 ISO 键。
    // 只在**同一月份**下才把 ISO 键当同一天的旧档（跨月的 ISO 键属于别的月，不能算已完成）。
    const legacy = plainObj(state.v6Course.subjects[iso]) ? state.v6Course.subjects[iso][cn] : null;
    // 幂等：已达标完成记录不可被覆盖；仅在审计里保留最佳成绩，不改既有成绩覆盖规则。
    if (state.v6Course.subjects[dayKey][cn] || legacy) {
      const doneAt = state.v6Course.subjects[dayKey][cn] || legacy;
      const prev = state.v6Course.makeupAudit[key];
      if (!prev || !plainObj(prev.best) || verdict.score > prev.best.score)
        state.v6Course.makeupAudit[key] = {familyId: fid, subject: cn, completedAt: doneAt,
          best: verdict, at: new Date().toISOString()};
      try { storage.setItem(STATE_KEY, JSON.stringify(state)); }
      catch { return {ok: false, saved: false, reason: 'STORAGE_WRITE_FAILED'}; }
      return {ok: true, saved: false, already: true, key,
        reason: 'ALREADY_COMPLETE', iso, dayKey, day: d, subject: cn, completedAt: doneAt,
        best: state.v6Course.makeupAudit[key].best};
    }
    state.v6Course.subjects[dayKey][cn] = at;
    state.v6Course.makeupAudit[key] = {familyId: fid, subject: cn, completedAt: at,
      source: 'assessment-submit', best: verdict, at: new Date().toISOString()};
    try { storage.setItem(STATE_KEY, JSON.stringify(state)); }
    catch { return {ok: false, saved: false, reason: 'STORAGE_WRITE_FAILED'}; }
    return {ok: true, saved: true, key, iso, dayKey, day: d, subject: cn, completedAt: at, best: verdict,
      note: '真实测评达 80% 后回写 v6Course.subjects[' + dayKey + '][' + cn + ']（同月数字日键 / 跨月月份作用域键）'};
  }
  function plainObj(x) { return x && typeof x === 'object' && !Array.isArray(x); }

  /**
   * REWORK-06 / P0-2: 真实传输适配（非内存 Map）。默认仍走隔离 sim，绝不写生产；
   * 仅在显式注入隔离网关 base 与 fetchImpl 时按家庭+月份发送真实 HTTP 载荷。
   */
  function createCloudTransport(opts = {}) {
    const base = (opts.baseUrl || '').replace(/\/$/, '');
    const fetchImpl = opts.fetchImpl;
    const allowed = Array.isArray(opts.allowedBases) ? opts.allowedBases : [];
    if (!base || typeof fetchImpl !== 'function' || !allowed.includes(base))
      return {available: false, reason: 'ISOLATED_TRANSPORT_NOT_CONFIGURED'};
    if (/normal-goose|tcloudbase/.test(base))
      return {available: false, reason: 'PRODUCTION_GATEWAY_FORBIDDEN'};
    const fid = familyIdOf({familyId: opts.familyId});
    if (!fid) return {available: false, reason: 'FAMILY_ID_REQUIRED'};
    return {
      available: true,
      async push(records, month) {
        const m = month || D.month || '2026-11';
        const rows = (records || []).filter(r => r && r.familyId === fid && r.month === m);
        const res = await fetchImpl(base + '/v1/monthly/sync/push', {
          method: 'POST', headers: {'content-type': 'application/json'},
          body: JSON.stringify({family_id: fid, month: m, records: rows})});
        if (!res || res.ok === false) throw new Error('MONTHLY_PUSH_FAILED');
        const body = typeof res.json === 'function' ? await res.json() : JSON.parse(await res.text());
        if (!body || body.api !== 'v6_monthly_sync_push' || body.family_id !== fid || body.month !== m)
          throw new Error('MONTHLY_PUSH_RESPONSE_MISMATCH');
        return {ok: true, transmitted: rows.length, familyId: fid, month: m, body};
      },
      async pull(month) {
        const m = month || D.month || '2026-11';
        const res = await fetchImpl(base + '/v1/monthly/sync/pull', {
          method: 'POST', headers: {'content-type': 'application/json'},
          body: JSON.stringify({family_id: fid, month: m})});
        if (!res || res.ok === false) throw new Error('MONTHLY_PULL_FAILED');
        const body = typeof res.json === 'function' ? await res.json() : JSON.parse(await res.text());
        if (!body || body.api !== 'v6_monthly_sync_pull' || body.family_id !== fid || body.month !== m)
          throw new Error('MONTHLY_PULL_RESPONSE_MISMATCH');
        return {ok: true, familyId: fid, month: m, records: body.records || []};
      },
      restoreToStorage(storage, month) {
        return this.pull(month).then(pulled => {
          if (!pulled.ok) return pulled;
          if (!plainObj(restoreCache[storage.__id || '_default'])) restoreCache[storage.__id || '_default'] = new Map();
          let restored = 0;
          for (const r of pulled.records) {
            if (!r || r.familyId !== fid || r.month !== (month || D.month || '2026-11')) continue;
            const key = recordStorageKey(r); // RESUME-09-A: 按 kind 分流，补课记录不再串入月测 key。
            const rows = JSON.parse((storage && storage.getItem(key)) || '[]');
            const sig = r.attemptId || r.savedAt;
            if (!rows.some(x => (x.attemptId || x.savedAt) === sig)) { rows.push(r); storage.setItem(key, JSON.stringify(rows)); restored++; }
          }
          return {ok: true, restored, familyId: fid, month: month || D.month || '2026-11'};
        });
      },
    };
  }
  const restoreCache = {};
  /** RESUME-09-A: 记录→存储键分流（月测 vs 补课），避免换设备串档。 */
  function recordStorageKey(r) {
    if (r && r.kind === MAKEUP_KIND) {
      return MAKEUP_KEY_PREFIX + r.month + ':' + r.familyId + ':' + r.day + ':' + r.subject;
    }
    return KEY_PREFIX + (r && r.subject) + RECORD_SUFFIX + ':' + (r && r.month) + ':' + (r && r.familyId);
  }

  /**
   * REWORK-07 / P0-2: transport 实际接入页面「交卷提交」与「跨设备恢复」流程，非仅导出函数。
   * submitAndSync: 保存独立月测成绩后，若隔离网关可用则 POST push；网关不可用则 fail-closed，
   * 只保留本机独立成绩，绝不写生产。返回可回显给页面的状态。
   */
  async function submitAndSync(transport, storage, subject, result, opts = {}) {
    const saved = monthlyRecord(subject, result, opts);
    if (!saved.saved) return {saved, sync: {ok: false, reason: 'LOCAL_ONLY_NO_FAMILY'}};
    if (!transport || transport.available !== true)
      return {saved, sync: {ok: false, reason: 'ISOLATED_TRANSPORT_NOT_CONFIGURED'}};
    try {
      const pushed = await transport.push([saved.record], result.month);
      return {saved, sync: {ok: true, transmitted: pushed.transmitted, mode: 'isolated'}};
    } catch (e) {
      return {saved, sync: {ok: false, reason: 'MONTHLY_SYNC_FAILED', error: String(e && e.message || e)}};
    }
  }

  /** REWORK-07: 页面初始化时调用，从隔离网关恢复到本机（无网关则 fail-closed）。 */
  async function restoreAndRender(transport, storage, familyId, month) {
    if (!transport || transport.available !== true)
      return {ok: false, reason: 'ISOLATED_TRANSPORT_NOT_CONFIGURED', restored: 0};
    try { return await transport.restoreToStorage(storage, month); }
    catch (e) { return {ok: false, reason: 'MONTHLY_RESTORE_FAILED', restored: 0}; }
  }

  /* ============ REWORK-08 / P0-2 — 指定日课程 + 补课/月测记录分离 ============ */
  const MAKEUP_KEY_PREFIX = 'v6-makeup-attempt-v1:';
  const MAKEUP_KIND = 'makeup-attempt';

  /**
   * REWORK-08: 补课只用「指定日真实课程题」，不再拿整月月测卷当补课卷。
   * cn/ma/sc 题库逐题带 day 字段，按 day 精确筛选；无该日课程题则返回空（拒绝，不虚构、不跳月测卷）。
   * 英语无按天自编题，保持 V6 原测评提交路径（english-monthly-assessment.html?learningDay=N），
   * 见 makeup-assessment.html 的英语分支，不在此复制题目。
   */
  function makeupQuestionsForDay(subject, day, data = D) {
    const d = Number(day);
    if (!Number.isInteger(d) || d < 1 || d > 31) return [];
    if (subject === 'en') return []; // 英语走原测评路径，不复制题目
    const bank = data.subjects && data.subjects[subject];
    const all = bank && bank.questions;
    if (!Array.isArray(all)) return [];
    return all.filter(q => Number(q && q.day) === d);
  }

  /** 幂等 attempt id：家庭+月+日+科目+提交时间，避免重复上报生成第二份。 */
  function makeupAttemptId(familyId, month, day, subject, submittedAt) {
    return [familyId, month, day, subject, submittedAt].join('|');
  }

  /**
   * REWORK-08: 补课成绩独立记录，与月测成绩（-monthly-exam-v1）物理分离。
   * 低分首次记录按既有规则上传（pass:false），但不回写 v6Course 完成；
   * 高分（>=80%）额外回写完成，仍由 recordMakeupCompletion 负责（幂等保留最佳）。
   */
  function recordMakeupAttempt(storage, familyId, day, subjectId, month, submission, opts = {}) {
    const fid = familyIdOf({familyId});
    if (!fid) return {ok: false, saved: false, reason: 'FAMILY_ID_REQUIRED'};
    if (!submission || submission.type !== 'assessment-submit')
      return {ok: false, saved: false, reason: 'NOT_ASSESSMENT_SUBMIT'};
    const answers = submission.answers, total = Number(submission.total);
    if (!Array.isArray(answers) || answers.length === 0 || answers.length !== total || total <= 0)
      return {ok: false, saved: false, reason: 'SUBMISSION_INCOMPLETE'};
    const correct = answers.filter(a => a === true).length;
    if (Number(submission.correct) !== correct) return {ok: false, saved: false, reason: 'CORRECT_MISMATCH'};
    const at = submission.submittedAt;
    if (typeof at !== 'string' || !Number.isFinite(Date.parse(at)) || !/^\d{4}-\d{2}-\d{2}T/.test(at))
      return {ok: false, saved: false, reason: 'SUBMIT_TIME_INVALID'};
    const m = month || D.month || '2026-11';
    const passed = correct / total >= PASS_RATIO;
    const attemptId = makeupAttemptId(fid, m, day, subjectId, at);
    const record = {kind: MAKEUP_KIND, attemptId, familyId: fid, month: m,
      day: Number(day), subject: subjectId, answers, correct, total,
      score: Number.isFinite(Number(submission.score)) ? Number(submission.score) : correct * (D.pointsPerQuestion || 5),
      pass: passed, passGate: PASS_RATIO, submittedAt: at,
      note: '独立补课测评记录；与月测成绩分离；低分仅记录不标达标；不改写学习记录/游戏存档'};
    const key = MAKEUP_KEY_PREFIX + m + ':' + fid + ':' + day + ':' + subjectId;
    if (opts.storage !== false && storage) {
      let rows = [];
      try { rows = JSON.parse(storage.getItem(key) || '[]'); } catch { rows = []; }
      if (!rows.some(r => r && r.attemptId === attemptId)) {
        rows.push(record);
        storage.setItem(key, JSON.stringify(rows));
      }
    }
    return {ok: true, saved: true, key, record, attemptId};
  }

  /**
   * MA-SC-COURSEWARE（SUPERVISOR-2120 `7652305281`）：**服务端判分**的补测缓存写入。
   *
   * 背景：补测页在隔离 RPC 模式下，题目来自服务端原课程日卷（r5_day_paper_public 不含答案键），
   * 页面**拿不到** answer/correct，因此不能再走 recordMakeupAttempt 那条「用 answers 数组重算」的路
   * —— 若为了凑格式去编造逐题对错，等于在本地缓存里写假证据。
   *
   * 边界（必须如实转述）：
   *   · 本函数只写**本机缓存摘要**（answers: null + 服务端 correct/total + 卷版本），
   *     `gradingSource: 'server-rpc'`、`authoritative: false` —— 权威成绩永远在服务端记录表；
   *   · 不写日课完成键、不写月测键、不覆盖最佳成绩判定；本机缓存不能作为任何达标凭证；
   *   · 仍然拒绝「调用方自报 passed / score 高于 correct/total」这类自相矛盾的输入。
   */
  function recordServerGradedMakeupAttempt(storage, familyId, day, subjectId, month, graded, opts = {}) {
    const fid = familyIdOf({familyId});
    if (!fid) return {ok: false, saved: false, reason: 'FAMILY_ID_REQUIRED'};
    if (!graded || typeof graded !== 'object') return {ok: false, saved: false, reason: 'GRADED_MISSING'};
    const total = Number(graded.total), correct = Number(graded.correct);
    if (!Number.isInteger(total) || total < 1 || total > 20) return {ok: false, saved: false, reason: 'TOTAL_INVALID'};
    if (!Number.isInteger(correct) || correct < 0 || correct > total) return {ok: false, saved: false, reason: 'CORRECT_INVALID'};
    const digest = typeof graded.paperDigest === 'string' ? graded.paperDigest : '';
    if (!/^[0-9a-f]{64}$/.test(digest)) return {ok: false, saved: false, reason: 'PAPER_DIGEST_INVALID'};
    const d = Number(day);
    if (!Number.isInteger(d) || d < 1 || d > 31) return {ok: false, saved: false, reason: 'DAY_INVALID'};
    if (!SUBJECT_CN[subjectId]) return {ok: false, saved: false, reason: 'SUBJECT_UNKNOWN'};
    const at = graded.submittedAt;
    if (typeof at !== 'string' || !Number.isFinite(Date.parse(at)) || !/^\d{4}-\d{2}-\d{2}T/.test(at))
      return {ok: false, saved: false, reason: 'SUBMIT_TIME_INVALID'};
    // 服务端已判 passed；本机只复算 80%（同一 PASS_RATIO），两者矛盾即拒（既不放松也不冤枉）。
    const ratio = correct / total;
    const pass = ratio >= PASS_RATIO;
    if (graded.passed !== undefined && graded.passed !== null && Boolean(graded.passed) !== pass)
      return {ok: false, saved: false, reason: 'SERVER_GATE_CONFLICT', ratio, pass};
    const m = month || D.month || '2026-11';
    const attemptId = makeupAttemptId(fid, m, d, subjectId, at);
    const record = {
      kind: MAKEUP_KIND, attemptId, familyId: fid, month: m, day: d, subject: subjectId,
      answers: null, correct, total,
      score: Number.isFinite(Number(graded.score)) ? Number(graded.score) : Math.round(ratio * 10000) / 100,
      pass, passGate: PASS_RATIO, gradingSource: 'server-rpc', authoritative: false,
      paperDigest: digest, submittedAt: at,
      note: '服务端判分的本机缓存摘要；权威成绩在服务端记录表；不改写日课完成/月测成绩/游戏存档',
    };
    const key = MAKEUP_KEY_PREFIX + m + ':' + fid + ':' + d + ':' + subjectId;
    if (opts.storage !== false && storage) {
      let rows = [];
      try { rows = JSON.parse(storage.getItem(key) || '[]'); } catch { rows = []; }
      if (!rows.some(r => r && r.attemptId === attemptId)) {
        rows.push(record);
        storage.setItem(key, JSON.stringify(rows));
      }
    }
    return {ok: true, saved: true, key, record, attemptId};
  }

  function readMakeupAttempts(storage, familyId, month, day, subjectId) {
    const fid = familyIdOf({familyId});
    if (!fid) return {error: 'FAMILY_ID_REQUIRED'};
    const m = month || D.month || '2026-11';
    const key = MAKEUP_KEY_PREFIX + m + ':' + fid + ':' + day + ':' + subjectId;
    let rows = [];
    try { rows = JSON.parse((storage && storage.getItem(key)) || '[]'); } catch { rows = []; }
    return {ok: true, key, records: rows.filter(r => r && r.familyId === fid && r.kind === MAKEUP_KIND)};
  }

  /**
   * REWORK-08: 补课 transport 载荷必须带 kind/day/attemptId；月测 transport 只收月测记录。
   * 两者互不混装，避免补课成绩混入月测。
   */
  function classifySyncRecords(records, expectedKind) {
    const out = {accepted: [], rejected: []};
    for (const r of (records || [])) {
      const kind = r && r.kind;
      if (expectedKind === 'monthly' && kind === undefined) out.accepted.push(r);
      else if (kind === expectedKind) out.accepted.push(r);
      else out.rejected.push({attemptId: r && r.attemptId, kind: kind || null, reason: 'KIND_MISMATCH'});
    }
    return out;
  }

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

  const api = {SUBJECT_IDS, SUBJECT_CN, STATE_KEY, shToday, isSundayShanghai, monthlyExamDay,
    weeklyExamAvailable, officialAllowed, readV6State, lessonPassed, normalizeCourseSubjects,
    completionBySubject, allSubjectsComplete, assessmentDayLocked, scorePaper, monthlyRecord,
    readMonthlyScores, crossMonthRemaining, createCloudSim, createCloudTransport,
    paperScore, mergePaperRecord, pendingMonth, PAPER_80,
    recordMakeupCompletion, weeklyGateView, submitAndSync, restoreAndRender,
    makeupQuestionsForDay, makeupAttemptId, recordMakeupAttempt, readMakeupAttempts,
    recordServerGradedMakeupAttempt,
    classifySyncRecords, MAKEUP_KEY_PREFIX, MAKEUP_KIND};
  root.V6MonthlyAssessment = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
