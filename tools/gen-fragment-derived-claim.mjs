/**
 * tools/gen-fragment-derived-claim.mjs —— 生成「碎片派生达标来源」候选补丁与回滚
 *
 * 为什么要生成而不是手写整段函数：
 *   `r5_fragment_claim` 是 240 行的服务端权威函数（记录校验 / 概率 / 上限 / 保底 / 碎片 id）。
 *   手抄整段必然出现「抄错一行」的风险，而本轮授权只允许**改一处判定来源**。
 *   所以这里直接从仓库里的原文件 `db/20261114_fragment_scope_guard.sql` 抽出原函数字节，
 *   只做**一行替换**，并把「原文 vs 补丁」的差异写进生成物头部，便于主管逐字复核。
 *
 * 用法：node tools/gen-fragment-derived-claim.mjs [--check]
 *   --check：只校验生成物与当前源一致（不一致退出码 1），不写盘。
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SOURCE = 'db/20261114_fragment_scope_guard.sql';
const OUT_PATCH = 'db/candidates/20261211_fragment_derived_claim.sql';
const OUT_ROLLBACK = 'db/candidates/20261211_fragment_derived_claim_rollback.sql';

/** 唯一的改动行（原文）。改这一行 = 改奖励达标来源，必须与主管指令逐字对齐。 */
export const ORIGINAL_LINE = '  IF NOT (v_kind = ANY (v_cfg.eligible_record_types)) THEN';
/** 替换行：判据搬进 r5_record_reward_eligible，正常白名单分支一行未改。 */
export const REPLACEMENT_LINE =
  '  -- ▼ 派生达标兼容（候选改动 1/2）：白名单仍优先，只有服务端派生 course_complete_ok=true 的\n'
  + '  --   course-attempt 才放行；算分函数签名未确认时 fail-closed（返回 false，不产出也不消耗保底）\n'
  + '  IF NOT public.r5_record_reward_eligible(p_family, p_record_id, v_kind, v_cfg) THEN';

/** 改动 2/2：同日同科去重从「仅 course-complete」扩到两种课程类记录（SUPERVISOR-2116）。 */
export const ORIGINAL_DEDUP_LINE = "  IF v_kind = 'course-complete' THEN";
export const REPLACEMENT_DEDUP_LINE =
  '  -- ▼ 同日同科去重（候选改动 2/2，SUPERVISOR-2116）：两种课程类记录统一去重。\n'
  + "  --   原版只对 course-complete 去重，course-attempt 可被多台设备重复抽奖；\n"
  + '  --   同一个家庭存档行已在上方 FOR UPDATE 加锁，因此统一去重仍在同一把家庭锁内。\n'
  + "  IF v_kind IN ('course-complete', 'course-attempt') THEN";

const HELPER = `-- ---------------------------------------------------------------------------
-- 0. 达标来源判定（新增；不动任何规则常量）
--    ① 现行口径：record_type ∈ r5_reward_config.eligible_record_types → 达标（原样保留）
--    ② 兼容口径：record_type='course-attempt' 时，只有**服务端派生**的
--       course_complete_ok=true 才算达标（不得把「verify OK」当达标，也不能把全部 attempt 纳入奖励）
--    ③ 其它情况一律 false
--    安全（SUPERVISOR-2116）：本函数是 SECURITY DEFINER，**不授予 authenticated / anon**
--       —— 否则任何登录用户都能拿任意 record_id 来问「这条算不算达标」，等于暴露判分口子。
--       只授 service_role，由 SECURITY DEFINER 的 r5_fragment_claim（属主权限）内部调用。
--       另外在这里自己复核「记录归属」与「类型一致」：不能拿 A 家庭的记录替 B 家庭判分，
--       也不能把 course-complete 的记录冒充 course-attempt 传入。
--    算分函数名/签名取自 docs/v6-prod-contract-readonly-20261211.md §3.4（生产函数体内引用），
--    但**签名未在只读预检中确认** → 用 to_regprocedure 探测，探测不到就 fail-closed，
--    绝不因为「拿不到判据」而放行。
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.r5_record_reward_eligible(
  p_family    text,
  p_record_id text,
  p_kind      text,
  p_cfg       public.r5_reward_config
) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_derived text;
  v_kind    text;
BEGIN
  IF p_cfg IS NULL OR p_family IS NULL OR p_family = '' THEN
    RETURN false;
  END IF;
  IF p_record_id IS NULL OR p_record_id = '' THEN
    RETURN false;
  END IF;
  -- 记录归属 + 类型一致：判分对象必须是**本家庭**的记录，且类型与调用方声称的一致
  SELECT r.record_type INTO v_kind
    FROM public.growth_learning_records r
   WHERE r.record_id = p_record_id
     AND r.family_id = p_family;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF v_kind IS DISTINCT FROM p_kind THEN
    RETURN false;
  END IF;
  -- ① 现行口径（与打补丁前完全一致）
  IF p_kind = ANY (p_cfg.eligible_record_types) THEN
    RETURN true;
  END IF;
  -- ② 兼容口径：只对 course-attempt 生效
  IF p_kind IS DISTINCT FROM 'course-attempt' THEN
    RETURN false;
  END IF;
  BEGIN
    IF to_regprocedure('public.r5_round_score_unified(text)') IS NOT NULL THEN
      EXECUTE 'SELECT public.r5_round_score_unified($1)::jsonb ->> ''course_complete_ok'''
        INTO v_derived USING p_record_id;
    ELSIF to_regprocedure('public.r5_round_score_v5(text)') IS NOT NULL THEN
      EXECUTE 'SELECT public.r5_round_score_v5($1)::jsonb ->> ''course_complete_ok'''
        INTO v_derived USING p_record_id;
    ELSE
      RETURN false;   -- 判据函数不存在 → 不放行（fail-closed）
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN false;     -- 算分抛错 / 返回形状不符 → 不放行
  END;
  RETURN v_derived = 'true';
END;
$function$;

REVOKE ALL ON FUNCTION public.r5_record_reward_eligible(text, text, text, public.r5_reward_config) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_record_reward_eligible(text, text, text, public.r5_reward_config) FROM anon;
REVOKE ALL ON FUNCTION public.r5_record_reward_eligible(text, text, text, public.r5_reward_config) FROM authenticated;
-- 只授 service_role：authenticated 直接调用会被拒（不能拿 record_id 问「算不算达标」）
GRANT EXECUTE ON FUNCTION public.r5_record_reward_eligible(text, text, text, public.r5_reward_config) TO service_role;

`;

function extract(src) {
  const start = src.indexOf('CREATE OR REPLACE FUNCTION public.r5_fragment_claim(');
  if (start < 0) throw new Error('r5_fragment_claim not found in ' + SOURCE);
  const end = src.indexOf('$function$;', start);
  if (end < 0) throw new Error('r5_fragment_claim end marker not found');
  return src.slice(start, end + '$function$;'.length);
}

function build() {
  // 统一成 LF：仓库里存的是 LF，工作树被 autocrlf 改成 CRLF，直接抽会把 CRLF 带进生成物
  const src = readFileSync(path.resolve(ROOT, SOURCE), 'utf8').replace(/\r\n/g, '\n');
  const original = extract(src);
  const hits = original.split(ORIGINAL_LINE).length - 1;
  if (hits !== 1) throw new Error('expected exactly 1 predicate line, got ' + hits);
  let patched = original.replace(ORIGINAL_LINE, REPLACEMENT_LINE);
  const dedupHits = patched.split(ORIGINAL_DEDUP_LINE).length - 1;
  if (dedupHits !== 1) throw new Error('expected exactly 1 dedup line, got ' + dedupHits);
  patched = patched.replace(ORIGINAL_DEDUP_LINE, REPLACEMENT_DEDUP_LINE);

  const header = `-- ============================================================================
-- 20261211_fragment_derived_claim.sql —— 碎片「派生达标来源」候选补丁（**隔离候选，未授权生产执行**）
--
-- 授权依据：SUPERVISOR-1915 \`7618654023\` + SUPERVISOR-2116 \`7621624961\`
--   「碎片只修复与现行服务端达标来源的兼容性，保留 60%/cap2/pity5/NOT_TODAY 及既有领取去重，
--     不补发；先核实 verify OK 与 course_complete_ok 区别，不能将 32 条 OK 等同达标。」
--   「碎片补丁仍仅在 v_kind=course-complete 时执行同日同科去重，新 course-attempt 可重复抽奖，
--     须在家庭锁内统一两种类型的同日同科去重，且 helper SECURITY DEFINER 不得直接向
--     authenticated 暴露任意记录判分。」
--
-- 生成方式：由 \`tools/gen-fragment-derived-claim.mjs\` 从 \`${SOURCE}\` 抽出原函数字节后**只替换两处**。
-- 本文件因此可被机器验证：除两处 REPLACEMENT 外，函数体与仓库原文逐字节相同（见
-- \`tests/assessment-rpc-contract.test.mjs\` 的 FR-1..FR-6）。
--
-- 改动内容（总计 2 处）：
--   1) 原：  ${ORIGINAL_LINE.trim()}
--      新：  IF NOT public.r5_record_reward_eligible(p_family, p_record_id, v_kind, v_cfg) THEN
--   2) 原：  ${ORIGINAL_DEDUP_LINE.trim()}
--      新：  IF v_kind IN ('course-complete', 'course-attempt') THEN
--
-- 未改动（逐项确认，均有断言）：
--   · \`v_day <> v_today → NOT_TODAY\`（离线次日补同步仍领不到，规则保留）
--   · 掉落概率 / 每日上限 / 保底 / 碎片 id 全部仍读 \`r5_reward_config\`（60 / cap2 / pity5）
--   · \`ALREADY_CLAIMED\`（同 record_id）与 \`duplicate_course\`（同日同科）判定逻辑原样保留，
--     只把「参与去重的类型集合」从 1 种扩到 2 种；去重查询仍在家庭存档行 FOR UPDATE 之后
--   · 入口守卫 \`r5_fragment_scope_ok\`、\`SAVE_NOT_INITIALIZED\`、\`REWARD_NOT_ACTIVE\` 全部原样
--   · 不补发：函数不遍历历史行、不写任何 \`r5_fragment_drops\` 之外的补偿
--
-- 回滚：\`20261211_fragment_derived_claim_rollback.sql\`（原函数字节还原 + DROP 新判定函数）。
-- 注意：\`CREATE OR REPLACE FUNCTION\` **保留既有 ACL**，所以补丁与回滚都不需要重发 GRANT。
-- ============================================================================

BEGIN;

${HELPER}-- ---------------------------------------------------------------------------
-- 1. 打补丁后的 r5_fragment_claim（除下方判定行外，与仓库原文逐字节一致）
-- ---------------------------------------------------------------------------
`;

  return header + patched + '\n\nCOMMIT;\n';
}

function buildRollback() {
  const src = readFileSync(path.resolve(ROOT, SOURCE), 'utf8').replace(/\r\n/g, '\n');
  const original = extract(src);
  return `-- ============================================================================
-- 20261211_fragment_derived_claim_rollback.sql —— 回滚 \`20261211_fragment_derived_claim.sql\`
--
-- 内容 = 仓库原文 \`${SOURCE}\` 里的 \`r5_fragment_claim\` 函数**逐字节还原** + DROP 新增判定函数。
-- 不触碰任何表、任何数据、任何配置行；DROP 之后领取行为与打补丁前完全一致。
-- 生成方式：\`tools/gen-fragment-derived-claim.mjs\`（与原补丁同一次生成，禁止手改）。
-- ============================================================================

BEGIN;

-- 1) 先还原函数（去掉对 r5_record_reward_eligible 的依赖）
${original}

-- 2) 再删判定函数（顺序不可颠倒：先还原再删，避免中间态出现「函数找不到」）
DROP FUNCTION IF EXISTS public.r5_record_reward_eligible(text, text, text, public.r5_reward_config);

COMMIT;
`;
}

const check = process.argv.includes('--check');
const patch = build();
const rollback = buildRollback();

if (check) {
  let bad = 0;
  for (const [file, want] of [[OUT_PATCH, patch], [OUT_ROLLBACK, rollback]]) {
    const p = path.resolve(ROOT, file);
    const have = existsSync(p) ? readFileSync(p, 'utf8') : null;
    if (have !== want) { console.error('DRIFT: ' + file); bad++; }
  }
  if (bad) process.exit(1);
  console.log('OK generated artifacts match source');
} else {
  writeFileSync(path.resolve(ROOT, OUT_PATCH), patch);
  writeFileSync(path.resolve(ROOT, OUT_ROLLBACK), rollback);
  console.log('wrote ' + OUT_PATCH + ' (' + Buffer.byteLength(patch) + ' B)');
  console.log('wrote ' + OUT_ROLLBACK + ' (' + Buffer.byteLength(rollback) + ' B)');
}
