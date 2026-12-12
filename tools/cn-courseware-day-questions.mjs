/**
 * tools/cn-courseware-day-questions.mjs —— 语文「当天真实课件」的 10 题取题器（只读）
 *
 * 依据：SUPERVISOR-1921 `7650656741` 第 ① 条
 *   「语文补测原课 10 题是老板既定要求，不是新规则，批准修复 D1/D2：
 *     按真实课件运行时 10 题生成日卷，8/10 达标，月测 80 题原卷不动」
 *
 * 上一轮的缺陷（COVERAGE-AUDIT `7650498058`）：
 *   日卷注册表的 cn 题取自 `v6/monthly-assessment-data.js` 按 `q.day` 过滤，
 *   而孩子实际在课件里看到的是**另一套题**：
 *     · 课件主页面（v6/index.html 第 2 天）→ NOV_STORIES 的 4 道故事题 + additions[2] 前 6 题；
 *     · 课件 iframe 页（v6/chinese-day*-preview.html）→ `V6ChineseDailyQuestions.extend(N, base)`，
 *       base 是当天页面自带的 3~4 道题，additions[N] 补齐到 10 题。
 *   于是日卷出现「2~7 题、题干与当天课程不同源」，2 题卷在 80% 闸门下必须全对才算达标。
 *
 * 本模块**只读**真实课件资产，把「孩子当天实际会看到的那 10 题」按**确定性顺序**取出：
 *   题序 = 页面基础题（原顺序）+ additions[N]（原顺序，未洗牌）。
 *   注意：浏览器运行时 `extend()` 会把 additions 的选项**洗牌**；洗牌只改选项顺序，
 *   不改题目集合与正确选项文本，服务端判分按**选项文本**比对（payload），因此本模块取未洗牌顺序。
 *
 * 所有取题都带**来源断言**：题量必须 10、learningDay 必须与排课表一致、答案下标必须落在选项范围内；
 * 任何一条不成立就抛错（生成器 `--check` 会因此失败），绝不静默降级。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

/** 从 `openIdx` 处的 `[`/`{` 起做括号配对（跳过字符串字面量），返回完整源码片段。 */
function balancedAt(text, openIdx) {
  const open = text[openIdx];
  if (open !== '[' && open !== '{') throw new Error('NOT_A_BRACKET@' + openIdx);
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  let quote = null;
  let esc = false;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return text.slice(openIdx, i + 1);
    }
  }
  throw new Error('UNBALANCED@' + openIdx);
}

/** 在沙箱里求值一段字面量（只用于仓库内受控资产，不执行网络/存储）。 */
function evalLiteral(src, file) {
  try {
    return vm.runInNewContext('(' + src + ')', Object.create(null), { timeout: 5000 });
  } catch (err) {
    throw new Error('LITERAL_EVAL_FAILED ' + file + ': ' + err.message);
  }
}

/** 加载真实题库模块的 additions（未洗牌原始数组）。 */
function loadAdditions() {
  const rel = 'v6/chinese-daily-questions.js';
  const buf = readFileSync(path.resolve(ROOT, rel));
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(buf.toString('utf8'), ctx);
  const api = ctx.window.V6ChineseDailyQuestions;
  if (!api || !api.additions) throw new Error('CN_ADDITIONS_NOT_LOADED');
  return { additions: api.additions, sha256Source: rel, raw: buf };
}

/** 把各种写法的「基础题」行统一成 [题干, [选项...], 正确下标]。 */
function normalizeRow(row, file) {
  if (!Array.isArray(row) || row.length < 2) throw new Error('BAD_ROW ' + file);
  const stem = row[0];
  if (typeof stem !== 'string' || !stem.trim()) throw new Error('BAD_STEM ' + file);
  // extend 形态： [stem, [opts...], correctIdx]
  if (Array.isArray(row[1])) {
    const idx = Number(row[2]);
    return [stem, row[1].map(String), idx];
  }
  // extendFlat 形态： [stem, a, b, c, correctIdx]
  const idx = Number(row[row.length - 1]);
  const opts = row.slice(1, -1).map(String);
  return [stem, opts, idx];
}

/** 扫描一个课件页里的 `V6ChineseDailyQuestions.extend/extendFlat(N, ...)` 调用。 */
function scanPageCalls(html, file) {
  const out = [];
  const re = /V6ChineseDailyQuestions\.(extend|extendFlat)\(\s*(\d{1,2})\s*,\s*/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const kind = m[1];
    const n = Number(m[2]);
    const at = m.index + m[0].length;
    let rows = null;
    if (html[at] === '[') {
      rows = evalLiteral(balancedAt(html, at), file);
    } else if (html.startsWith('LESSON_DATA.questions', at)) {
      const key = 'const LESSON_DATA=';
      const i = html.indexOf(key);
      if (i < 0) throw new Error('LESSON_DATA_MISSING ' + file);
      const objAt = html.indexOf('{', i + key.length);
      rows = evalLiteral(balancedAt(html, objAt), file).questions;
    } else {
      throw new Error('UNKNOWN_BASE_FORM ' + file + '@' + at);
    }
    if (!Array.isArray(rows) || rows.length === 0) throw new Error('EMPTY_BASE ' + file + '@day' + n);
    out.push({ file, kind, learningDay: n, rows: rows.map((r) => normalizeRow(r, file)) });
  }
  return out;
}

/** v6/index.html（第 2 天课件主页）：NOV_PLAN[day].story → NOV_STORIES[story] 的 4 题，再由 additions[2] 补齐 10。 */
function mainPageDay2(html, additions) {
  const storiesAt = html.indexOf('NOV_STORIES=');
  const planAt = html.indexOf('NOV_PLAN=');
  if (storiesAt < 0 || planAt < 0) throw new Error('NOV_ASSETS_MISSING');
  const stories = evalLiteral(balancedAt(html, html.indexOf('[', storiesAt)), 'v6/index.html');
  const plan = evalLiteral(balancedAt(html, html.indexOf('[', planAt)), 'v6/index.html');
  const p = plan.find((x) => Number(x && x.day) === 2);
  if (!p || !Number.isInteger(Number(p.story))) throw new Error('DAY2_PLAN_MISSING');
  const story = stories[Number(p.story)];
  if (!Array.isArray(story) || story.length < 5) throw new Error('DAY2_STORY_MISSING');
  const base = story.slice(3).map((s) => {
    const parts = String(s).split('|');
    return [parts[0], [parts[1], parts[2], parts[3]], Number(parts[4] || 0)];
  });
  const pad = Math.max(0, 10 - base.length);
  const add = (additions[2] || []).slice(0, pad).map((r) => [r[0], r[1].map(String), Number(r[2])]);
  // 主页那条路径**自己**按 `10 - baseRows.length` 补齐（只取 additions[2] 的前 N 条），
  // 与 iframe 页 `extend()` 的「全量 additions」不同 —— 因此标记 prePadded，通用补题循环不再叠加。
  return { file: 'v6/index.html', kind: 'index-main-page', learningDay: 2, prePadded: true, rows: [...base, ...add] };
}

/**
 * 取全部「语文排课日」的真实课件 10 题。
 * @param {{days:number[], schedule:any}} args days = 该月排了语文的日号
 * @returns {{byDay: Map<number, {file:string, kind:string, learningDay:number, rows:any[]}>, sources: object}}
 */
export function buildCoursewareDayQuestions({ days, schedule }) {
  const { additions } = loadAdditions();
  const v6Dir = path.resolve(ROOT, 'v6');
  const pages = [
    'chinese-day2-day3-preview.html', 'chinese-day4-preview.html', 'chinese-day5-preview.html',
    'chinese-day6-preview.html', 'chinese-day7-preview.html', 'chinese-day8-preview.html',
    'chinese-day9-preview.html', 'chinese-day10-preview.html', 'chinese-day11-preview.html',
    'chinese-day12-preview.html', 'chinese-day13-preview.html', 'chinese-day14-preview.html',
    'chinese-day15-preview.html', 'chinese-day16-preview.html', 'chinese-day17-preview.html',
  ];
  const calls = [];
  for (const f of pages) {
    const html = readFileSync(path.join(v6Dir, f), 'utf8');
    const found = scanPageCalls(html, 'v6/' + f);
    if (found.length === 0) throw new Error('NO_EXTEND_CALL v6/' + f);
    calls.push(...found);
  }
  const indexHtml = readFileSync(path.resolve(ROOT, 'v6/index.html'), 'utf8');
  if ((additions[2] || []).length > 0) calls.push(mainPageDay2(indexHtml, additions));

  const byDay = new Map();
  for (const c of calls) {
    const d = c.learningDay;
    if (byDay.has(d)) throw new Error('DUPLICATE_LEARNING_DAY ' + d + ' (' + byDay.get(d).file + ' / ' + c.file + ')');
    const add = additions[d];
    if (!Array.isArray(add)) throw new Error('NO_ADDITIONS_FOR_DAY ' + d);
    const rows = c.prePadded
      ? c.rows.map((r) => [r[0], r[1].map(String), Number(r[2])])
      : [...c.rows, ...add.map((r) => [r[0], r[1].map(String), Number(r[2])])];
    if (rows.length !== 10) throw new Error('DAY_' + d + '_ITEM_COUNT_' + rows.length + '_EXPECTED_10');
    for (const [i, r] of rows.entries()) {
      const [stem, opts, idx] = r;
      if (opts.length < 2 || opts.length > 6) throw new Error('DAY_' + d + '_Q' + (i + 1) + '_OPT_' + opts.length);
      if (!Number.isInteger(idx) || idx < 0 || idx >= opts.length) throw new Error('DAY_' + d + '_Q' + (i + 1) + '_ANSWER_OUT_OF_RANGE');
      if (new Set(opts).size !== opts.length) throw new Error('DAY_' + d + '_Q' + (i + 1) + '_DUP_OPTION');
    }
    byDay.set(d, { file: c.file, kind: c.kind, learningDay: d, rows });
  }

  // 每一个「排了语文的日子」都必须能拿到真实课件 10 题；否则直接失败，不允许退回月测题源。
  const missing = days.filter((d) => !byDay.has(d));
  if (missing.length) throw new Error('CN_DAYS_WITHOUT_COURSEWARE_PAPER: ' + missing.join(','));

  // 排课表里的 chinese 课次应与课件页的 learningDay 一一对应（防止「第几课」与「第几天」串位）。
  const lessonMismatch = [];
  for (const d of days) {
    const want = schedule.days.find((x) => Number(x.day) === Number(d));
    const lesson = want && want.lesson ? Number(want.lesson.chinese) : null;
    const got = byDay.get(d);
    if (!Number.isInteger(lesson)) lessonMismatch.push({ day: d, reason: 'SCHEDULE_LESSON_MISSING' });
    else if (got && Number(got.learningDay) !== Number(d)) lessonMismatch.push({ day: d, reason: 'LEARNING_DAY_MISMATCH', got: got.learningDay });
  }
  if (lessonMismatch.length) throw new Error('CN_LESSON_MAP_MISMATCH: ' + JSON.stringify(lessonMismatch));

  const sources = {};
  for (const [d, v] of byDay.entries()) sources[d] = { file: v.file, kind: v.kind };
  return { byDay, sources };
}

export const __internals = { balancedAt, normalizeRow, scanPageCalls, mainPageDay2 };
