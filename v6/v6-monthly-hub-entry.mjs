/**
 * AGO-WB-REAL-002 / MONTHLY-80 / 2026-12-10 — V6 首页真实入口（隔离候选）
 *
 * 响应 SUPERVISOR 7574844924（2026-12-10T04:17:41Z）：
 *   「未见实际 next-month 导航 / 原流程 gate 的权威接线改动；英语原页及入口主流程文件不在本次变更中。
 *     请最小修复/证明实际 V6 首页→月测中心→四科原卷→补测→下月入口及直接 URL 均共享 80% 判定。」
 *
 * 本模块只做两件事，且都在**真实入口页 index.html** 内运行：
 *   1) 月测入口**并入 V6 既有底部导航**（`nav.tabs` 第 4 个 tab，与「首页/测评/成长中心」同一容器、
 *      同一套按钮样式与点击语义），不再使用右下角浮动胶囊 —— 响应 SUPERVISOR-CLOSEOUT-20261210
 *      7578962602「将月测入口并入现有 V6 正常导航/视觉风格，避免浮动胶囊遮挡」。
 *      状态仍直接读真实 core 的月测记录（不写任何记录），但只落在 tab 的 title/data 属性上，不占版面；
 *   2) `index.html?nextMonth=YYYY-MM` 直接 URL 的下月准入校验：与 hub 用同一份 monthly80Decision，
 *      不放行就不给任何下月内容（fail-closed），并明确显示拒绝原因。
 *
 * 不写学习记录 / 不改 80% 日闸门 / 不改周测取最佳 / 不改成绩覆盖 / 不做部署。
 * 下月（2026-12）课表在 V6 尚未配置：即使闸门放行，本模块也如实说明「课表未配置」，不伪造内容。
 */
import { evaluatePapers, monthly80Decision, MONTHLY_80_RULE } from './monthly-80-gate.mjs';

const C = () => (typeof window !== 'undefined' ? window.V6MonthlyAssessment : null);
const D = () => (typeof window !== 'undefined' ? window.V6_MONTHLY_DATA : null);
const S = () => (typeof window !== 'undefined' ? window.V6_NOV_SCHEDULE : null);
const fid = () => {
  try { return window.localStorage.getItem('v6-family-id') || null; } catch (e) { return null; }
};

export function nextMonthOf(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]);
  return mo === 12 ? (y + 1) + '-01' : y + '-' + String(mo + 1).padStart(2, '0');
}

/** 唯一判定：真实 core 状态 + 真实月测记录 + MONTHLY-80 阈值。 */
export function monthlyGateStatus() {
  const c = C(), d = D(), s = S();
  const family = fid();
  const month = (d && d.month) || '2026-11';
  if (!c) return { ok: false, reason: 'CORE_MISSING', family, month };
  if (!family) return { ok: false, reason: 'FAMILY_ID_REQUIRED', family, month };
  const papers = evaluatePapers(c, { storage: window.localStorage, familyId: family, month });
  const comp = c.allSubjectsComplete(c.readV6State(window.localStorage), s);
  const decision = monthly80Decision({ courseComplete: comp.complete === true, papers, nextMonth: nextMonthOf(month) });
  return { ok: papers.ok === true, reason: decision.reason, family, month, papers, decision,
    courseComplete: comp.complete === true, threshold: MONTHLY_80_RULE.paperThreshold,
    thresholdSource: MONTHLY_80_RULE.decision };
}

/**
 * SUPERVISOR-1620 `7648108167`（真实入口）：首页现在也加载 `v6-family-boot.js`，而它是**异步**解析
 * （在线校验完成后才写 `v6-family-id`）。本模块原先在 DOMContentLoaded 立刻算闸门，会在身份尚未写入时
 * 得到 `FAMILY_ID_REQUIRED` —— 那是「时序假失败」，不是真实拒绝。这里等身份 Promise（有上限），
 * 仍然 fail-closed：超时/失败就按未识别身份放行不了任何下月内容。
 * 不新增身份来源，不改任何判定规则。
 */
async function waitIdentity(ms = 8000) {
  const ready = (typeof window !== 'undefined') ? window.__V6_FAMILY_READY__ : null;
  if (!ready || typeof ready.then !== 'function') {
    return { present: false, reason: 'NO_BOOT' };
  }
  const raced = await Promise.race([
    ready.then((v) => ({ resolved: true, value: v === undefined ? null : v })).catch((e) => ({ resolved: false, error: String(e && e.message || e) })),
    new Promise((r) => setTimeout(() => r({ resolved: false, timeout: true }), ms)),
  ]);
  return { present: true, ...raced };
}

/**
 * SUPERVISOR-1419 `7646214181`「首页恢复时读云端 best」在 **index 真实入口** 上一直没接线：
 * 上一版只有 hub（monthly-assessment-hub.html）会镜像云端最高分，首页只读本机键。
 * 后果（本轮 E11 实测）：另一台设备孩子刚考完 20/20，直接打开首页仍显示「英语未达 80%」，
 * 必须先进一次月测中心才会刷新。
 *
 * 这里复用 **hub 完全相同的模块与开关**（`__V6_ASSESSMENT_RPC__`，默认关闭 → 生产零请求），
 * 不新写一套同步逻辑；失败不伪成功：读取失败就保持本机既有成绩，判定照旧 fail-closed。
 */
async function restoreBestBeforeGate(familyId) {
  if (!familyId || typeof globalThis === 'undefined' || globalThis.__V6_ASSESSMENT_RPC__ !== true) {
    return { attempted: false, reason: 'FLAG_OFF' };
  }
  const month = (D() && D().month) || '2026-11';
  try {
    const rpcMod = await import('./r5/assessment-page-rpc.mjs');
    // 首页 best 与月测页/ hub 同一条已验证 auth 入口（真实 CloudBase 会话 + 成员表 RLS）。
    const pa = await rpcMod.ensurePageAuth().catch(() => null);
    if (!pa || pa.ok !== true) {
      return { attempted: true, month, ok: false, status: 'NO_AUTH', authCode: (pa && pa.code) || null };
    }
    const r = await rpcMod.restoreMonthlyBest({ familyId, month });
    return { attempted: true, month, ok: !!(r && r.ok), status: r && r.status ? r.status : null,
      restored: r && r.restored !== undefined ? r.restored : null };
  } catch (e) {
    return { attempted: true, month, ok: false, status: 'RESTORE_THREW', error: String((e && e.message) || e) };
  }
}

/* ---------------- 1) 入口：底部导航 tab + 成长中心文档流卡片（均非浮动） ---------------- */
function mountNavTab() {
  const nav = document.querySelector('nav.tabs');
  if (!nav) return null;
  const exist = nav.querySelector('[data-v6-nav="monthly"]');
  if (exist) return { nav, btn: exist };
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.dataset.tab = 'monthly';
  btn.setAttribute('data-v6-nav', 'monthly');
  btn.textContent = '📝 月末';
  btn.title = '四科月末测评中心';
  // 只挂自己的点击：不进入 index.html 的 openScreen 分支（该分支只认 home/assessment/growth）。
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    window.location.href = './monthly-assessment-hub.html';
  });
  nav.append(btn);
  return { nav, btn };
}

/**
 * 成长中心文档流卡片：复用页面既有内联横幅配色（#eaf7ff / #9bd5f1 / #1c5b8b / 13px 圆角），
 * 位置在插画版式下方、导出按钮上方，随页面滚动，**不 fixed、不遮插画**。
 * 说明：首页/成长中心处于 body.art-mode 时 CSS 会隐藏 nav.tabs（插画自带 3 个 image-tab），
 * 所以只加 tab 在真机上看不见；卡片才是这两屏上真实可见、可点的入口。
 */
function mountGrowthCard() {
  if (document.getElementById('v6MonthlyEntryCard')) return document.getElementById('v6MonthlyEntryCard');
  const anchor = document.getElementById('englishMonthlyGrowth');
  const sec = document.getElementById('growth');
  if (!anchor || !sec) return null;
  const card = document.createElement('div');
  card.id = 'v6MonthlyEntryCard';
  card.style.cssText = 'margin:10px 15px 0;padding:11px;background:#eaf7ff;border:2px solid #9bd5f1;'
    + 'border-radius:13px;color:#1c5b8b;font-weight:800;text-align:center;line-height:1.55';
  const line = document.createElement('div');
  line.id = 'v6MonthlyEntryStatus';
  line.textContent = '四科月末测评中心 · 状态读取中…';
  const go = document.createElement('a');
  go.id = 'v6MonthlyEntryLink';
  go.href = './monthly-assessment-hub.html';
  go.setAttribute('data-v6-entry', 'monthly-hub');
  go.style.cssText = 'display:inline-block;margin-top:7px;padding:10px 16px;border-radius:12px;'
    + 'border:1px solid #52b4dc;background:#fff;color:#154a82;font-weight:800;text-decoration:none';
  go.textContent = '进入四科月末测评中心 →';
  card.append(line, go);
  anchor.insertAdjacentElement('afterend', card);
  return card;
}

function paintTabState(st) {
  const btn = document.querySelector('nav.tabs [data-v6-nav="monthly"]');
  const line = document.getElementById('v6MonthlyEntryStatus');
  const reason = (st && st.ok === false) ? (st.reason || 'CORE_MISSING')
    : (st && st.decision && !st.decision.allowed ? st.decision.reason : 'ALLOWED');
  const label = (!st || st.ok === false)
    ? (st && st.reason === 'FAMILY_ID_REQUIRED'
      ? '未识别家庭身份：月测成绩不读取、不放行下月'
      : '四科月测状态不可读（' + reason + '）')
    : (() => {
      const passed = (st.papers && st.papers.passed) || [];
      return '四科达标 ' + passed.length + '/4 · ' + (st.decision.allowed
        ? '可进入 ' + st.decision.nextMonth
        : ({ MONTHLY_SUBJECT_BELOW_80: '有科目 <80%', MONTHLY_PAPER_MISSING: '有科目未交卷',
          PREV_MONTH_COURSE_REMAINING: '课程未完成', NO_NEXT_MONTH: '无下月' }[st.decision.reason] || st.decision.reason));
    })();
  if (btn) {
    btn.setAttribute('data-v6-monthly-state', reason);
    btn.title = label;
  }
  if (line) {
    line.setAttribute('data-v6-monthly-state', reason);
    line.textContent = '📝 四科月末测评中心 · ' + label;
  }
}

/* ---------------- 2) 下月直接 URL 校验 ---------------- */
function renderNextMonthLanding(target) {
  const st = monthlyGateStatus();
  const banner = document.createElement('div');
  banner.id = 'v6NextMonthLanding';
  banner.style.cssText = 'position:fixed;inset:0;z-index:2147482100;background:#0b2334f2;color:#eaf6ff;'
    + 'display:flex;align-items:center;justify-content:center;padding:18px;font:inherit';
  const card = document.createElement('div');
  card.style.cssText = 'max-width:520px;background:#ffffff;color:#173c55;border-radius:20px;padding:20px;'
    + 'box-shadow:0 12px 40px #00000055;line-height:1.7';
  const h = document.createElement('h2');
  h.style.cssText = 'margin:0 0 8px;font-size:19px';
  const p = document.createElement('p');
  p.style.cssText = 'margin:0 0 12px';
  const back = document.createElement('a');
  back.href = './monthly-assessment-hub.html';
  back.textContent = '返回月测中心';
  back.style.cssText = 'display:inline-block;border-radius:12px;background:#187cb2;color:#fff;padding:10px 14px;'
    + 'font-weight:800;text-decoration:none';

  if (!st.ok) {
    h.textContent = '下月入口已锁定（fail-closed）';
    p.textContent = '无法读取四科月测状态：' + (st.reason || 'UNKNOWN') + '。直接输入下月地址不放行。';
    banner.append(card); card.append(h, p, back); document.body.append(banner);
    window.__V6_M80_ENTRY__ = { api: 'monthly-80-entry', target, status: st, blocked: true };
    return window.__V6_M80_ENTRY__;
  }
  if (!st.decision.allowed) {
    h.textContent = '下月入口已锁定 · 四科 80% 闸门未通过';
    p.textContent = '目标月份 ' + target + '；当前不满足下月准入：'
      + ({ PREV_MONTH_COURSE_REMAINING: '上月课程还有未完成课次',
        MONTHLY_SUBJECT_BELOW_80: '以下科目未达 80%：' + st.decision.belowSubjects.join('、'),
        MONTHLY_PAPER_MISSING: '以下科目未交卷：' + st.decision.missingSubjects.join('、'),
        MONTHLY_PAPER_UNREADABLE: '有科目成绩无法解析',
        NO_NEXT_MONTH: '没有配置下一个月份' }[st.decision.reason] || st.decision.reason)
      + '。直接输入地址同样不放行。';
    banner.append(card); card.append(h, p, back); document.body.append(banner);
    window.__V6_M80_ENTRY__ = { api: 'monthly-80-entry', target, status: st, blocked: true };
    return window.__V6_M80_ENTRY__;
  }
  // 放行：如实说明 12 月课表在 V6 尚未配置，不伪造下月内容。
  h.textContent = '已通过四科 80% 闸门 · ' + st.decision.nextMonth;
  p.textContent = '四科月测均 ≥' + (MONTHLY_80_RULE.paperThreshold * 100) + '%（'
    + (st.papers.passed || []).join('、') + '），课程已全部完成，准入判定为 ALLOWED。'
    + '说明：V6 当前只配置了 ' + st.month + ' 课表，下月课表尚未提供，因此本页不渲染任何下月课程内容——'
    + '需主管裁定下月课表后才有内容可学。本页不做跳转、不写记录。';
  banner.append(card); card.append(h, p, back); document.body.append(banner);
  window.__V6_M80_ENTRY__ = { api: 'monthly-80-entry', target, status: st, blocked: false };
  return window.__V6_M80_ENTRY__;
}

async function boot() {
  if (typeof document === 'undefined') return;
  const identity = await waitIdentity();
  const bestRestore = await restoreBestBeforeGate(fid());
  const params = new URLSearchParams(location.search);
  const target = params.get('nextMonth');
  const mounted = mountNavTab();
  const card = mountGrowthCard();
  const st = monthlyGateStatus();
  paintTabState(st);
  window.__V6_M80_ENTRY__ = { api: 'monthly-80-entry-v2', target: target || null, status: st,
    bestRestore,
    identity: { bootPresent: identity.present, resolved: !!identity.resolved,
      familyPresent: !!fid(), timeout: !!identity.timeout, error: identity.error || null,
      code: (st && st.reason) || null },
    mounted: !!mounted, cardMounted: !!card,
    entryMode: 'bottom-nav-tab+growth-inline-card', fixedNodes: document.querySelectorAll('#v6MonthlyHubEntry').length,
    blocked: target ? undefined : null };
  if (target) {
    // 只允许「配置月份的下一月」；其他月份直接拒绝，不猜。
    const expect = st.ok ? nextMonthOf(st.month) : null;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(target) || (expect && target !== expect)) {
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;inset:0;z-index:2147482100;background:#0b2334f2;color:#fff;'
        + 'display:flex;align-items:center;justify-content:center;padding:20px;text-align:center;font:inherit';
      box.textContent = '下月月份非法或被拒绝：' + target + '（期望 ' + (expect || '无法判定') + '）。';
      document.body.append(box);
      window.__V6_M80_ENTRY__ = { api: 'monthly-80-entry', target, status: st, blocked: true,
        reason: 'MONTH_NOT_ALLOWED' };
      return;
    }
    renderNextMonthLanding(target);
  }
}

if (typeof document !== 'undefined') {
  const start = () => { Promise.resolve(boot()).catch(() => { /* 失败即关闭，不抛到页面 */ }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}

export const ENTRY_API = 'v6-monthly-hub-entry-v1';
