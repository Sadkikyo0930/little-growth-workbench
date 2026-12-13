/**
 * AGO-WB-REAL-002 / REVIEW-I / P0-2 — V6 月测「初始化后唯一渲染入口」浏览器模块（候选，未合并 main）
 *
 * 响应 SUPERVISOR REVIEW-I 7483217015 第 2 项：
 *   hub 原 IIFE 先渲染锁和链接，后置 module 只保存 wiring.hubInit Promise，既不等待结果
 *   重绘、也不阻止导航；补课模块未挂载时回退原逻辑绕过新闸门。本模块把渲染收敛到
 *   「initHub 完成后的唯一渲染入口」：
 *     - initHub 未完成前：禁用所有 .primary 链接/按钮（阻止导航与交卷）；
 *     - initHub 成功：按真实返回 (mode/lock/enterNextMonthAllowed/coverage) 一次性重绘；
 *     - initHub 失败：明确锁定（显示锁定态、禁用导航），fail-closed，不回退旧逻辑；
 *     - 交卷等待 initHub Promise，未就绪拒绝；补课科目必须走 submitMakeupAttempt 新闸门，
 *       英语仍走原卷。
 * 零 node 内置依赖，浏览器可直接 import；Node 侧用注入 doc/window 跑同一份逻辑。
 * 不变量：80% 日闸门、最佳成绩覆盖、月测阈值未定，全部沿用真实 core，不改。
 */

/** 安装渲染闸门：在 initHub 完成前禁用所有导航/交卷入口，返回可释放/锁定的控制器。 */
export function installRenderGate(doc) {
  const controls = [];
  constels(doc, 'a.primary,button.primary').forEach(el => {
    const prev = { disabled: el.disabled, href: el.getAttribute ? el.getAttribute('href') : null,
      pointer: el.style && el.style.pointerEvents };
    controls.push({ el, prev });
    el.disabled = true;
    el.setAttribute && el.setAttribute('data-v6-render-gate', 'blocked');
    if (el.style) el.style.pointerEvents = 'none';
  });
  return {
    blocked: controls.length,
    release() {
      for (const { el, prev } of controls) {
        el.disabled = !!prev.disabled;
        if (prev.href === null) el.removeAttribute && el.removeAttribute('href');
        else el.setAttribute && el.setAttribute('href', prev.href);
        if (el.style) el.style.pointerEvents = prev.pointer || '';
        el.removeAttribute && el.removeAttribute('data-v6-render-gate');
      }
    },
    lockAll() {
      for (const { el } of controls) {
        el.disabled = true;
        el.setAttribute && el.setAttribute('data-v6-render-gate', 'locked');
        if (el.style) el.style.pointerEvents = 'none';
      }
    },
  };
}

function constels(doc, sel) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return [];
  return Array.from(doc.querySelectorAll(sel));
}

/**
 * 唯一渲染入口：await initHub 的 Promise（可为 Promise 或已解析对象），完成后按结果重绘。
 * 失败一律锁定（fail-closed），绝不回退到原 IIFE 的旧锁/链接渲染。
 * 返回 { rendered, locked, reason, mode }，供测试断言「等待后重绘」「失败锁定」。
 */
export async function renderHubAfterInit({ doc, wiring, initPromise, text, renderMakeup }) {
  const t = text || (() => '');
  const gate = installRenderGate(doc);
  let init;
  try { init = await initPromise; } catch (e) { init = { ok: false, reason: String(e && e.message || e) }; }
  const set = (id, value) => { const el = doc && doc.getElementById && doc.getElementById(id); if (el) el.textContent = value; };
  if (!init || init.ok !== true) {
    gate.lockAll();
    set('makeupSummary', '流程初始化失败：' + ((init && init.reason) || 'UNKNOWN') + '；已锁定，不进入补课/月测。');
    if (set('scores', '因初始化失败拒绝读取/保存成绩（fail-closed）。')) { /* noop */ }
    return { rendered: false, locked: true, reason: (init && init.reason) || 'INIT_FAILED', mode: null };
  }
  gate.release(); // 仅成功后释放导航（真正可点击/可导航）
  const mode = (init.mode && init.mode.mode) || 'LEARNING_DAY';
  const coverage = init.coverage || {};
  const recon = init.reconcile || {};
  const enter = init.enterNextMonthAllowed === true;
  set('coverage', '全月逐日题量：' + (coverage.allCovered ? '全部覆盖' : ('缺 ' + (coverage.missing || []).length + ' 题')) +
    '；题源=真实课程题库（语数科），英语=原卷。');
  // 跨月补课链接：在 initHub 完成后按真实 remaining 一次性渲染；点击只导航，
  // 完成记录只能由补课测评页真实作答、交卷达 80% 后回写（REWORK-07 语义不变）。
  const box = doc && doc.getElementById && doc.getElementById('makeup');
  if (typeof renderMakeup === 'function') {
    // HTML 侧提供的真实链接渲染函数（link.href=row.makeupUrl，点击只导航），由唯一入口调用。
    renderMakeup(Array.isArray(recon.remaining) ? recon.remaining : []);
  } else if (box && typeof box.replaceChildren === 'function') {
    box.replaceChildren();
    const rows = Array.isArray(recon.remaining) ? recon.remaining : [];
    for (const row of rows) {
      if (!doc.createElement) continue;
      const line = doc.createElement('div'); line.className = 'makeup';
      const label = doc.createElement('span');
      label.textContent = '补课 · 第' + row.day + '日 · ' + (row.subjectCn || row.subject || '') +
        ' 第' + row.lesson + '课' + (row.replay ? '（成绩覆盖重做）' : '');
      const link = doc.createElement('a');
      link.className = 'primary';
      if (row.makeupUrl) link.setAttribute && link.setAttribute('href', row.makeupUrl);
      link.textContent = '进入补课';
      line.append && line.append(label, link);
      box.append && box.append(line);
    }
  }
  set('makeupSummary', '跨月回写：' + (recon.ok === true ? ('推送 ' + recon.pushedCount + ' 条 / 恢复 ' + recon.restoredCount + ' 条') : '隔离网关不可用（fail-closed，只读本机）') +
    '；上月剩余 ' + (recon.remainingCount === undefined ? '未知' : recon.remainingCount) + ' 个课次' +
    '；四科月底卷已交卷 ' + ((init.papers && Array.isArray(init.papers.submitted)) ? init.papers.submitted.length : 0) + '/4' +
    ((init.papers && Array.isArray(init.papers.missing) && init.papers.missing.length) ? ('（未交卷：' + init.papers.missing.join('/') + '）') : '') +
    (enter ? '；课程与四科月底卷均已完成，可进入下月。' : '；未完成（' + ((init.nextMonth && init.nextMonth.reason) || 'PREV_MONTH_REMAINING') + '），继续补课/交卷。') +
    '；页面模式=' + mode + '（周测独立；80% 闸门/最佳覆盖不变；月测阈值未定，交卷≠达标）。');
  // REVIEW-J: 暴露真实 init 的授权上下文，供逐链接键鼠闸门按 mode/lock/enterNextMonthAllowed 授权。
  // 来自真实 initHub 返回，不在此重算规则、不改 80%/覆盖/阈值。
  const navContext = { ok: true, mode: (init.mode && typeof init.mode === 'object') ? init.mode : { mode },
    lock: (init.mode && init.mode.lock) || init.lock || {}, enterNextMonthAllowed: enter };
  return { rendered: true, locked: false, reason: null, mode, gateBlockedBeforeInit: gate.blocked, navContext };
}

/**
 * 交卷闸门：等待 initHub Promise 后才允许提交；未就绪/失败锁定拒绝。
 * 补课科目强制走 wiring.submitMakeupAttempt（新闸门），英语走原卷不复制题目。
 */
export async function guardedSubmit({ wiring, initPromise, args }) {
  let init;
  try { init = await initPromise; } catch (e) { init = { ok: false, reason: String(e && e.message || e) }; }
  if (!init || init.ok !== true) return { ok: false, stage: 'init', reason: (init && init.reason) || 'INIT_NOT_READY' };
  if (!wiring || typeof wiring.submitMakeupAttempt !== 'function')
    return { ok: false, stage: 'wiring', reason: 'WIRING_NOT_MOUNTED' };
  return wiring.submitMakeupAttempt(args);
}

export const RENDER_API = 'v6-monthly-flow-render-v1';
