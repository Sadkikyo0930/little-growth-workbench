/**
 * tools/build-monthly-paper-registry.mjs —— 月测题库注册表的**确定性**生成器
 *
 * 依据：SUPERVISOR-2213 `7623200409`
 *   「月测答案键缺失不是重新出题理由：从老板已验收的四科真实原卷确定性提取答案键、
 *     题号及选项顺序，准备独立月测命名空间/类型绑定的候选注册SQL（不要让周测卷可作为
 *     月测卷提交，不覆盖既有周测键；仅隔离验证，正式DDL另批）。」
 *
 * 本生成器**不创作任何题面**。它做三件事：
 *   1) 从 `v6/weekly-exam.js` 里按常量名精确取出三份**已验收的真实周测卷**
 *      （QUESTIONS=2026-11-15 / WEEK2_QUESTIONS=2026-11-22 / WEEK3_QUESTIONS=2026-11-29）；
 *   2) 把每个月的月测卷定义为「该月已验收卷按日期顺序、逐科顺序拼接」——
 *      题序 1..N 由拼接顺序决定，选项顺序原样保留，答案取原卷的 correct 下标；
 *      每道题都记录来源 `src`（原卷日期 + 原卷题号），因此可逐题回溯，零新增题面；
 *   3) 输出两份文件（都可 `--check` 复算比对）：
 *      · `db/candidates/20261211_r5_monthly_paper_registry.sql`（候选注册表 DDL + 数据）
 *      · `evidence/MONTHLY-PAPER-REGISTRY-20261211.json`（清单：源文件哈希、逐卷逐科题数、
 *        逐题 stem/options 哈希、注册表整体 digest）
 *
 * 为什么不用客户端渲染路径取题：那是 DOM 依赖的 IIFE，跑起来要假装整个页面。
 * 这里只取三个**对象字面量常量**，用 `new Function` 求值 —— 纯数据，无副作用，可重复。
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
const SRC_REL = 'v6/weekly-exam.js';
const OUT_SQL_REL = 'db/candidates/20261211_r5_monthly_paper_registry.sql';
const OUT_JSON_REL = 'evidence/MONTHLY-PAPER-REGISTRY-20261211.json';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** 取「`const NAME=` 之后、到匹配的顶层 `};` 为止」的对象字面量文本 */
function extractObjectLiteral(text, name) {
  const anchor = `const ${name}=`;
  const at = text.indexOf(anchor);
  if (at < 0) throw new Error(`missing constant ${name}`);
  const start = text.indexOf('{', at);
  if (start < 0) throw new Error(`missing object literal for ${name}`);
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
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated object literal for ${name}`);
}

// 三份已验收真实卷：常量名 → 卷日期
// selection 必须与客户端 `v6/weekly-exam.js build()` 的抽题算法**逐字一致**（否则提取的就
// 不是老板实际做过的那份卷）：首周只有 12 题的题池，按 `start=(weekSeed+index*3)%len`、
// `idx=(start+i*2)%len` 抽 6 题；第二、三周的题库本身就是 6 题，全取。
const PAPERS = [
  { constName: 'QUESTIONS', paper: '2026-11-15', selection: 'seed', note: '首周周测（老板已验收，按客户端同款种子算法抽 6 题/科）' },
  { constName: 'WEEK2_QUESTIONS', paper: '2026-11-22', selection: 'all', note: '第二次周测（老板已验收，题库 6 题/科全取）' },
  { constName: 'WEEK3_QUESTIONS', paper: '2026-11-29', selection: 'all', note: '第三次周测（老板已验收，题库 6 题/科全取）' },
];
const SUBJECTS = ['cn', 'ma', 'en', 'sc'];
const SUBJECT_NAMES = { cn: '语文', ma: '数学', en: '英语', sc: '科学' };

/** 与客户端 v6/weekly-exam.js `build()` 逐字一致的抽题：返回 [{idx}]（idx 为原题库下标 0 起） */
function selectItems(paperCfg, subject, pool) {
  if (paperCfg.selection === 'all') {
    return pool.map((_, idx) => ({ idx }));
  }
  // 首周：题库 12 题，抽 6 题；weekSeed = 日期去横杠，subjectIndex = ids 数组里的位置
  const weekSeed = Number(paperCfg.paper.replace(/-/g, ''));
  const subjectIndex = SUBJECTS.indexOf(subject);
  if (subjectIndex < 0) throw new Error(`unknown subject ${subject}`);
  const start = (weekSeed + subjectIndex * 3) % pool.length;
  const out = [];
  for (let i = 0; i < 6; i++) out.push({ idx: (start + i * 2) % pool.length });
  return out;
}

function build() {
  const srcPath = path.resolve(ROOT, SRC_REL);
  const srcBuf = readFileSync(srcPath);
  const srcText = srcBuf.toString('utf8');
  const srcSha = sha256(srcBuf);

  const loaded = [];
  for (const p of PAPERS) {
    const literal = extractObjectLiteral(srcText, p.constName);
    const obj = new Function(`return (${literal});`)();
    for (const s of SUBJECTS) {
      if (!Array.isArray(obj[s])) throw new Error(`${p.constName}.${s} is not an array`);
    }
    loaded.push({ ...p, obj, literalSha: sha256(Buffer.from(literal, 'utf8')) });
  }

  // ---- 月测卷：按月分组，同月内按日期顺序拼接 ----
  const byMonth = new Map();
  for (const p of loaded) {
    const month = p.paper.slice(0, 7);
    if (!byMonth.has(month)) byMonth.set(month, []);
    byMonth.get(month).push(p);
  }

  const papers = [];
  for (const [month, list] of [...byMonth.entries()].sort()) {
    list.sort((a, b) => a.paper.localeCompare(b.paper));
    const paperId = `month-${month}`;
    for (const subject of SUBJECTS) {
      const items = [];
      let q = 0;
      for (const p of list) {
        const arr = p.obj[subject];
        const picked = selectItems(p, subject, arr);
        picked.forEach(({ idx }) => {
          const [stem, options, answer, explain] = arr[idx];
          if (typeof stem !== 'string' || !Array.isArray(options)) {
            throw new Error(`bad item ${p.paper}/${subject}#${idx + 1}`);
          }
          if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) {
            throw new Error(`bad answer index ${p.paper}/${subject}#${idx + 1}`);
          }
          q += 1;
          items.push({
            q,
            src: `${p.paper}#${idx + 1}`,
            opt: options.length,
            answer,
            // 只存哈希：既不把题面写进库（避免「内容入库=新出题」的误解），
            // 又能逐题校验「客户端展示的题面/选项顺序」与已验收原卷一致。
            stem_sha256: sha256(Buffer.from(stem, 'utf8')),
            opt_sha256: sha256(Buffer.from(JSON.stringify(options), 'utf8')),
            explain_sha256: sha256(Buffer.from(String(explain || ''), 'utf8')),
          });
        });
      }
      papers.push({
        paper_id: paperId,
        kind: 'monthly',
        month,
        subject,
        item_count: items.length,
        sources: list.map((p) => p.paper),
        items,
      });
    }
  }

  const registryDigest = sha256(
    Buffer.from(
      JSON.stringify(
        papers.map((p) => ({
          paper_id: p.paper_id, subject: p.subject, item_count: p.item_count,
          answers: p.items.map((i) => [i.q, i.answer, i.src]),
        })),
      ),
      'utf8',
    ),
  );

  return { srcSha, loaded, papers, registryDigest };
}

const SQL_HEAD = `-- ============================================================================
-- 20261211_r5_monthly_paper_registry.sql —— 月测题库注册表（**独立命名空间 / 类型绑定**）
--
-- 授权依据：SUPERVISOR-2213 \`7623200409\`
--   「从老板已验收的四科真实原卷确定性提取答案键、题号及选项顺序，准备独立月测命名空间/
--     类型绑定的候选注册SQL（不要让周测卷可作为月测卷提交，不覆盖既有周测键；
--     仅隔离验证，正式DDL另批）。」
--
-- 生成方式：**不是手写数据**。由 \`tools/build-monthly-paper-registry.mjs\` 从
--   \`v6/weekly-exam.js\` 的三份已验收真实周测卷（2026-11-15 / 2026-11-22 / 2026-11-29）
--   逐题提取后确定性拼接；生成器可 \`--check\` 复算并比对 digest。
--   零新增题面：每道题都带 \`src\`（原卷日期#原卷题号），可逐题回溯到已验收原卷。
--
-- 关键设计（每条都有对应测试）：
--   · **独立命名空间**：月测题卷 id 一律 \`month-YYYY-MM\`（约束 CHECK 锁定），
--     与周测题卷 id（纯日期 \`2026-11-15\`）**不可能相同**，不存在「同一 id 两套键」。
--   · **类型绑定**：本表 \`kind\` 只有 \`'monthly'\`（CHECK 锁死）；周测键仍只存在于
--     生产既有 \`r5_weekly_answer_key_all()\` 里，本文件**一个字节都不改它**
--     → 周测卷无法作为月测卷提交（月测 RPC 只查本表，查不到即 UNKNOWN_PAPER），
--       月测卷也无法作为周测卷提交（周测 RPC 只查它自己的日期映射与注册表）。
--   · **题号由生成顺序决定**：1..N 连续整数，选项顺序原样保留（\`opt\` = 选项个数，
--     \`opt_sha256\` = 该题选项数组的哈希），答案 \`answer\` = 原卷正确选项下标。
--   · 表只读：开 RLS 且**不建策略**，对 anon/authenticated 全部收权；
--     取值只经 \`r5_exam_paper_key()\`（SECURITY DEFINER + 固定 search_path，EXECUTE 不授任何人）。
--
-- 回滚：\`20261211_r5_monthly_paper_registry_rollback.sql\`（DROP 表与函数；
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

`;

function sqlRows(papers, srcSha, digest) {
  const out = [];
  for (const p of papers) {
    const keyJson = JSON.stringify(p.items);
    const esc = keyJson.replace(/'/g, "''");
    out.push(
      `INSERT INTO public.r5_exam_papers (paper_id, kind, month, subject, item_count, answer_key, source_digest)\n` +
      `VALUES ('${p.paper_id}', 'monthly', '${p.month}', '${p.subject}', ${p.item_count}, '${esc}'::jsonb, '${digest}')\n` +
      `ON CONFLICT (paper_id, subject) DO NOTHING;`
    );
  }
  return out.join('\n');
}

function main() {
  const check = process.argv.includes('--check');
  const { srcSha, papers, registryDigest } = build();

  const plan = buildCoursePlan();
  const planSql = plan.rows
    .map((r) => `('${r.month}', '${r.subject}', ${r.day})`)
    .join(',\n  ');

  const sql =
    SQL_HEAD +
    '-- 生成器：tools/build-monthly-paper-registry.mjs（源文件 sha256 ' + srcSha + '）\n' +
    '-- 注册表 digest：' + registryDigest + '\n' +
    '-- 逐题来源见每行 answer_key 里的 src 字段（原卷日期#原卷题号）\n' +
    sqlRows(papers, srcSha, registryDigest) + '\n\n' +
    `-- 课程计划（源：v6/november-subject-schedule.js，digest ${plan.digest}）\n` +
    'INSERT INTO public.r5_course_month_plan (month, subject, day) VALUES\n  ' +
    planSql + '\nON CONFLICT (month, subject, day) DO NOTHING;\n\n' +
    'COMMIT;\n';

  const manifest = {
    generated_by: 'tools/build-monthly-paper-registry.mjs',
    generated_at_note: '时间戳不写入内容，避免每次生成都漂移（提交时间见 git log）',
    policy: {
      namespace: 'month-YYYY-MM（与周测日期 id 不同命名空间）',
      kind_binding: 'monthly only（周测键仍由生产 r5_weekly_answer_key_all 承载，本候选未改）',
      composition: '同月已验收真实卷按日期顺序、逐科顺序拼接；题号 1..N；选项顺序原样保留',
      new_content: 'none（逐题带 src 溯源；不创作题面）',
    },
    source: {
      path: SRC_REL,
      sha256: srcSha,
      papers: PAPERS.map((p) => ({ const: p.constName, paper: p.paper, note: p.note })),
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
      answers: p.items.map((i) => ({ q: i.q, src: i.src, answer: i.answer, opt: i.opt })),
    })),
  };
  const json = JSON.stringify(manifest, null, 2) + '\n';

  const sqlPath = path.resolve(ROOT, OUT_SQL_REL);
  const jsonPath = path.resolve(ROOT, OUT_JSON_REL);

  if (check) {
    const sqlOk = existsSync(sqlPath) && readFileSync(sqlPath, 'utf8') === sql;
    const jsonOk = existsSync(jsonPath) && readFileSync(jsonPath, 'utf8') === json;
    if (!sqlOk || !jsonOk) {
      console.error(`DRIFT sql=${sqlOk} json=${jsonOk}`);
      process.exit(1);
    }
    console.log(`OK 注册表与生成器一致：${papers.length} 卷 / digest ${registryDigest.slice(0, 12)}…`);
    return;
  }

  writeFileSync(sqlPath, sql, 'utf8');
  writeFileSync(jsonPath, json, 'utf8');
  console.log(`WROTE ${OUT_SQL_REL} (${Buffer.byteLength(sql, 'utf8')} B)`);
  console.log(`WROTE ${OUT_JSON_REL} (${Buffer.byteLength(json, 'utf8')} B)`);
  console.log(`papers=${papers.length} registry_digest=${registryDigest}`);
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
