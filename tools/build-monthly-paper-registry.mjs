/**
 * tools/build-monthly-paper-registry.mjs —— 月测题库注册表的**确定性**生成器（真实 20 题原卷版）
 *
 * 依据：SUPERVISOR-0121 `7628710644`（P0 第一项）
 *   「生成器第 34 行明确取 weekly-exam.js 三周拼 18 题，而 v6/english-monthly-assessment.html
 *     真实卷 20 题，违反本单禁止周测冒充月测。立即停止该 18 题注册方案，直接从老板已验收的
 *     四科 20 题页面/冻结试玩提取实际题号、选项顺序、答案（含随机顺序映射），不改题目/朗读。」
 *
 * 因此本版**彻底删除**「周测卷拼接」路径。四科各 20 题，全部来自**已验收的真实月测原卷**：
 *   · cn / ma / sc → `v6/monthly-assessment-data.js`（`window.V6_MONTHLY_DATA.subjects.*.questions`，
 *     status = AUTHORED_FROM_REAL_COURSE，20 题/科，每题带 day/lesson/point 溯源）
 *   · en          → `v6/english-monthly-assessment.html` 的 `const items=[...]`（20 题，
 *     分区 6/4/4/4/2，满分 100）
 *   两处都是**老板已验收、孩子真实做过**的那一份卷；本生成器一个题面都不创作、不改、不换序。
 *
 * 「含随机顺序映射」是什么意思（真实缺陷，本轮修复）：
 *   `v6/english-monthly-assessment.html` 的 `freshQuestions()` 每次开考都**洗牌每题选项**，
 *   并用 `q.answer=q.choices.indexOf(correct)` 重算下标。所以：
 *     ① 客户端提交的「第 j 个选项」不是原卷第 j 个 → 只存下标 `answer` 的答案键会把对的判成错；
 *     ② 英语真实卷每题 **4 个选项**（opt=4），旧客户端把 `OPTION_COUNT` 写死成 3 →
 *        第 4 个选项永远提交不上去（英语月测在任何情况下都交不上）。
 *   本版答案键因此**同时**保存：
 *     · `choices`：该题选项载荷的**原卷顺序**数组（字符串；scene 题为 `[emoji, 中文]` 二元数组）；
 *     · `answer`：正确选项在 `choices` 里的**原卷下标**；
 *     · `choice_sha256`：逐选项载荷指纹（同序），用于「提交的选项是否属于本题」核对。
 *   服务端判分支持两种提交形态：整数=原卷下标，或**载荷本身**（洗牌后仍可判对）。见 RPC。
 *
 * 用法：
 *   node tools/build-monthly-paper-registry.mjs            # 生成（覆盖）
 *   node tools/build-monthly-paper-registry.mjs --check    # 只校验，不写文件（漂移则 exit 1）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import crypto from 'node:crypto';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DATA_REL = 'v6/monthly-assessment-data.js';
const EN_REL = 'v6/english-monthly-assessment.html';
const OUT_SQL_REL = 'db/candidates/20261211_r5_monthly_paper_registry.sql';
const OUT_JSON_REL = 'evidence/MONTHLY-PAPER-REGISTRY-20261211.json';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
// 本仓库的这些候选文件（SQL / evidence JSON）以 **CRLF** 入库（见 git 里的历史 blob），
// 用 LF 重写会让 diff 变成「整文件重写」，掩盖真实改动。因此生成物统一用 CRLF；
// `--check` 两端都做行尾归一后比较，跨平台也不假失败。
const EOL = '\r\n';
const toEol = (s) => s.replace(/\r\n/g, '\n').split('\n').join(EOL);
const normEol = (s) => s.replace(/\r\n/g, '\n');
const SUBJECTS = ['cn', 'ma', 'en', 'sc'];
const SUBJECT_NAMES = { cn: '语文', ma: '数学', en: '英语', sc: '科学' };
const EXPECTED_ITEMS = 20;

/** 选项载荷的文件外身份：字符串→本身；数组（scene 的 [emoji, 中文]）→ 数组本身。JSON 稳定序列化。 */
function choiceId(c) {
  return sha256(Buffer.from(JSON.stringify(c), 'utf8'));
}

/** 取「`const NAME=` 之后、到匹配的顶层 `close` 为止」的字面量文本（数组或对象） */
function extractLiteral(text, name, open, close) {
  const anchor = `const ${name}=`;
  const at = text.indexOf(anchor);
  if (at < 0) throw new Error(`missing constant ${name}`);
  const start = text.indexOf(open, at);
  if (start < 0) throw new Error(`missing ${open} for ${name}`);
  let depth = 0, inStr = null, esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated literal for ${name}`);
}

/** 载入 v6/monthly-assessment-data.js（纯数据文件，只读 window 挂载，无副作用） */
function loadMonthlyData() {
  const file = path.resolve(ROOT, DATA_REL);
  const buf = readFileSync(file);
  const text = buf.toString('utf8');
  const sandbox = { window: {} };
  new Function('window', text)(sandbox.window);
  const data = sandbox.window.V6_MONTHLY_DATA;
  if (!data || !data.subjects) throw new Error('V6_MONTHLY_DATA missing');
  return { data, sha: sha256(buf) };
}

/** 载入英语真实卷：只取 `const items=[...]`（该页其余部分是 DOM IIFE，不执行） */
function loadEnglishItems() {
  const file = path.resolve(ROOT, EN_REL);
  const buf = readFileSync(file);
  const text = buf.toString('utf8');
  const literal = extractLiteral(text, 'items', '[', ']');
  const items = new Function(`return (${literal});`)();
  if (!Array.isArray(items)) throw new Error('english items is not an array');
  return { items, sha: sha256(buf), literalSha: sha256(Buffer.from(literal, 'utf8')) };
}

/**
 * 从真实原卷取四科 20 题。
 * 每题 `stem` 取「孩子实际看到/听到的题干」：cn/ma/sc=`q`；en=vocab/phonics/sentence/scene 取 `en`，
 * story 取 `en`（故事原文）+ `question`（问句），两者都进指纹，防止「换了问句还叫同一题」。
 */
function build() {
  const { data, sha: dataSha } = loadMonthlyData();
  if (data.month !== '2026-11') throw new Error(`unexpected month ${data.month}`);
  const month = data.month;
  const en = loadEnglishItems();

  const sourceItems = {};
  for (const s of ['cn', 'ma', 'sc']) {
    const sub = data.subjects[s];
    if (!sub || sub.status !== 'AUTHORED_FROM_REAL_COURSE') {
      throw new Error(`subject ${s} is not an accepted real-paper entry`);
    }
    sourceItems[s] = sub.questions.map((q, i) => ({
      src: `${DATA_REL}#${s}/${i + 1}`,
      stem: q.q,
      choices: q.choices,
      answer: q.answer,
      explain: q.explain,
    }));
  }
  // 英语：真实页 `items` 的原始顺序即卷面顺序；`answer` 是**原卷下标**（非洗牌后的下标）
  sourceItems.en = en.items.map((q, i) => ({
    src: `${EN_REL}#${i + 1}（${q.type}）`,
    stem: q.type === 'story' ? `${q.en}\n问：${q.question}` : q.en,
    choices: q.choices,
    answer: q.answer,
    explain: q.explain,
  }));

  const papers = [];
  for (const subject of SUBJECTS) {
    const raw = sourceItems[subject];
    if (raw.length !== EXPECTED_ITEMS) {
      throw new Error(`${subject}: expected ${EXPECTED_ITEMS} real questions, got ${raw.length}`);
    }
    const items = raw.map((it, idx) => {
      const q = idx + 1;
      const opt = it.choices.length;
      if (!Number.isInteger(it.answer) || it.answer < 0 || it.answer >= opt) {
        throw new Error(`${subject}#${q}: bad answer index ${it.answer} (opt=${opt})`);
      }
      const ids = it.choices.map(choiceId);
      if (new Set(ids).size !== ids.length) {
        throw new Error(`${subject}#${q}: duplicate choice payload in accepted paper`);
      }
      return {
        q,
        src: it.src,
        opt,
        answer: it.answer,
        // 洗牌映射的核心：原卷顺序载荷 + 原卷下标 + 逐选项指纹 + 正确选项载荷
        choices: it.choices,
        correct: it.choices[it.answer],
        choice_sha256: ids,
        correct_sha256: ids[it.answer],
        stem_sha256: sha256(Buffer.from(String(it.stem), 'utf8')),
        explain_sha256: sha256(Buffer.from(String(it.explain || ''), 'utf8')),
      };
    });
    papers.push({
      paper_id: `month-${month}`,
      kind: 'monthly',
      month,
      subject,
      item_count: items.length,
      sources: [subject === 'en' ? EN_REL : DATA_REL],
      items,
    });
  }

  const registryDigest = sha256(
    Buffer.from(
      JSON.stringify(
        papers.map((p) => ({
          paper_id: p.paper_id,
          subject: p.subject,
          item_count: p.item_count,
          answers: p.items.map((i) => [i.q, i.opt, i.answer, i.correct_sha256, i.src]),
        })),
      ),
      'utf8',
    ),
  );

  return { dataSha, enSha: en.sha, enLiteralSha: en.literalSha, papers, registryDigest };
}

const SQL_HEAD = `-- ============================================================================
-- 20261211_r5_monthly_paper_registry.sql —— 月测题库注册表（**真实 20 题原卷 / 独立命名空间**）
--
-- 授权依据：
--   · SUPERVISOR-2213 \`7623200409\`「从老板已验收的四科真实原卷确定性提取答案键、题号及选项顺序」
--   · SUPERVISOR-0121 \`7628710644\`（P0 返工）「立即停止该 18 题注册方案，直接从老板已验收的
--     四科 20 题页面/冻结试玩提取实际题号、选项顺序、答案（含随机顺序映射），不改题目/朗读」
--
-- 生成方式：**不是手写数据**，由 \`tools/build-monthly-paper-registry.mjs\` 从两份已验收原卷提取：
--   · cn / ma / sc ← \`v6/monthly-assessment-data.js\`（AUTHORED_FROM_REAL_COURSE，20 题/科）
--   · en           ← \`v6/english-monthly-assessment.html\` 的 \`const items\`（20 题，6/4/4/4/2 分区）
--   四科各 20 题 = 80 题；每道题带 \`src\`（源文件#题号）可逐题回溯。生成器可 \`--check\` 复算。
--   上一版「周测三卷拼 18 题」方案已**整体删除**（历史见 commit 08c601b，未发布、未合并）。
--
-- 关键设计（每条都有对应测试）：
--   · **独立命名空间**：月测题卷 id 一律 \`month-YYYY-MM\`（CHECK 锁定），与周测日期 id 天然不相交。
--   · **类型绑定**：本表 \`kind\` 只有 \`'monthly'\`；周测键仍在生产 \`r5_weekly_answer_key_all()\`
--     里，本文件一个字节都不改它 → 周测卷不能当月底卷提交，月底卷也不能当周测卷提交。
--   · **含随机顺序映射**：\`v6/english-monthly-assessment.html\` 的 \`freshQuestions()\` 每次开考都
--     洗牌选项并重算下标，所以每题同时存 \`choices\`（原卷顺序载荷）、\`answer\`（原卷下标）、
--     \`choice_sha256\`（逐选项指纹）。洗牌后客户端提交**载荷本身**即可正确判分；
--     提交整数则按原卷下标解释。两形态都不采信任何自报分数。
--   · **可变选项数**：真实卷英语 4 选项 / 语数科 3 选项，故 \`opt\` 逐题存（2..6），
--     不再有「全局三选一」的硬编码（旧客户端 \`OPTION_COUNT=3\` 会让英语第 4 选项永远交不上）。
--   · **题号严格 1..N**：题号由原卷顺序决定，\`'01'\` 一律拒；逐题结构校验放**触发器**
--     （PostgreSQL 的 CHECK 里不能写子查询）。
--   · 表只读：开 RLS 且**不建策略**，对 anon/authenticated 全部收权；取值只经
--     \`r5_exam_paper_key()\`（SECURITY DEFINER + 固定 search_path，EXECUTE 不授任何人）。
--
-- 回滚：\`20261211_r5_monthly_paper_registry_rollback.sql\`（生产既有周测键函数**未改**，无需回滚）。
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
  CONSTRAINT r5_exam_papers_id_ns         CHECK (paper_id ~ '^month-[0-9]{4}-[0-9]{2}$'),
  CONSTRAINT r5_exam_papers_id_month_same CHECK (paper_id = 'month-' || month),
  CONSTRAINT r5_exam_papers_kind_monthly  CHECK (kind = 'monthly'),
  CONSTRAINT r5_exam_papers_month_fmt     CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT r5_exam_papers_subject        CHECK (subject IN ('cn','ma','en','sc')),
  CONSTRAINT r5_exam_papers_items         CHECK (item_count BETWEEN 1 AND 60),
  -- 注意：PostgreSQL 的 CHECK 里**不能写子查询**，逐题结构校验走下面的触发器。
  CONSTRAINT r5_exam_papers_key_array     CHECK (jsonb_typeof(answer_key) = 'array'
                                                 AND jsonb_array_length(answer_key) = item_count)
);

-- 逐题结构校验：
--   题号严格 1..N 且规范十进制；opt 2..6；choices 数组长度 = opt；answer 在 0..opt-1；
--   correct 必须等于 choices[answer]；同一题内选项载荷不得重复（重复会让「按载荷判分」二义）；
--   choice_sha256 / opt 长度必须一致。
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
   WHERE (e ->> 'q') IS DISTINCT FROM ((e ->> 'q')::int)::text   -- '01' 一律拒
      OR (e ->> 'q')::int NOT BETWEEN 1 AND NEW.item_count
      OR (e ->> 'opt') IS NULL
      OR (e ->> 'opt')::int NOT BETWEEN 2 AND 6
      OR (e ->> 'answer') IS NULL
      OR (e ->> 'answer')::int NOT BETWEEN 0 AND (e ->> 'opt')::int - 1
      OR jsonb_typeof(e -> 'choices') <> 'array'
      OR jsonb_array_length(e -> 'choices') <> (e ->> 'opt')::int
      OR jsonb_typeof(e -> 'choice_sha256') <> 'array'
      OR jsonb_array_length(e -> 'choice_sha256') <> (e ->> 'opt')::int
      OR (e -> 'correct') IS NULL
      OR (e -> 'choices' -> ((e ->> 'answer')::int)) IS DISTINCT FROM (e -> 'correct');
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'r5_exam_papers: % malformed item(s) in % / %', v_bad, NEW.paper_id, NEW.subject;
  END IF;

  SELECT count(*) INTO v_bad
    FROM jsonb_array_elements(NEW.answer_key) e
   WHERE (SELECT count(DISTINCT c) FROM jsonb_array_elements(e -> 'choices') c)
         <> (e ->> 'opt')::int;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'r5_exam_papers: % item(s) with duplicate choice payload in % / %',
      v_bad, NEW.paper_id, NEW.subject;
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
  '答案键由已验收真实 20 题原卷确定性提取（逐题带 src 可回溯），含原卷选项顺序与逐选项指纹（洗牌映射），不覆盖周测键。'
  '只读：RLS 无策略 + anon/authenticated 全收权；取值只经 r5_exam_paper_key()。';

-- ---------------------------------------------------------------------------
-- 取值函数：只给 SECURITY DEFINER 的月测 RPC 内部调用；不授 authenticated/anon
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
  '月测答案键唯一出口：只认本表 month-YYYY-MM 命名空间；返回逐题 {q, src, opt, answer, choices, correct, choice_sha256} 数组。'
  'EXECUTE 不授 anon/authenticated（答案键不经客户端路径泄露）。';

-- ---------------------------------------------------------------------------
-- 课程计划注册表：月测/补测「完整历史课程资格」的权威排课日
-- 由生成器从 v6/november-subject-schedule.js 确定性提取，不手工填表。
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

`;

function sqlRows(papers, digest) {
  const out = [];
  for (const p of papers) {
    const keyJson = JSON.stringify(p.items);
    const esc = keyJson.replace(/'/g, "''");
    out.push(
      `INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest)\n` +
      `VALUES ('${p.paper_id}', 'monthly', '${p.month}', '${p.subject}', ${p.item_count}, '${esc}'::jsonb, '${digest}')\n` +
      `ON CONFLICT (paper_id, subject) DO UPDATE SET item_count = EXCLUDED.item_count,` +
      ` answer_key = EXCLUDED.answer_key, source_digest = EXCLUDED.source_digest;`
    );
  }
  return out.join('\n');
}

function main() {
  const check = process.argv.includes('--check');
  const { dataSha, enSha, enLiteralSha, papers, registryDigest } = build();

  const plan = buildCoursePlan();
  const planSql = plan.rows
    .map((r) => `('${r.month}', '${r.subject}', ${r.day})`)
    .join(',\n  ');

  const sql =
    SQL_HEAD +
    '-- 生成器：tools/build-monthly-paper-registry.mjs\n' +
    '--   v6/monthly-assessment-data.js      sha256 ' + dataSha + '\n' +
    '--   v6/english-monthly-assessment.html sha256 ' + enSha + ' / items 字面量 sha256 ' + enLiteralSha + '\n' +
    '-- 注册表 digest（逐题 q/opt/answer/正确选项指纹/src）：' + registryDigest + '\n' +
    sqlRows(papers, registryDigest) + '\n\n' +
    `-- 课程计划（源：v6/november-subject-schedule.js，digest ${plan.digest}）\n` +
    'INSERT INTO public.r5_course_month_plan (month, subject, day) VALUES\n  ' +
    planSql + '\nON CONFLICT (month, subject, day) DO NOTHING;\n\n' +
    'COMMIT;\n';

  const manifest = {
    generated_by: 'tools/build-monthly-paper-registry.mjs',
    generated_at_note: '时间戳不写入内容（提交时间见 git log），避免每次生成都漂移',
    supersedes: {
      version: 'weekly-concat-18q（已被 SUPERVISOR-0121 7628710644 判定返工）',
      where: 'commit 08c601b（未合并、未发布；本版整体替换其数据段）',
    },
    policy: {
      namespace: 'month-YYYY-MM（与周测日期 id 不同命名空间）',
      kind_binding: 'monthly only（周测键仍由生产 r5_weekly_answer_key_all 承载，本候选未改）',
      composition: '四科各 20 题，逐题来自已验收真实月测原卷；题号=原卷顺序；选项顺序=原卷顺序',
      new_content: 'none（零创作、零改题、零改朗读）',
      shuffle_mapping: '每题存 choices（原卷载荷）+ answer（原卷下标）+ choice_sha256（逐选项指纹）；洗牌后按载荷判分',
      option_counts: '英语 4 / 语数科 3（逐题 opt，取消全局三选一硬编码）',
    },
    source: {
      monthly_data: { path: DATA_REL, sha256: dataSha, subjects: ['cn', 'ma', 'sc'], questions_per_subject: 20 },
      english_paper: { path: EN_REL, sha256: enSha, items_literal_sha256: enLiteralSha, questions: 20 },
    },
    course_plan: {
      path: 'v6/november-subject-schedule.js',
      digest: plan.digest,
      months: plan.months,
      scheduled_days_per_subject: plan.counts,
    },
    registry_digest: registryDigest,
    papers: papers.map((p) => ({
      paper_id: p.paper_id,
      month: p.month,
      subject: p.subject,
      subject_name: SUBJECT_NAMES[p.subject],
      item_count: p.item_count,
      sources: p.sources,
      option_count_histogram: p.items.reduce((acc, i) => { acc[i.opt] = (acc[i.opt] || 0) + 1; return acc; }, {}),
      answers: p.items.map((i) => ({ q: i.q, src: i.src, opt: i.opt, answer: i.answer, correct_sha256: i.correct_sha256 })),
    })),
  };
  const json = JSON.stringify(manifest, null, 2) + '\n';

  const sqlPath = path.resolve(ROOT, OUT_SQL_REL);
  const jsonPath = path.resolve(ROOT, OUT_JSON_REL);

  if (check) {
    const sqlOk = existsSync(sqlPath) && normEol(readFileSync(sqlPath, 'utf8')) === normEol(sql);
    const jsonOk = existsSync(jsonPath) && normEol(readFileSync(jsonPath, 'utf8')) === normEol(json);
    if (!sqlOk || !jsonOk) {
      console.error(`DRIFT sql=${sqlOk} json=${jsonOk}`);
      process.exit(1);
    }
    console.log(`OK 注册表与生成器一致：${papers.length} 卷 / ${papers.reduce((a, p) => a + p.item_count, 0)} 题 / digest ${registryDigest.slice(0, 12)}…`);
    return;
  }

  writeFileSync(sqlPath, toEol(sql), 'utf8');
  writeFileSync(jsonPath, toEol(json), 'utf8');
  console.log(`WROTE ${OUT_SQL_REL} (${Buffer.byteLength(sql, 'utf8')} B)`);
  console.log(`WROTE ${OUT_JSON_REL} (${Buffer.byteLength(json, 'utf8')} B)`);
  console.log(`papers=${papers.length} items=${papers.reduce((a, p) => a + p.item_count, 0)} registry_digest=${registryDigest}`);
}

/** 从 11 月真实课表提取每科排课日（确定性；只认 subjects 数组，不认 lesson 计数） */
function buildCoursePlan() {
  const rel = 'v6/november-subject-schedule.js';
  const text = readFileSync(path.resolve(ROOT, rel), 'utf8');
  const m = text.match(/window\.V6_NOV_SCHEDULE=(\{[\s\S]*?\});/);
  if (!m) throw new Error('missing window.V6_NOV_SCHEDULE');
  const sched = JSON.parse(m[1]);
  const NAME2CODE = { 语文: 'cn', 数学: 'ma', 英语: 'en', 科学: 'sc' };
  const rows = [];
  const counts = {};
  for (const d of sched.days) {
    for (const name of d.subjects) {
      const code = NAME2CODE[name];
      if (!code) throw new Error(`unknown subject ${name}`);
      rows.push({ month: sched.month, subject: code, day: d.day });
      counts[code] = (counts[code] || 0) + 1;
    }
  }
  rows.sort((a, b) => a.subject.localeCompare(b.subject) || a.day - b.day);
  const digest = sha256(Buffer.from(JSON.stringify(rows), 'utf8'));
  return { rows, counts, digest, months: [sched.month] };
}

main();
