/**
 * AGO-WB-REAL-002 / MONTHLY-ENTRY-UX（2026-12-14）
 *
 * 授权依据：
 *   · SUPERVISOR-MONTHLY-NAV-OWNER-20261214 `7683947141`
 *     「进入四科月测中心后点击学科无反应…区分未登录/身份识别异常、课程未完成、已达标、加载失败及正常可进入，
 *       锁定卡片明确显示原因和下一步（继续原日课/现有登录入口/重试），不可无响应」
 *   · SUPERVISOR-OWNER-MONTHLY-NAV-20261214 `7683950865`
 *     「…当前点击拦截仅 preventDefault/stopImmediatePropagation，不能让家长区分原因…
 *       未解锁学科明确显示锁定而非看似可点击无响应」
 *
 * 本模块只补**说明层**，一行判定规则都不改：
 *   · 不新增身份来源（身份仍只来自 ensureFamilyIdForPage 的结果）；
 *   · 不改 mode/lock/enterNextMonthAllowed（放行仍由 monthly-nav-guard 逐链接判定）；
 *   · 不放宽课程完成闸门、不改 80% 阈值、不改成绩覆盖。
 *
 * 它做三件事：
 *   1) explainLock(ctx)：把「为什么不能进」翻译成一句人话 + 一个可点的下一步（纯函数，可单测）；
 *   2) paintCards：把每张学科卡片写成「锁定 + 原因」或「可进入」，让锁定**看起来**就是锁定；
 *   3) installLockNotice：在拦截发生的那一刻把原因显示出来（此前是静默 preventDefault）。
 */

import { explainThirtyDayLock } from './monthly-30day-lock.mjs';

const NAV_SEL = 'a[data-v6-nav],button[data-v6-nav]';

/** 身份失败码 → 人话（与 v6-family-identity 的码表一致；不新增码） */
const IDENTITY_TEXT = {
  NO_SESSION: { code: 'NO_SESSION', text: '这台设备还没有登录家长账号，所以读不到孩子的家庭身份。', next: 'login' },
  NO_MEMBER: { code: 'NO_MEMBER', text: '当前登录的账号不是这个家庭的成员（服务端拒绝）。', next: 'login' },
  IDENTITY_UNKNOWN: { code: 'IDENTITY_UNKNOWN', text: '身份校验出现无法归类的错误，已按未验证处理。', next: 'retry' },
  RESOLVER_FAILED: { code: 'RESOLVER_FAILED', text: '身份校验这一步没有跑成功（初始化失败）。', next: 'retry' },
  BOOT_IMPORT_FAILED: { code: 'BOOT_IMPORT_FAILED', text: '身份模块没有加载成功（页面脚本问题）。', next: 'retry' },
  NETWORK: { code: 'NETWORK', text: '暂时连不上服务器，无法核对家长账号。', next: 'retry' },
  SERVER: { code: 'SERVER', text: '服务器暂时不可用，无法核对家长账号。', next: 'retry' },
};

const NEXT = {
  login: { label: '去登录家长账号', href: './family-sync.html' },
  lessons: { label: '继续原日课', href: './index.html' },
  retry: { label: '重新加载本页', href: null },
};

/**
 * 纯判定：给定身份结果、初始化结果、本科目成绩状态，返回「可进入 / 为什么不能进 / 下一步」。
 * @param {{fam?:object, init?:object, paper?:object, subjectName?:string}} ctx
 */
export function explainLock(ctx = {}) {
  const fam = ctx.fam || null;
  const init = ctx.init || null;
  const name = ctx.subjectName || '该科';
  const paper = ctx.paper || null;

  // ① 身份：没识别到家庭 → 明确说「未登录/身份异常」，并给现有登录入口（不硬编码任何家庭）
  if (!fam || fam.ok !== true) {
    const code = (fam && (fam.code || (fam.unknownError ? 'IDENTITY_UNKNOWN' : null))) || 'NO_SESSION';
    const info = IDENTITY_TEXT[code] || IDENTITY_TEXT.IDENTITY_UNKNOWN;
    return {
      allowed: false, level: 'identity', code: info.code,
      title: '未识别家庭身份 · ' + name + '月测已锁定',
      reason: info.text + '月测成绩按家庭隔离，未确认身份时既不能开卷也不能读取成绩。',
      next: NEXT[info.next], subjectName: name,
    };
  }

  // ② 初始化/云端读取：失败就说失败，不冒充「课程未完成」
  if (!init || init.ok !== true) {
    const reason = (init && (init.reason || init.code)) || 'INIT_FAILED';
    return {
      allowed: false, level: 'init-failed', code: String(reason),
      title: name + '月测暂时读不到状态 · ' + reason,
      reason: '初始化没有成功，因此无法判断课程是否完成、成绩是否达标。（不是「故意锁定」）',
      next: NEXT.retry, subjectName: name,
    };
  }

  // ③ PROGRAM-30DAY-GATE 的三个人话提示（`7694467436` A 段）：
  //    PROGRESS_NOT_30 / DAY30_NOT_COMPLETED / DAY30_DONE_UNLOCK_NEXT_DAY，含未知/旧 reason 的安全兜底。
  //    只写文案，不放行：本分支返回的 state 恒为 allowed=false。
  const thirty = explainThirtyDayLock(ctx.qual, { subjectName: name, source: ctx.qualSource });
  if (thirty.handled) return thirty;

  // ④ 课程闸门：课程没完成 → 明确「先继续原日课」，绝不放行开卷
  const mode = (init.mode && init.mode.mode) || init.mode || 'LEARNING_DAY';
  const lock = (init.mode && init.mode.lock) || init.lock || {};
  const unlocked = lock.monthlyUnlocked === true || lock.locked === false || lock.reason === 'UNLOCKED';
  if (mode !== 'MONTHLY_ASSESSMENT' || !unlocked) {
    const missing = Array.isArray(lock.missingDays) ? lock.missingDays.length : null;
    return {
      allowed: false, level: 'course-incomplete', code: 'PREV_MONTH_COURSE_REMAINING',
      title: name + '月测已锁定 · 课程还没全部完成',
      reason: '四科月末测评要求本月该科排课日全部完成' + (missing ? '（还差 ' + missing + ' 天）' : '')
        + '。完成之后月测自动解锁，不需要刷新或清缓存。',
      next: NEXT.lessons, subjectName: name,
    };
  }

  // ⑤ 已达标：允许进，但只读查看（不覆盖已达标成绩）
  if (paper && paper.status === 'PASS') {
    return {
      allowed: true, level: 'passed', code: 'PASSED_VIEW_ONLY',
      title: name + '已达标（' + (paper.percentText || (paper.correct + '/' + paper.total)) + '）· 只读查看',
      reason: '再考不会降低已达标成绩，按既有「取最佳」规则保存。',
      next: { label: '查看成绩', href: './monthly-assessment.html?subject=' }, subjectName: name,
    };
  }

  // ⑥ 未达标 / 缺考：可进入重考或补考
  return {
    allowed: true, level: paper ? 'retest' : 'missing', code: paper ? 'BELOW_80' : 'NOT_SUBMITTED',
    title: name + (paper ? '未达 80% · 可重考' : '还没交卷 · 可以开始'),
    reason: paper
      ? '当前 ' + (paper.percentText || '') + '，四科各需 ≥80%。重考成绩按最高分保存。'
      : '本月的四科试卷已按真实课程准备好，可以现在开始。',
    next: { label: paper ? '进入重考' : '开始月测', href: './monthly-assessment.html?subject=' },
    subjectName: name,
  };
}

/** 把状态写进卡片：锁定 = 灰掉 + 明确写「已锁定」，可进入 = 蓝色按钮 */
export function paintCard(card, state) {
  if (!card) return null;
  const link = card.querySelector('a[data-v6-nav="monthly"]');
  const badge = card.querySelector('[data-v6-card-badge]');
  const note = card.querySelector('[data-v6-card-note]');
  card.setAttribute('data-v6-card-state', state.level);
  card.setAttribute('data-v6-card-allowed', state.allowed ? '1' : '0');
  if (badge) badge.textContent = state.allowed ? '✅ 可进入' : '🔒 已锁定';
  if (note) note.textContent = state.allowed ? state.reason : (state.title + '｜' + state.reason);
  if (link) {
    link.setAttribute('aria-disabled', state.allowed ? 'false' : 'true');
    link.setAttribute('data-v6-lock-code', state.code);
    const label = state.allowed ? (state.level === 'passed' ? '查看月测试卷' : '进入月测') : '🔒 暂不可进入（看下方原因）';
    link.textContent = label;
    link.style.cssText = state.allowed
      ? ''
      : 'background:#dbe7f0;color:#5c7688;border:1px dashed #9fb6c6';
  }
  return state;
}

function noticeNode(doc, state) {
  let el = doc.getElementById('v6MonthlyLockNotice');
  if (!el) {
    el = doc.createElement('div');
    el.id = 'v6MonthlyLockNotice';
    el.setAttribute('role', 'alertdialog');
    el.style.cssText = 'position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom,0px));'
      + 'transform:translateX(-50%);width:min(92vw,460px);z-index:2147483600;background:#fff;color:#173c55;'
      + 'border:2px solid #f0b45c;border-radius:16px;padding:14px 15px;box-shadow:0 10px 30px #0b233455;'
      + 'font:inherit;line-height:1.6';
    doc.body.append(el);
  }
  el.replaceChildren();
  const h = doc.createElement('div');
  h.style.cssText = 'font-weight:900;margin:0 0 6px';
  h.textContent = state.title;
  const p = doc.createElement('p');
  p.style.cssText = 'margin:0 0 10px;font-size:14px;color:#3b5f76';
  p.textContent = state.reason;
  el.append(h, p);
  if (state.next) {
    const n = state.next.href ? doc.createElement('a') : doc.createElement('button');
    n.textContent = state.next.label;
    n.style.cssText = 'display:inline-block;margin-right:8px;padding:9px 13px;border-radius:12px;border:1px solid #52b4dc;'
      + 'background:#eaf8ff;color:#154a82;font-weight:800;text-decoration:none;cursor:pointer';
    if (state.next.href) { n.href = state.next.href; n.setAttribute('data-v6-next', state.level); }
    else n.addEventListener('click', () => { try { doc.defaultView.location.reload(); } catch (e) { /* ignore */ } });
    el.append(n);
  }
  const close = doc.createElement('button');
  close.type = 'button';
  close.textContent = '知道了';
  close.style.cssText = 'padding:9px 13px;border-radius:12px;border:1px solid #cfdde7;background:#f6fafd;color:#43606f;font-weight:700';
  close.addEventListener('click', () => el.remove());
  el.append(close);
  return el;
}

/**
 * 在拦截发生的那一刻把原因显示出来（此前是静默 preventDefault）。
 * 必须在 monthly-nav-guard 之前安装：guard 用 stopImmediatePropagation，后装的监听收不到事件。
 * 本函数只负责「解释 + 展示」，仍然不改变任何放行判定（不 preventDefault、不导航）。
 */
export function installLockNotice({ doc, getState } = {}) {
  if (!doc || typeof doc.addEventListener !== 'function') return { dispose() {} };
  const handler = (ev) => {
    let el = ev.target;
    while (el && el !== doc && !(el.getAttribute && el.getAttribute('data-v6-nav'))) el = el.parentElement || null;
    if (!el || !el.getAttribute || !el.getAttribute('data-v6-nav')) return;
    const key = ev.type === 'keydown' ? ev.key : null;
    if (ev.type === 'keydown' && !(key === 'Enter' || key === ' ' || key === 'Spacebar')) return;
    const allowed = el.getAttribute('data-v6-nav-allowed');
    if (allowed === '1') { const old = doc.getElementById('v6MonthlyLockNotice'); if (old) old.remove(); return; }
    const state = getState ? getState(el) : null;
    if (!state || state.allowed !== false) return;
    noticeNode(doc, state);
  };
  doc.addEventListener('click', handler, true);
  doc.addEventListener('keydown', handler, true);
  return { dispose() { doc.removeEventListener('click', handler, true); doc.removeEventListener('keydown', handler, true); } };
}

export const MONTHLY_LOCK_API = 'v6-monthly-lock-notice-v1';
