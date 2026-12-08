/**
 * AGO-WB-REAL-002 / REVIEW-M / P0-2 — V6 四科月测「统一入口 + 直接 URL 锁定 + 下月准入」浏览器模块
 * （隔离候选，未合并 main，未写生产）
 *
 * 响应 SUPERVISOR REVIEW-M 7513762717（2026-12-08T10:18:20Z）三点要求：
 *   1) 「英语原卷可绕过全部课程完成限制，与 Issue30 明确规则冲突」→ 统一英语与其他科入口；
 *   2) 「直接 URL 锁定」→ 直接输入试卷地址（含 monthly-assessment.html?subject=en 的重定向）
 *      也必须先过真实 assessmentDayLocked，不得绕过课程完成限制；
 *   3) 「四科月底卷全部交卷前不得进入下月（阈值仍未定，不擅设）」→ 下月准入在
 *      「上月课次全部完成」之上再叠加「四科月底卷均已交卷（有成绩记录）」。
 *
 * 严格不做的：
 *   - 不设置任何月测通过阈值（V6 规范未定义，PASS_GATE_UNDEFINED）；
 *   - 不判「通过/不通过」，只判「是否已交卷（有记录）」——交卷 ≠ 达标；
 *   - 不改 80% 日闸门、不改成绩最佳覆盖、不改周测独立规则；
 *   - 不复制题库、不新建流程：锁判定一律调用真实 core 的 assessmentDayLocked，
 *     试卷读取一律调用真实 core 的 readMonthlyScores。
 *
 * 零 node 内置依赖，浏览器可直接 import；Node 侧注入 C/storage 跑同一份逻辑。
 */

export const ENTRY_GATE_API = 'v6-monthly-entry-gate-v1';

const SUBJECT_IDS_DEFAULT = ['cn', 'ma', 'en', 'sc'];

function subjectIds(C) {
  const ids = C && Array.isArray(C.SUBJECT_IDS) ? C.SUBJECT_IDS : null;
  return ids && ids.length ? ids : SUBJECT_IDS_DEFAULT;
}

function safeFamilyId(v) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{4,60}$/.test(v) ? v : null;
}

/**
 * 月测解锁状态的唯一读取口径。
 * 真实 core（monthly-assessment-core.js:107-122）返回 { locked, calendar, completion, reason }，
 * 并在 reason==='UNLOCKED' 时 locked=false；**没有** monthlyUnlocked 字段。
 * 旧候选代码 pageMode/defaultNavDecision 直接判 lock.monthlyUnlocked === true → 恒为 undefined，
 * 于是 mode 永远不是 MONTHLY_ASSESSMENT、月测链接永远不可点（真实缺陷，本轮修正）。
 * 这里统一归一：优先 monthlyUnlocked===true，否则 locked===false，再否则 reason==='UNLOCKED'。
 */
export function isMonthlyUnlocked(lock) {
  if (!lock || typeof lock !== 'object') return false;
  if (lock.monthlyUnlocked === true) return true;
  if (lock.locked === false) return true;
  if (lock.monthlyUnlocked === false || lock.locked === true) return false;
  return lock.reason === 'UNLOCKED';
}

/**
 * 四科统一的试卷入口判定（英语与语/数/科走同一函数，不经任何科目特例旁路）。
 *
 * @returns {{
 *   ok: boolean, reason: string, blocksStart: boolean, subject: string,
 *   preview: boolean, saveAllowed: boolean, lock: object|null, unifiedWithCoreSubjects: true
 * }}
 * 语义：
 *   - preview=1 → 家长预览，可看卷但不保存（既有规则，四科一致），blocksStart=false / saveAllowed=false；
 *   - 无家庭身份 → FAMILY_ID_REQUIRED（fail-closed，与 core 的 familyIdOf 同规则）；
 *   - assessmentDayLocked().monthlyUnlocked !== true → blocksStart=true，reason 取真实 core 的
 *     COURSE_NOT_COMPLETE / NOT_ASSESSMENT_DAY；
 *   - 仅 monthlyUnlocked === true 才放行并允许保存。
 */
export function paperEntryDecision(C, { subject, now, schedule, storage, familyId, preview } = {}) {
  const id = String(subject || '');
  if (subjectIds(C).indexOf(id) < 0) {
    return { ok: false, reason: 'UNKNOWN_SUBJECT', blocksStart: true, subject: id || null,
      preview: false, saveAllowed: false, lock: null, unifiedWithCoreSubjects: true };
  }
  if (preview === true) {
    return { ok: true, reason: 'PREVIEW_NO_SAVE', blocksStart: false, subject: id,
      preview: true, saveAllowed: false, lock: null, unifiedWithCoreSubjects: true };
  }
  const fid = safeFamilyId(familyId);
  if (!fid) {
    return { ok: false, reason: 'FAMILY_ID_REQUIRED', blocksStart: true, subject: id,
      preview: false, saveAllowed: false, lock: null, unifiedWithCoreSubjects: true };
  }
  const lock = C.assessmentDayLocked(now || new Date(), { schedule, storage });
  if (!isMonthlyUnlocked(lock)) {
    return { ok: false, reason: lock.reason || 'NOT_UNLOCKED', blocksStart: true, subject: id,
      preview: false, saveAllowed: false, lock, unifiedWithCoreSubjects: true };
  }
  return { ok: true, reason: 'UNLOCKED', blocksStart: false, subject: id,
    preview: false, saveAllowed: true, lock, unifiedWithCoreSubjects: true };
}

/**
 * 四科月底卷交卷状态。只读真实 core 的 readMonthlyScores，只看「是否已有记录」。
 * 阈值未定 → passRequired 恒 false、thresholdDefined 恒 false，绝不擅自判通过。
 */
export function monthlyPapersGate(C, { storage, familyId, month } = {}) {
  const ids = subjectIds(C);
  const fid = safeFamilyId(familyId);
  if (!fid) {
    return { ok: false, reason: 'FAMILY_ID_REQUIRED', allSubmitted: false,
      submitted: [], missing: ids.slice(), thresholdDefined: false, passRequired: false };
  }
  const scores = C.readMonthlyScores(storage, fid, month);
  if (!scores || scores.error) {
    return { ok: false, reason: (scores && scores.error) || 'READ_FAILED', allSubmitted: false,
      submitted: [], missing: ids.slice(), thresholdDefined: false, passRequired: false };
  }
  const submitted = [];
  const missing = [];
  for (const id of ids) {
    // 有记录即「已交卷」；分数高低与阈值无关（阈值未定）。
    if (scores[id]) submitted.push(id); else missing.push(id);
  }
  return {
    ok: true, reason: missing.length === 0 ? 'ALL_SUBMITTED' : 'PAPERS_MISSING',
    allSubmitted: missing.length === 0, submitted, missing,
    thresholdDefined: false, passRequired: false,
    note: '交卷=已有本科月测记录；不等于达标；月测通过阈值 V6 未定义，不判定。',
  };
}

/**
 * 下月准入：上月课次全部完成 **且** 四科月底卷全部交卷 **且** 存在下一个月份。
 * 交卷只要求记录存在，不要求分数达标（阈值未定，不擅设）。
 */
export function nextMonthDecision({ courseComplete, nextMonth, papers } = {}) {
  const courseOk = courseComplete === true;
  const papersAll = !!(papers && papers.allSubmitted === true);
  const hasNext = typeof nextMonth === 'string' && /^\d{4}-\d{2}$/.test(nextMonth);
  const allowed = courseOk && papersAll && hasNext;
  return {
    allowed,
    courseComplete: courseOk,
    papersAllSubmitted: papersAll,
    missingPapers: papers && Array.isArray(papers.missing) ? papers.missing : null,
    nextMonth: hasNext ? nextMonth : null,
    reason: !courseOk ? 'PREV_MONTH_COURSE_REMAINING'
      : (!papersAll ? 'MONTHLY_PAPERS_NOT_ALL_SUBMITTED'
        : (!hasNext ? 'NO_NEXT_MONTH' : 'ALLOWED')),
    thresholdDefined: false,
  };
}

/**
 * 页面侧锁定：不跳转、不重定向，就地渲染锁定态并阻断开始/交卷（fail-closed）。
 * 供试卷页在直接 URL 打开时使用；不修改页面原有计分与保存逻辑。
 */
export function applyPageLock(doc, decision, opts = {}) {
  if (!doc || !decision || decision.blocksStart !== true) return { applied: false, reason: null };
  const text = opts.text || ((d) => {
    if (d.reason === 'COURSE_NOT_COMPLETE') return '四科课程尚未全部完成，月测未解锁；请继续学习，完成后于月末测评日再来。';
    if (d.reason === 'NOT_ASSESSMENT_DAY') return '当前不是月末测评日，月测未解锁；请继续学习。';
    if (d.reason === 'FAMILY_ID_REQUIRED') return '未识别家庭身份，拒绝进入月测并拒绝保存成绩。';
    return '月测入口校验未通过（' + d.reason + '），已锁定。';
  });
  const set = (id, v) => { const el = doc.getElementById && doc.getElementById(id); if (el) el.textContent = v; };
  set('modeLabel', '月测未解锁 · 已锁定');
  set('welcome-title', text(decision));
  const box = doc.getElementById && doc.getElementById('welcome');
  if (box) {
    // 保留外观，但清空开始入口，避免任何作答/成绩写入。
    if (typeof box.querySelectorAll === 'function') {
      for (const btn of Array.from(box.querySelectorAll('button'))) {
        btn.disabled = true;
        btn.setAttribute && btn.setAttribute('data-v6-entry-locked', decision.reason);
      }
    }
    if (typeof box.replaceChildren === 'function' && !box.querySelector('button')) {
      const p = doc.createElement && doc.createElement('p');
      if (p) { p.className = 'instructions'; p.textContent = text(decision); box.append(p); }
    }
  }
  return { applied: true, reason: decision.reason };
}

/** 读取测试/隔离宿主注入的固定时钟；无注入返回当前时间（不改变生产行为）。 */
export function resolveNow(globalThis_ish) {
  const g = globalThis_ish || (typeof globalThis !== 'undefined' ? globalThis : null);
  const v = g && g.__V6_TEST_NOW__;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}
