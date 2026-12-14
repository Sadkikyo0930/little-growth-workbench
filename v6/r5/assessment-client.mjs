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
/* 月测题库是**独立命名空间** month-YYYY-MM（见 db/candidates/20261211_r5_monthly_paper_registry.sql）：
   周测的日期 id（2026-11-15）不是合法月测卷，本地就先拦一道。 */
/* LEARNING-CYCLE-ROUND（老板 7696149446）：月测卷按**学习周期轮次**归属，允许第四种写法 round-N；
   旧写法 month-YYYY-MM 保留（旧标签只是卷的存储 id，不再代表「某日历月才能考」）。
   两种写法在服务端解析到同一套卷，因此两者交卷会落到同一个成绩记录上。 */
const PAPER_RE = /^(month-\d{4}-(0[1-9]|1[0-2])|round-\d{1,2})$/;
// 补测专用：原课程日卷 day-YYYY-MM-DD（与月测物理分表；服务端同样两个方向都拒）
const DAY_PAPER_RE = /^day-\d{4}-\d{2}-\d{2}$/;
const DEVICE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/;
const FAMILY_RE = /^[A-Za-z0-9_-]{4,60}$/;
const MAX_OPTION_COUNT = 6; // 逐题 opt 由服务端答案键决定（真实卷：英语 4 / 语数科 3）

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
  MONTH_NOT_CURRENT: '这份题卷还没到可以提交的时候（未来月）',
  MONTH_NOT_QUALIFIED: '这个月的课程还没有全部完成，月测暂不能提交',
  BAD_DEVICE: '设备标识不合法，成绩未发送',
  DEVICE_REVOKED: '这台设备已被家长移除，请先重新绑定',
  BAD_SOURCE_DAY: '补测必须指明要补的是哪一天的课',
  MAKEUP_NOT_QUALIFIED: '这一天不是可补测的缺课日（已上过课 / 未排课 / 还没到那天），成绩未保存',
  MAKEUP_REVOKED: '家长已撤回这一天的补测，成绩未保存',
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
export function validateSubmission({ familyId, deviceId, paper, subject, kind, sourceDay, answers }) {
  if (!FAMILY_RE.test(String(familyId || ''))) return { ok: false, reason: 'FAMILY_ID_REQUIRED' };
  if (!DEVICE_RE.test(String(deviceId || ''))) return { ok: false, reason: 'DEVICE_ID_INVALID' };
  // 命名空间按 kind 绑定：月测只认 month-，补测只认 day-（「用月测替代补测」在客户端就早退）
  const paperOk = kind === 'makeup'
    ? DAY_PAPER_RE.test(String(paper || ''))
    : PAPER_RE.test(String(paper || ''));
  if (!paperOk) return { ok: false, reason: kind === 'makeup' ? 'DAY_PAPER_REQUIRED' : 'PAPER_INVALID' };
  if (!SUBJECT_IDS.includes(subject)) return { ok: false, reason: 'SUBJECT_INVALID' };
  if (!KINDS.includes(kind)) return { ok: false, reason: 'KIND_INVALID' };
  // 补测必须指明原课程日；月测不得带（服务端同样拒绝，这里是本地早退）
  if (kind === 'makeup') {
    if (!Number.isInteger(sourceDay) || sourceDay < 1 || sourceDay > 31) {
      return { ok: false, reason: 'SOURCE_DAY_REQUIRED' };
    }
  } else if (sourceDay !== undefined && sourceDay !== null) {
    return { ok: false, reason: 'SOURCE_DAY_NOT_ALLOWED' };
  }
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return { ok: false, reason: 'ANSWERS_INVALID' };
  const keys = Object.keys(answers);
  if (!keys.length) return { ok: false, reason: 'ANSWERS_EMPTY' };
  for (const k of keys) {
    // 题号必须是 1..N 的规范十进制整数
    if (!/^[1-9]\d*$/.test(String(k))) return { ok: false, reason: 'ANSWER_KEY_INVALID', qid: k };
    const v = answers[k];
    // 两种合法形态（服务端同样接受，见 RPC §6 洗牌映射）：
    //   a) 整数 = **原卷下标**（真实卷英语 4 选项 / 语数科 3 选项，逐题不同，故只校验 0..5 的宽范围，
    //      精确的 0..opt-1 由服务端按该题 opt 复核——客户端拿不到也**不应该**拿答案键）；
    //   b) 载荷本身（字符串 / scene 题的 [emoji, 中文] 数组）= 孩子实际点的那个选项，洗牌后仍可判对。
    // 旧实现把 OPTION_COUNT 写死为 3，会让英语第 4 个选项永远交不上（英语月测 100% 交卷失败）。
    if (Number.isInteger(v)) {
      if (v < 0 || v >= MAX_OPTION_COUNT) return { ok: false, reason: 'ANSWER_VALUE_INVALID', qid: k };
      continue;
    }
    const isString = typeof v === 'string' && v.length > 0 && v.length <= 200;
    const isPair = Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'string' && x.length <= 120);
    if (!isString && !isPair) return { ok: false, reason: 'ANSWER_VALUE_INVALID', qid: k };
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
export async function submitAssessment({ rdb, familyId, deviceId, paper, subject, kind, sourceDay, answers, paperDigest, uploadAllowed }) {
  // 上传闸门：本轮在线身份验证未成功时不允许建任何写通道（与 monthly/makeup 传输同一口径）
  if (uploadAllowed !== true) {
    return { ok: false, status: 'OFFLINE_NO_UPLOAD', message: '当前不在线或未完成身份验证，成绩只留本机', record: null };
  }
  if (!rdb || typeof rdb.rpc !== 'function') {
    return { ok: false, status: 'RDB_NOT_READY', message: '云端组件未就绪，成绩只留本机', record: null };
  }
  const shape = validateSubmission({ familyId, deviceId, paper, subject, kind, sourceDay, answers });
  if (!shape.ok) {
    return { ok: false, status: shape.reason, message: '提交内容不完整，未发送', record: null };
  }
  // 卷版本（SUPERVISOR-2120 7652305281「校验题卷版本绑定、防止旧卷提交新卷」）：
  // 补测必须带 source_digest，否则服务端直接 PAPER_VERSION_REQUIRED —— 在这里先拦，省一次往返。
  const digest = typeof paperDigest === 'string' ? paperDigest : '';
  if (kind === 'makeup' && !/^[0-9a-f]{64}$/.test(digest)) {
    return { ok: false, status: 'PAPER_VERSION_REQUIRED',
      message: '没有拿到这份日卷的版本号，未提交（请刷新页面重新取卷）', record: null };
  }
  // 封套形态：{"paper_digest":"<sha256>","picks":{...}}；月测不变（服务端只对补测校验版本）。
  const payloadAnswers = digest
    ? { paper_digest: digest, picks: answers }
    : answers;

  const out = await rdb.rpc(ASSESSMENT_RPC, {
    p_family: familyId,
    p_device: deviceId,
    p_paper: paper,
    p_subject: subject,
    p_kind: kind,
    p_source_day: kind === 'makeup' ? sourceDay : null,
    p_answers: payloadAnswers,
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
  const record = normalizeRecord(payload, { familyId, paper, subject, kind, sourceDay });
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
export function normalizeRecord(payload, { familyId, paper, subject, kind, sourceDay }) {
  const { correct, total, score, passed, gate, record_id: recordId, best_score: bestScore } = payload || {};
  if (!Number.isInteger(correct) || !Number.isInteger(total) || total <= 0) return null;
  if (!Number.isFinite(score)) return null;
  if (typeof passed !== 'boolean') return null;
  const month = String((payload && payload.month) || '');
  if (!MONTH_RE.test(month)) return null;
  // 自证：题卷 id 的月份必须等于服务端返回的月份（防止把别的月的分数记到本月）
  // 题卷 id 的月份段按命名空间取：month-YYYY-MM → 第 7 位起；day-YYYY-MM-DD → 第 5..10 位。
  // 旧实现固定 slice(6)，补测日卷会算成 '6-11-20' 而一律 null（= 补测永远显示「未保存」）。
  const paperMonth = kind === 'makeup'
    ? String(paper || '').slice(4, 11)
    : String(paper || '').slice(6);
  if (paperMonth !== month) return null;
  // 自证：补测记录的来源日必须与服务端返回一致（跨月/跨日隔离能被客户端复核）
  if (kind === 'makeup') {
    const srvDay = payload.source_day;
    if (Number(srvDay) !== Number(sourceDay)) return null;
  }
  const ratio = Math.round((correct / total) * 10000) / 10000;
  // 自证：服务端给的 passed 必须与「服务端给的 gate」一致，否则视为脏返回（不采信任一方）
  const gateValue = Number.isFinite(gate) ? gate : PASS_RATIO;
  // 服务端用**整数**比较（correct*100 >= total*80）；这里按同一口径复核，
  // 避免小数舍入把 14/18=77.78% 判成「差一点就算达标」
  if (passed !== (correct * 100 >= total * 80)) return null;
  // 自证：score 必须与 correct/total 一致（容差 0.01）。这不是"本地算分"，而是拒绝自相矛盾的返回：
  // 5/6 却报 100 分那种行，宁可当没拿到，也不能让孩子看到凭空的满分。
  const derived = Math.round((correct / total) * 10000) / 100;
  if (Math.abs(Number(score) - derived) > 0.01) return null;
  return {
    recordId: recordId || null,
    kind, month, subject, familyId, paper,
    correct, total, ratio,
    score, passed, gate: gateValue,
    sourceDay: kind === 'makeup' ? Number(sourceDay) : null,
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
