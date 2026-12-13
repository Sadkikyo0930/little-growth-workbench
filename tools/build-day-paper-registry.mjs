/**
 * tools/build-day-paper-registry.mjs —— 「原课程日题卷」注册表的确定性生成器
 *
 * 依据：
 *   · SUPERVISOR-1017 `7642193418`：「补测必须原课程日题目及自动资格，不用月测替代。」
 *   · SUPERVISOR-1921 `7650656741` 第 ① 条：语文「按真实课件运行时 10 题生成日卷，8/10 达标，
 *     月测 80 题原卷不动；数学科学按真实课件核对并仅修错源，英语既有政策不变」。
 *
 * 本轮修的真实缺陷（COVERAGE-AUDIT `7650498058` D1/D2，主管已批准修）：
 *   cn 日卷原先取自 `v6/monthly-assessment-data.js` 按 `q.day` 过滤（再叠 `cn-daily-supplement`），
 *   与孩子当天在课件里看到的题**不同源**：日卷只有 2~7 题，题干还对不上当天课程
 *   （如 day7 课上《池上》，日卷却是《一本书的旅行》）。2 题卷在既有 80% 闸门下必须全对才达标。
 *   现在 cn 改为**直接从真实课件运行时取 10 题**（tools/cn-courseware-day-questions.mjs）：
 *     · v6/index.html 第 2 天：NOV_STORIES 故事题 4 题 + additions[2] 前 6 题；
 *     · v6/chinese-day*-preview.html：页面基础题 + V6ChineseDailyQuestions.additions 补到 10 题。
 *   8/10 达标 = 既有 80% 闸门（correct*100 >= total*80），**规则未改**，只改题源。
 *
 * MA-SC-COURSEWARE（SUPERVISOR-2120 `7652305281`，2026-12-13）：
 *   「批准数学按当天原课全部 18 题（15/18 达标）、科学全部 5 题（4/5 达标）、语文 10 题（8/10），
 *    不是新阈值，统一既有 80%；英语原政策不变。」于是 ma / sc 也改为**从真实课件取题**：
 *   · ma = `v6/math-calendar-preview.html` 建库段按 `q.d === day` 取**该日全部 18 题**（零筛选、零改题）；
 *   · sc = `v6/science-classroom.html` `lessons[lesson-1][5]` 的 5 题，课次由排课表 `day.lesson.science` 给出；
 *   · en 不生成（英语走原测评路径，不复制题目）。
 * 上一轮只读核对实测的错源（17 天数学零重合、科学 20 题只 5 题重合）由此消除。
 *
 * 每题新增 `stem`（题干）字段：登记题干之后**题卷才是自解释的** ——
 * 页面渲染、答案键校验、版本区分都只依赖注册表一份数据，不再各自去月测题库取题。
 * 答案键仍只授属主；另有 `r5_day_paper_items()` 只返回题干/选项（**不含 answer/correct**）。
 *
 * 用法：
 *   node tools/build-day-paper-registry.mjs           # 生成（覆盖）
 *   node tools/build-day-paper-registry.mjs --check   # 只校验（漂移则 exit 1）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { buildCoursewareDayQuestions } from './cn-courseware-day-questions.mjs';
import { buildMathCoursewareQuestions, buildScienceCoursewareQuestions } from './ma-sc-courseware-day-questions.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT_SQL_REL = 'db/candidates/20261212_r5_day_paper_registry.sql';
const OUT_JSON_REL = 'evidence/DAY-PAPER-REGISTRY-20261212.json';
const SUBJECT_NAMES = { cn: '语文', ma: '数学', sc: '科学' };

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const EOL = '\r\n';
const toEol = (s) => s.replace(/\r\n/g, '\n').split('\n').join(EOL);
const normEol = (s) => s.replace(/\r\n/g, '\n');

/** 在独立 vm 上下文里加载真实数据脚本（与浏览器同源语义，只读 window 挂载，无副作用） */
function loadAssets() {
  const files = {
    data: 'v6/monthly-assessment-data.js',
    schedule: 'v6/november-subject-schedule.js',
    cn: 'v6/cn-daily-supplement.js',
  };
  const ctx = { window: {} };
  vm.createContext(ctx);
  const shas = {};
  for (const rel of Object.values(files)) {
    const buf = readFileSync(path.resolve(ROOT, rel));
    shas[rel] = sha256(buf);
    vm.runInContext(buf.toString('utf8'), ctx);
  }
  const win = ctx.window;
  if (!win.V6_MONTHLY_DATA) throw new Error('MONTHLY_DATA_NOT_LOADED');
  if (!win.V6_NOV_SCHEDULE) throw new Error('SCHEDULE_NOT_LOADED');
  return { D: win.V6_MONTHLY_DATA, S: win.V6_NOV_SCHEDULE, CN: win.V6_CN_DAILY_SUPPLEMENT || null, shas };
}

const NAME2CODE = { 语文: 'cn', 数学: 'ma', 英语: 'en', 科学: 'sc' };

/** 与 core.makeupQuestionsForDay 逐字一致的取题（cn 叠加当日补充题，顺序 = 基础库在前、补充库在后）。
 *  ⚠️ 自 MA-SC-COURSEWARE 起本函数**不再用于 ma/sc 生成**（三科都走真实课件取题器），
 *  仅保留给 `core` 旧口径的对照与回归（`tests/day-paper-registry.test.mjs` 用它做 A/B）。 */
function questionsForDay(D, CN, subject, day) {
  if (subject === 'en') return [];
  const bank = D.subjects && D.subjects[subject];
  const all = (bank && Array.isArray(bank.questions)) ? bank.questions : [];
  const base = all.filter((q) => Number(q && q.day) === day);
  if (subject !== 'cn' || !CN || !CN.days) return base;
  const sup = CN.days[String(day)];
  const extra = (sup && Array.isArray(sup.questions)) ? sup.questions : [];
  return [...base, ...extra.filter((q) => Number(q && q.day) === day)];
}

function optOf(q) {
  return Array.isArray(q && q.choices) ? q.choices.length : 0;
}
function build() {
  const { D, S, CN, shas } = loadAssets();
  const rows = [];
  const skipped = [];
  const [yy, mm] = S.month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  // cn 的真实课件题源：只对「排了语文的日子」取，逐日 10 题（取不到即抛错，不退回月测题库）
  const cnDays = S.days.filter((d) => (d.subjects || []).includes('语文')).map((d) => Number(d.day));
  const cw = buildCoursewareDayQuestions({ days: cnDays, schedule: S });
  // ma = 真实数学课件每个日历日全部 18 题（零筛选）；sc = 真实科学课件该课次 5 题。
  const mw = buildMathCoursewareQuestions();
  const sw = buildScienceCoursewareQuestions({ schedule: S });
  // 关键：**不按排课日**生成，而是整月每天都生成（有真实题才生成）。
  // 若只给排课日生成，「11-01 数学」这类「那天根本没数学课」的请求会先在
  // 题卷存在性处拿到 UNKNOWN_PAPER，丢掉 NO_SCHEDULED_COURSE 这个准确诊断；
  // 生成整月后，是否该补测仍由服务端 r5_makeup_qualified（排课+非未来+真缺课）判定。
  for (let day = 1; day <= daysInMonth; day += 1) {
    for (const subject of ['cn', 'ma', 'sc']) {
      let qs;
      if (subject === 'cn') {
        const c = cw.byDay.get(day);
        // 非语文排课日没有课件卷 —— 保留「NO_QUESTIONS」语义，让服务端给 NO_SCHEDULED_COURSE
        if (!c) { skipped.push({ day, subject, reason: 'NO_SCHEDULED_COURSEWEAR_PAPER' }); continue; }
        qs = c.rows.map((r) => ({ stem: r[0], choices: r[1], answer: r[2], kind: 'cn-course', visual: null, tip: null, point: null }));
      } else if (subject === 'ma') {
        qs = mw.byDay.get(day) || null;
      } else {
        qs = sw.byDay.get(day) || null;
      }
      if (!qs || qs.length === 0) { skipped.push({ day, subject, reason: 'NO_QUESTIONS' }); continue; }
      const items = qs.map((q, i) => {
        const choices = Array.isArray(q.choices) ? q.choices.map((c) => (Array.isArray(c) ? c.slice() : c)).map(String) : [];
        const answer = Number(q.answer);
        if (!Number.isInteger(answer) || answer < 0 || answer >= choices.length)
          throw new Error(`bad answer ${subject} day ${day} q${i + 1}`);
        const stem = String(q.stem || '');
        if (!stem.trim()) throw new Error(`empty stem ${subject} day ${day} q${i + 1}`);
        return {
          q: i + 1,
          stem,
          src: subject === 'cn'
            ? `cn-course-day${day}#${i + 1}`
            : `${subject}-course-day${day}#${i + 1}`,
          point: typeof q.point === 'string' ? q.point : null,
          // 原题型渲染数据（立体方块/数独盘面…）：只进题面，不含答案；朗读用 stem。
          kind: typeof q.kind === 'string' ? q.kind : null,
          visual: typeof q.visual === 'string' && q.visual ? q.visual : null,
          opt: choices.length,
          choices,
          answer,
          correct: choices[answer],
          // 解题提示属于「交卷后解析」，放答案键侧，不进题面（否则等于提前泄题）。
          tip: typeof q.tip === 'string' && q.tip ? q.tip : null,
          choice_sha256: choices.map((c) => sha256(Buffer.from(JSON.stringify(c), 'utf8'))),
        };
      });
      const paperId = `day-${S.month}-${String(day).padStart(2, '0')}`;
      rows.push({
        paper_id: paperId, month: S.month, day, subject,
        item_count: items.length, items, source_kind: 'courseware',
        scheduled: (S.days.find((x) => x.day === day) || { subjects: [] }).subjects
          .some((n) => NAME2CODE[n] === subject),
      });
    }
  }
  skipped.push({ subject: 'en', reason: 'ENGLISH_EXISTING_PAPER' });
  rows.sort((a, b) => (a.paper_id < b.paper_id ? -1 : a.paper_id > b.paper_id ? 1 : a.subject.localeCompare(b.subject)));
  // digest 把题干/选项/答案/题型/媒体都算进去：任何一处内容漂移都会让 digest 变，`--check` 因此能抓到
  const digest = sha256(Buffer.from(JSON.stringify(rows.map((r) => ({
    p: r.paper_id, s: r.subject, n: r.item_count,
    k: r.items.map((i) => [i.q, i.opt, i.answer, i.stem, i.correct, i.kind, i.visual, i.tip]),
  }))), 'utf8'));
  return { rows, skipped, digest, shas, D, S, cw, mw, sw };
}

const SQL_HEAD = `-- AGO-WB-REAL-002 / MAKEUP-DAYPAPER-20261212 —— 原课程日题卷注册表（候选，未合并 main）
-- 依据 SUPERVISOR-1017 7642193418：「补测必须原课程日题目及自动资格，不用月测替代」。
-- 依据 SUPERVISOR-1921 7650656741 第①条：语文日卷按**真实课件运行时 10 题**生成、8/10 达标；
-- 依据 SUPERVISOR-2120 7652305281：数学按当天原课**全部 18 题**（15/18 达标）、科学**全部 5 题**（4/5 达标），
--   三科统一既有 80%（correct*100 >= total*80），**不是新阈值**；英语既有政策不变。
-- 三科题源均为**真实课件运行时**（cn 课件页 / 数学数独日历课件 / 科学课堂课件），不再取月测题库。
-- 命名空间 day-YYYY-MM-DD 与月测 month-YYYY-MM **物理分表**，互不污染：
--   · 月测只能用 month- 卷（r5_exam_papers），日卷在这里必然查不到；
--   · 补测只能用 day- 卷（本表），月测卷在这里必然查不到 —— 「用月测替代补测」入口即拒。
-- 逐题登记 stem（题干）+ choices + answer + correct：
--   · 答案键（含 answer/correct）只授属主，不授 anon/authenticated；
--   · 判分与页面渲染共用本表这一份数据（r5_day_paper_items 只返回题干/选项）。
-- 本文件由 tools/build-day-paper-registry.mjs 生成，请勿手改。

BEGIN;

CREATE TABLE IF NOT EXISTS public.r5_day_papers (
  paper_id      text        NOT NULL,
  subject       text        NOT NULL,
  month         text        NOT NULL,
  day           integer     NOT NULL,
  item_count    integer     NOT NULL,
  answer_key    jsonb       NOT NULL,
  source_digest text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (paper_id, subject),
  CONSTRAINT r5_day_papers_paper_id_ns CHECK (paper_id ~ '^day-[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  CONSTRAINT r5_day_papers_subject    CHECK (subject IN ('cn','ma','sc')),
  CONSTRAINT r5_day_papers_month      CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT r5_day_papers_day        CHECK (day BETWEEN 1 AND 31),
  CONSTRAINT r5_day_papers_count      CHECK (item_count BETWEEN 1 AND 20),
  -- paper_id 的日期段必须与 month/day 一致：否则同一天会有两个「日卷」
  CONSTRAINT r5_day_papers_id_matches CHECK (paper_id = 'day-' || month || '-' || lpad(day::text, 2, '0'))
);

-- 逐题结构校验（PG 的 CHECK 不能带子查询，只能放触发器）
CREATE OR REPLACE FUNCTION public.r5_day_papers_validate() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  v_n int;
BEGIN
  IF jsonb_typeof(NEW.answer_key) <> 'array' THEN
    RAISE EXCEPTION 'r5_day_papers: answer_key 必须是数组';
  END IF;
  v_n := jsonb_array_length(NEW.answer_key);
  IF v_n <> NEW.item_count THEN
    RAISE EXCEPTION 'r5_day_papers: item_count=% 与答案键长度 % 不一致', NEW.item_count, v_n;
  END IF;
  IF v_n < 1 OR v_n > 20 THEN
    RAISE EXCEPTION 'r5_day_papers: 题量 % 越界', v_n;
  END IF;
  -- 题号必须严格等于 1..N（无重复、无空洞、不接受 '01' 这类非规范写法）
  IF (SELECT count(*) FROM jsonb_array_elements(NEW.answer_key) e) <> v_n
     OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(NEW.answer_key) WITH ORDINALITY AS t(item, ord)
        WHERE (t.item ->> 'q')::text IS DISTINCT FROM t.ord::text
     )
  THEN
    RAISE EXCEPTION 'r5_day_papers: 题号必须严格为 1..N';
  END IF;
  -- 每题：题干非空、选项 2..6 个、answer 落在选项范围内、correct 与 choices[answer] 相等（防止答案键自相矛盾）
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.answer_key) e
     WHERE jsonb_typeof(e -> 'stem') <> 'string'
        OR btrim(e ->> 'stem') = ''
        OR jsonb_typeof(e -> 'choices') <> 'array'
        OR jsonb_array_length(e -> 'choices') NOT BETWEEN 2 AND 6
        OR (e ->> 'opt')::int <> jsonb_array_length(e -> 'choices')
        OR (e ->> 'answer')::int NOT BETWEEN 0 AND jsonb_array_length(e -> 'choices') - 1
        OR (e -> 'correct') IS DISTINCT FROM (e -> 'choices' -> (e ->> 'answer')::int)
  ) THEN
    RAISE EXCEPTION 'r5_day_papers: 选项/答案结构不合法（opt/answer/correct 不一致）';
  END IF;
  -- 同题选项不得重复（重复选项会让「选对」变成随机）
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.answer_key) e,
                  jsonb_array_elements_text(e -> 'choices') c
     GROUP BY e ->> 'q', c
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'r5_day_papers: 同题选项重复';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS r5_day_papers_validate_trg ON public.r5_day_papers;
CREATE TRIGGER r5_day_papers_validate_trg
  BEFORE INSERT OR UPDATE ON public.r5_day_papers
  FOR EACH ROW EXECUTE FUNCTION public.r5_day_papers_validate();

-- 答案键读取：只授属主（service_role）。authenticated/anon 永远读不到答案键。
CREATE OR REPLACE FUNCTION public.r5_day_paper_key(p_paper text, p_subject text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT answer_key FROM public.r5_day_papers
   WHERE paper_id = p_paper AND subject = p_subject;
$fn$;

REVOKE ALL ON FUNCTION public.r5_day_paper_key(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_day_paper_key(text, text) FROM anon, authenticated;

-- 题面读取：只给「题干 + 选项」，**不含 answer / correct / choice_sha256**。
-- 页面（补测页）渲染题目时读这里，判分读 r5_day_paper_key —— 同一份注册表两个视图：
-- 少了这条，页面只能自己再去月测题库取题，题卷与判分就会长期分叉（D1/D2 的根因）。
CREATE OR REPLACE FUNCTION public.r5_day_paper_items(p_paper text, p_subject text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'q',       e ->> 'stem',
           'choices', e -> 'choices',
           'opt',     (e ->> 'opt')::int,
           'point',   e -> 'point',
           'source',  e ->> 'src'
         ) ORDER BY (e ->> 'q')::int), '[]'::jsonb)
    FROM public.r5_day_papers p,
         jsonb_array_elements(p.answer_key) e
   WHERE p.paper_id = p_paper AND p.subject = p_subject;
$fn$;

REVOKE ALL ON FUNCTION public.r5_day_paper_items(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.r5_day_paper_items(text, text) TO anon, authenticated;

-- 题面 + 卷版本（MA-SC-COURSEWARE 20261213）：页面一次调用即可拿到「该渲染哪些题」和
-- 「这份卷是哪一版」。source_digest 就是卷版本 —— 交卷时回传它，服务端据此拒收
-- 「用旧卷作答、按新卷判分」（PAPER_VERSION_MISMATCH），而不是靠题量碰巧不同来挡。
-- 仍**不含** answer / correct / tip；kind / visual 是原题型渲染所需的媒体数据（不是答案）。
CREATE OR REPLACE FUNCTION public.r5_day_paper_public(p_paper text, p_subject text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT CASE WHEN p.source_digest IS NULL THEN NULL ELSE jsonb_build_object(
           'paper_id',      p.paper_id,
           'subject',       p.subject,
           'item_count',    p.item_count,
           'source_digest', p.source_digest,
           'items', coalesce((
             SELECT jsonb_agg(jsonb_build_object(
                      'q',       e ->> 'stem',
                      'stem',    e ->> 'stem',
                      'choices', e -> 'choices',
                      'opt',     (e ->> 'opt')::int,
                      'kind',    e -> 'kind',
                      'visual',  e -> 'visual',
                      'point',   e -> 'point',
                      'source',  e ->> 'src'
                    ) ORDER BY (e ->> 'q')::int)
               FROM jsonb_array_elements(p.answer_key) e), '[]'::jsonb)
         ) END
    FROM public.r5_day_papers p
   WHERE p.paper_id = p_paper AND p.subject = p_subject;
$fn$;

REVOKE ALL ON FUNCTION public.r5_day_paper_public(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.r5_day_paper_public(text, text) TO anon, authenticated;
`;

function sqlRows(rows, digest) {
  return rows.map((r) => {
    const json = JSON.stringify(r.items).replace(/'/g, "''");
    return `INSERT INTO public.r5_day_papers (paper_id, subject, month, day, item_count, answer_key, source_digest)\n` +
      `VALUES ('${r.paper_id}', '${r.subject}', '${r.month}', ${r.day}, ${r.item_count}, '${json}'::jsonb, '${digest}')\n` +
      `ON CONFLICT (paper_id, subject) DO UPDATE SET item_count = EXCLUDED.item_count,` +
      ` answer_key = EXCLUDED.answer_key, source_digest = EXCLUDED.source_digest;`;
  }).join('\n');
}

function main() {
  const check = process.argv.includes('--check');
  const { rows, skipped, digest, shas, S, cw, mw, sw } = build();
  const sql = SQL_HEAD + '\n-- 生成器：tools/build-day-paper-registry.mjs\n' +
    '--   v6/monthly-assessment-data.js   sha256 ' + shas['v6/monthly-assessment-data.js'] + '\n' +
    '--   v6/cn-daily-supplement.js       sha256 ' + shas['v6/cn-daily-supplement.js'] + '\n' +
    '--   v6/november-subject-schedule.js sha256 ' + shas['v6/november-subject-schedule.js'] + '\n' +
    '-- 注册表 digest（逐卷 题号/选项数/答案/正确载荷）：' + digest + '\n' +
    sqlRows(rows, digest) + '\n\nCOMMIT;\n';

  const manifest = {
    generated_by: 'tools/build-day-paper-registry.mjs',
    note: '时间戳不写入内容（提交时间见 git log），避免每次生成都漂移',
    policy: {
      namespace: 'day-YYYY-MM-DD（补测专用，与 month-YYYY-MM 物理分表）',
      kind_binding: 'makeup only',
      selection: 'cn = 真实课件运行时 10 题（tools/cn-courseware-day-questions.mjs）；'
        + 'ma = 真实数学课件该日全部 18 题（tools/ma-sc-courseware-day-questions.mjs）；'
        + 'sc = 真实科学课件该课次 5 题（同文件）',
      cn_paper_rule: 'SUPERVISOR-1921 7650656741 ①：语文按真实课件运行时 10 题生成日卷，8/10 达标（= 既有 80% 闸门，规则未改）',
      ma_sc_paper_rule: 'SUPERVISOR-2120 7652305281：数学 18 题（15/18）、科学 5 题（4/5）、语文 10 题（8/10），'
        + '统一既有 80%（correct*100 >= total*80），英语原政策不变；不是新阈值',
      new_content: 'none（零创作、零改题：题干逐字取自课件资产，仅按确定性顺序排列，未做选项洗牌）',
      english: '不生成（英语走原测评路径，不复制题目）',
      stems: '逐题登记 stem；r5_day_paper_public 只返回题干/选项/题型/媒体，'
        + 'answer/correct/tip 仅在答案键侧（r5_day_paper_key），只授属主',
    },
    cn_courseware_sources: cw.sources,
    ma_courseware_source: mw.source,
    sc_courseware_source: sw.source,
    source_sha256: shas,
    schedule_digest: sha256(Buffer.from(JSON.stringify(S.days), 'utf8')),
    registry_digest: digest,
    papers: rows.map((r) => ({
      paper_id: r.paper_id, subject: r.subject, subject_name: SUBJECT_NAMES[r.subject],
      day: r.day, item_count: r.item_count,
      option_count_histogram: r.items.reduce((a, i) => { a[i.opt] = (a[i.opt] || 0) + 1; return a; }, {}),
      kind_histogram: r.items.reduce((a, i) => { a[String(i.kind)] = (a[String(i.kind)] || 0) + 1; return a; }, {}),
      answers: r.items.map((i) => ({ q: i.q, stem: i.stem, src: i.src, opt: i.opt, answer: i.answer,
        correct: i.correct, kind: i.kind, visual: i.visual, choices: i.choices })),
    })),
    skipped,
    totals: {
      papers: rows.length,
      items: rows.reduce((a, r) => a + r.item_count, 0),
      by_subject: rows.reduce((a, r) => { a[r.subject] = (a[r.subject] || 0) + 1; return a; }, {}),
    },
  };
  const json = JSON.stringify(manifest, null, 2) + '\n';
  const sqlPath = path.resolve(ROOT, OUT_SQL_REL);
  const jsonPath = path.resolve(ROOT, OUT_JSON_REL);

  if (check) {
    const sqlOk = existsSync(sqlPath) && normEol(readFileSync(sqlPath, 'utf8')) === normEol(sql);
    const jsonOk = existsSync(jsonPath) && normEol(readFileSync(jsonPath, 'utf8')) === normEol(json);
    if (!sqlOk || !jsonOk) { console.error(`DRIFT sql=${sqlOk} json=${jsonOk}`); process.exit(1); }
    console.log(`OK 日卷注册表与生成器一致：${rows.length} 卷 / ${manifest.totals.items} 题 / digest ${digest.slice(0, 12)}…`);
    return;
  }
  writeFileSync(sqlPath, toEol(sql), 'utf8');
  writeFileSync(jsonPath, toEol(json), 'utf8');
  console.log(`WROTE ${OUT_SQL_REL} (${Buffer.byteLength(sql, 'utf8')} B)`);
  console.log(`WROTE ${OUT_JSON_REL} (${Buffer.byteLength(json, 'utf8')} B)`);
  console.log(`papers=${rows.length} items=${manifest.totals.items} digest=${digest}`);
}

main();
