/**
 * AGO-WB-REAL-002 / MONTHLY-30DAY-LOCK-NOTICE（2026-12-14）
 *
 * 授权：`7694467436` SUPERVISOR-FOLLOWUP-FRONTEND-AND-EXAM-SCOPE-20261214（A 段）
 *   「当前数据库候选会返回三个新 sub_reason：PROGRESS_NOT_30 / DAY30_NOT_COMPLETED /
 *     DAY30_DONE_UNLOCK_NEXT_DAY，请在现有月测入口卡/锁定提示中逐一适配…
 *     对未知/旧 reason 保留安全的通用提示；任何提示文案不得导致未达条件时提前开放。」
 *
 * 本模块**只写文案**，一行判定都不改：
 *   · 不放行任何未达条件的入口（所有分支 allowed=false，永远不返回可进入）；
 *   · 不读/不改 80% 线、每科 20 题、成绩覆盖、课程完成闸门、周测、碎片、赛车、家长放行；
 *   · 不写记录、不发请求（纯函数 + 只读的 localStorage 读取）。
 *
 * 数据来源三条，按可信度从高到低：
 *   1) 服务端资格回执（`r5_monthly_course_qualification` 透出的 sub_reason/progress_day/unlock_on …）；
 *   2) 桥接写下的云端进度（`v6-r5-bridge-status` / `v6-r5-cloud-day-cache` 的 authoritative_day）；
 *   3) 都没有 → `null`（上层给通用提示，不猜、不放行）。
 */

export const THIRTY_DAY_LOCK_API = 'v6-monthly-30day-lock-v1';
export const GATE_DAY = 30;

const NEXT = {
  lessons: { label: '继续原日课', href: './index.html' },
  retry: { label: '重新加载本页', href: null },
  papers: { label: '查看月测试卷', href: './monthly-assessment.html?subject=' },
};

const SUBJECT_TEXT = { cn: '语文', ma: '数学', en: '英语', sc: '科学', chinese: '语文' };
const ALL_SUBJECTS = '语文、数学、英语、科学';

function subjectNames(list) {
  if (!Array.isArray(list)) return '';
  const out = [];
  for (const raw of list) {
    const key = String(raw == null ? '' : raw).toLowerCase();
    let name = SUBJECT_TEXT[key] || null;
    if (!name) {
      // 历史中文口径原样保留（只做显示，不做映射判定）
      const s = String(raw);
      name = (s === '语文' || s === '数学' || s === '英语' || s === '科学') ? s : null;
    }
    if (name && out.indexOf(name) < 0) out.push(name);
  }
  return out.join(' + ');
}

function intOf(v) {
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
}

function ymd(v) {
  const s = String(v == null ? '' : v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/** 上海日历的「次日」：只对 YYYY-MM-DD 做日期算术，不掺本机时区。 */
export function nextCalendarDay(day) {
  const d = ymd(day);
  if (!d) return null;
  const p = d.split('-').map(Number);
  const t = Date.UTC(p[0], p[1] - 1, p[2]) + 86400000;
  const x = new Date(t);
  return x.getUTCFullYear() + '-' + String(x.getUTCMonth() + 1).padStart(2, '0')
    + '-' + String(x.getUTCDate()).padStart(2, '0');
}

/** 文案里给家长的「准确开放日期」：服务端 unlock_on 优先，缺失时按完成日 +1 天算（同服务端口径）。 */
export function unlockDateOf(qual) {
  const direct = ymd(qual && qual.unlock_on);
  if (direct) return direct;
  const done = ymd(qual && qual.day30_done_on);
  return done ? nextCalendarDay(done) : null;
}

/** 轮次号（服务端 round 字段）；读不到就是 null（不猜第几轮）。 */
function roundOf(qual) {
  const n = intOf(qual && qual.round);
  return n != null && n >= 1 ? n : null;
}

/** 「第 N 轮 30 天学习测评」：服务端给了 round_label 就用它，否则按轮次号自拼，都没有就说「本轮」。 */
function roundTextOf(qual) {
  const label = qual && typeof qual.round_label === 'string' ? qual.round_label.trim() : '';
  if (label) return label;
  const n = roundOf(qual);
  return n == null ? '本轮' : ('第' + n + '轮30天学习测评');
}

function lock(state, extra) {
  return Object.assign({
    handled: true, allowed: false, level: 'course-incomplete',
    next: NEXT.lessons, source: (extra && extra.source) || 'server',
  }, extra, { allowed: false });
}

/**
 * 纯判定：把资格回执翻成「一句人话 + 一个下一步」。
 * 永不返回 allowed=true —— 是否可进入仍由既有闸门（monthly-nav-guard / 80% 判定）决定。
 * @param {object|null} qual  r5_monthly_course_qualification 的 jsonb（或其透出片段）
 * @param {{subjectName?:string, source?:string}} [ctx]
 */
export function explainThirtyDayLock(qual, ctx = {}) {
  if (!qual || typeof qual !== 'object') return { handled: false, allowed: false };
  const name = ctx.subjectName || '四科';
  const source = ctx.source || 'server';
  const sub = qual.sub_reason == null ? null : String(qual.sub_reason);
  const reason = qual.reason == null ? null : String(qual.reason);
  const gate = intOf(qual.gate_day) || GATE_DAY;
  const day = intOf(qual.progress_day);
  const remaining = intOf(qual.remaining_days);

  /* ① 还没学到第 30 天：显示「学习第 X/30 天」，还差 Y 天。 */
  if (sub === 'PROGRESS_NOT_30') {
    const have = day == null ? null : Math.max(0, Math.min(gate, day));
    const left = remaining != null ? remaining : (have == null ? null : gate - have);
    const progressText = have == null ? '学习进度还没到 ' + gate + '/' + gate + ' 天'
      : '学习第 ' + have + '/' + gate + ' 天';
    const leftText = left == null ? '' : '，还差 ' + left + ' 天';
    return lock({}, {
      code: 'PROGRESS_NOT_30', source,
      progressDay: have, remainingDays: left, gateDay: gate,
      title: '目前' + progressText + leftText + ' · ' + name + '月测已锁定',
      reason: '月底测评按「连续学习进度日 1/' + gate + ' → ' + gate + '/' + gate + '」开放：'
        + '孩子真实完成第 ' + gate + ' 天当天安排的课程后，**第二天**开放四科测评。'
        + (left == null ? '' : '当前进度是' + progressText + leftText + '，继续当日课程即可，不需要补历史日子。'),
      next: NEXT.lessons,
    });
  }

  /* ② 已到第 30 天，但当天课程还没完成：说明排课科目与缺口，完成后次日开放。 */
  if (sub === 'DAY30_NOT_COMPLETED') {
    const need = subjectNames(qual.day30_subjects);
    const missing = subjectNames(qual.day30_missing_subjects);
    return lock({}, {
      code: 'DAY30_NOT_COMPLETED', source,
      progressDay: day, gateDay: gate,
      day30Subjects: need, day30Missing: missing,
      title: '已到第 ' + gate + '/' + gate + ' 天 · 当天课程还没完成，' + name + '月测已锁定',
      reason: '第 ' + gate + ' 天安排的课程是' + (need ? '：' + need : '当天课程') + (missing ? '；还缺：' + missing : '')
        + '。这天的课程真实完成后，**第二天**开放四科月底测评。',
      next: NEXT.lessons,
    });
  }

  /* ③ 第 30 天已完成：明确写「明天开放」并给准确开放日期。 */
  if (sub === 'DAY30_DONE_UNLOCK_NEXT_DAY') {
    const unlock = unlockDateOf(qual);
    const done = ymd(qual.day30_done_on);
    return lock({}, {
      code: 'DAY30_DONE_UNLOCK_NEXT_DAY', source,
      progressDay: day, gateDay: gate, unlockOn: unlock, day30DoneOn: done,
      title: '第 ' + gate + '/' + gate + ' 天已完成 · ' + (unlock ? unlock + ' 开放四科月测' : '明天开放四科月测'),
      reason: '第 ' + gate + ' 天当天课程已完成' + (done ? '（完成日期 ' + done + '）' : '') + '；'
        + '按规则「完成后的第二天开放」，四科月测在 ' + (unlock || '次日') + ' 00:00（上海时间）开放。'
        + '在开放日之前刷新、重开或从主屏图标进入都不会提前放行。',
      next: NEXT.lessons,
    });
  }

  /* ④ 本轮**确实没有已发布卷**：这是唯一该说「尚未准备」的场景（老板 7696149446 第 4 条）。
     不按日历月份说无卷 —— 判定来自服务端轮次解析（r5_assessment_rounds），不是本机日历。 */
  if (sub === 'PAPER_NOT_PUBLISHED' || reason === 'PAPER_NOT_PUBLISHED') {
    const roundLabel = roundTextOf(qual);
    return lock({}, {
      code: 'PAPER_NOT_PUBLISHED', source, round: roundOf(qual),
      title: roundLabel + '测评卷尚未准备 · ' + name + '暂不能开考',
      reason: '这一轮 30 天学习周期还没有**已发布**的测评卷，所以现在没有卷可考。'
        + '这不是锁住孩子：完成 30/30 后一旦这一轮的卷真实制作并发布，入口会自动出现，'
        + '不需要补做历史课程、也不需要等某个日历月份。',
      next: NEXT.lessons,
    });
  }

  /* ④b 轮次在、但这一科没有卷：如实说缺这一科（不当成「资格没到」）。 */
  if (sub === 'PAPER_SUBJECT_MISSING' || reason === 'PAPER_SUBJECT_MISSING') {
    const roundLabel = roundTextOf(qual);
    return lock({}, {
      code: 'PAPER_SUBJECT_MISSING', source, round: roundOf(qual),
      title: roundLabel + '缺少' + name + '卷 · 该科暂不能开考',
      reason: '这一轮测评卷已发布，但' + name + '这一科还没有卷；其余科目不受影响。'
        + '请等这一科的卷发布后再来，不要用别的科目的成绩代替。',
      next: NEXT.lessons,
    });
  }

  /* ④c 旧版服务端仍按日历月份拦（HISTORY_MONTH_CLOSED / PAPER_MONTH_NOT_COMPLETION_MONTH）：
     老板 7696149446 第 3、5 条已废止这类日历护栏。这里**不放行**（服务端才是权威），
     只如实说明「这是旧口径回执」，避免让家长以为是孩子没学完。 */
  if (sub === 'PAPER_MONTH_NOT_COMPLETION_MONTH' || reason === 'HISTORY_MONTH_CLOSED') {
    return lock({}, {
      code: 'PAPER_MONTH_NOT_COMPLETION_MONTH', source,
      title: name + '月测已锁定 · 服务端返回旧日历口径',
      reason: '服务端仍在用「当前月 / 完成当月」这类日历范围判断（旧口径）。'
        + '按最新裁决，月测按学习周期轮次走、不再按日历月份，这一判定应当被移除；'
        + '在服务端口径更新前本页不会放行，也不会把它显示成「课程没学完」。',
      next: NEXT.retry,
    });
  }

  /* ⑤ 明确「读不到/无法证明」的几种：如实说读不到，不冒充课程未完成，也不放行。 */
  if (sub === 'PROGRESS_UNINITIALIZED' || sub === 'DAY30_PLAN_UNKNOWN' || sub === 'DAY30_EVIDENCE_INVALID') {
    const why = sub === 'PROGRESS_UNINITIALIZED' ? '这台设备还读不到孩子的学习进度日'
      : sub === 'DAY30_PLAN_UNKNOWN' ? '服务端没有第 ' + gate + ' 天的排课记录'
        : '第 ' + gate + ' 天的完成记录时间异常';
    return lock({}, {
      code: sub, source,
      title: name + '月测状态暂时无法确认',
      reason: why + '，因此无法判断是否已满足「完成第 ' + gate + ' 天」的条件。这不是「故意锁定」，'
        + '联网后重试即可；在确认之前不会放行。',
      next: NEXT.retry,
    });
  }

  /* ⑥ 未知 / 旧 reason：安全通用提示（保留旧口径的课程未完成措辞），绝不放行。 */
  const legacyCourseIncomplete = reason === 'COURSE_INCOMPLETE';
  return lock({}, {
    code: sub || reason || 'LOCK_UNKNOWN_REASON', source,
    level: legacyCourseIncomplete ? 'course-incomplete' : 'unknown-reason',
    title: name + '月测已锁定' + (sub || reason ? ' · ' + (sub || reason) : ''),
    reason: legacyCourseIncomplete
      ? '四科月底测评要求先完成当天的课程安排；完成后月测自动解锁，不需要刷新或清缓存。'
      : '服务端返回了本页还不认识的锁定原因（' + (sub || reason || '未提供') + '），'
        + '已按未解锁处理：联网后重新加载本页即可看到最新状态，未达条件时不会放行。',
    next: legacyCourseIncomplete ? NEXT.lessons : NEXT.retry,
  });
}

/**
 * 客户端保守推导（**只用于显示进度**）：仅当服务端回执缺失、且进度明确小于 30 时才给文案。
 * 进度 ≥30 时无法证明「第 30 天已完成」，一律返回 null → 上层用通用提示（不猜、不放行）。
 */
export function deriveProgressQual(progressDay, ctx = {}) {
  const d = intOf(progressDay);
  if (d == null || d < 1) return null;
  if (d >= GATE_DAY) return null;
  return {
    sub_reason: 'PROGRESS_NOT_30', reason: 'COURSE_INCOMPLETE',
    progress_day: d, remaining_days: GATE_DAY - d, gate_day: GATE_DAY,
    policy: 'PROGRAM_30DAY_GATE_V1', source: ctx.source || 'client_derived',
  };
}

function readJson(storage, key) {
  try {
    const raw = storage && storage.getItem ? storage.getItem(key) : null;
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

/**
 * 只读取证：服务端回执 > 桥接云端进度 > 没有。
 * 返回 {qual, source} 或 {qual:null, source:null}。任何异常都降级为 null（fail-closed 显示）。
 */
export function readThirtyDayQual(ctx = {}) {
  const win = ctx.win || (typeof window !== 'undefined' ? window : null);
  const storage = ctx.storage || (win && win.localStorage) || null;

  const injected = win && win.__V6_MONTHLY_QUAL__;
  if (injected && typeof injected === 'object') {
    return { qual: injected, source: injected.source || 'server' };
  }
  if (!storage) return { qual: null, source: null };

  const bridge = readJson(storage, 'v6-r5-bridge-status');
  let day = null;
  if (bridge && typeof bridge === 'object') {
    const at = Date.parse(bridge.at || '');
    // 只在 24h 内采信，过期就当没有（不拿旧进度冒充今天）。
    if (Number.isFinite(at) && Date.now() - at < 24 * 3600 * 1000) {
      day = intOf(bridge.authoritative_day);
      if (day == null) day = intOf(bridge.cloud_day);
    }
  }
  if (day == null) {
    const cache = readJson(storage, 'v6-r5-cloud-day-cache');
    if (cache && typeof cache === 'object') {
      const at = Date.parse(cache.fetched_at || '');
      if (Number.isFinite(at) && Date.now() - at < 12 * 3600 * 1000) day = intOf(cache.authoritative_day);
    }
  }
  const qual = deriveProgressQual(day, { source: 'client_derived' });
  return { qual, source: qual ? 'client_derived' : null };
}

/** 供入口卡/合并状态直接取一句话（无可用数据时返回 null，调用方保留既有文案）。 */
export function thirtyDayLine(ctx = {}) {
  const got = readThirtyDayQual(ctx);
  if (!got.qual) return null;
  const state = explainThirtyDayLock(got.qual, { source: got.source, subjectName: ctx.subjectName });
  if (!state.handled) return null;
  return Object.assign({ source: got.source, fullText: state.title + '｜' + state.reason }, state);
}

export const MONTHLY_30DAY_SUB_REASONS = [
  'PROGRESS_NOT_30', 'DAY30_NOT_COMPLETED', 'DAY30_DONE_UNLOCK_NEXT_DAY',
  'PROGRESS_UNINITIALIZED', 'DAY30_PLAN_UNKNOWN', 'DAY30_EVIDENCE_INVALID',
  'PAPER_MONTH_NOT_COMPLETION_MONTH',
  'PAPER_NOT_PUBLISHED',
  'PAPER_SUBJECT_MISSING',
];
