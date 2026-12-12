/**
 * tools/build-day-paper-registry.mjs —— 「原课程日题卷」注册表的确定性生成器
 *
 * 依据：SUPERVISOR-1017 `7642193418` 第 2 点
 *   「补测必须原课程日题目及自动资格，不用月测替代。」
 *
 * 现状（本轮修的真实缺陷）：
 *   补测提交走 `r5_child_record_assessment(..., p_kind='makeup', p_paper='month-2026-11')`
 *   → 判分用的是**月测 20 题卷**的答案键。也就是说，孩子补 11-05 那天没学的数学，
 *   交的却是整月 20 题月测卷：既不是那天的真实课程题，也把「补测」变成了「月测提前一次」。
 *   页面上确实用的是原课程日题库，但那条路径**直接写表**（makeup-records-client），
 *   分数由客户端算，服务端没有任何答案键校验 —— 两条路都不对。
 *
 * 本生成器把「原课程日题卷」做成**独立命名空间** `day-YYYY-MM-DD`（与 `month-YYYY-MM`
 * 物理分表、互不污染），逐题来自真实课程资产，零创作、零改题：
 *   · cn → `v6/monthly-assessment-data.js` 的 cn.questions（按 q.day 过滤）
 *          + `v6/cn-daily-supplement.js` 的 `days[day].questions`（排课有课但主题库缺题的日子）
 *   · ma / sc → `v6/monthly-assessment-data.js` 对应科目按 q.day 过滤
 *   · en → 不生成（英语走原测评路径，不复制题目；与页面 `ENGLISH_EXISTING_PAPER` 一致）
 *   取题算法与页面/核心**逐字一致**：`monthly-assessment-core.js#makeupQuestionsForDay`
 *   （filter(q.day === d)），cn 再叠加 supplement —— 否则注册表里的题不是孩子看到的那几题。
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

/** 与 core.makeupQuestionsForDay 逐字一致的取题（cn 叠加当日补充题，顺序 = 基础库在前、补充库在后） */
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
  // 关键：**不按排课日**生成，而是整月每天都生成（有真实题才生成）。
  // 若只给排课日生成，「11-01 数学」这类「那天根本没数学课」的请求会先在
  // 题卷存在性处拿到 UNKNOWN_PAPER，丢掉 NO_SCHEDULED_COURSE 这个准确诊断；
  // 生成整月后，是否该补测仍由服务端 r5_makeup_qualified（排课+非未来+真缺课）判定。
  for (let day = 1; day <= daysInMonth; day += 1) {
    for (const subject of ['cn', 'ma', 'sc']) {
      const qs = questionsForDay(D, CN, subject, day);
      if (qs.length === 0) { skipped.push({ day, subject, reason: 'NO_QUESTIONS' }); continue; }
      const items = qs.map((q, i) => {
        const choices = Array.isArray(q.choices) ? q.choices.map((c) => (Array.isArray(c) ? c.slice() : c)) : [];
        const answer = Number(q.answer);
        if (!Number.isInteger(answer) || answer < 0 || answer >= choices.length)
          throw new Error(`bad answer ${subject} day ${day} q${i + 1}`);
        return {
          q: i + 1,
          src: `${subject}-day${day}#${i + 1}`,
          point: typeof q.point === 'string' ? q.point : null,
          opt: choices.length,
          choices,
          answer,
          correct: choices[answer],
          choice_sha256: choices.map((c) => sha256(Buffer.from(JSON.stringify(c), 'utf8'))),
        };
      });
      const paperId = `day-${S.month}-${String(day).padStart(2, '0')}`;
      rows.push({
        paper_id: paperId, month: S.month, day, subject,
        item_count: items.length, items,
        scheduled: (S.days.find((x) => x.day === day) || { subjects: [] }).subjects
          .some((n) => NAME2CODE[n] === subject),
      });
    }
  }
  skipped.push({ subject: 'en', reason: 'ENGLISH_EXISTING_PAPER' });
  rows.sort((a, b) => (a.paper_id < b.paper_id ? -1 : a.paper_id > b.paper_id ? 1 : a.subject.localeCompare(b.subject)));
  const digest = sha256(Buffer.from(JSON.stringify(rows.map((r) => ({
    p: r.paper_id, s: r.subject, n: r.item_count,
    k: r.items.map((i) => [i.q, i.opt, i.answer, i.correct]),
  }))), 'utf8'));
  return { rows, skipped, digest, shas, D, S };
}

const SQL_HEAD = `-- AGO-WB-REAL-002 / MAKEUP-DAYPAPER-20261212 —— 原课程日题卷注册表（候选，未合并 main）
-- 依据 SUPERVISOR-1017 7642193418：「补测必须原课程日题目及自动资格，不用月测替代」。
-- 命名空间 day-YYYY-MM-DD 与月测 month-YYYY-MM **物理分表**，互不污染：
--   · 月测只能用 month- 卷（r5_exam_papers），日卷在这里必然查不到；
--   · 补测只能用 day- 卷（本表），月测卷在这里必然查不到 —— 「用月测替代补测」入口即拒。
-- 答案键只授属主（不授 anon/authenticated）；行级结构由触发器校验。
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
  -- 每题：选项 2..6 个、answer 落在选项范围内、correct 与 choices[answer] 相等（防止答案键自相矛盾）
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.answer_key) e
     WHERE jsonb_typeof(e -> 'choices') <> 'array'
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
  const { rows, skipped, digest, shas, S } = build();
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
      selection: '与 core.makeupQuestionsForDay 逐字一致（cn 叠加 cn-daily-supplement）',
      new_content: 'none（零创作、零改题）',
      english: '不生成（英语走原测评路径，不复制题目）',
    },
    source_sha256: shas,
    schedule_digest: sha256(Buffer.from(JSON.stringify(S.days), 'utf8')),
    registry_digest: digest,
    papers: rows.map((r) => ({
      paper_id: r.paper_id, subject: r.subject, subject_name: SUBJECT_NAMES[r.subject],
      day: r.day, item_count: r.item_count,
      option_count_histogram: r.items.reduce((a, i) => { a[i.opt] = (a[i.opt] || 0) + 1; return a; }, {}),
      answers: r.items.map((i) => ({ q: i.q, src: i.src, opt: i.opt, answer: i.answer })),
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
