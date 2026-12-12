/**
 * v6/r5/assessment-page-rpc.mjs —— 四科真实测评页 → **隔离 RPC** 的页面侧接线
 *
 * 背景（SUPERVISOR-1017 `7642193418` 第 1 点）：
 *   上一轮只做到「客户端模块 + 契约测试」，两个真实页面仍然走
 *   `C.submitAndSync(...)`（本地记录 + 隔离网关 Map 存档），**没有任何页面调用
 *   `r5_child_record_assessment`**。主管要求：四科真实页面调用隔离 RPC，
 *   英语必须提交**实际选项载荷**（不是洗牌后的显示下标），四科各 20 题在浏览器交卷后
 *   由**另一台独立设备**恢复。
 *
 * 本模块只做三件事，且**不参与算分**：
 *   1. `submitPicks`：把「第 i 题选了第 j 个选项」翻译成服务端要的逐题作答，
 *      走 `r5/rdb-client.mjs` 的 `callRpc`（与生产同一条传输路径）；
 *   2. `renderResult`：把服务端返回的 `score / passed / status` 原样显示，
 *      服务端没说成功就不显示分数；
 *   3. `restore`：`r5_child_assessment_best` 读回本科本月最佳与尝试次数（跨设备）。
 *
 * 授权/隔离边界：
 *   · 默认**不启用**：页面只在 `globalThis.__V6_ASSESSMENT_RPC__ === true` 时调用本模块；
 *     该开关由隔离网关注入（`db/isolated/browser-rpc-gateway.mjs`），生产页面没有它；
 *   · 传输基址只接受回环 + `/isolated-r5` 前缀（`__V6_ASSESSMENT_RPC_BASE__`），
 *     否则本模块直接返回 `ISOLATED_BASE_REQUIRED`，绝不连生产网关；
 *   · 身份用「隔离令牌」`isolated:<family>`，uid 由网关按家庭成员解析（不来自请求体）。
 */

import { makeRdb } from './rdb-client.mjs';
import { submitAssessment, readBest } from './assessment-client.mjs';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** 只接受本机回环 + `/isolated-r5` 路径前缀的基址；其它一律视为未配置。 */
export function isolatedBase(value) {
  try {
    const u = new URL(String(value || ''));
    if (u.protocol !== 'http:') return null;
    if (!LOOPBACK_HOSTS.has(u.hostname)) return null;
    if (u.username || u.password) return null;
    if (!/^\/isolated-r5(\/|$)/.test(u.pathname)) return null;
    return u.origin + u.pathname.replace(/\/$/, '');
  } catch { return null; }
}

/** 页面实际点中的那个选项的**载荷**：字符串，或情景题的 [emoji, 中文] 对。 */
export function payloadOf(question, index) {
  const choices = (question && Array.isArray(question.choices)) ? question.choices : null;
  if (!choices) return null;
  const j = Number(index);
  if (!Number.isInteger(j) || j < 0 || j >= choices.length) return null;
  return choices[j];
}

function rdbFor(familyId) {
  const auth = { getAccessToken: async () => 'isolated:' + String(familyId) };
  return makeRdb(auth);
}

/**
 * 交卷：把 picks（每题选中的显示下标）翻成载荷后提交。
 * 返回 submitAssessment 的结果，附加 `restored`（提交后回读的最佳/次数）。
 */
export async function submitPicks({ familyId, deviceId, month, subject, paper, picks, kind = 'monthly', sourceDay }) {
  const base = isolatedBase(globalThis.__V6_ASSESSMENT_RPC_BASE__);
  if (!base) return { ok: false, status: 'ISOLATED_BASE_REQUIRED', message: '未配置隔离 RPC 端点，成绩未提交', record: null };
  const questions = (paper && Array.isArray(paper.questions)) ? paper.questions : null;
  if (!questions) return { ok: false, status: 'BAD_PAPER_SHAPE', message: '题卷缺少题目，未提交', record: null };
  if (!Array.isArray(picks) || picks.length !== questions.length) {
    return { ok: false, status: 'BAD_PICKS', message: '作答数量与题目数量不一致，未提交', record: null };
  }
  const answers = {};
  for (let i = 0; i < questions.length; i += 1) {
    const payload = payloadOf(questions[i], picks[i]);
    if (payload === null || payload === undefined) {
      return { ok: false, status: 'BAD_PICKS', message: '第 ' + (i + 1) + ' 题没有有效选项，未提交', record: null };
    }
    answers[String(i + 1)] = payload;   // 题号是 1..N 的规范十进制
  }
  const rdb = rdbFor(familyId);
  // 题卷 id 按类型推导：补测 = 原课程日卷 day-YYYY-MM-DD（不是月测卷），月测 = month-YYYY-MM。
  // 传进来的 paper 是页面对象（含 questions），所以从 month + sourceDay 拼，而不是从对象 toString。
  const paperId = kind === 'makeup'
    ? 'day-' + month + '-' + String(sourceDay).padStart(2, '0')
    : (/^month-\d{4}-\d{2}$/.test(String(paper)) ? String(paper) : 'month-' + month);
  const out = await submitAssessment({
    rdb, familyId, deviceId, paper: paperId, subject, kind, sourceDay, answers, uploadAllowed: true,
  });
  let restored = null;
  if (out.ok) {
    const best = await readBest({ rdb, familyId, month, subject, kind, uploadAllowed: true });
    if (best.ok) restored = { best: best.best, attempts: best.attempts, gate: best.gate };
  }
  return { ...out, restored };
}

/** 跨设备恢复：只读回服务端「最佳 + 尝试次数」，不猜、不本地补算。 */
export async function restore({ familyId, month, subject, kind = 'monthly' }) {
  const base = isolatedBase(globalThis.__V6_ASSESSMENT_RPC_BASE__);
  if (!base) return { ok: false, status: 'ISOLATED_BASE_REQUIRED', best: null, attempts: 0 };
  return readBest({ rdb: rdbFor(familyId), familyId, month, subject, kind, uploadAllowed: true });
}

function el(doc, tag, cls, text) {
  const n = doc.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
}

/**
 * 把服务端结果渲染进页面（月测页与英语页共用）。
 * 关键：分数、达标、状态**全部来自服务端**；服务端没确认就不显示分数。
 */
export function renderResult({ doc, resultEl, r, paper, picks }) {
  if (!resultEl || !doc) return null;
  resultEl.hidden = false;
  resultEl.replaceChildren();
  const questions = (paper && Array.isArray(paper.questions)) ? paper.questions : [];
  if (!r) { resultEl.append(el(doc, 'p', 'muted', '云端没有返回结果，成绩未保存。')); return resultEl; }
  if (!r.ok) {
    const h = el(doc, 'h2', null, '成绩未保存');
    const p = el(doc, 'p', 'muted', r.message || String(r.status || 'UNKNOWN'));
    resultEl.append(h, p);
    return resultEl;
  }
  const rec = r.record || {};
  const h = el(doc, 'h2', null, rec.score + ' / 100 分 · 答对 ' + rec.correct + ' / ' + rec.total);
  resultEl.append(h);
  const p = el(doc, 'p', 'muted',
    r.status === 'ALREADY_RECORDED'
      ? '这份卷之前已经交过了，云端没有重复记录（幂等）。'
      : '成绩已由云端保存（服务端算分，本机不改写）。');
  resultEl.append(p);
  const gateLine = el(doc, 'p', 'muted',
    '本科 80% 达标：' + (rec.passed ? '已达到' : '未达到') +
    '（' + rec.correct + '/' + rec.total + ' = ' + (Math.round((rec.correct / rec.total) * 10000) / 100) + '%）；' +
    '四科各自 80% 为老板已明确裁定（7571170481 / 7614017595），四科全部达到才算月测通过。');
  resultEl.append(gateLine);
  if (r.restored) {
    const b = r.restored;
    const bestScore = b.best && Number.isFinite(Number(b.best.score)) ? Number(b.best.score) : null;
    resultEl.append(el(doc, 'p', 'muted',
      '云端最新最佳：' + (bestScore === null ? '无' : bestScore + ' 分') + ' · 本科本月尝试 ' + (b.attempts || 0) + ' 次'));
  }
  // 逐题解析仍走本地题面（题面本来就是页面自己的），但「答对/答错」用服务端给出的答对数总览，
  // 不逐题声称服务端判了哪一题（服务端只回计数，页面不编造）。
  questions.forEach((item, i) => {
    const box = el(doc, 'div', 'card');
    box.append(el(doc, 'p', 'q', (i + 1) + '. ' + item.q));
    const chosen = payloadOf(item, Array.isArray(picks) ? picks[i] : -1);
    box.append(el(doc, 'p', null, '你的选择：' + (typeof chosen === 'string' ? chosen : JSON.stringify(chosen))));
    const exp = el(doc, 'div', 'exp', '解析（' + item.point + '）：' + item.explain);
    box.append(exp);
    resultEl.append(box);
  });
  return resultEl;
}

/** 页面加载时的恢复行（跨设备）：返回一句话，供页面追加到 #mode。 */
export async function restoreLine({ familyId, month, subject }) {
  const r = await restore({ familyId, month, subject });
  if (!r.ok) return null;
  const score = r.best && Number.isFinite(Number(r.best.score)) ? Number(r.best.score) : null;
  return '（已从隔离云端恢复：最佳 ' + (score === null ? '无' : score + ' 分') + '，尝试 ' + (r.attempts || 0) + ' 次）';
}

if (typeof globalThis !== 'undefined') {
  globalThis.__V6_ASSESSMENT_RPC_PAGE__ = {
    isolatedBase, payloadOf, submitPicks, restore, renderResult, restoreLine,
  };
}
