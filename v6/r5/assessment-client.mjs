/**
 * v6/r5/assessment-client.mjs —— 月测 / 补测成绩的**客户端**（只提交作答，不参与算分）
 *
 * 背景（生产只读实测，见 docs/v6-prod-contract-readonly-20261211.md §1.2 / §4 与
 * docs/v6-assessment-key-registry-20261211.md）：
 *   `authenticated` 对 `growth_learning_records` 只有 SELECT，`pg_policy` 为空 →
 *   之前 `monthly-records-client` / `makeup-records-client` 拼行直插的路径在生产上**一行也写不进去**
 *   （生产 monthly-exam = 0 行）。同时「客户端自报 correct/total」本来就不可信。
 *
 * 本模块因此把写入改成**只提交题卷 id + 逐题作答**，由服务端 RPC
 * `r5_child_record_assessment(family, paper, subject, kind, answers)`：
 *   · 答对数、分数、passGate 全部服务端算（本客户端根本没有这些入参）；
 *   · 题卷答案键在生产函数 `r5_weekly_answer_key(_all)`（属主可执行、authenticated/anon 无 EXECUTE，
 *     本轮只读实测），客户端读不到；
 *   · 月份由题卷 id（日期）在服务端推导，客户端无法用「另一个月的卷 + 声称的月份」绕闸门；
 *   · 首次未达标也落库（孩子看得到自己做过），只有更高分才成为「最佳」；
 *   · 重放幂等、跨家庭拒绝、月份/资格校验都在服务端。
 *
 * 本模块**不做任何本地算分、不猜 passed**：
 *   服务端说 passed=true 才显示达标；status 不是 RECORDED/ALREADY_RECORDED 就按错误处理，
 *   并且**绝不回退到「直接写表」**（那条路在正式库已经没有权限，回退只会伪装成网络错误）。
 *
 * 授权边界：只有本轮在线身份验证成功（显式 `uploadAllowed === true`）才允许调用 RPC；
 * 默认关闭（`__V6_MONTHLY_PROD_SYNC__` 仍是发布闸门，见 monthly-sync-prod.mjs）。
 */
export const ASSESSMENT_RPC = 'r5_child_record_assessment';
export const ASSESSMENT_BEST_RPC = 'r5_child_assessment_best';
export const PASS_RATIO = 0.8;
export const SUBJECT_IDS = ['cn', 'ma', 'en', 'sc'];
export const KINDS = ['monthly', 'makeup'];

const MONTH_RE = /^\d{4}-\d{2}$/;
const PAPER_RE = /^\d{4}-\d{2}-\d{2}$/;
const FAMILY_RE = /^[A-Za-z0-9_-]{4,60}$/;
const OPTION_COUNT = 3; // 三选一：选项下标 0..2

/** 服务端返回 status → 用户可读中文。未列出的状态一律按「未知失败」处理，不显示成功。 */
const STATUS_TEXT = {
  RECORDED: '成绩已保存到云端',
  ALREADY_RECORDED: '这份卷之前已经交过了，没有重复记录',
  UNAUTHENTICATED: '云端没有收到登录身份，请先登录家长账号',
  FORBIDDEN_FAMILY: '当前账号不属于这个家庭，已拒绝',
  BAD_FAMILY: '家庭标识不合法',
  BAD_PAPER: '题卷标识不合法',
  BAD_SUBJECT: '科目不在支持范围内',
  BAD_KIND: '测评类型不正确',
  BAD_ANSWERS: '作答内容不是有效数据',
  MONTH_NOT_CURRENT: '只能提交本月的测评',
  MAKEUP_NOT_GRANTED: '这一次补测没有获得家长授权',
  MAKEUP_GRANT_EXPIRED: '补测授权已过期，请家长重新授权',
  MAKEUP_GRANT_MONTH_MISMATCH: '补测授权不覆盖这份题卷的月份，已拒绝',
  UNKNOWN_PAPER: '云端还没有这份题卷，请更新后再试（成绩未保存）',
  PAPER_SUBJECT_MISSING: '云端题卷里没有这一科，成绩未保存',
  ANSWER_SET_MISMATCH: '提交的题目与题卷不匹配（不能只交一部分）',
  EVIDENCE_MISSING: '云端没有找到这次的答题记录，成绩未保存',
};

export function describeStatus(status) {
  return STATUS_TEXT[status] || ('云端未确认这次成绩（' + String(status || 'UNKNOWN') + '）');
}

/** 本地只做**形状**检查，防止把明显不合法的载荷发出去；它不是判分依据。 */
export function validateSubmission({ familyId, paper, subject, kind, answers }) {
  if (!FAMILY_RE.test(String(familyId || ''))) return { ok: false, reason: 'FAMILY_ID_REQUIRED' };
  if (!PAPER_RE.test(String(paper || ''))) return { ok: false, reason: 'PAPER_INVALID' };
  if (!SUBJECT_IDS.includes(subject)) return { ok: false, reason: 'SUBJECT_INVALID' };
  if (!KINDS.includes(kind)) return { ok: false, reason: 'KIND_INVALID' };
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return { ok: false, reason: 'ANSWERS_INVALID' };
  const keys = Object.keys(answers);
  if (!keys.length) return { ok: false, reason: 'ANSWERS_EMPTY' };
  for (const k of keys) {
    // 题号必须是 1..N 的十进制整数；选项必须是 0..2 的整数（与生产答案键同口径）
    if (!/^[1-9]\d*$/.test(String(k))) return { ok: false, reason: 'ANSWER_KEY_INVALID', qid: k };
    const v = answers[k];
    if (!Number.isInteger(v) || v < 0 || v >= OPTION_COUNT) {
      return { ok: false, reason: 'ANSWER_VALUE_INVALID', qid: k };
    }
  }
  return { ok: true };
}

/**
 * 提交一次测评。
 *
 * @returns {{ok:boolean, status:string, message:string, record:object|null, reason?:string}}
 *   `ok` 只有服务端明确 RECORDED / ALREADY_RECORDED 才为 true；
 *   其它情况一律 false（页面按「未保存」提示，不显示分数变化）。
 */
export async function submitAssessment({ rdb, familyId, paper, subject, kind, answers, uploadAllowed }) {
  // 上传闸门：本轮在线身份验证未成功时不允许建任何写通道（与 monthly/makeup 传输同一口径）
  if (uploadAllowed !== true) {
    return { ok: false, status: 'OFFLINE_NO_UPLOAD', message: '当前不在线或未完成身份验证，成绩只留本机', record: null };
  }
  if (!rdb || typeof rdb.rpc !== 'function') {
    return { ok: false, status: 'RDB_NOT_READY', message: '云端组件未就绪，成绩只留本机', record: null };
  }
  const shape = validateSubmission({ familyId, paper, subject, kind, answers });
  if (!shape.ok) {
    return { ok: false, status: shape.reason, message: '提交内容不完整，未发送', record: null };
  }

  const out = await rdb.rpc(ASSESSMENT_RPC, {
    p_family: familyId,
    p_paper: paper,
    p_subject: subject,
    p_kind: kind,
    p_answers: answers,
  });
  if (!out || out.error) {
    const err = (out && out.error) || {};
    return {
      ok: false,
      status: err.code || 'RPC_FAILED',
      message: err.message || '云端暂时无法保存成绩',
      record: null,
    };
  }
  // PostgREST 对返回 jsonb 的函数会给回对象本身；有的网关会包一层数组
  const payload = Array.isArray(out.data) ? out.data[0] : out.data;
  if (!payload || typeof payload !== 'object' || !payload.status) {
    return { ok: false, status: 'RPC_BAD_PAYLOAD', message: '云端返回内容无法识别', record: null };
  }
  const accepted = payload.status === 'RECORDED' || payload.status === 'ALREADY_RECORDED';
  if (!accepted) {
    return { ok: false, status: payload.status, message: describeStatus(payload.status), record: null };
  }
  // 服务端说「已保存」但返回的分数/达标字段自相矛盾 → 不能当成功（页面不能显示一个编出来的分数）
  const record = normalizeRecord(payload, { familyId, paper, subject, kind });
  if (!record) {
    return { ok: false, status: 'RPC_BAD_PAYLOAD', message: '云端返回的成绩字段不一致，未采信', record: null };
  }
  return {
    ok: true,
    status: payload.status,
    message: describeStatus(payload.status),
    record,
  };
}

/**
 * 服务端返回 → 本地记录形状。**分数与达标只取服务端字段**，本地不重算、不四舍五入到别的值。
 * 服务端字段缺失时返回 null（宁可当没拿到，也不编一个分数出来）。
 * 月份只采信服务端返回（由题卷推导）；与服务端不一致时宁可返回 null。
 */
export function normalizeRecord(payload, { familyId, paper, subject, kind }) {
  const { correct, total, score, passed, gate, record_id: recordId, best_score: bestScore } = payload || {};
  if (!Number.isInteger(correct) || !Number.isInteger(total) || total <= 0) return null;
  if (!Number.isFinite(score)) return null;
  if (typeof passed !== 'boolean') return null;
  const month = String((payload && payload.month) || '');
  if (!MONTH_RE.test(month)) return null;
  // 自证：题卷 id 的月份必须等于服务端返回的月份（防止把别的月的分数记到本月）
  if (String(paper || '').slice(0, 7) !== month) return null;
  const ratio = Math.round((correct / total) * 10000) / 10000;
  // 自证：服务端给的 passed 必须与「服务端给的 gate」一致，否则视为脏返回（不采信任一方）
  const gateValue = Number.isFinite(gate) ? gate : PASS_RATIO;
  if (passed !== (ratio >= gateValue)) return null;
  // 自证：score 必须与 correct/total 一致（容差 0.01）。这不是"本地算分"，而是拒绝自相矛盾的返回：
  // 5/6 却报 100 分那种行，宁可当没拿到，也不能让孩子看到凭空的满分。
  const derived = Math.round((correct / total) * 10000) / 100;
  if (Math.abs(Number(score) - derived) > 0.01) return null;
  return {
    recordId: recordId || null,
    kind, month, subject, familyId, paper,
    correct, total, ratio,
    score, passed, gate: gateValue,
    bestScore: Number.isFinite(bestScore) ? bestScore : score,
    authority: 'server',
  };
}

/** 回读某科某月的「最佳」与尝试次数（含未达标；跨设备明细可见）。 */
export async function readBest({ rdb, familyId, month, subject, kind, uploadAllowed }) {
  if (uploadAllowed !== true) return { ok: false, status: 'OFFLINE_NO_UPLOAD', best: null, attempts: 0 };
  if (!rdb || typeof rdb.rpc !== 'function') return { ok: false, status: 'RDB_NOT_READY', best: null, attempts: 0 };
  if (!FAMILY_RE.test(String(familyId || '')) || !MONTH_RE.test(String(month || ''))
      || !SUBJECT_IDS.includes(subject) || !KINDS.includes(kind)) {
    return { ok: false, status: 'BAD_INPUT', best: null, attempts: 0 };
  }
  const out = await rdb.rpc(ASSESSMENT_BEST_RPC, {
    p_family: familyId, p_month: month, p_subject: subject, p_kind: kind,
  });
  if (!out || out.error) {
    const err = (out && out.error) || {};
    return { ok: false, status: err.code || 'RPC_FAILED', best: null, attempts: 0, message: err.message };
  }
  const payload = Array.isArray(out.data) ? out.data[0] : out.data;
  if (!payload || payload.status !== 'OK') {
    return { ok: false, status: (payload && payload.status) || 'RPC_BAD_PAYLOAD', best: null, attempts: 0 };
  }
  return { ok: true, status: 'OK', best: payload.best || null, attempts: payload.attempts || 0, gate: payload.gate };
}
