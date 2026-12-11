-- ============================================================================
-- 20261211_r5_monthly_paper_registry.sql —— 月测题库注册表（**独立命名空间 / 类型绑定**）
--
-- 授权依据：SUPERVISOR-2213 `7623200409`
--   「从老板已验收的四科真实原卷确定性提取答案键、题号及选项顺序，准备独立月测命名空间/
--     类型绑定的候选注册SQL（不要让周测卷可作为月测卷提交，不覆盖既有周测键；
--     仅隔离验证，正式DDL另批）。」
--
-- 生成方式：**不是手写数据**。由 `tools/build-monthly-paper-registry.mjs` 从
--   `v6/weekly-exam.js` 的三份已验收真实周测卷（2026-11-15 / 2026-11-22 / 2026-11-29）
--   逐题提取后确定性拼接；生成器可 `--check` 复算并比对 digest。
--   零新增题面：每道题都带 `src`（原卷日期#原卷题号），可逐题回溯到已验收原卷。
--
-- 关键设计（每条都有对应测试）：
--   · **独立命名空间**：月测题卷 id 一律 `month-YYYY-MM`（约束 CHECK 锁定），
--     与周测题卷 id（纯日期 `2026-11-15`）**不可能相同**，不存在「同一 id 两套键」。
--   · **类型绑定**：本表 `kind` 只有 `'monthly'`（CHECK 锁死）；周测键仍只存在于
--     生产既有 `r5_weekly_answer_key_all()` 里，本文件**一个字节都不改它**
--     → 周测卷无法作为月测卷提交（月测 RPC 只查本表，查不到即 UNKNOWN_PAPER），
--       月测卷也无法作为周测卷提交（周测 RPC 只查它自己的日期映射与注册表）。
--   · **题号由生成顺序决定**：1..N 连续整数，选项顺序原样保留（`opt` = 选项个数，
--     `opt_sha256` = 该题选项数组的哈希），答案 `answer` = 原卷正确选项下标。
--   · 表只读：开 RLS 且**不建策略**，对 anon/authenticated 全部收权；
--     取值只经 `r5_exam_paper_key()`（SECURITY DEFINER + 固定 search_path，EXECUTE 不授任何人）。
--
-- 回滚：`20261211_r5_monthly_paper_registry_rollback.sql`（DROP 表与函数；
--   生产既有周测键函数**未改**，无需回滚）。
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.r5_exam_papers (
  paper_id       text        NOT NULL,
  kind           text        NOT NULL,
  month          text        NOT NULL,
  subject        text        NOT NULL,
  item_count     integer     NOT NULL,
  answer_key     jsonb       NOT NULL,
  source_digest  text        NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT r5_exam_papers_pk            PRIMARY KEY (paper_id, subject),
  -- 独立命名空间：月测题卷 id 只能是 month-YYYY-MM（与周测的日期 id 天然不相交）
  CONSTRAINT r5_exam_papers_id_ns         CHECK (paper_id ~ '^month-[0-9]{4}-[0-9]{2}$'),
  CONSTRAINT r5_exam_papers_id_month_same CHECK (paper_id = 'month-' || month),
  -- 类型绑定：本表只承载月测；周测键仍由生产既有注册表函数承载（不复用、不覆盖）
  CONSTRAINT r5_exam_papers_kind_monthly  CHECK (kind = 'monthly'),
  CONSTRAINT r5_exam_papers_month_fmt     CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT r5_exam_papers_subject        CHECK (subject IN ('cn','ma','en','sc')),
  CONSTRAINT r5_exam_papers_items         CHECK (item_count BETWEEN 1 AND 60),
  -- 注意：PostgreSQL 的 CHECK 里**不能写子查询**，所以「逐题题号/答案范围」的结构校验
  -- 放在下面的 BEFORE INSERT/UPDATE 触发器里（见 r5_exam_papers_validate），不是 CHECK。
  CONSTRAINT r5_exam_papers_key_array     CHECK (jsonb_typeof(answer_key) = 'array'
                                                 AND jsonb_array_length(answer_key) = item_count)
);

-- 逐题结构校验（题号严格 1..N 且不重复、选项数 ≥1、answer 在选项范围内）
CREATE OR REPLACE FUNCTION public.r5_exam_papers_validate() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_n      int;
  v_dist   int;
  v_bad    int;
BEGIN
  IF jsonb_typeof(NEW.answer_key) <> 'array' THEN
    RAISE EXCEPTION 'r5_exam_papers: answer_key must be an array';
  END IF;
  v_n := jsonb_array_length(NEW.answer_key);
  IF v_n <> NEW.item_count THEN
    RAISE EXCEPTION 'r5_exam_papers: item_count % <> answer_key length %', NEW.item_count, v_n;
  END IF;
  SELECT count(DISTINCT (e ->> 'q')::int) INTO v_dist
    FROM jsonb_array_elements(NEW.answer_key) e;
  IF v_dist <> NEW.item_count THEN
    RAISE EXCEPTION 'r5_exam_papers: question ids must be distinct 1..%, got % distinct', NEW.item_count, v_dist;
  END IF;
  SELECT count(*) INTO v_bad
    FROM jsonb_array_elements(NEW.answer_key) e
   WHERE (e ->> 'q') IS DISTINCT FROM ((e ->> 'q')::int)::text   -- '01' 一律拒（必须是规范十进制）
      OR (e ->> 'q')::int NOT BETWEEN 1 AND NEW.item_count
      OR (e ->> 'opt')::int < 1
      OR (e ->> 'answer') IS NULL
      OR (e ->> 'answer')::int NOT BETWEEN 0 AND (e ->> 'opt')::int - 1;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'r5_exam_papers: % malformed item(s) in % / %', v_bad, NEW.paper_id, NEW.subject;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.r5_exam_papers_validate() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_exam_papers_validate() FROM anon, authenticated;

DROP TRIGGER IF EXISTS r5_exam_papers_validate_tg ON public.r5_exam_papers;
CREATE TRIGGER r5_exam_papers_validate_tg
  BEFORE INSERT OR UPDATE ON public.r5_exam_papers
  FOR EACH ROW EXECUTE FUNCTION public.r5_exam_papers_validate();

ALTER TABLE public.r5_exam_papers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.r5_exam_papers FROM PUBLIC;
REVOKE ALL ON public.r5_exam_papers FROM anon, authenticated;
GRANT SELECT ON public.r5_exam_papers TO service_role;

COMMENT ON TABLE public.r5_exam_papers IS
  '月测题库注册表（独立命名空间 month-YYYY-MM，kind 只有 monthly）。'
  '答案键由已验收真实原卷确定性提取（逐题带 src 来源可回溯），不覆盖周测键。'
  '只读：RLS 无策略 + anon/authenticated 全收权；取值只经 r5_exam_paper_key()。';

-- ---------------------------------------------------------------------------
-- 取值函数：只给 SECURITY DEFINER 的月测 RPC 内部调用；不授 authenticated/anon
-- （与生产 r5_weekly_answer_key 的权限口径一致：答案键不得经由客户端路径泄露）
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.r5_exam_paper_key(
  p_paper   text,
  p_subject text
) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p.answer_key
    FROM public.r5_exam_papers p
   WHERE p.paper_id = p_paper
     AND p.subject  = p_subject
     AND p.kind     = 'monthly'
$function$;

REVOKE ALL ON FUNCTION public.r5_exam_paper_key(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_exam_paper_key(text, text) FROM anon, authenticated;

COMMENT ON FUNCTION public.r5_exam_paper_key(text, text) IS
  '月测答案键唯一出口：只认本表 month-YYYY-MM 命名空间；返回逐题 {q, src, opt, answer, ...} 数组。'
  'EXECUTE 不授 anon/authenticated（答案键不经客户端路径泄露）。';

-- ---------------------------------------------------------------------------
-- 课程计划注册表：跨月/当月月测的「完整历史课程资格」判据（按科目逐日排课）
-- 同样由生成器从 v6/november-subject-schedule.js 确定性提取，不手工填表。
-- 缺该月计划 → 资格判定 fail-closed 返回 PLAN_MISSING（不静默放行）。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.r5_course_month_plan (
  month    text    NOT NULL,
  subject  text    NOT NULL,
  day      integer NOT NULL,
  PRIMARY KEY (month, subject, day),
  CONSTRAINT r5_course_month_plan_month   CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT r5_course_month_plan_subject CHECK (subject IN ('cn','ma','en','sc')),
  CONSTRAINT r5_course_month_plan_day     CHECK (day BETWEEN 1 AND 31)
);

ALTER TABLE public.r5_course_month_plan ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.r5_course_month_plan FROM PUBLIC;
REVOKE ALL ON public.r5_course_month_plan FROM anon, authenticated;
GRANT SELECT ON public.r5_course_month_plan TO service_role;

COMMENT ON TABLE public.r5_course_month_plan IS
  '每月每科的真实排课日（从 v6/november-subject-schedule.js 确定性提取）。'
  '用于月测「完整历史课程资格」：该科该月排课日必须全部有真实课程记录，缺一即 fail-closed。';

-- 生成器：tools/build-monthly-paper-registry.mjs（源文件 sha256 e2fc73f24accbecabeef3775adc2013723663370327bdef8908ec75a0202cd4f）
-- 注册表 digest：d6125a086ee49191704dc89bf8d910234e8774f585e778c518f1bd920893663d
-- 逐题来源见每行 answer_key 里的 src 字段（原卷日期#原卷题号）
INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest)
VALUES ('month-2026-11', 'monthly', '2026-11', 'cn', 18, '[{"q":1,"src":"2026-11-15#4","opt":3,"answer":0,"stem_sha256":"9e809411909cd74931b2986ac92ed672e8f916f1bc81512993a426b668006455","opt_sha256":"0610e7020a9cceb2d19e017165af601eec81142e8678037513694f7e8447f513","explain_sha256":"377b77f4dc689a7b35d52e37e06b35ac096dd9294f350a1f99923209c544b612"},{"q":2,"src":"2026-11-15#6","opt":3,"answer":0,"stem_sha256":"3a470a9bbe19d17066e456b9cf3fe6e213b485c136aaef0bdd9193b60461c571","opt_sha256":"9408d148baed2b2de85512edfab76518a70dd88a72614dad401bbc03577510a4","explain_sha256":"e6775296a6eb04dee01598a0b40e1f1c362d98f897e77a895df74a96a6a26fb4"},{"q":3,"src":"2026-11-15#8","opt":3,"answer":0,"stem_sha256":"578d2665944bd673ace35e430242f9fb5049661d23db2e16f30de846849eac2c","opt_sha256":"dd524241ffddb0d7f328d9a662a9d8edb0efaae403df8a169725704e9afe4afb","explain_sha256":"5d9c0b4df14284d00764623378dac2fbf12f6f74f85dced70bd8738a8c1cf253"},{"q":4,"src":"2026-11-15#10","opt":3,"answer":0,"stem_sha256":"0e4f1ec04129f47b7ff968607fc1bd0427dac46c308320f870fc535f6e83a75b","opt_sha256":"3e8098000364e786aefafbf94d197cb918940678f961570e206db925d70a78a7","explain_sha256":"88cd80e9aa0bc1ac5b606e1ca9c355b8e27e0e2a8c82f8373d3d18b47e8dca33"},{"q":5,"src":"2026-11-15#12","opt":3,"answer":0,"stem_sha256":"b3266ec98b7fa3a5ccbf6670b5faf480333db021f1c6c9491fd86d5385a48059","opt_sha256":"02192aa4b22da57297e238c23c2e8e5389f14224c470c5a6695df154fe1a2efc","explain_sha256":"eb60c1a820dcb2f9c33ee43a4a2ea924d76ee0c90628315eda5ca0cd4d467f9f"},{"q":6,"src":"2026-11-15#2","opt":3,"answer":1,"stem_sha256":"e169e373f9480168ded8e6902f4be732fa681ef53a042541558ba923a0240632","opt_sha256":"58337ab742be5804dc555c5d971a8445cd39a549484782f27ba63b7849f7720c","explain_sha256":"9faa27d59badb54efa178c894db338151da64d9887f40a328080e54ec6aff35c"},{"q":7,"src":"2026-11-22#1","opt":3,"answer":0,"stem_sha256":"d29017a92bd63486ae6fbb8cef16907588d2f3c215a8807a0a71955c6af61c72","opt_sha256":"6751fdd152edb0d1547e3c464e2ecd8969f58f453b67c3b5c6324d30fd27b7b0","explain_sha256":"9a13d72123b2aedf0cc72efb6b5fe9dee8c19e77b9860258f93b51ee24999849"},{"q":8,"src":"2026-11-22#2","opt":3,"answer":0,"stem_sha256":"ff5dc0b7c12ab82c4b6915a4a060cd9403c267c834188b6e068bd9d4fbdd3ebc","opt_sha256":"ba6a6959778d56313cd87ee3420a3053bd549a44d80adf99726ec63bb3036988","explain_sha256":"9afb412b6a04a7d395d5f44acb9a0db2bc8f21ace61e8e96668c2e36ef639065"},{"q":9,"src":"2026-11-22#3","opt":3,"answer":1,"stem_sha256":"e3fcc0f3c0ea04679686dadac5e556f80eb503f8a03250a045ce43cb858a23c0","opt_sha256":"d3cd1ca7c160ab2aa6506ae5010189fac58eeecf3d922f05680235c97d9a9485","explain_sha256":"610967c8618c8e666bc355290a79203140f0a6ac0491354e0681e63f1d3cb1a9"},{"q":10,"src":"2026-11-22#4","opt":3,"answer":0,"stem_sha256":"5253d59dd70531917af7c26aec51d035088e3a50c6a810b50d3bce17c8cd2598","opt_sha256":"1e16cf70b8772eb64afc456818603a98883649df1b5e64578866522e4d5ebbde","explain_sha256":"be84bf908051efe485d4b849b1fe09b6374fbcbb2ecd88ea607473424d8edeaa"},{"q":11,"src":"2026-11-22#5","opt":3,"answer":0,"stem_sha256":"dae76d67d76daab409543966b37c2c86004cc54d555e18b329e3ec43b024f975","opt_sha256":"7a8e56c060624e462d7b41405334ccc4743ff42444e1f099c8608861846f8c50","explain_sha256":"9e92c2f456182d534bd97504ae7c333bf29142d42ee002c2dc7637bf5d89fc2f"},{"q":12,"src":"2026-11-22#6","opt":3,"answer":0,"stem_sha256":"5a81abaf300786209d62d4545d223ce8728d20c335eb8cb1081f94927b64d535","opt_sha256":"b9c621e3dfe83ae20685b0da48c99225c67053d8c4cee7524579a2a72173a972","explain_sha256":"28d881836439d8e9b8f9df7ec85c008540f357c26cc5e3df2546a4ff2b7e04a3"},{"q":13,"src":"2026-11-29#1","opt":3,"answer":0,"stem_sha256":"7e97282589bc5ecc2fca97601c7e7dfa3a974fd457a18c3a3de698bee8a879a2","opt_sha256":"e58fed8a721fe03a8a3adc64858f7d7766e3864a8254bbd4ed19f76a45f4faa7","explain_sha256":"2d0371d9f0d30ad2a3fab3614f5e77800f6f1774c76ca80bb50647ea14817bf2"},{"q":14,"src":"2026-11-29#2","opt":3,"answer":0,"stem_sha256":"ca4d891b349d3f4eb75aa83a02b1386ea6369959abe1e1ec7fe5f9f021e3b846","opt_sha256":"1e4c1f6a2585c9e3666ac3020dafe7d232da67cf7728a3fc89e4794ec71abebf","explain_sha256":"4af28403656ce791dd14471bdc18c8b6325099cd239978c5c683b1910441d1e7"},{"q":15,"src":"2026-11-29#3","opt":3,"answer":0,"stem_sha256":"bb868b9b432854222661d7be944c9c6cb0838fd264e0033fce4e0345d1dd2c57","opt_sha256":"80ba1018ab60f9ac8a58d7d307a134bdf4998e5ca3e5423938c6b68f3816264d","explain_sha256":"9ec0a93ab191cec8d87cdb7275febbc8717bfc401155db9c410d5f602c6a51e4"},{"q":16,"src":"2026-11-29#4","opt":3,"answer":0,"stem_sha256":"504ab1b8047e4f7e234fdb39cf43aa21288cd31d980cc279254a5fc7337fcff2","opt_sha256":"9a52eb68787757bfb9e6743877b01b2ce4410873ab06d3760dd2b56678e771c8","explain_sha256":"95aafa580bb16a1e1c77bf6e403bce735a42e8455db558db942351f88e545a1d"},{"q":17,"src":"2026-11-29#5","opt":3,"answer":0,"stem_sha256":"92d955a1bc003e0d2b2c4d8bc6d6c9c9d704f2119b9b5c48c2b16a793f6190b3","opt_sha256":"c6a3270e358a8779c8960f06f895e6d8a0172816295cb50ecae6409724277602","explain_sha256":"02db7c207882e81579d1d8169e225ccfb7094a8a9807277868ff2bf683e3bbea"},{"q":18,"src":"2026-11-29#6","opt":3,"answer":0,"stem_sha256":"1baff6a96a5a681b9034324d09af1bacc04853ef570118c70a3b1447a5d0b2a1","opt_sha256":"fe27f136c0d1f781db1e7904f4f550f8755dc89b05ac9b83216bcb81e9f15246","explain_sha256":"a9b6ffd0011089de0b99cb62fff137bf634891aee0157585ea4129d344818328"}]'::jsonb, 'd6125a086ee49191704dc89bf8d910234e8774f585e778c518f1bd920893663d')
ON CONFLICT (paper_id, subject) DO NOTHING;
INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest)
VALUES ('month-2026-11', 'monthly', '2026-11', 'ma', 18, '[{"q":1,"src":"2026-11-15#7","opt":3,"answer":1,"stem_sha256":"6482768403717895a1cfde25a6be25dc354ce16cea10df53a9dcd755a2393401","opt_sha256":"85aaeff58b2f5a8b8e0acff09232afeb52575c7c40102ca69f9657d8bd9d5082","explain_sha256":"0d817ee3f3f017c89761dd7497c5f7bf43e93d982e9f26199e5ec78d447a3cc7"},{"q":2,"src":"2026-11-15#9","opt":3,"answer":1,"stem_sha256":"5c1682b96b30ccaeece3fa4f72fff8941f185038253fa8526f765562a046fc23","opt_sha256":"f787bfe7e7c08134421a6e3ea6fd420be1da7e508c5038742d407a18b919d94a","explain_sha256":"143ca5bd732e2d9a7f97ab509c112dd637a6e58d33c28ebc25b51c58800a183c"},{"q":3,"src":"2026-11-15#11","opt":3,"answer":1,"stem_sha256":"1754a36dbc3af82c2ff76069bf3ad6711704b925ca6a0252486dfbfad9f426fd","opt_sha256":"5526d7beda19a2741daf7923687249f0a9932b622ace9b42d7894d42330196ab","explain_sha256":"1d3829fdbb8f7ecaafdf403d93a0017a37b21fa6a5a0503caa82f64b9c196b09"},{"q":4,"src":"2026-11-15#1","opt":3,"answer":1,"stem_sha256":"aab8076366593ab90bbcd57c393864bf07797a6fb97910229040d6489d3300e5","opt_sha256":"eddb07ada7f8ef5222b838fbcf332f62ebbd6da00867b8e4e6133c6e31fe9cbb","explain_sha256":"b57dae6afaf4e7b97667eef1ba0e9f6fbd5933e99fc3a4b2abec3d129eadf93d"},{"q":5,"src":"2026-11-15#3","opt":3,"answer":1,"stem_sha256":"0c623cd1cd849335d99969dd5ff3b26542212a73f9c265e806479f14e9650b0d","opt_sha256":"5408942f3f961434ce60bcbf911d750b8dcc3dd765ebfca8754dcc1a886f4a90","explain_sha256":"8360254214adbcf89c17747fe632bef8d83a65ce1d21a88c3744840ea5fdeb70"},{"q":6,"src":"2026-11-15#5","opt":3,"answer":1,"stem_sha256":"401d722da2f6776aab0a588f9cc90ef7155837aedebd6739a961ed0c5003aca6","opt_sha256":"8d63f645e755f20b939e3b9a22408be7b003da71f3fa1bdc14b3dd5ca72a1140","explain_sha256":"af5880a24e3213e194dd65675bb362611f01f1563f50fa63739b18bc2e4c4554"},{"q":7,"src":"2026-11-22#1","opt":3,"answer":1,"stem_sha256":"16305d9b52c4280ad079066274e23ba1b93d256e824ca98c690df2a8b865917c","opt_sha256":"3eaf7613caf2371763a4183175deafe83a88f90c5c7f9230f900a59a972f9566","explain_sha256":"08d13946541f8bbd880f94434428a147aa68bff0cf15466d8caa9cb35aca91f2"},{"q":8,"src":"2026-11-22#2","opt":3,"answer":1,"stem_sha256":"5f80aafb0218f82de109b1bc6b23f157acef6aa7f9fc90f4a2f218585d50468a","opt_sha256":"984f929c308908155b96fd503256fbc541f1a31871c1cd06da0dbba5e7925c13","explain_sha256":"1e05237b3a4c640e29caa8f22c4f0777250db252deeb01d5f3b495ae5b1e2219"},{"q":9,"src":"2026-11-22#3","opt":3,"answer":1,"stem_sha256":"8c7cb2327a93ac79820ad649bae024030f21294ba189682d721ee3d3a6bdb16f","opt_sha256":"322951e46f3bcee2f536ce2c3fb56fb019d3f8e5101271b6cd36e436b9050efa","explain_sha256":"e269d8971d0df35e959279e3185251140c8240de5db8ac471d306d2bd91197f1"},{"q":10,"src":"2026-11-22#4","opt":3,"answer":0,"stem_sha256":"14f72ed33dac817207dd7c0558847679d2fc8d6ca902c5546901c48992923ea9","opt_sha256":"546ed84738f972083a1cf3c5bb193a49d4eb148828a84497a31646f78e469056","explain_sha256":"db09cea7a8669891edde6af7919933ac420d6afd596857112caf83ae0d539518"},{"q":11,"src":"2026-11-22#5","opt":3,"answer":2,"stem_sha256":"33f8dccbe6d1e80cab7078068c26bd6ee9785cfb37cfc61f685aa427899a81ff","opt_sha256":"11bf9a9e685c10f798533c21f641c97c14870d6bf3659e2ab84606923609ac1a","explain_sha256":"11cf5c1c930fcc9146a80a522794704942a027956d5c7e75a7801b0330fbd06a"},{"q":12,"src":"2026-11-22#6","opt":3,"answer":1,"stem_sha256":"4f2aa1ba2c6d50cf7f8a72a3578320eb546ae193977f4901a5bee9bbbeed17ce","opt_sha256":"72e643e5f675cd9cf2d8947415ed1fabced7d0ca5c7d11a0e44095554ff0c618","explain_sha256":"c7d97bfd40c98973205314ab74e5c388e01d3cde168caea4853f53be72ed0094"},{"q":13,"src":"2026-11-29#1","opt":3,"answer":1,"stem_sha256":"06824946714cdd572cf10b4a4abed8033b026dcf6e1665ad6efb4963efce3a34","opt_sha256":"01ed33a25e0edf89993e7f46ce8ea6b5a2d40ab8dcdc70eaf2d75dd3ac4a4b29","explain_sha256":"a2a622ffb276ce38eaef8ed9c278f3ddea2bde5e556a3ba9e9ee801fd5bcd1e5"},{"q":14,"src":"2026-11-29#2","opt":3,"answer":1,"stem_sha256":"50b2ae488f31d8506e4b72e4a2f29d2f9c6747548a42b686a4550c71eb4591ee","opt_sha256":"8c847f852a468cc361db8b2a77b7637065673ad7f6bf8a097d067df39f2c10d1","explain_sha256":"424383e5437603edbd95c338b8c877fda116bad1a7257c1d142e3184af076be4"},{"q":15,"src":"2026-11-29#3","opt":3,"answer":1,"stem_sha256":"970a26bf2f0669d8824c862e56ae33a9b01b5f7080a2bd0c2f559ad5470c689e","opt_sha256":"ff7b91981db96531c25e9d9427e3b27276a16c2e28d1aff041bc846201f32c1d","explain_sha256":"585f48f97d78fa8e8f70943ae3a36106ff20d4239678ad82d3ed868245934d4b"},{"q":16,"src":"2026-11-29#4","opt":3,"answer":1,"stem_sha256":"e6a9046e62b6111cdfd8d022399ddaca306d26140e71dc634253cb6424b4a880","opt_sha256":"9c3fef21d8331c755685742adebbe6e89153220b26d6a60943cf669641b88e31","explain_sha256":"1c69a03431dab999f405ca55580208757462ea11b2edaade448c8ae6232a9e18"},{"q":17,"src":"2026-11-29#5","opt":3,"answer":1,"stem_sha256":"5ad8242b8ae921bc6bdd20d4cea3645fb2fc6372a2795031e33736a79decd18f","opt_sha256":"074a33787719635e1e941d0913baff97ce5f42419c29f93ce2285ed1dc37530e","explain_sha256":"77b41bfc6e41c748bbe53eca5308d7308fe5fa712c305996b2c9a90086eacb5a"},{"q":18,"src":"2026-11-29#6","opt":3,"answer":1,"stem_sha256":"bd313e7027f5a2234b0cb21ee39f98162c8316592bc912ccf93b51f4f1732b68","opt_sha256":"01ca4785fcec30aaf4c909b6876e4698a5ce9dcc965e3388329d253b34972562","explain_sha256":"a0ec5ebbf8b2e8946c8da3804f680451cb880a222406664b917e78bd3a8144b7"}]'::jsonb, 'd6125a086ee49191704dc89bf8d910234e8774f585e778c518f1bd920893663d')
ON CONFLICT (paper_id, subject) DO NOTHING;
INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest)
VALUES ('month-2026-11', 'monthly', '2026-11', 'en', 18, '[{"q":1,"src":"2026-11-15#10","opt":3,"answer":1,"stem_sha256":"cb445b0b1259f622d0c49cd7f7d9b8c30f63c0a18fa296414b8c88b613c5ea33","opt_sha256":"168047be955583fde6d8618318ad3fede46a718f60f0c80317e0ddccf4c12d18","explain_sha256":"338ef93829bc6d313c464790faf4bad765d804e2c2c52bea6664e193d9d6533d"},{"q":2,"src":"2026-11-15#12","opt":3,"answer":0,"stem_sha256":"36e01a331403d1d9b7e686788f06d16ff0640ecbbb110bb040ab9a919dbb9561","opt_sha256":"c6ceb27ba376ac1a693f415aca8f0f00746ad2a857e96c3ca264162a9da3c21b","explain_sha256":"7aa72c14e65c15548e7f34630a72cbba058e469d6c385ce5444bd72839f1fc80"},{"q":3,"src":"2026-11-15#2","opt":3,"answer":1,"stem_sha256":"3e392fb6e7acac778aadb153692b33cab20e36efcc0598e830c266ed198d2d03","opt_sha256":"bba325daacc6607605590d31f7c079b20ab34fefe28e3017a21aa7ea3b9d3a40","explain_sha256":"ea31a0d6b7d77f31366356a90dbc46c61a12693111110a6f4ef2d33470a8966d"},{"q":4,"src":"2026-11-15#4","opt":3,"answer":0,"stem_sha256":"0e7ebfe97963e9d688489e803ba4f4960f56f3f3ed04cd3c7fae306c0e2f1de2","opt_sha256":"1032c94b659682f4d49348b84b53115465946794a0ce514f0a0fb480eed0e85b","explain_sha256":"a8717697a53f118965a19254132d209577b433d49bfe6a70624e3b692a79d9e7"},{"q":5,"src":"2026-11-15#6","opt":3,"answer":1,"stem_sha256":"c3b0f2ba42489f9b77417e80da95f378dfd4723c3c51056000bb62c78892102b","opt_sha256":"ea3286b3fd5bf17ae51e2aec14db7f0807fb5102e8b7ecce5d0fae728276b459","explain_sha256":"5a5d4eb32545be8a6f67e6bfbc4739624f9f6b9285de19ac4ad08c16c3a679af"},{"q":6,"src":"2026-11-15#8","opt":3,"answer":0,"stem_sha256":"2a7a1fe54f0575607afea1e656c008c6cd3fb1b0db3284b5eff769b00ad72298","opt_sha256":"5b8eccfddd3373a4998837a09d9d2f5b6c1248c4e0e14f0830ee82f998404011","explain_sha256":"138f9c244aced398f2c41075b127f7994fc18b2ce706cc017b67c801bb37e643"},{"q":7,"src":"2026-11-22#1","opt":3,"answer":0,"stem_sha256":"5604aaffda085a4fc0d46bb7354cb0c42cfb96a0f6101676fb049014eedc2b24","opt_sha256":"72a2129b67c3b4577838f3bb891cadcabe8f44ec5b3ea22e6bdaad3158a09426","explain_sha256":"d6bc3f9c61854ec3bc2e2669be3d71ef6d5898bdb34f101e6e14296da031a2c7"},{"q":8,"src":"2026-11-22#2","opt":3,"answer":1,"stem_sha256":"b8e99d3e067ac7e27461feacff81d4e9216d68b089f8e9c4d041493f1548edbc","opt_sha256":"168047be955583fde6d8618318ad3fede46a718f60f0c80317e0ddccf4c12d18","explain_sha256":"dc40bd60f03e0681439336b0195b8fe45232b71725572992fdf075a24269a307"},{"q":9,"src":"2026-11-22#3","opt":3,"answer":0,"stem_sha256":"5bf8ab43d7874690564f0e90db65e8234ac4e49397d0faac3f73a24e597c78e7","opt_sha256":"fb10cecf02de75b9e67bc6c356e1bf664162476d4d3e6c4de5e16818e5ecbd6b","explain_sha256":"392e7bb143a4e3fe596a4575cc089fcec5b8a6e2a40965a0ca136d76b5587241"},{"q":10,"src":"2026-11-22#4","opt":3,"answer":0,"stem_sha256":"c04dc8f99426cfba3916372cf2baa41df75eeb3f7fcdd2405cf573a4b88d9e99","opt_sha256":"2af31d32d69ed50877735a25cf705f7808afeeee5cdebda1eef50364d7533b4d","explain_sha256":"ef42c9f619ab4e3238bb04f872729e30f6298e3c038dbdc5ed50356100252351"},{"q":11,"src":"2026-11-22#5","opt":3,"answer":0,"stem_sha256":"8a36c0eee654eeafc399a402ebc66801b1aef167f11b67df6dfe1e1e03bd0b82","opt_sha256":"57907e95a137ed779f0869d7be6f8332976f4cbeffd4970eb85a9f562dd60744","explain_sha256":"a9f4d6e39597f517f10b1c006aba0102e66abc9bc7f094405183030ae5ff02cb"},{"q":12,"src":"2026-11-22#6","opt":3,"answer":0,"stem_sha256":"e6855ff28ee957b71d1d2e82c080e4824a8ed4a73d2376361e1f22928a4feefa","opt_sha256":"bfb440a4e2c4ceeee7f77ad6fa30601dfb434bf1e9ed3966ad9739a5fab6c050","explain_sha256":"a35bc3f223c3eaa355c39af699049f549b4a7d6173294343d6750b926355af12"},{"q":13,"src":"2026-11-29#1","opt":3,"answer":0,"stem_sha256":"dcd263818d2a71c883740dbc448995e922d176c77e588aeff508d6edf5394b68","opt_sha256":"9f331cd707745124b31d3d9a6203abe393581e0a5dc2df1dbeb4ab61f82da07b","explain_sha256":"4465d0e09c296b00dfe8baccbeb1a9bad9e2c95de8d6816607ab829e1392ebc2"},{"q":14,"src":"2026-11-29#2","opt":3,"answer":0,"stem_sha256":"e0f3b5d53e2e4772474c44bc3144faf6cce84ba22b2e759bd6d2a43f660e00af","opt_sha256":"18e00eca3041717917ef66625c46689c968d96858e56a9646232ff9a4cf5f6ad","explain_sha256":"fe929e161850fdbe494cdc44508b0d3d580f4d13c205b983fde1b472a2dc60d3"},{"q":15,"src":"2026-11-29#3","opt":3,"answer":0,"stem_sha256":"94d0b09198324f3c08229192fb0bc28c9d18dc193b2bf4604650c30229a354b2","opt_sha256":"b3e01cbdc6dbc4464e8ba01ac65bd1a17f72d196f631c5dcbcbbeefd036bba69","explain_sha256":"12f06dad5d486a5fcac939edaa6ae40b393ebe733c0e3fd967ffd4e6d8f255d0"},{"q":16,"src":"2026-11-29#4","opt":3,"answer":2,"stem_sha256":"c4bd96f42f8770dc5a258143e589de88fbf51b53918e63c3762dba4a1aa884be","opt_sha256":"c8e107f69c894032000d3cb89478de67b6d287b6821858a9159ab9a9601afff9","explain_sha256":"ac23ed8e04ceba79f96960a90c991378f68fd2a6b2768c5ec6e8731d68e3e49b"},{"q":17,"src":"2026-11-29#5","opt":3,"answer":0,"stem_sha256":"665d0acb72a394301fcd31c831edef434b6817371a7437bded057e152360696a","opt_sha256":"2174738b85babcbea014e8f25da4b8cae15cdcd29acaef290951694406690479","explain_sha256":"3c62738ee5a13569c2c346ea230812981cba2f3f517eddae9deb365137836eec"},{"q":18,"src":"2026-11-29#6","opt":3,"answer":0,"stem_sha256":"9cf060c83062c18a7d55da493e4392c74da48875b1016b99a7a5c0294400c433","opt_sha256":"1c20587fb3dd99bd9ab42991422c3d5a4ebd404daffbbdef99b95e0da8296b7b","explain_sha256":"0bb80848badafc22806d4dd0cea7aa6e3d28097e57b4f85f9db5287544764b81"}]'::jsonb, 'd6125a086ee49191704dc89bf8d910234e8774f585e778c518f1bd920893663d')
ON CONFLICT (paper_id, subject) DO NOTHING;
INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest)
VALUES ('month-2026-11', 'monthly', '2026-11', 'sc', 18, '[{"q":1,"src":"2026-11-15#1","opt":3,"answer":0,"stem_sha256":"c5aacdae812985fc71d1a00fa7612718f0615c428dd21a78474188429d8fd733","opt_sha256":"e0eff0cba6cb7e9e720db893291a55ed3c7aadfbefd733e8dd66ecb10538e805","explain_sha256":"b975b1b5962b5f8ed08dfa11f884dd091a52c1a549379d6338e10def1ffcf2a2"},{"q":2,"src":"2026-11-15#3","opt":3,"answer":0,"stem_sha256":"6afa546f0856c5b3a13827fb01601c212362ddf93eea05a95beb1df651826b40","opt_sha256":"d801066e16f84f7d4080b58dfca0715d525e4213bbb34c16126933ad04d06ac4","explain_sha256":"d60600b0de5661c3896eb4d7183d255c8e6dab4a481007006b722448938c3e3c"},{"q":3,"src":"2026-11-15#5","opt":3,"answer":0,"stem_sha256":"aea8529db9d855fea556518ac621562975e6d0e7ab3e0a9958b8d5f94b1a0313","opt_sha256":"9002301fe9f3e76d8e3687a5516178c5e2ff87d60eda5aaf82a7f2a54733ba43","explain_sha256":"e845c3df15fd750cbcffcf59dd11f5ab825c841810c0e03cdc9a9b3be81c82f0"},{"q":4,"src":"2026-11-15#7","opt":3,"answer":0,"stem_sha256":"a75a9c78de72353867ec199eccf26ba62f5d53d35e2d9f62d204bcee951b6b27","opt_sha256":"570ee349c4cabe3a3e211653b741594ac61a6f214ab2e4e3fe9637ba0671ec60","explain_sha256":"4542c31ccfededb6ff184c9d61279c12f320cf954f59234c1740261677d6a8af"},{"q":5,"src":"2026-11-15#9","opt":3,"answer":0,"stem_sha256":"62ff35d9e9ee59579286c52835f54ff78f80b5198d04d8c217f9cfabb8a70889","opt_sha256":"1e203d11f91480ebc4d0c829ceb97415469e5107000f2bec7361e158175ee3b1","explain_sha256":"9adce59ecac1ee6e2df806f74d6c1b9ffe6c14e06d86cfb67e4a1cba6ea11440"},{"q":6,"src":"2026-11-15#11","opt":3,"answer":0,"stem_sha256":"da19a168af0a056d60258607676aa952b917dae1d7a062d39b20724f2efb06bf","opt_sha256":"732a7a191977e14a7e99b8d7cb72c680ef2b27a03e93910751063e8da66c792a","explain_sha256":"90c77c12b0dc6e970ba189f853d18458ef6d2d9717512defdeae3a55287f63e3"},{"q":7,"src":"2026-11-22#1","opt":3,"answer":0,"stem_sha256":"1871ebfb5d8111ff51eb2469b0160d9d8a396cc491e661c3ae456a015e819a3e","opt_sha256":"424bff45eca35971fca76d6fd6ab22710be2078f3deec2698dedb70a056cc923","explain_sha256":"8e54804711e77afe8a3ec4ddfc70a492633d4825128feb4d1305ce3e98a12883"},{"q":8,"src":"2026-11-22#2","opt":3,"answer":0,"stem_sha256":"f32a6a72396b3ac442b8499479410e3bc796c26fd75be431cef9e1c782d225db","opt_sha256":"207dedfa4151a103a26f259bfd9737e82e73d630cbefcd2ee259ea2c7d38136a","explain_sha256":"932a95d7134e877a147909a28b858bd004d38a74b9b22feac769e2dc493ac3e6"},{"q":9,"src":"2026-11-22#3","opt":3,"answer":0,"stem_sha256":"0aa2ea6f8219ab34cc87ed33723aeb9d238d1b157e5aff18ae31899cdd44d8e5","opt_sha256":"65a1f43ab9e855630436cf5f7bfaf705cb45e331bf0bff8b3ae6a0b9b75bca97","explain_sha256":"dd06f25c1ec609323f6be08478924b1fbadf5d031032573c6a82aa2d69172429"},{"q":10,"src":"2026-11-22#4","opt":3,"answer":0,"stem_sha256":"38bfdf29eeab5053a88f3a0b6f25639b090eec5d185641df64af1e17f1577475","opt_sha256":"08cd2de03954073bdc228cdb8c0f5a9c6c61b505b0b1d7a11f2d09e82b72e92f","explain_sha256":"1b7f1c682ce9dc28c0b787af3d2901f89e9f85f19cfb5ffc6ea813a75de4dc9a"},{"q":11,"src":"2026-11-22#5","opt":3,"answer":0,"stem_sha256":"5418860cecaed122e087fdf9fa1ec55705b385cd9059771f071ce7dcca5d830a","opt_sha256":"ec65963eba4c4b4f53c899bc2700e89e616a98125a565696e2305ecfe285bd3f","explain_sha256":"99d9df212929ecb07d23f3c2740b221160fb1022b0269e338fb5c198d5398ef8"},{"q":12,"src":"2026-11-22#6","opt":3,"answer":0,"stem_sha256":"56723f3631dea0609d6805cbca17f19467d95849caeeb8a6bd6d652bafb52707","opt_sha256":"18de4989bd797e94f58470e899665f4630ab50560ef54a657190032cb6c6fe38","explain_sha256":"e768ff52bfebefe733cdf0b72f4f93971b275b6c6a03a4ebbe3172250c888b6a"},{"q":13,"src":"2026-11-29#1","opt":3,"answer":0,"stem_sha256":"5b088aa167cfe734d4206ff1fb69610f65bc29a5c40639f933a261cffd7d88b3","opt_sha256":"215a97f0d9dc3ed263e433e36dcf7aba6e526b06fcb6673fda4df11b13e1f7f8","explain_sha256":"5456ba73c7e02f02eed4443b75d646e2824a9daa986a112ce899c1865eb2a200"},{"q":14,"src":"2026-11-29#2","opt":3,"answer":0,"stem_sha256":"537cadc5a0732be2f201c7a52c3f9e1568d90ae1936c9a9d2d5ae76a2c762ad6","opt_sha256":"ce682b36323236e248346d4cf1f5489e87bf636c7014af7a3c418c6118b66ec5","explain_sha256":"b20d1e8ea79fa3b06e5a99852d29b893293bbb995397abed7c645a51450d8295"},{"q":15,"src":"2026-11-29#3","opt":3,"answer":0,"stem_sha256":"c89cbc7d4f663d09f8d3f2d25723a1fd37b550e7b692f4b8d5773e824cf8ecb1","opt_sha256":"8b7a5f8e7cf1cfa29f6befc42a1dad3df9aff7593517afa18df5b51a22d570ee","explain_sha256":"f724b68be814cf21ac99ba99f0f650ccc2dcff86c3420b64aebd02dab6bc58b1"},{"q":16,"src":"2026-11-29#4","opt":3,"answer":0,"stem_sha256":"1e9258a2a2a36ff745e765638c51e84240fb60859731580af3197f3eb2d7a5a5","opt_sha256":"6a7d2937cfe0b7a914a815731d57d3ad8c91773b20bb26863c5e70a8f06de328","explain_sha256":"3722b1ab0d040ddeeb5ac37e7fe3e5e9099f0918541553d0d9d83cf46aab4bbc"},{"q":17,"src":"2026-11-29#5","opt":3,"answer":0,"stem_sha256":"062387e8b91e78c36588dd3b17eb0e4045c30061128e0ca6fc093971eb407ebc","opt_sha256":"4868e35a2502a428ac4a7329dd4f97f82daa2e0b7900b187230977e3f5f92bd3","explain_sha256":"ef0726510d1fcd329a4343a8ec7a54b8d78dabb959fc2fd6f16bd15611ab7095"},{"q":18,"src":"2026-11-29#6","opt":3,"answer":0,"stem_sha256":"4929fe13097798165bd3dcfea71ee3f8c26d72c18e4ad9b185fc3c0090c90a41","opt_sha256":"b7daa38c119acdb438819b8836ae770336ac2329ebc937bd1d9d4ecb38b30a33","explain_sha256":"326510e972aac887ce4857b7cc8b7651eb4c3af75f48750f4ac3c7a25af62e0c"}]'::jsonb, 'd6125a086ee49191704dc89bf8d910234e8774f585e778c518f1bd920893663d')
ON CONFLICT (paper_id, subject) DO NOTHING;

-- 课程计划（源：v6/november-subject-schedule.js，digest 5e72dbd3be8593aa3805af7ae95346b74571b2c8db4f04fad0c41c328a3b6cb5）
INSERT INTO public.r5_course_month_plan (month, subject, day) VALUES
  ('2026-11', 'cn', 2),
  ('2026-11', 'cn', 4),
  ('2026-11', 'cn', 6),
  ('2026-11', 'cn', 7),
  ('2026-11', 'cn', 9),
  ('2026-11', 'cn', 11),
  ('2026-11', 'cn', 13),
  ('2026-11', 'cn', 14),
  ('2026-11', 'cn', 16),
  ('2026-11', 'cn', 18),
  ('2026-11', 'cn', 20),
  ('2026-11', 'cn', 21),
  ('2026-11', 'cn', 23),
  ('2026-11', 'cn', 25),
  ('2026-11', 'cn', 27),
  ('2026-11', 'cn', 28),
  ('2026-11', 'cn', 30),
  ('2026-11', 'en', 1),
  ('2026-11', 'en', 3),
  ('2026-11', 'en', 4),
  ('2026-11', 'en', 7),
  ('2026-11', 'en', 8),
  ('2026-11', 'en', 10),
  ('2026-11', 'en', 11),
  ('2026-11', 'en', 14),
  ('2026-11', 'en', 15),
  ('2026-11', 'en', 17),
  ('2026-11', 'en', 18),
  ('2026-11', 'en', 21),
  ('2026-11', 'en', 22),
  ('2026-11', 'en', 24),
  ('2026-11', 'en', 25),
  ('2026-11', 'en', 28),
  ('2026-11', 'en', 29),
  ('2026-11', 'ma', 2),
  ('2026-11', 'ma', 3),
  ('2026-11', 'ma', 5),
  ('2026-11', 'ma', 6),
  ('2026-11', 'ma', 9),
  ('2026-11', 'ma', 10),
  ('2026-11', 'ma', 12),
  ('2026-11', 'ma', 13),
  ('2026-11', 'ma', 16),
  ('2026-11', 'ma', 17),
  ('2026-11', 'ma', 19),
  ('2026-11', 'ma', 20),
  ('2026-11', 'ma', 23),
  ('2026-11', 'ma', 24),
  ('2026-11', 'ma', 26),
  ('2026-11', 'ma', 27),
  ('2026-11', 'ma', 30),
  ('2026-11', 'sc', 1),
  ('2026-11', 'sc', 5),
  ('2026-11', 'sc', 8),
  ('2026-11', 'sc', 12),
  ('2026-11', 'sc', 15),
  ('2026-11', 'sc', 19),
  ('2026-11', 'sc', 22),
  ('2026-11', 'sc', 26),
  ('2026-11', 'sc', 29)
ON CONFLICT (month, subject, day) DO NOTHING;

COMMIT;
