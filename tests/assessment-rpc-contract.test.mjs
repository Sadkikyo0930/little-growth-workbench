/**
 * tests/assessment-rpc-contract.test.mjs —— 月测/补测 RPC 候选的契约锁
 *
 * 这一层做三件事（互相不替代）：
 *   ① 静态锁：候选 SQL 的形状必须满足指令的每条硬要求（SECURITY DEFINER / 固定 search_path /
 *      成员校验在写之前 / 不信任客户端 correct、total / 80% 写死 / 幂等 / EXECUTE 只授 authenticated）；
 *   ② 生成物锁：碎片补丁必须「相对仓库原文只改一行」，回滚必须逐字节还原；
 *   ③ 客户端锁：`assessment-client` 不得本地算分、不得在服务端拒绝时假装成功、不得把
 *      correct/total 发给服务端（用假 rdb 验证实际发出的参数）。
 *
 * 真实数据库往返不在这里 —— 见 `db/isolated/run-assessment-rpc.mjs` 与
 * `db/isolated/run-fragment-derived-claim.mjs`（PGlite）。两个脚本都跑绿才算「验过」。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (p) => readFileSync(path.resolve(ROOT, p), 'utf8');

const SQL = read('db/candidates/20261211_r5_assessment_rpc.sql');
const RB_SQL = read('db/candidates/20261211_r5_assessment_rpc_rollback.sql');
const PATCH_SQL = read('db/candidates/20261211_fragment_derived_claim.sql');
const PATCH_RB = read('db/candidates/20261211_fragment_derived_claim_rollback.sql');
const GUARD = read('db/20261114_fragment_scope_guard.sql');
// 替换常量由生成器导出（仅被 import 时不写盘），FR-2 用它们**反向重建**原文再逐字节比对
const GEN = await import('../tools/gen-fragment-derived-claim.mjs');
const PATCH_REPLACEMENTS = [
  [GEN.REPLACEMENT_PREDICATE_BLOCK, GEN.ORIGINAL_PREDICATE_BLOCK],
  [GEN.REPLACEMENT_DEDUP_LINE, GEN.ORIGINAL_DEDUP_LINE],
  [GEN.REPLACEMENT_DEDUP_WHERE, GEN.ORIGINAL_DEDUP_WHERE],
  [GEN.REPLACEMENT_STATE_INIT, GEN.ORIGINAL_STATE_INIT],
];

const { submitAssessment, readBest, validateSubmission, normalizeRecord, describeStatus } =
  await import('../v6/r5/assessment-client.mjs');
const { makeRdb } = await import('../v6/r5/rdb-client.mjs');

/* ============================ ① 候选 RPC 静态契约 ============================ */

test('RPC-S1 函数为 SECURITY DEFINER 且固定 search_path', () => {
  const body = SQL.slice(SQL.indexOf('FUNCTION public.r5_child_record_assessment'));
  assert.match(body, /SECURITY DEFINER/);
  assert.match(body, /SET search_path TO 'public', 'pg_temp'/);
});

test('RPC-S2 入参里没有 correct / total / score（客户端无法自报分数）', () => {
  const sig = SQL.match(/r5_child_record_assessment\(\s*([\s\S]*?)\n\) RETURNS jsonb/);
  assert.ok(sig, '函数签名未找到');
  const params = sig[1].toLowerCase();
  for (const forbidden of ['correct', 'total', 'score', 'passed', 'gate']) {
    assert.ok(!new RegExp('p_' + forbidden + '\\b').test(params),
      '入参不应包含 p_' + forbidden + '：' + params);
  }
  assert.match(params, /p_answers\s+jsonb/);
  assert.match(params, /p_paper\s+text/);
  // 月份不再由客户端传入：只能从题卷 id 推导（否则可「另一个月的卷 + 声称的月份」绕闸门）
  assert.ok(!/p_month\b/.test(params), '入参不应包含 p_month：月份必须由题卷推导');
});

test('RPC-S3 身份取 auth.jwt()，家庭成员校验在第一次写之前', () => {
  const fn = SQL.slice(SQL.indexOf('CREATE OR REPLACE FUNCTION public.r5_child_record_assessment'));
  const jwtIdx = fn.indexOf("auth.jwt() ->> 'sub'");
  const memberIdx = fn.indexOf('FROM public.growth_family_members');
  const insertIdx = fn.indexOf('INSERT INTO public.growth_learning_records');
  assert.ok(jwtIdx > 0, '缺少 auth.jwt() 身份读取');
  assert.ok(memberIdx > jwtIdx, '成员校验必须在身份读取之后');
  assert.ok(insertIdx > memberIdx, '成员校验必须在写入之前');
  assert.match(fn, /'FORBIDDEN_FAMILY'/);
  assert.match(fn, /zero_write/);
});

test('RPC-S4 题卷/题量/答案集三重校验，答案键只经独立月测注册表', () => {
  // SUPERVISOR-2213：答案键改读**独立月测命名空间**的注册表函数；
  // 周测注册表（r5_weekly_answer_key）在成绩 RPC 里被彻底移除 —— W→M 不可能。
  assert.match(SQL, /v_key := public\.r5_exam_paper_key\(p_paper, p_subject\)/);
  assert.ok(!/v_key := public\.r5_weekly_answer_key/.test(SQL), '成绩 RPC 不得再读周测答案键');
  assert.match(SQL, /'UNKNOWN_PAPER'/);
  assert.match(SQL, /jsonb_typeof\(v_key\) <> 'array'/);
  assert.match(SQL, /'ANSWER_SET_MISMATCH'/);
  // 题量由服务端按答案键数组长度推导，不取客户端声称的 total
  assert.match(SQL, /SELECT count\(\*\) INTO v_total FROM jsonb_array_elements\(v_key\)/);
  // 答对数由服务端比对答案键得出（题号 1..N ↔ 数组下标 0..N-1）：
  // 两种提交形态都要被支持——整数按**原卷下标**，载荷按**原卷选项载荷**（洗牌后仍判对）。
  // SUPERVISOR-0121 7628710644：「答案（含随机顺序映射）」。
  assert.match(SQL, /SELECT count\(\*\) INTO v_correct[\s\S]*?v_key -> \(public\.r5_safe_int\(k\) - 1\) AS item/);
  // 作答值改名为 v_answers（封套解包后），语义不变：整数=原卷下标、载荷=原卷选项载荷。
  assert.match(SQL, /CASE[\s\S]*?jsonb_typeof\(v_answers -> k\) = 'number'[\s\S]*?it\.item ->> 'answer'[\s\S]*?v_answers -> k\) = \(it\.item -> 'correct'\)/);
  // 伪造选项（不在该题选项集合内）必须显式拒收，不能静默按答错计
  assert.match(SQL, /choice_not_in_paper/);
  assert.match(SQL, /jsonb_array_elements\(it\.item -> 'choices'\) c/);
});

test('RPC-S5 80% 阈值写死在函数内，且用整数比较（correct*100 >= total*80）', () => {
  assert.match(SQL, /v_passed := \(v_correct \* 100\) >= \(v_total \* 80\)/);
  assert.ok(!/v_passed := v_ratio >= v_gate/.test(SQL), '达标判定不得走 numeric 比例比较');
  assert.match(SQL, /v_gate\s+numeric := 0\.8/);
  assert.ok(!/p_gate|p_pass|p_threshold/i.test(SQL), '不应存在可传入的阈值参数');
});

test('RPC-S6 幂等：主键冲突不新增行；行 id 由家庭+月+科+类+分数确定', () => {
  assert.match(SQL, /ON CONFLICT \(record_id\) DO NOTHING/);
  assert.match(SQL, /v_prefix := 'v6-assess-' \|\| v_kind \|\| '-' \|\| p_family/);
  assert.match(SQL, /v_record_id := v_prefix \|\| v_correct::text \|\| 'of' \|\| v_total::text/);
  assert.match(SQL, /'ALREADY_RECORDED'/);
});

test('RPC-S7 首次未达标可存，且不原地 UPDATE（只写更高分新行、读取取最大）', () => {
  const fn = SQL.slice(SQL.indexOf('CREATE OR REPLACE FUNCTION public.r5_child_record_assessment'));
  assert.ok(!/UPDATE\s+public\.growth_learning_records/i.test(fn), '候选不应 UPDATE 学习记录表');
  assert.match(fn, /max\(\(r\.record_data ->> 'score'\)::numeric\)/);
  assert.ok(!/WHERE[^;]*v_passed/i.test(fn.split('INSERT INTO public.growth_learning_records')[0]),
    '达标与否不得作为写入前置条件（未达标也要留档）');
});

test('RPC-S8 补测资格按真实历史缺课派生（人工授权只作特批/撤回），正常日课规则未被改写', () => {
  // SUPERVISOR-2320：不再要求家长手工写授权行；授权表降级为「个案特批 / 单日撤回」覆盖层
  assert.match(SQL, /r5_makeup_qualified\(p_family, v_paper_month, p_subject, p_source_day\)/);
  assert.match(SQL, /'MAKEUP_NOT_QUALIFIED'/);
  assert.match(SQL, /'MAKEUP_REVOKED'/);
  assert.match(SQL, /FROM public\.r5_makeup_grants g/);
  assert.match(SQL, /'MAKEUP_GRANT_EXPIRED'/);
  assert.match(SQL, /v_grant\.source_month/);
  // 不放宽正常日课校验：候选里不得出现对日课/周测规则的修改
  assert.ok(!/UPDATE\s+public\.r5_[\w]*plan/i.test(SQL));
  // 注释里说明「不改 NOT_TODAY」是允许的；禁的是把该判据搬进本 RPC（规则变更需另行裁决）
  assert.ok(!/v_day\s*<>\s*v_today/.test(SQL), 'RPC 不得把 NOT_TODAY 判据搬进来');
  assert.ok(!/'NOT_TODAY'/.test(SQL), 'RPC 不得返回 NOT_TODAY 状态（那是领奖函数据的事）');
});

test('RPC-S9 权限：授权表开 RLS 且对 anon/authenticated 收权；函数 EXECUTE 只授 authenticated', () => {
  assert.match(SQL, /ALTER TABLE public\.r5_makeup_grants ENABLE ROW LEVEL SECURITY/);
  assert.match(SQL, /REVOKE ALL ON public\.r5_makeup_grants FROM anon, authenticated/);
  // 不新建答案键表 → 不能出现任何针对 r5_exam_papers 的授权语句
  assert.ok(!/public\.r5_exam_papers/.test(SQL.replace(/--[^\n]*/g, '')), '候选不得建/改 r5_exam_papers');
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.r5_child_record_assessment[\s\S]*?FROM PUBLIC/);
  assert.match(SQL, /GRANT EXECUTE ON FUNCTION public\.r5_child_record_assessment[\s\S]*?TO authenticated;/);
  assert.ok(!/GRANT EXECUTE ON FUNCTION public\.r5_child_record_assessment[\s\S]{0,200}?TO anon/.test(SQL));
  // 部署前置条件必须写明：创建者须为答案键函数属主（否则 SECURITY DEFINER 读不到键）
  assert.match(SQL, /C1[^\n]*属主/);
  assert.match(SQL, /C2[^\n]*题卷/);
});

test('RPC-S10 learning_day 一律 NULL，但月份/资格/证据都是显式校验（不靠 NULL 绕过）', () => {
  assert.match(SQL, /p_subject, NULL, v_detail, v_uid, now\(\)/);
  assert.match(SQL, /'MONTH_NOT_CURRENT'/);
  assert.match(SQL, /'EVIDENCE_MISSING'/);
  // 月份只由题卷 id 推导（客户端不传 month；id 是 month-YYYY-MM 独立命名空间）
  assert.match(SQL, /v_paper_month := substr\(p_paper, 7\)/);
  assert.match(SQL, /p_paper !~ '\^month-\[0-9\]\{4\}-\(0\[1-9\]\|1\[0-2\]\)\$'/);
  // 补测授权必须**按月 + 按原课程日**精确命中（不再有"月份不符"的中间态）
  assert.match(SQL, /AND g\.source_month = v_paper_month/);
  assert.match(SQL, /AND g\.source_day = p_source_day/);
  assert.match(SQL, /'MAKEUP_NOT_QUALIFIED'/);
  assert.match(SQL, /'BAD_SOURCE_DAY'/);
  assert.match(SQL, /'MAKEUP_GRANT_EXPIRED'/);
});

test('RPC-S13 补测派生 helper 只读、不授 authenticated，且「撤回优先」在派生之前', () => {
  const fn = SQL.slice(SQL.indexOf('FUNCTION public.r5_makeup_qualified'));
  const body = fn.slice(0, fn.indexOf('$function$;'));
  assert.match(body, /STABLE/);
  assert.match(body, /SECURITY DEFINER/);
  assert.match(body, /SET search_path TO 'public', 'pg_temp'/);
  assert.ok(!/\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/.test(body), '补测派生判定必须只读');
  assert.match(body, /'FUTURE_DAY'/);
  assert.match(body, /'NO_SCHEDULED_COURSE'/);
  assert.match(body, /'COURSE_NOT_MISSED'/);
  assert.match(body, /'DERIVED_MISSED_COURSE'/);
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.r5_makeup_qualified\(text, text, text, int\) FROM anon, authenticated;/);
  assert.ok(!/GRANT EXECUTE[^;]*r5_makeup_qualified/.test(SQL), '补测派生判定不得对外授权');
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.r5_course_day_covered\(text, text, text, int\) FROM anon, authenticated;/);

  // 撤回必须在授权命中之前判（家长单独关掉某天时不能被派生路径放行）
  // 边界随 RPC 结构调整：作答封套/解包已前移到题卷命名空间之前，补测资格段之后紧跟「按题卷键推导题量」。
  const branch = SQL.slice(SQL.indexOf('-- 补测资格（SUPERVISOR-2320'), SQL.indexOf('-- 服务端按题卷键数推导题量'));
  const revokeAt = branch.indexOf("'MAKEUP_REVOKED'");
  const grantAt = branch.indexOf('SELECT * INTO v_grant');
  const deriveAt = branch.indexOf('r5_makeup_qualified(');
  assert.ok(revokeAt > 0 && grantAt > 0 && deriveAt > 0, '补测分支缺三态之一');
  assert.ok(revokeAt < grantAt, '撤回判定必须先于授权命中');
  assert.ok(grantAt < deriveAt, '人工特批优先于派生（个案例外仍可用）');
  // 证据按科目（日级证据与「缺课」定义互斥，见候选文件注释）
  const ev = SQL.slice(SQL.indexOf('-- ▼ 7. 真实答题证据'), SQL.indexOf('-- ▼ 8. 幂等写入'));
  assert.ok(!/v_src_day\)\)\)|v_src_month \|\| '-' \|\| lpad/.test(ev.split('ELSE')[1] || ''),
    '补测证据不得再按「正好那一天」要求（与缺课定义互斥）');
});

test('RPC-S12 月测资格按科目 + 完整排课日覆盖自动判定，不新增家长手工审批', () => {
  // 资格函数：只读、SECURITY DEFINER、固定 search_path、不授 authenticated/anon
  const fn = SQL.slice(SQL.indexOf('FUNCTION public.r5_month_course_qualification'));
  const body = fn.slice(0, fn.indexOf('$function$;'));
  assert.match(body, /SECURITY DEFINER/);
  assert.match(body, /SET search_path TO 'public', 'pg_temp'/);
  assert.match(body, /STABLE/);
  assert.ok(!/\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/.test(body), '资格判定必须只读');
  assert.match(fn, /REVOKE ALL ON FUNCTION public\.r5_month_course_qualification\(text, text, text\) FROM anon, authenticated;/);
  assert.ok(!/GRANT EXECUTE[^;]*r5_month_course_qualification/.test(SQL), '资格函数不得对外授权');
  // 口径：未来月拒 / 无计划 PLAN_MISSING / 缺排课日 COURSE_INCOMPLETE / 按科目
  assert.match(body, /p_month > v_now_month/);
  assert.match(body, /'FUTURE_MONTH'/);
  assert.match(body, /'PLAN_MISSING'/);
  assert.match(body, /'COURSE_INCOMPLETE'/);
  assert.match(body, /r5_course_month_plan/);
  // 单日「是否已上课」的解析收敛到 r5_course_day_covered（资格与补测派生共用一份，防漂移）
  assert.match(body, /public\.r5_course_day_covered\(p_family, p_month, p_subject, pl\.day\)/,
    '资格判定必须走共用的单日覆盖函数');
  const covFn = SQL.slice(SQL.indexOf('FUNCTION public.r5_course_day_covered'), SQL.indexOf('COMMENT ON FUNCTION public.r5_course_day_covered'));
  assert.match(covFn, /AND r\.subject = p_subject/, '证据必须按科目');
  assert.match(covFn, /r\.family_id = p_family/, '证据必须按家庭');
  // SUPERVISOR-1419 `7646214181`：日课覆盖只认原有真实完成凭证——
  // course-complete 计入；逐题 answer 单条不得算整课；course-attempt 需整轮证据（total>=5）。
  assert.match(covFn, /r\.record_type = 'course-complete'/, '正式完成凭证必须计入覆盖');
  assert.ok(!/record_type IN \('course-attempt', 'answer'\)/.test(covFn), '旧「存在即覆盖」口径必须已被替换');
  assert.ok(!/r\.record_type = 'answer'/.test(covFn), '逐题 answer 不得单独覆盖整课');
  assert.match(covFn, /r\.record_type = 'course-attempt'/, '整轮 course-attempt 仍应覆盖');
  assert.match(covFn, /r5_safe_int\(r\.record_data ->> 'total'\) >= 5/, '整轮证据必须有题量下限');
  assert.ok(!/approval|家长审批|parent_correction/.test(body), '不得引入家长手工审批依赖');

  // 闸门：未来月拒；当月与历史月都必须先过资格（"任意一次作答"不再能替代完整历史课程）
  const gate = SQL.slice(SQL.indexOf('-- ▼ 5. 月份/资格'), SQL.indexOf('-- ▼ 6. 答对数'));
  assert.match(gate, /IF v_paper_month > v_now_month THEN/);
  assert.match(gate, /r5_month_course_qualification\(p_family, v_paper_month, p_subject\)/);
  assert.match(gate, /'MONTH_NOT_QUALIFIED'/);
  assert.ok(!/IF v_paper_month <> v_now_month THEN/.test(gate), '资格判定不得只对历史月生效');
  // 80% 与四科闸门一字未动
  assert.match(SQL, /v_gate\s+numeric := 0\.8;/);
  assert.match(SQL, /p_subject NOT IN \('cn', 'ma', 'en', 'sc'\)/);
});

test('RPC-S13 月测题库注册表：独立命名空间 + 类型绑定 + 不覆盖周测键', () => {
  const REG = read('db/candidates/20261211_r5_monthly_paper_registry.sql');
  // 命名空间：paper_id 只能是 month-YYYY-MM
  assert.match(REG, /CHECK \(paper_id ~ '\^month-\[0-9\]\{4\}-\[0-9\]\{2\}\$'\)/);
  // 类型绑定：kind 只有 monthly
  assert.match(REG, /CHECK \(kind = 'monthly'\)/);
  // 不覆盖周测键：去掉注释行后，注册表里不得出现对周测注册表的任何引用
  const REG_CODE = REG.split('\n').filter((ln) => !/^\s*--/.test(ln)).join('\n');
  assert.ok(!/r5_weekly_answer_key/.test(REG_CODE), '注册表代码不得触碰生产周测答案键');
  // 逐题溯源（src 指回已验收原卷）+ 题号严格 1..N（触发器）
  assert.match(REG, /r5_exam_papers_validate/);
  assert.match(REG, /'01' 一律拒/);
  assert.match(REG, /\"src\"/);
  // 取值函数不授 anon/authenticated
  assert.match(REG, /REVOKE ALL ON FUNCTION public\.r5_exam_paper_key\(text, text\) FROM anon, authenticated;/);
  assert.ok(!/GRANT EXECUTE[^;]*r5_exam_paper_key/.test(REG), '答案键函数不得对外授权');
  // 生成器复算一致（防止手改）
  const out = execFileSync(process.execPath, ['tools/build-monthly-paper-registry.mjs', '--check'], { cwd: ROOT, encoding: 'utf8' });
  assert.match(out, /OK 注册表与生成器一致/);
});

test('RPC-S11 回滚脚本可删净：两个函数 + 一张授权表，且明确标注数据保留口径', () => {
  assert.match(RB_SQL, /DROP FUNCTION IF EXISTS public\.r5_child_record_assessment\(text, text, text, text, text, jsonb\)/);
  assert.match(RB_SQL, /DROP FUNCTION IF EXISTS public\.r5_child_assessment_best\(text, text, text, text\)/);
  assert.match(RB_SQL, /DROP FUNCTION IF EXISTS public\.r5_month_course_qualification\(text, text, text\)/);
  assert.match(RB_SQL, /DROP TABLE IF EXISTS public\.r5_makeup_grants/);
  // 本轮新增的注册表对象由**另一份**回滚负责：本文件不得越界删除
  assert.ok(!/^\s*DROP TABLE IF EXISTS public\.r5_exam_papers/m.test(RB_SQL), '注册表回滚在另一个文件');
  const RB_REG = read('db/candidates/20261211_r5_monthly_paper_registry_rollback.sql');
  assert.match(RB_REG, /DROP TABLE IF EXISTS public\.r5_exam_papers/);
  assert.match(RB_REG, /DROP TABLE IF EXISTS public\.r5_course_month_plan/);
  assert.match(RB_REG, /DROP TRIGGER IF EXISTS r5_exam_papers_validate_tg/);
  // 回滚必须显式声明「生产既有答案键函数一个字节未改」
  assert.match(RB_SQL, /r5_weekly_answer_key/);
  assert.match(RB_SQL, /不删除|保留/);
});

/* ============================ ② 碎片补丁生成物 ============================ */

test('FR-1 生成物与源文件一致（--check 无漂移）', () => {
  const out = execFileSync(process.execPath, ['tools/gen-fragment-derived-claim.mjs', '--check'],
    { cwd: ROOT, encoding: 'utf8' });
  assert.match(out, /OK generated artifacts match source/);
});

test('FR-2 补丁相对原文只改四处替换块，其余逐字节相同', () => {
  // 仓库工作树是 CRLF（Windows + autocrlf），比较前统一成 LF，否则每个行尾都会被算成差异
  const norm = (x) => x.replace(/\r\n/g, '\n');
  const start = GUARD.indexOf('CREATE OR REPLACE FUNCTION public.r5_fragment_claim(');
  const original = norm(GUARD.slice(start, GUARD.indexOf('$function$;', start) + '$function$;'.length));
  const pStart = PATCH_SQL.indexOf('CREATE OR REPLACE FUNCTION public.r5_fragment_claim(');
  const patched = norm(PATCH_SQL.slice(pStart, PATCH_SQL.indexOf('$function$;', pStart) + '$function$;'.length));

  // 反向重建：把每个替换块换回原文块（每块必须恰好命中 1 次），要求结果与原文**逐字节**相等。
  // 这比「数差异行数」严格得多；替换表由生成器导出，改一处忘改文件会被 --check 与这里同时抓住。
  let rebuilt = patched;
  for (const [from, to] of PATCH_REPLACEMENTS) {
    const hits = rebuilt.split(from).length - 1;
    assert.equal(hits, 1, '替换块命中次数必须恰好 1：' + from.split('\n')[0]);
    rebuilt = rebuilt.replace(from, to);
  }
  assert.equal(rebuilt, original, '除四处替换块之外，函数体必须与原文逐字节相同');

  // 规则常量与其它分支必须一字未动
  for (const keep of ['v_day <> v_today', "'NOT_TODAY'", 'v_daily >= v_cap',
    'v_cfg.drop_percent', "'ALREADY_CLAIMED'", 'duplicate_course', 'r5_fragment_scope_ok']) {
    assert.ok(patched.includes(keep), '补丁丢了原有分支：' + keep);
  }
});

test('FR-5 同日同科去重跨类型且只认有效抽奖行，并且仍在家庭存档锁之后', () => {
  const lockAt = PATCH_SQL.indexOf('FROM public.r5_racing_saves s\n   WHERE s.family_id = p_family FOR UPDATE');
  const fnAt = PATCH_SQL.indexOf('CREATE OR REPLACE FUNCTION public.r5_fragment_claim(');
  const dedupAt = PATCH_SQL.indexOf("IF v_kind IN ('course-complete', 'course-attempt') THEN", fnAt);
  assert.ok(lockAt > 0, '找不到家庭存档行 FOR UPDATE 加锁点');
  assert.ok(dedupAt > 0, '找不到统一去重分支');
  assert.ok(lockAt < dedupAt, '去重必须发生在家庭存档行加锁之后（否则并发设备仍可重复抽奖）');

  // 去重键从 (day, kind, subject) 收紧为 (day, subject) + 只认有效抽奖行：
  // 旧 complete 与新 attempt 属同一次学习，各抽一次就是 SUPERVISOR-2320 指出的缺陷。
  const block = PATCH_SQL.slice(dedupAt, dedupAt + 900);
  assert.ok(block.includes('d.record_day = v_day'), '去重丢失日键');
  assert.ok(block.includes('d.subject = v_subject'), '去重丢失科目键');
  assert.ok(block.includes("d.record_kind IN ('course-complete', 'course-attempt')"), '去重必须跨两种课程类记录');
  assert.ok(!block.includes('d.record_kind = v_kind'), '去重不得再按「同类型」过滤（那会让旧/新各抽一次）');
  assert.ok(/d\.pity_after > d\.pity_before/.test(block), '去重必须排除保底未变的未达标审计行');

  // 未达标（不在白名单 / 算分未达标）必须在家庭锁之前零写入早退，不落奖励账本行
  const gateAt = PATCH_SQL.indexOf('IF NOT public.r5_record_reward_eligible(p_family, p_record_id, v_kind, v_cfg) THEN', fnAt);
  assert.ok(gateAt > fnAt, '找不到达标判定调用');
  assert.ok(gateAt < lockAt, '未达标判定必须在家庭锁之前（否则会写状态表，无法声明零写入）');
  const gateBlock = PATCH_SQL.slice(gateAt, gateAt + 420);
  assert.match(gateBlock, /'status', 'INELIGIBLE'/);
  assert.match(gateBlock, /'zero_write', true/);
  assert.ok(!/INSERT INTO public\.r5_fragment_drops/.test(gateBlock), '未达标路径不得插入奖励账本行');
});

test('FR-6 判定 helper 不向 authenticated 暴露：ACL 只授 service_role + 自查归属与类型', () => {
  const acl = PATCH_SQL.slice(PATCH_SQL.indexOf('REVOKE ALL ON FUNCTION public.r5_record_reward_eligible'));
  assert.match(acl, /FROM authenticated;/);
  assert.ok(!/GRANT EXECUTE[^;]*TO[^;]*authenticated/.test(acl), 'helper 不得授 authenticated');
  assert.match(acl, /GRANT EXECUTE[^;]*TO service_role;/);
  const helper = PATCH_SQL.slice(PATCH_SQL.indexOf('FUNCTION public.r5_record_reward_eligible'),
    PATCH_SQL.indexOf('REVOKE ALL ON FUNCTION public.r5_record_reward_eligible'));
  assert.match(helper, /FROM public\.growth_learning_records r/);
  assert.match(helper, /r\.record_id = p_record_id/);
  assert.match(helper, /r\.family_id = p_family/);
  assert.match(helper, /IF v_kind IS DISTINCT FROM p_kind THEN\s+RETURN false;/);
});

test('FR-3 回滚逐字节还原原函数并删除判定函数', () => {
  const norm = (x) => x.replace(/\r\n/g, '\n'); // 同上：工作树 CRLF，仓库存 LF
  const start = GUARD.indexOf('CREATE OR REPLACE FUNCTION public.r5_fragment_claim(');
  const original = norm(GUARD.slice(start, GUARD.indexOf('$function$;', start) + '$function$;'.length));
  const rb = norm(PATCH_RB);
  assert.ok(rb.includes(original), '回滚脚本必须包含原文函数（逐字节）');
  assert.match(rb, /DROP FUNCTION IF EXISTS public\.r5_record_reward_eligible\(text, text, text, public\.r5_reward_config\)/);
  // 顺序：先还原函数，再删判定函数
  assert.ok(rb.indexOf(original) < rb.indexOf('DROP FUNCTION IF EXISTS public.r5_record_reward_eligible'));
});

test('FR-4 判定函数 fail-closed：算分函数不存在或抛错都不放行', () => {
  const helper = PATCH_SQL.slice(PATCH_SQL.indexOf('FUNCTION public.r5_record_reward_eligible'),
    PATCH_SQL.indexOf('REVOKE ALL ON FUNCTION public.r5_record_reward_eligible'));
  assert.match(helper, /to_regprocedure\('public\.r5_round_score_unified\(text\)'\) IS NOT NULL/);
  assert.match(helper, /RETURN false;\s+-- 判据函数不存在/);
  assert.match(helper, /EXCEPTION WHEN OTHERS THEN\s+RETURN false;/);
  assert.match(helper, /RETURN v_derived = 'true'/);
  // 不得把这些规则塞进补丁（规则变更需另行裁决）
  for (const forbidden of ['daily_cap =', 'pity_target =', 'drop_percent =', 'NOT_TODAY']) {
    assert.ok(!helper.includes(forbidden), '判定函数不得改动规则：' + forbidden);
  }
});

/* ============================ ③ 客户端 ============================ */

function fakeRdb(handler) {
  const calls = [];
  return {
    calls,
    rpc(name, args) { calls.push({ name, args }); return Promise.resolve(handler(name, args)); },
  };
}
const DEV = 'r5dev_11111111111111111111111111111111';
const GOOD = {
  status: 'RECORDED', record_id: 'v6-assess-monthly-synthetic-family-main-001-2026-12-ma-5of6',
  kind: 'monthly', month: '2026-12', paper: 'month-2026-12', subject: 'ma', correct: 5, total: 6, score: 83.33,
  ratio: 0.8333, gate: 0.8, passed: true, best_score: 83.33, zero_write: false,
};

test('CL-1 未完成在线验证 → 不调用 RPC（fail-closed）', async () => {
  const rdb = fakeRdb(() => ({ data: GOOD, error: null }));
  const r = await submitAssessment({
    rdb, familyId: 'synthetic-family-main-001', month: '2026-12', subject: 'ma',
    paper: 'month-2026-12', deviceId: DEV, kind: 'monthly', answers: { 1: 0 }, uploadAllowed: false,
  });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'OFFLINE_NO_UPLOAD');
  assert.equal(rdb.calls.length, 0);
});

test('CL-2 只发逐题作答，绝不发 correct/total/score', async () => {
  const rdb = fakeRdb(() => ({ data: GOOD, error: null }));
  await submitAssessment({
    rdb, familyId: 'synthetic-family-main-001', month: '2026-12', subject: 'ma',
    paper: 'month-2026-12', deviceId: DEV, kind: 'monthly', answers: { 1: 0, 2: 1 }, uploadAllowed: true,
  });
  const call = rdb.calls[0];
  assert.equal(call.name, 'r5_child_record_assessment');
  const keys = Object.keys(call.args);
  assert.deepEqual(keys.sort(),
    ['p_answers', 'p_device', 'p_family', 'p_kind', 'p_paper', 'p_source_day', 'p_subject']);
  for (const k of ['correct', 'total', 'score', 'passed', 'p_correct', 'p_total', 'p_score']) {
    assert.ok(!(k in call.args), '不应发送 ' + k);
  }
});

test('CL-3 服务端 RECORDED → 采纳服务端分数与达标（83.33，不是 80）', async () => {
  const rdb = fakeRdb(() => ({ data: GOOD, error: null }));
  const r = await submitAssessment({
    rdb, familyId: 'synthetic-family-main-001', month: '2026-12', subject: 'ma',
    paper: 'month-2026-12', deviceId: DEV, kind: 'monthly', answers: { 1: 0 }, uploadAllowed: true,
  });
  assert.equal(r.ok, true);
  assert.equal(r.record.score, 83.33);
  assert.equal(r.record.passed, true);
  assert.equal(r.record.authority, 'server');
});

test('CL-4 服务端拒绝 → 不假装成功，且把状态透传', async () => {
  const rdb = fakeRdb(() => ({ data: { status: 'FORBIDDEN_FAMILY', zero_write: true }, error: null }));
  const r = await submitAssessment({
    rdb, familyId: 'synthetic-family-main-001', month: '2026-12', subject: 'ma',
    paper: 'month-2026-12', deviceId: DEV, kind: 'monthly', answers: { 1: 0 }, uploadAllowed: true,
  });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'FORBIDDEN_FAMILY');
  assert.match(r.message, /不属于这个家庭/);
});

test('CL-5 网络/RPC 错误 → ok=false 并保留错误码（不降级到写表）', async () => {
  const rdb = fakeRdb(() => ({ data: null, error: { code: 'PERMISSION_DENIED_NO_IDENTITY', message: 'permission denied' } }));
  const r = await submitAssessment({
    rdb, familyId: 'synthetic-family-main-001', month: '2026-12', subject: 'ma',
    paper: 'month-2026-12', deviceId: DEV, kind: 'monthly', answers: { 1: 0 }, uploadAllowed: true,
  });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'PERMISSION_DENIED_NO_IDENTITY');
});

test('CL-6 服务端自称 RECORDED 但分数自相矛盾 → 不采信', async () => {
  // 5/6 = 83.33，服务端却报 100 分：宁可当没拿到，也不能显示凭空的满分
  const bad = { ...GOOD, score: 100 };
  const r = await submitAssessment({
    rdb: fakeRdb(() => ({ data: bad, error: null })), familyId: 'synthetic-family-main-001',
    month: '2026-12', subject: 'ma', paper: 'month-2026-12', deviceId: DEV, kind: 'monthly',
    answers: { 1: 0 }, uploadAllowed: true,
  });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'RPC_BAD_PAYLOAD');
  // 反过来：passed 与 gate 不一致时必须拒绝
  const liar = { ...GOOD, passed: false };
  const r2 = await submitAssessment({
    rdb: fakeRdb(() => ({ data: liar, error: null })), familyId: 'synthetic-family-main-001',
    month: '2026-12', subject: 'ma', paper: 'month-2026-12', deviceId: DEV, kind: 'monthly',
    answers: { 1: 0 }, uploadAllowed: true,
  });
  assert.equal(r2.ok, false);
  assert.equal(r2.status, 'RPC_BAD_PAYLOAD');
});

test('CL-7 normalizeRecord 对缺字段/类型错误一律返回 null（不编分数）', () => {
  assert.equal(normalizeRecord({ correct: 5 }, {}), null);
  assert.equal(normalizeRecord({ correct: 5, total: 6, score: 83.33 }, {}), null); // 缺 passed
  assert.equal(normalizeRecord({ correct: '5', total: 6, score: 83.33, passed: true }, {}), null);
  assert.equal(normalizeRecord({ correct: 0, total: 0, score: 0, passed: false }, {}), null);
});

test('CL-8 readBest 透传 attempts 与 best（含未达标明细）', async () => {
  const rdb = fakeRdb(() => ({
    data: { status: 'OK', attempts: 3, gate: 0.8, best: { record_id: 'x', correct: 5, total: 6, score: 83.33, passed: true } },
    error: null,
  }));
  const r = await readBest({
    rdb, familyId: 'synthetic-family-main-001', month: '2026-12', subject: 'ma', kind: 'monthly', uploadAllowed: true,
  });
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 3);
  assert.equal(r.best.score, 83.33);
});

test('CL-9 状态文案不得把未知状态说成成功', () => {
  assert.match(describeStatus('ANSWER_SET_MISMATCH'), /不匹配/);
  assert.ok(!/成功|已保存/.test(describeStatus('SOMETHING_NEW')));
  assert.ok(!/成功|已保存/.test(describeStatus('RPC_BAD_PAYLOAD')));
});

test('CL-10 validateSubmission 拒绝空作答/数组/超范围下标/非法题号，接受载荷形态', () => {
  const base = { familyId: 'synthetic-family-main-001', subject: 'ma', paper: 'month-2026-12', deviceId: DEV, kind: 'monthly' };
  assert.equal(validateSubmission({ ...base, answers: {} }).ok, false);
  assert.equal(validateSubmission({ ...base, answers: ['A'] }).ok, false);
  assert.equal(validateSubmission({ ...base, answers: { q1: 1 } }).ok, false);      // 题号必须是 1..N
  assert.equal(validateSubmission({ ...base, answers: { 1: 6 } }).ok, false);        // 下标上限 0..5（逐题 opt 由服务端复核）
  assert.equal(validateSubmission({ ...base, answers: { 1: 0 } }).ok, true);
  assert.equal(validateSubmission({ ...base, answers: { 1: 3 } }).ok, true);         // 英语真实卷 4 选项 → 下标 3 合法
  // 载荷形态（孩子在洗牌后实际点的那个选项）：字符串 / scene 题的 [emoji, 中文]
  assert.equal(validateSubmission({ ...base, answers: { 1: '请帮助我。' } }).ok, true);
  assert.equal(validateSubmission({ ...base, answers: { 1: ['👦🟡', '戴黄帽子的男孩'] } }).ok, true);
  assert.equal(validateSubmission({ ...base, answers: { 1: '' } }).ok, false);       // 空载荷不是选项
  assert.equal(validateSubmission({ ...base, answers: { 1: ['a'] } }).ok, false);    // 不是二元组
  assert.equal(validateSubmission({ ...base, answers: { 1: { h: 'x' } } }).ok, false); // 不认任意对象
  assert.equal(validateSubmission({ ...base, paper: 'month-2026' , answers: { 1: 0 } }).ok, false);
  // 周测日期 id 不是合法月测卷（独立命名空间，本地就拦）
  assert.equal(validateSubmission({ ...base, paper: '2026-11-15', answers: { 1: 0 } }).ok, false);
  // 设备必须给出合法 uid
  assert.equal(validateSubmission({ ...base, deviceId: '', answers: { 1: 0 } }).ok, false);
  // 补测必须指明原课程日；月测不得带
  assert.equal(validateSubmission({ ...base, kind: 'makeup', answers: { 1: 0 } }).ok, false);
  assert.equal(validateSubmission({ ...base, kind: 'makeup', sourceDay: 5, answers: { 1: 0 } }).ok, false);
  // MAKEUP-DAYPAPER-20261212：命名空间按 kind 绑定 —— 补测只认 day- 卷，月测只认 month- 卷。
  // 旧断言「makeup + month- 卷合法」等于默许「用月测替代补测」（SUPERVISOR-1017 7642193418 第 2 点）。
  assert.equal(validateSubmission({ ...base, kind: 'makeup', sourceDay: 5, paper: 'day-2026-11-05', answers: { 1: 0 } }).ok, true);
  assert.equal(validateSubmission({ ...base, paper: 'day-2026-11-05', answers: { 1: 0 } }).ok, false);
  assert.equal(validateSubmission({ ...base, kind: 'makeup', sourceDay: 5, paper: 'day-2026-11', answers: { 1: 0 } }).ok, false);
  assert.equal(validateSubmission({ ...base, sourceDay: 5, answers: { 1: 0 } }).ok, false);
  assert.equal(validateSubmission({ ...base, kind: 'weekly', answers: { 1: 0 } }).ok, false);
});

test('CL-11 rdb-client 的 rpc 打的是 /rpc/<name>，带 Bearer 与 JSON body', async () => {
  const seen = {};
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.url = String(url);
    seen.init = init;
    return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'RECORDED' }) };
  };
  try {
    const db = makeRdb({ getAccessToken: async () => ({ accessToken: 'test-token' }) });
    const out = await db.rpc('r5_child_record_assessment', { p_family: 'f-0001' });
    assert.equal(out.error, null);
    assert.match(seen.url, /\/rpc\/r5_child_record_assessment$/);
    assert.equal(seen.init.method, 'POST');
    assert.equal(seen.init.headers.authorization, 'Bearer test-token');
    assert.deepEqual(JSON.parse(seen.init.body), { p_family: 'f-0001' });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('CL-12 补测记录的来源日必须与服务端一致（跨日隔离可被客户端复核）', () => {
  const mkMakeup = (day, srvDay) => ({
    status: 'RECORDED', record_id: `v6-assess-makeup-f-0001-2026-11-ma-d${String(srvDay).padStart(2, '0')}-5of6`,
    kind: 'makeup', month: '2026-11', paper: 'day-2026-11-' + String(srvDay).padStart(2, '0'), subject: 'ma',
    correct: 5, total: 6, score: 83.33, ratio: 0.8333, gate: 0.8, passed: true,
    best_score: 83.33, source_day: srvDay, zero_write: false,
  });
  assert.ok(normalizeRecord(mkMakeup(5, 5), {
    familyId: 'f-0001', paper: 'day-2026-11-05', subject: 'ma', kind: 'makeup', sourceDay: 5,
  }));
  assert.equal(normalizeRecord(mkMakeup(5, 12), {
    familyId: 'f-0001', paper: 'day-2026-11-05', subject: 'ma', kind: 'makeup', sourceDay: 5,
  }), null);
});

test('CL-13 月测提交带 sourceDay → 本地拒绝（不允许用补测参数混进月测）', async () => {
  const rdb = fakeRdb(() => ({ data: GOOD, error: null }));
  const r = await submitAssessment({
    rdb, familyId: 'synthetic-family-main-001', deviceId: DEV, paper: 'month-2026-12',
    subject: 'ma', kind: 'monthly', sourceDay: 5, answers: { 1: 0 }, uploadAllowed: true,
  });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'SOURCE_DAY_NOT_ALLOWED');
  assert.equal(rdb.calls.length, 0);
});

test('RPC-S14 12-13 缺卷兜底候选：写死原有映射、不造题、回滚逐字还原原函数', () => {
  const FB = read('db/candidates/20261211_weekly_paper_fallback.sql');
  const FB_RB = read('db/candidates/20261211_weekly_paper_fallback_rollback.sql');
  // 原有显式映射一字不改
  for (const [d, p] of [['2026-11-22', '2026-11-15'], ['2026-11-29', '2026-11-22'], ['2026-12-06', '2026-11-29']]) {
    assert.ok(FB.includes(`WHEN '${d}' THEN '${p}'`), '缺少原有映射 ' + d);
    assert.ok(FB_RB.includes(`WHEN '${d}' THEN '${p}'`), '回滚缺少原有映射 ' + d);
  }
  // 不写注册表、不造题：兜底只读注册表键
  assert.ok(!/INSERT\s+INTO\s+public\.r5_weekly_answer_key_store/i.test(FB), '兜底不得写答案键注册表');
  assert.ok(!/INSERT\s+INTO\s+public\.r5_exam_papers/i.test(FB), '兜底不得写月测题库');
  // fail-closed：没有任何可用卷时返回 NULL，而不是随便挑一份
  assert.match(FB, /RETURN v_paper;/, '兜底只返回查询结果（可能 NULL），不得兜成常量');
  // 只替换一个函数
  const defs = FB.match(/CREATE OR REPLACE FUNCTION/g) || [];
  assert.equal(defs.length, 1, '兜底候选只应替换 1 个函数');
  assert.match(FB, /r5_weekly_paper_for_exam/);
});
