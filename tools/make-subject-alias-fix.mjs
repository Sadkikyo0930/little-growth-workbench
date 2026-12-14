#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / SUBJECT-ALIAS-FIX（2026-12-14）
 *
 * 授权依据：SUPERVISOR-GOLIVE-REVIEW-7683531507 `7683847124`（2026-12-14T00:43:53Z）
 *   「db/candidates/20261212_r5_course_day_covered_legacy.sql 中四类记录匹配均 r.subject=p_subject，
 *     生产中文科目与计划/RPC 英文代码冲突；并且 20261213_r5_monthly_assessment_rpc.sql:376 交卷的
 *     同月同科证据也直接 r.subject=p_subject，仅修 basis 仍可能 EVIDENCE_MISSING。
 *     请仅做最小隔离修复：四科固定映射 cn↔语文、ma↔数学、en↔英语、sc↔科学，覆盖资格及真实证据两处，
 *     保留历史中文/代码记录，不改写原记录，不混科、不放宽课程完成闸门。」
 *
 * 本工具只做「同语义重定义」：从两份**已应用**的迁移文件里取出 3 个函数原文，
 * 只改 subject 比较与入参规范化，其余逐字不动；输出：
 *   · db/candidates/20261214_r5_subject_alias_fix.sql          前滚（CREATE OR REPLACE + REVOKE，零 DROP/零 DELETE）
 *   · db/candidates/20261214_r5_subject_alias_fix_rollback.sql 回退（把 3 个函数退回原文）
 *
 * 用法：
 *   node tools/make-subject-alias-fix.mjs          生成两份文件（并打印各替换点计数）
 *   node tools/make-subject-alias-fix.mjs --check  只校验「磁盘上的前滚文件 == 本工具重算结果」
 *
 * 不做：不连生产、不改原迁移文件、不新增数据库对象、不改 80% 闸门/成绩覆盖/课程完成规则。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEGACY = 'db/candidates/20261212_r5_course_day_covered_legacy.sql';
const RPC = 'db/candidates/20261213_r5_monthly_assessment_rpc.sql';
const OUT_FORWARD = 'db/candidates/20261214_r5_subject_alias_fix.sql';
const OUT_ROLLBACK = 'db/candidates/20261214_r5_subject_alias_fix_rollback.sql';

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** 取出一个函数的完整定义块（CREATE OR REPLACE ... $function$;），含元数据注释行 */
function block(text, name) {
  const start = text.indexOf('CREATE OR REPLACE FUNCTION public.' + name + '(');
  if (start < 0) throw new Error('function not found: ' + name);
  const endMark = '$function$;';
  const end = text.indexOf(endMark, start);
  if (end < 0) throw new Error('function end not found: ' + name);
  return text.slice(start, end + endMark.length);
}

let failures = 0;
function sub(text, from, to, expect, label) {
  const parts = text.split(from);
  const n = parts.length - 1;
  if (n !== expect) {
    failures++;
    console.error(`SUB-MISMATCH ${label}: expected ${expect}, got ${n}`);
    return text;
  }
  return parts.join(to);
}

/* ---------- 1) 逐日覆盖 basis：四段 EXISTS 的 subject 比较 ---------- */
const ALIAS_CTE = `WITH s AS (
  -- SUBJECT-ALIAS（SUPERVISOR 7683847124）：四科固定映射，代码 ↔ 生产历史中文口径双向等价。
  -- 生产 growth_learning_records.subject 历史值全是中文（语文/数学/英语/科学），
  -- 而 r5_course_month_plan / r5_exam_papers / 前端入口用代码（cn/ma/en/sc）；
  -- 这里只做**读取时等价**，不改写任何历史行、不合并不同科目、不放宽课程完成口径。
  SELECT CASE lower(btrim(coalesce(p_subject, '')))
           WHEN 'cn' THEN ARRAY['cn', '语文']
           WHEN '语文' THEN ARRAY['cn', '语文']
           WHEN 'ma' THEN ARRAY['ma', '数学']
           WHEN '数学' THEN ARRAY['ma', '数学']
           WHEN 'en' THEN ARRAY['en', '英语']
           WHEN '英语' THEN ARRAY['en', '英语']
           WHEN 'sc' THEN ARRAY['sc', '科学']
           WHEN '科学' THEN ARRAY['sc', '科学']
           ELSE ARRAY[btrim(coalesce(p_subject, ''))]
         END AS subs
)
SELECT CASE`;

function fixBasis(src) {
  let s = block(src, 'r5_course_day_covered_basis');
  s = sub(s, '\n  SELECT CASE\n', '\n  ' + ALIAS_CTE + '\n', 1, 'basis-select');
  s = sub(s,
    'FROM public.growth_learning_records r\n       WHERE r.family_id = p_family AND r.subject = p_subject',
    'FROM public.growth_learning_records r, s\n       WHERE r.family_id = p_family AND r.subject = ANY(s.subs)',
    4, 'basis-exists');
  if (s.includes('r.subject = p_subject')) { failures++; console.error('basis leftover r.subject = p_subject'); }
  return s;
}

/* ---------- 2) 资格：入参规范化（接受代码或中文），计划/逐日判定统一用代码 ---------- */
const QUAL_NORM = `  -- SUBJECT-ALIAS（SUPERVISOR 7683847124）：入参接受代码 cn/ma/en/sc 或生产历史中文口径，
  -- 规范化为代码后再查计划/题卷（这两张表用代码），逐日覆盖再按别名等价匹配历史中文记录。
  -- 只做等价映射：不改写历史行、不混科、不放宽「该科该月排课日全部完成」的既有口径。
  v_scode := CASE lower(btrim(coalesce(p_subject, '')))
               WHEN 'cn' THEN 'cn' WHEN '语文' THEN 'cn'
               WHEN 'ma' THEN 'ma' WHEN '数学' THEN 'ma'
               WHEN 'en' THEN 'en' WHEN '英语' THEN 'en'
               WHEN 'sc' THEN 'sc' WHEN '科学' THEN 'sc'
               ELSE NULL END;
  IF v_scode IS NULL THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_SUBJECT');
  END IF;`;

const QUAL_VARS = `  v_scode     text;     -- 规范化科目代码 cn/ma/en/sc`;
/** 交卷 RPC 额外需要别名数组本身（证据按别名等价匹配） */
const CHILD_VARS = `  v_subs      text[];   -- 本科目等价别名集合（代码 + 历史中文口径）
  v_scode     text;     -- 规范化科目代码 cn/ma/en/sc`;
/** 代码 → 历史中文口径的唯一映射点（child 用；qualification 走 r5_course_day_covered 内部别名） */
const SUBS_ASSIGN = `  v_subs := ARRAY[v_scode,
    CASE v_scode WHEN 'cn' THEN '语文' WHEN 'ma' THEN '数学'
                 WHEN 'en' THEN '英语' ELSE '科学' END];`;

function fixQualification(src) {
  let s = block(src, 'r5_month_course_qualification');
  s = sub(s, "  v_missing   jsonb := '[]'::jsonb;", "  v_missing   jsonb := '[]'::jsonb;\n" + QUAL_VARS, 1, 'qual-vars');
  s = sub(s, `  IF p_subject IS NULL OR p_subject NOT IN ('cn','ma','en','sc') THEN
    RETURN jsonb_build_object('qualified', false, 'reason', 'BAD_SUBJECT');
  END IF;`, QUAL_NORM, 1, 'qual-bad-subject');
  s = sub(s, 'WHERE p.month = p_month AND p.subject = p_subject;', 'WHERE p.month = p_month AND p.subject = v_scode;', 1, 'qual-plan-1');
  s = sub(s, 'WHERE p.month = p_month AND p.subject = p_subject\n', 'WHERE p.month = p_month AND p.subject = v_scode\n', 1, 'qual-plan-2');
  s = sub(s, 'public.r5_course_day_covered(p_family, p_month, p_subject, pl.day)',
    'public.r5_course_day_covered(p_family, p_month, v_scode, pl.day)', 1, 'qual-covered');
  s = sub(s, "'month', p_month, 'subject', p_subject,", "'month', p_month, 'subject', v_scode, 'subject_input', p_subject,", 3, 'qual-echo');
  return s;
}

/* ---------- 3) 交卷 RPC：真实答题证据也按别名等价匹配 ---------- */
function fixChildRecord(src) {
  let s = block(src, 'r5_child_record_assessment');
  s = sub(s, '  v_qual        jsonb;', '  v_qual        jsonb;\n' + CHILD_VARS, 1, 'child-vars');
  s = sub(s, `  IF p_subject IS NULL OR p_subject NOT IN ('cn', 'ma', 'en', 'sc') THEN
    RETURN jsonb_build_object('status', 'BAD_SUBJECT', 'zero_write', true);
  END IF;`, QUAL_NORM.replace("'qualified', false, 'reason', 'BAD_SUBJECT'", "'status', 'BAD_SUBJECT', 'zero_write', true")
      + '\n' + SUBS_ASSIGN, 1, 'child-bad-subject');
  s = sub(s, 'v_key := public.r5_exam_paper_key(p_paper, p_subject);', 'v_key := public.r5_exam_paper_key(p_paper, v_scode);', 1, 'child-key');
  s = sub(s, 'v_qual := public.r5_month_course_qualification(p_family, v_paper_month, p_subject);',
    'v_qual := public.r5_month_course_qualification(p_family, v_paper_month, v_scode);', 1, 'child-qual');
  s = sub(s, '     AND r.subject = p_subject\n', '     AND r.subject = ANY(v_subs)\n', 1, 'child-evidence');
  s = sub(s, "v_prefix := 'v6-assess-monthly-' || p_family || '-' || v_paper_month || '-' || p_subject || '-';",
    "v_prefix := 'v6-assess-monthly-' || p_family || '-' || v_paper_month || '-' || v_scode || '-';", 1, 'child-prefix');
  s = sub(s, "(v_record_id, p_family, 'monthly-exam', p_subject, NULL, v_detail, v_uid, now())",
    "(v_record_id, p_family, 'monthly-exam', v_scode, NULL, v_detail, v_uid, now())", 1, 'child-insert');
  s = sub(s, "    'subject', p_subject,\n    'correct', v_correct,",
    "    'subject', v_scode,\n    'subject_input', p_subject,\n    'correct', v_correct,", 2, 'child-detail');
  return s;
}

const REVOKES = `REVOKE ALL ON FUNCTION public.r5_course_day_covered_basis(text, text, text, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_course_day_covered_basis(text, text, text, int) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, integer, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_child_record_assessment(text, text, text, text, text, integer, jsonb) FROM anon;`;

const HEADER = `-- AGO-WB-REAL-002 / SUBJECT-ALIAS-FIX —— 生成物，勿手改（生成器 tools/make-subject-alias-fix.mjs）
-- 指令：SUPERVISOR-GOLIVE-REVIEW-7683531507 \`7683847124\`（2026-12-14T00:43:53Z）
--
-- 缺陷（生产只读实证见交付帖）：生产 growth_learning_records.subject 历史值全是中文
-- （语文/数学/英语/科学），而 r5_course_month_plan / r5_exam_papers / 前端入口用代码
-- （cn/ma/en/sc）；原实现四处 \`r.subject = p_subject\` 直接比较 ⇒ 用代码调用时中文历史记录
-- 一律不命中：覆盖恒 false（COURSE_INCOMPLETE）、交卷证据恒空（EVIDENCE_MISSING）。
--
-- 修复范围（只有 subject 的**读取等价**，共 3 个函数的同语义重定义）：
--   1) r5_course_day_covered_basis   四段 EXISTS 的 subject 比较 → ANY(别名数组)
--   2) r5_month_course_qualification 入参规范化为代码后再查计划；逐日判定按代码 + 别名
--   3) r5_child_record_assessment    §7 同月同科真实答题证据 → ANY(别名数组)；题卷/成绩行统一用代码
--
-- 明确不做：
--   · 零 DROP / 零 DELETE / 零 UPDATE：不改写任何历史记录、不迁移数据、不新增数据库对象；
--   · 不改 80% 达标线、不改成绩覆盖规则、不改周测取最佳、不放宽「课程全部完成才可月测」；
--   · 不合并不同科目（cn 只认 cn/语文，绝不跨科）；未知/空科目仍返回 BAD_SUBJECT。
--
-- 回退：db/candidates/20261214_r5_subject_alias_fix_rollback.sql（把 3 个函数退回原文，幂等）。

`;

const ROLL_HEADER = `-- AGO-WB-REAL-002 / SUBJECT-ALIAS-FIX 回退 —— 生成物，勿手改
-- 用途：把 3 个函数退回 20261214_r5_subject_alias_fix.sql 之前的原文（逐字取自
--   20261212_r5_course_day_covered_legacy.sql / 20261213_r5_monthly_assessment_rpc.sql）。
-- 只做 CREATE OR REPLACE：零 DROP / 零 DELETE，不动任何数据行与 ACL 之外的元数据。

`;

function build() {
  failures = 0;
  const legacySrc = read(LEGACY);
  const rpcSrc = read(RPC);
  const basisOrig = block(legacySrc, 'r5_course_day_covered_basis');
  const qualOrig = block(rpcSrc, 'r5_month_course_qualification');
  const childOrig = block(rpcSrc, 'r5_child_record_assessment');

  const basisNew = fixBasis(legacySrc);
  const qualNew = fixQualification(rpcSrc);
  const childNew = fixChildRecord(rpcSrc);
  if (failures) throw new Error('replacement count mismatch: ' + failures);

  const forward = HEADER + basisNew + '\n\n' + qualNew + '\n\n' + childNew + '\n\n' + REVOKES + '\n';
  const rollback = ROLL_HEADER + basisOrig + '\n\n' + qualOrig + '\n\n' + childOrig + '\n\n' + REVOKES + '\n';
  return { forward, rollback };
}

const { forward, rollback } = build();
const sha = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');

if (process.argv.includes('--check')) {
  const disk = read(OUT_FORWARD);
  const diskRoll = read(OUT_ROLLBACK);
  const same = disk === forward && diskRoll === rollback;
  console.log(JSON.stringify({
    check: same ? 'OK' : 'DRIFT',
    forward_sha256: sha(forward), disk_forward_sha256: sha(disk),
    rollback_sha256: sha(rollback), disk_rollback_sha256: sha(diskRoll),
    forward_bytes: Buffer.byteLength(forward), rollback_bytes: Buffer.byteLength(rollback),
    forward_has_drop: /\bDROP\b/i.test(forward.replace(/--.*$/gm, '')),
    forward_has_delete: /\bDELETE\b/i.test(forward.replace(/--.*$/gm, '')),
    forward_create_table: /\bCREATE\s+TABLE\b/i.test(forward),
  }, null, 2));
  process.exit(same ? 0 : 3);
}

fs.writeFileSync(path.join(ROOT, OUT_FORWARD), forward, 'utf8');
fs.writeFileSync(path.join(ROOT, OUT_ROLLBACK), rollback, 'utf8');
console.log(JSON.stringify({
  forward: OUT_FORWARD, forward_bytes: Buffer.byteLength(forward), forward_sha256: sha(forward),
  rollback: OUT_ROLLBACK, rollback_bytes: Buffer.byteLength(rollback), rollback_sha256: sha(rollback),
  functions: ['r5_course_day_covered_basis', 'r5_month_course_qualification', 'r5_child_record_assessment'],
}, null, 2));
