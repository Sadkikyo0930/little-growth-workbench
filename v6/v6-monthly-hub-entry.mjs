/**
 * AGO-WB-REAL-002 / MONTHLY-80 / 2026-12-10 — V6 首页真实入口（隔离候选）
 *
 * 响应 SUPERVISOR 7574844924（2026-12-10T04:17:41Z）：
 *   「未见实际 next-month 导航 / 原流程 gate 的权威接线改动；英语原页及入口主流程文件不在本次变更中。
 *     请最小修复/证明实际 V6 首页→月测中心→四科原卷→补测→下月入口及直接 URL 均共享 80% 判定。」
 *
 * 本模块只做两件事，且都在**真实入口页 index.html** 内运行：
 *   1) 首页右下角「四科月末测评中心」入口，状态直接读真实 core 的月测记录（不写任何记录）；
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

/* ---------------- 1) 首页入口 ---------------- */
function mountEntry() {
  if (document.getElementById('v6MonthlyHubEntry')) return null;
  const box = document.createElement('div');
  box.id = 'v6MonthlyHubEntry';
  box.style.cssText = 'position:fixed;right:10px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:2147482000;'
    + 'display:flex;flex-direction:column;align-items:flex-end;gap:4px;font:inherit';

  const status = document.createElement('div');
  status.id = 'v6MonthlyHubStatus';
  status.style.cssText = 'max-width:240px;padding:6px 9px;border-radius:11px;background:#fffffff2;color:#14587f;'
    + 'font-size:12px;font-weight:800;line-height:1.5;box-shadow:0 3px 12px #173b5c33;text-align:right';
  status.textContent = '四科月测状态读取中…';

  const link = document.createElement('a');
  link.id = 'v6MonthlyHubLink';
  link.href = './monthly-assessment-hub.html';
  link.setAttribute('data-v6-entry', 'monthly-hub');
  link.style.cssText = 'display:inline-block;border-radius:14px;background:linear-gradient(120deg,#187cb2,#3fa07f);'
    + 'color:#fff;padding:11px 14px;font-weight:900;text-decoration:none;box-shadow:0 5px 16px #14618f44';
  link.textContent = '🏁 四科月末测评中心';

  box.append(status, link);
  document.body.append(box);
  return { box, status, link };
}

function paintStatus(st) {
  const el = document.getElementById('v6MonthlyHubStatus');
  if (!el) return;
  if (!st || st.ok === false) {
    el.textContent = st && st.reason === 'FAMILY_ID_REQUIRED'
      ? '未识别家庭身份：月测成绩不读取、不放行下月'
      : '四科月测状态不可读（' + ((st && st.reason) || 'CORE_MISSING') + '）';
    return;
  }
  const passed = (st.papers && st.papers.passed) || [];
  const line = '四科达标 ' + passed.length + '/4 · ' + (st.decision.allowed
    ? '可进入 ' + st.decision.nextMonth
    : ({ MONTHLY_SUBJECT_BELOW_80: '有科目 <80%', MONTHLY_PAPER_MISSING: '有科目未交卷',
      PREV_MONTH_COURSE_REMAINING: '课程未完成', NO_NEXT_MONTH: '无下月' }[st.decision.reason] || st.decision.reason));
  el.textContent = line;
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

function boot() {
  if (typeof document === 'undefined') return;
  const params = new URLSearchParams(location.search);
  const target = params.get('nextMonth');
  const mounted = mountEntry();
  const st = monthlyGateStatus();
  paintStatus(st);
  window.__V6_M80_ENTRY__ = { api: 'monthly-80-entry', target: target || null, status: st,
    mounted: !!mounted, blocked: target ? undefined : null };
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
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
}

export const ENTRY_API = 'v6-monthly-hub-entry-v1';
