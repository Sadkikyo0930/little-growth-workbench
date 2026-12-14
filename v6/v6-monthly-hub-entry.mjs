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
import { thirtyDayLine } from './monthly-30day-lock.mjs';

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

/* ---------------- 1) 入口：底部导航「测评」页内的月测卡片（2026-12-14 老板真机反馈） ----------------
 * SUPERVISOR-OWNER-MONTHLY-TAB-20261214 `7683883662`：
 *   「四科月测入口错误地放在成长中心底部，应放在底部导航『测评』页，与周测同页、清晰区分周测/月底测评。
 *     月测入口从成长中心移至测评页，取消重复的独立英语月末入口…成长中心保持学习统计、成绩导出与备份恢复。」
 * 因此：
 *   · 不再往 nav.tabs 塞第 4 个 tab（那是第三个重复入口）；
 *   · 卡片改挂 #assessment（测评屏）顶部，紧邻周测/知识岛区域，随页面滚动、不 fixed；
 *   · 卡片文案把「周测（周日 · 每科 6 题）」与「月底测评（月末 · 每科 20 题 · 各 ≥80%）」写清楚。
 * 不放宽任何闸门：卡片只是导航入口，是否可点仍由 hub/guard 的真实身份与课程完成判定决定。
 */
function mountAssessmentCard() {
  const exist = document.getElementById('v6MonthlyEntryCard');
  if (exist) return exist;
  const sec = document.getElementById('assessment');
  if (!sec) return null;
  // 必须挂在 .main **之外**：#assessment.clean-art-ready > .main{display:none} 是既有规则，
  // 挂进去等于在真机上看不见（本轮实测 getBoundingClientRect 高度 0）。
  const anchor = null;
  const card = document.createElement('div');
  card.id = 'v6MonthlyEntryCard';
  card.style.cssText = 'margin:12px;padding:12px 13px;background:#eaf7ff;border:2px solid #9bd5f1;'
    + 'border-radius:14px;color:#1c5b8b;font-weight:800;line-height:1.6';
  const title = document.createElement('div');
  title.style.cssText = 'font-size:15px';
  title.textContent = '📝 月底测评（四科 · 与周测分开）';
  const diff = document.createElement('div');
  diff.style.cssText = 'font-size:12.5px;font-weight:600;color:#3f6d8b;margin:3px 0 2px';
  diff.textContent = '周测：每周日四科各 6 题；月底测评：月末四科各 20 题，四科各需 ≥80% 才进下月。';
  const line = document.createElement('div');
  line.id = 'v6MonthlyEntryStatus';
  line.textContent = '状态读取中…';
  line.style.cssText = 'font-size:13.5px';
  const go = document.createElement('a');
  go.id = 'v6MonthlyEntryLink';
  go.href = './monthly-assessment-hub.html';
  go.setAttribute('data-v6-entry', 'monthly-hub-in-assessment');
  go.style.cssText = 'display:inline-block;margin-top:7px;padding:10px 16px;border-radius:12px;'
    + 'border:1px solid #52b4dc;background:#fff;color:#154a82;font-weight:800;text-decoration:none';
  go.textContent = '进入四科月末测评中心 →';
  card.append(title, diff, line, go);
  sec.insertBefore(card, sec.firstChild);
  return card;
}

function paintTabState(st) {
  const btn = null;   // 2026-12-14：入口已并入「测评」页，不再有额外导航 tab
  const line = document.getElementById('v6MonthlyEntryStatus');
  // `7694467436` A 段：30/30 门槛的三个人话提示（进度 X/30、还差 Y 天；第 30 天未完/已完成次日开）。
  // 只影响**这一行文案**，不参与 monthlyGateStatus 的放行判定（可点与否仍由 guard / 80% 判定决定）。
  const thirty = thirtyDayLine({ subjectName: '四科' });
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
    if (thirty && thirty.allowed !== true) {
      // 30/30 门槛说明优先于「课程未完成」的笼统措辞；原因写进 title，正文保持一行可读。
      line.setAttribute('data-v6-monthly-sub-reason', thirty.code);
      line.setAttribute('data-v6-monthly-source', thirty.source || 'unknown');
      line.title = thirty.reason || '';
      line.textContent = '📝 四科月末测评中心 · ' + thirty.title;
    } else {
      line.removeAttribute('data-v6-monthly-sub-reason');
      line.removeAttribute('data-v6-monthly-source');
      line.removeAttribute('title');
      line.textContent = '📝 四科月末测评中心 · ' + label;
    }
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
  const mounted = null;                 // 不再有底部导航第 4 个 tab
  const card = mountAssessmentCard();   // 入口卡片：测评屏顶部
  const st = monthlyGateStatus();
  paintTabState(st);
  window.__V6_M80_ENTRY__ = { api: 'monthly-80-entry-v2', target: target || null, status: st,
    bestRestore,
    identity: { bootPresent: identity.present, resolved: !!identity.resolved,
      familyPresent: !!fid(), timeout: !!identity.timeout, error: identity.error || null,
      code: (st && st.reason) || null },
    mounted: !!mounted, cardMounted: !!card,
    thirtyDay: thirtyDayLine({ subjectName: '四科' }),
    entryMode: 'assessment-inline-card', fixedNodes: document.querySelectorAll('#v6MonthlyHubEntry').length,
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

export const ENTRY_API = 'v6-monthly-hub-entry-v2';
