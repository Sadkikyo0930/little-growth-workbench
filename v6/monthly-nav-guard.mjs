/**
 * AGO-WB-REAL-002 / REVIEW-J / P0-2 — V6 月测【逐链接键鼠导航闸门】浏览器模块（候选，未合并 main）
 *
 * 响应 SUPERVISOR REVIEW-J 7503080900 第 2 项：
 *   「a.disabled 非原生禁用，pointerEvents 不能防键盘，成功释放也不能等同业务解锁。
 *     按实际 mode/lock/enterNextMonthAllowed 逐链接授权」。
 *
 * 真实缺口（本模块修复）：
 *   - 此前 gate.release() 无条件放行所有 .primary；只要渲染成功，所有月测/下月/补课链接都可点。
 *     但业务上是否可进入取决于 init 的 mode/lock/enterNextMonthAllowed，release ≠ 业务解锁。
 *   - <a> 不支持原生 disabled；即便设 el.disabled=true，键盘 Tab+Enter 仍触发导航；
 *     pointer-events:none 只挡鼠标点击，挡不住键盘。必须用捕获期 click + keydown 双通道拦截。
 *
 * 设计：
 *   installNavGuard({doc, decide}) → { authorize(initResult), state(), dispose() }
 *   - 捕获期在 document 上监听 click / keydown（capture=true），对带 data-v6-nav 的链接判定；
 *   - decide(link, ctx) 由调用方按业务状态返回 true/false（逐链接授权，单一来源）；
 *   - 禁止时 preventDefault + stopPropagation，鼠标与键盘（Enter/Space）都拦；
 *   - authorize(initResult) 重算每个链接的 aria-disabled/data-nav-allowed，成功也不等于全放行。
 *   零 node 内置依赖，浏览器可直接 import；Node 侧用注入 doc 跑同一份逻辑。
 *   不变量：80% 日闸门、最佳成绩覆盖、月测阈值（未定）全部沿用真实 core，不改。
 */

const NAV_SEL = 'a[data-v6-nav],button[data-v6-nav]';
const isNav = el => !!(el && el.getAttribute && el.getAttribute('data-v6-nav'));

/** 默认业务判定：严格按 mode/lock/enterNextMonthAllowed 逐链接授权。 */
export function defaultNavDecision(link, ctx) {
  const kind = String(link.getAttribute && link.getAttribute('data-v6-nav') || '');
  const init = ctx.init || {};
  if (init.ok !== true) return false;                       // fail-closed
  const mode = (init.mode && init.mode.mode) || init.mode || 'LEARNING_DAY';
  const lock = init.mode && init.mode.lock || init.lock || {};
  const enter = init.enterNextMonthAllowed === true;
  // REVIEW-M 7513762717 真实缺陷修正：core 的 assessmentDayLocked 返回 locked，不是 monthlyUnlocked；
  // 旧判定 lock.monthlyUnlocked === true 恒为 undefined → 月测/学习链接永远不可点。
  // 这里归一真实字段（不改任何业务条件）。
  const unlocked = lock.monthlyUnlocked === true || lock.locked === false || lock.reason === 'UNLOCKED';
  switch (kind) {
    case 'makeup':      return true;                         // 补课链接：init 成功后可进入（作答仍走 80% 闸门）
    case 'monthly':     return mode === 'MONTHLY_ASSESSMENT' && unlocked;
    case 'weekly':      return mode === 'WEEKLY_EXAM';
    case 'next-month':  return enter === true;               // 仅跨月全部完成 + 四科月底卷全部交卷后开放
    case 'learning':    return mode !== 'MONTHLY_ASSESSMENT' || unlocked;
    default:            return false;                        // 未知标记一律拒绝
  }
}

export function installNavGuard({ doc, decide = defaultNavDecision } = {}) {
  if (!doc || typeof doc.addEventListener !== 'function') {
    return { authorize: () => ({}), state: () => ({}), dispose: () => {}, blocked: 0 };
  }
  let ctx = { init: { ok: false } };
  const links = () => (typeof doc.querySelectorAll === 'function' ? Array.from(doc.querySelectorAll(NAV_SEL)) : []);

  const onActivate = (kind) => (ev) => {
    // 找到事件路径上带 data-v6-nav 的链接（兼容子元素触发）
    let el = ev.target;
    while (el && el !== doc && !isNav(el)) el = el.parentElement || null;
    if (!isNav(el)) return;
    const key = ev.key;
    if (kind === 'key' && !(key === 'Enter' || key === ' ' || key === 'Spacebar')) return;
    const allowed = decide(el, ctx) === true;
    if (!allowed) {
      ev.preventDefault && ev.preventDefault();
      ev.stopImmediatePropagation && ev.stopImmediatePropagation();
      el.setAttribute && el.setAttribute('data-v6-nav-blocked', kind);
    } else {
      el.removeAttribute && el.removeAttribute('data-v6-nav-blocked');
    }
  };
  const clickHandler = onActivate('click');
  const keyHandler = onActivate('key');
  doc.addEventListener('click', clickHandler, true);
  doc.addEventListener('keydown', keyHandler, true);

  return {
    /** init 完成后重算每个链接的业务授权（成功也不等于全放行）。 */
    authorize(initResult) {
      ctx = { init: initResult || { ok: false } };
      const stateMap = {};
      for (const el of links()) {
        const kind = el.getAttribute('data-v6-nav');
        const allowed = decide(el, ctx) === true;
        stateMap[kind + ':' + (el.getAttribute('href') || el.textContent || '')] = allowed;
        el.setAttribute && el.setAttribute('data-v6-nav-allowed', allowed ? '1' : '0');
        el.setAttribute && el.setAttribute('aria-disabled', allowed ? 'false' : 'true');
        if (!allowed) el.setAttribute && el.setAttribute('data-v6-nav-blocked', 'auth');
        else el.removeAttribute && el.removeAttribute('data-v6-nav-blocked');
      }
      return stateMap;
    },
    /** 供测试的只读判定入口：模拟某链接在当前 ctx 下是否被授权。 */
    permits(el) { return decide(el, ctx) === true; },
    state() { return { init: ctx.init, links: links().map(el => ({
      nav: el.getAttribute && el.getAttribute('data-v6-nav'),
      allowed: el.getAttribute && el.getAttribute('data-v6-nav-allowed'),
    })) }; },
    dispose() {
      doc.removeEventListener && doc.removeEventListener('click', clickHandler, true);
      doc.removeEventListener && doc.removeEventListener('keydown', keyHandler, true);
    },
  };
}

export const NAV_GUARD_API = 'v6-monthly-nav-guard-v1';
