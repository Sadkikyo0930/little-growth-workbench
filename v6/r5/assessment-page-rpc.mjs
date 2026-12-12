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
 * 授权/隔离边界（M80-NO-REPEAT-OWNER `7643389344`：整理成**正式安全候选**）：
 *   · 默认**不启用**：页面只在 `globalThis.__V6_ASSESSMENT_RPC__ === true` 时调用本模块；
 *     未注入时 `submitPicks` / `restore` 直接 `RPC_DISABLED`，**不发任何请求**。
 *   · 端点双轨，白名单判定，别处一律拒绝：
 *       隔离轨 = http + 回环主机 + `/isolated-r5` 路径前缀（`__V6_ASSESSMENT_RPC_BASE__`）；
 *       生产轨 = https + `*.api.tcloudbasegateway.com` + **双闸门**
 *                （`__V6_ASSESSMENT_RPC_ENABLED__` 与 `__V6_MONTHLY_PROD_SYNC__` 同时为 true），
 *                基址默认取 `rdb-client.mjs` 的 `RDB_BASE`（与家长页同一条传输路径）。
 *   · 身份**零内置**：本文件不含任何测试身份/令牌/账号字面量。
 *     生产由页面传入真实 `auth`（CloudBase 会话）；隔离由网关注入 `__V6_R5_TOKEN__`。
 *     两者都没有 → `NO_AUTH`，绝不退回匿名请求，也不本地算分。
 *
 * 本文件随正式包发布，`db/isolated/**` 不在发布清单内（见 docs/v6-release-manifest-20261212.md）。
 */

import { makeRdb, RDB_BASE } from './rdb-client.mjs';
import { submitAssessment, readBest } from './assessment-client.mjs';
import { mirrorServerResult, restoreMonthlyBest as restoreMonthlyBestImpl, SUBJECT_IDS } from './monthly-best-mirror.mjs';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
// 生产轨只认 CloudBase RDB 网关域名（不做任何硬编码环境 id：真实基址由 rdb-client 提供）
const GATEWAY_HOST_RE = /^(?:[a-z0-9][a-z0-9-]*\.)+api\.tcloudbasegateway\.com$/;

/** 隔离轨：只接受本机回环 + `/isolated-r5` 路径前缀的基址；其它一律视为未配置。 */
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

/**
 * 生产轨：https + RDB 网关域名 + **双闸门同时打开**才算配置好。
 * 任一闸门缺失 → null（= 默认关闭，不是错误）。本函数**不读网络、不读存储**。
 */
export function prodBase(value) {
  if (globalThis.__V6_ASSESSMENT_RPC_ENABLED__ !== true) return null;
  if (globalThis.__V6_MONTHLY_PROD_SYNC__ !== true) return null;
  try {
    const u = new URL(String(value || RDB_BASE));
    if (u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    if (!GATEWAY_HOST_RE.test(u.hostname)) return null;
    return u.origin + u.pathname.replace(/\/$/, '');
  } catch { return null; }
}

/** 解析本次调用该走哪条轨。返回 `{ base, track }` 或 null（= 不允许发请求）。 */
export function resolveEndpoint(explicit) {
  const iso = isolatedBase(explicit);
  if (iso) return { base: iso, track: 'isolated' };
  const prod = prodBase(explicit);
  if (prod) return { base: prod, track: 'prod' };
  return null;
}

/**
 * 身份解析：**只接受注入**（生产传 auth，隔离由网关注入 token 工厂）。
 * 本文件没有任何内置身份 —— 这是「不把测试身份带进正式版」的可验证落点。
 */
export function resolveAuth(familyId, explicitAuth) {
  if (explicitAuth && typeof explicitAuth.getAccessToken === 'function') return explicitAuth;
  const tokenFn = globalThis.__V6_R5_TOKEN__;
  if (typeof tokenFn === 'function') {
    return {
      getAccessToken: async () => {
        const token = await tokenFn(familyId);
        if (!token) throw new Error('NO_TOKEN');   // 上层会把它变成 RPC_FAILED，不会假装成功
        return token;
      },
    };
  }
  const injectedAuth = globalThis.__V6_R5_AUTH__;
  if (injectedAuth && typeof injectedAuth.getAccessToken === 'function') return injectedAuth;
  return null;
}

/** 页面实际点中的那个选项的**载荷**：字符串，或情景题的 [emoji, 中文] 对。 */
export function payloadOf(question, index) {
  const choices = (question && Array.isArray(question.choices)) ? question.choices : null;
  if (!choices) return null;
  const j = Number(index);
  if (!Number.isInteger(j) || j < 0 || j >= choices.length) return null;
  return choices[j];
}

/**
 * 交卷：把 picks（每题选中的显示下标）翻成载荷后提交。
 * 返回 submitAssessment 的结果，附加 `restored`（提交后回读的最佳/次数）。
 *
 * SUPERVISOR-1419 `7646214181`：**服务端确认后**把成绩按既有 family/month/subject 最高分镜像
 * 契约写进本机月测键（`v6-<科>-monthly-exam-v1:*`），首页/入口的 80% 判定才读得到。
 * 镜像失败（core 未装载 / 存储不可写）时 `mirror.ok=false` 且**不写**，页面如实显示，
 * 绝不因为「云端成功」就声称「本机已同步」。
 */
export async function submitPicks({ familyId, deviceId, month, subject, paper, picks, kind = 'monthly', sourceDay, auth: explicitAuth, storage, nowIso }) {
  const explicit = globalThis.__V6_ASSESSMENT_RPC_BASE__;
  const endpoint = resolveEndpoint(explicit);
  if (!endpoint) {
    // 显式给了基址却过不了白名单 = 配置错误（要看得见）；没给基址 = 生产默认关闭（正常态）
    if (explicit) {
      return { ok: false, status: 'ENDPOINT_NOT_ALLOWED', message: 'RPC 端点不在允许范围（仅回环隔离轨或 https 生产轨双闸门），成绩未提交', record: null };
    }
    return { ok: false, status: 'RPC_DISABLED', message: '云端交卷未启用，成绩只留本机', record: null };
  }
  const auth = resolveAuth(familyId, explicitAuth);
  if (!auth) {
    return { ok: false, status: 'NO_AUTH', message: '没有可用的登录身份，成绩未提交（不会以匿名身份发送）', record: null };
  }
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
  const rdb = makeRdb(auth);
  // 题卷 id 按类型推导：补测 = 原课程日卷 day-YYYY-MM-DD（不是月测卷），月测 = month-YYYY-MM。
  // 传进来的 paper 是页面对象（含 questions），所以从 month + sourceDay 拼，而不是从对象 toString。
  const paperId = kind === 'makeup'
    ? 'day-' + month + '-' + String(sourceDay).padStart(2, '0')
    : (/^month-\d{4}-\d{2}$/.test(String(paper)) ? String(paper) : 'month-' + month);
  const out = await submitAssessment({
    rdb, familyId, deviceId, paper: paperId, subject, kind, sourceDay, answers, uploadAllowed: true,
  });
  let restored = null;
  let mirror = null;
  if (out.ok) {
    const best = await readBest({ rdb, familyId, month, subject, kind, uploadAllowed: true });
    if (best.ok) restored = { best: best.best, attempts: best.attempts, gate: best.gate };
    // 镜像用**本次交卷的服务端返回**（correct/total/passed 全部服务端算），
    // 不用本地 picks 推算 —— 本模块不参与算分。
    // 只有月测（kind='monthly'）才镜像进月测键：补测写的是日课完成 + 补测 attempt，
    // 若把补测分数塞进月测键就是「补课成绩冒充月测成绩」（既有规则明确禁止）。
    if (kind === 'monthly') {
      mirror = mirrorServerResult({
        storage: storage || (typeof localStorage !== 'undefined' ? localStorage : null),
        familyId, month, subject, server: out, deviceId,
        savedAt: nowIso || new Date().toISOString(),
      });
    } else {
      mirror = { ok: false, reason: 'NOT_MONTHLY_KIND', wrote: false };
    }
  }
  return { ...out, restored, mirror };
}

/**
 * 首页/月测入口恢复：四科逐科读云端 best 并镜像到本机月测键。
 * 全部读取失败或某科读取异常 → 该科不写（失败不伪成功），整体 ok=false。
 */
export async function restoreMonthlyBest({ familyId, month, subjects = SUBJECT_IDS, kind = 'monthly', auth: explicitAuth, storage, nowIso }) {
  const explicit = globalThis.__V6_ASSESSMENT_RPC_BASE__;
  if (!resolveEndpoint(explicit)) {
    return { ok: false, status: explicit ? 'ENDPOINT_NOT_ALLOWED' : 'RPC_DISABLED', restored: 0, subjects: {} };
  }
  const auth = resolveAuth(familyId, explicitAuth);
  if (!auth) return { ok: false, status: 'NO_AUTH', restored: 0, subjects: {} };
  const rdb = makeRdb(auth);
  const out = await restoreMonthlyBestImpl({
    readBest: ({ familyId: f, month: m, subject, kind: k }) => readBest({ rdb, familyId: f, month: m, subject, kind: k, uploadAllowed: true }),
    storage: storage || (typeof localStorage !== 'undefined' ? localStorage : null),
    familyId, month, subjects, kind, deviceId: null,
    savedAt: nowIso || new Date().toISOString(),
  });
  return { ...out, status: out.ok ? 'OK' : 'PARTIAL' };
}

/** 跨设备恢复：只读回服务端「最佳 + 尝试次数」，不猜、不本地补算。 */
export async function restore({ familyId, month, subject, kind = 'monthly', auth: explicitAuth }) {
  const explicit = globalThis.__V6_ASSESSMENT_RPC_BASE__;
  if (!resolveEndpoint(explicit)) {
    return { ok: false, status: explicit ? 'ENDPOINT_NOT_ALLOWED' : 'RPC_DISABLED', best: null, attempts: 0 };
  }
  const auth = resolveAuth(familyId, explicitAuth);
  if (!auth) return { ok: false, status: 'NO_AUTH', best: null, attempts: 0 };
  return readBest({ rdb: makeRdb(auth), familyId, month, subject, kind, uploadAllowed: true });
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
  // 本机镜像：只报真实结果（写了 / 低分不覆盖 / 写不了）。
  if (r.mirror) {
    const m = r.mirror;
    let line;
    if (m.ok && m.wrote) line = '本机已按最高分镜像（当前最佳 ' + m.bestScore + ' 分）：首页与月测入口读到的是同一份成绩。';
    else if (m.ok) line = '本机无需改写（' + (m.reason === 'LOWER_SCORE_REJECTED' ? '本次分数低于既有最佳，不覆盖' : '既有成绩不更低') + '，当前最佳 ' + m.bestScore + ' 分）。';
    else line = '本机镜像未写入（' + String(m.reason || 'UNKNOWN') + '）：首页可能仍显示旧成绩，成绩以云端为准。';
    resultEl.append(el(doc, 'p', 'muted', line));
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
    isolatedBase, prodBase, resolveEndpoint, resolveAuth,
    payloadOf, submitPicks, restore, restoreMonthlyBest, renderResult, restoreLine,
  };
}
