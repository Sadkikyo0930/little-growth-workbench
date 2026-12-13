/**
 * tools/ma-sc-courseware-day-questions.mjs —— 数学 / 科学「当天真实课件」取题器（只读）
 *
 * 依据 SUPERVISOR-2120 `7652305281`：
 *   「批准数学按当天原课全部 18 题（15/18 达标）、科学全部 5 题（4/5 达标）、语文 10 题（8/10），
 *     不是新阈值，统一既有 80%；英语原政策不变。」
 *
 * 上一轮只读核对（`7650498058` 报告 → `7650656741` 批准修错源）实测：
 *   · 数学日卷原本只有 1~2 题，且与当天课件**完全无交集**（17 天全零重合）；
 *   · 科学日卷 20 题里只有 5 题与课件重合。
 * 根因与语文 D1/D2 相同：日卷从 `v6/monthly-assessment-data.js` 按 `q.day` 过滤，
 * 而孩子当天真正在课件里做的是另一套题。本轮把 ma/sc 也改成**从真实课件运行时取题**。
 *
 * 取题口径（逐字取，零创作、零洗牌）：
 *   · 数学 `v6/math-calendar-preview.html`：`add(d,q,a,choices,tip,kind[,visual])` 建库段在沙箱里求值，
 *     取该日全部题目（每个日历日恒 18 题），顺序 = 建库顺序。
 *     正确下标 = `choices` 里与 `a` 相等的那个（题库存的是**答案值**不是下标，必须显式换算）。
 *   · 科学 `v6/science-classroom.html`：`lessons[lesson-1][5]` 是该课 5 道闯关题，
 *     `lesson` 由排课表 `day.lesson.science` 给出（课次↔日映射，与 cn 同样按排课表校验）。
 *
 * 媒体与原题型（SUPERVISOR-2120「保留朗读与原题型所需媒体」）：
 *   · `stem` 供页面朗读（TTS）；
 *   · `kind` / `visual` 是原题型的渲染数据（立体方块 `2|2|1|3`、数独盘面 `0|1`…），
 *     只在**题面**（r5_day_paper_public）里给出，不含答案；
 *   · `tip` 是课件里的解题提示，只在**交卷后**由答案键侧返回作解析，不进题面 —— 否则等于提前给思路。
 *
 * 任何题量/结构不符都抛错（生成器 `--check` 会失败），绝不静默降级回月测题库。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const MATH_EXPECTED_PER_DAY = 18;
const SCI_EXPECTED_PER_LESSON = 5;

/** `const bank=[]` 到第一个顶层 `function` 之间的「建库段」——之后就是 DOM/URL 渲染代码。 */
function mathBankSegment(html) {
  const from = html.indexOf('const bank=[]');
  if (from < 0) throw new Error('MATH_BANK_ANCHOR_MISSING');
  const fnAt = ['\nfunction ', '\r\nfunction ']
    .map((s) => html.indexOf(s, from)).filter((i) => i > 0).sort((a, b) => a - b)[0];
  if (!fnAt) throw new Error('MATH_BANK_END_NOT_FOUND');
  return html.slice(from, fnAt);
}

/** 括号配对（跳过字符串字面量）。 */
export function balancedAt(text, openIdx) {
  const open = text[openIdx];
  if (open !== '[' && open !== '{') throw new Error('NOT_A_BRACKET@' + openIdx);
  const close = open === '[' ? ']' : '}';
  let depth = 0, quote = null, esc = false;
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
    else if (ch === close) { depth -= 1; if (depth === 0) return text.slice(openIdx, i + 1); }
  }
  throw new Error('UNBALANCED@' + openIdx);
}

function assertItem(day, subject, i, stem, choices, answer) {
  if (typeof stem !== 'string' || !stem.trim()) throw new Error(subject + '_DAY' + day + '_Q' + (i + 1) + '_EMPTY_STEM');
  if (!Array.isArray(choices) || choices.length < 2 || choices.length > 6)
    throw new Error(subject + '_DAY' + day + '_Q' + (i + 1) + '_OPT_' + (choices ? choices.length : 'null'));
  if (!Number.isInteger(answer) || answer < 0 || answer >= choices.length)
    throw new Error(subject + '_DAY' + day + '_Q' + (i + 1) + '_ANSWER_OUT_OF_RANGE');
  if (new Set(choices).size !== choices.length) throw new Error(subject + '_DAY' + day + '_Q' + (i + 1) + '_DUP_OPTION');
}

/** 数学：真实课件建库段 → day → 18 题（含 kind/visual/tip）。 */
export function buildMathCoursewareQuestions() {
  const rel = 'v6/math-calendar-preview.html';
  const html = readFileSync(path.resolve(ROOT, rel), 'utf8');
  const ctx = Object.create(null);
  vm.createContext(ctx);
  vm.runInContext(mathBankSegment(html), ctx, { timeout: 8000 });
  const bank = vm.runInContext('bank', ctx);
  if (!Array.isArray(bank) || bank.length === 0) throw new Error('MATH_BANK_EMPTY');

  const byDay = new Map();
  for (const q of bank) {
    const day = Number(q.d);
    if (!Number.isInteger(day) || day < 1 || day > 31) throw new Error('MATH_BAD_DAY ' + JSON.stringify(q && q.d));
    const choices = Array.isArray(q.choices) ? q.choices.map(String) : null;
    if (!choices) throw new Error('MATH_CHOICES_MISSING day' + day);
    // 题库存的是**答案值**（数字或字符串），必须换算成选项下标；找不到就是不合法题库，直接失败。
    const answer = choices.findIndex((c) => c === String(q.a));
    const stem = String(q.q || '');
    assertItem(day, 'ma', byDay.has(day) ? byDay.get(day).length : 0, stem, choices, answer);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push({
      stem, choices, answer,
      kind: typeof q.kind === 'string' ? q.kind : null,
      visual: typeof q.visual === 'string' && q.visual ? q.visual : null,
      tip: typeof q.tip === 'string' && q.tip ? q.tip : null,
      point: typeof q.stage === 'string' && q.stage ? q.stage : null,
    });
  }
  for (const [day, rows] of byDay.entries()) {
    if (rows.length !== MATH_EXPECTED_PER_DAY)
      throw new Error('MATH_DAY' + day + '_ITEM_COUNT_' + rows.length + '_EXPECTED_' + MATH_EXPECTED_PER_DAY);
  }
  return { byDay, source: { file: rel, bank_size: bank.length, per_day: MATH_EXPECTED_PER_DAY } };
}

/**
 * 科学：真实课件 lessons[lesson-1][5]（每课 5 题）→ 排课日。
 * @param {{schedule:any}} args 排课表（决定哪一天上第几课）
 */
export function buildScienceCoursewareQuestions({ schedule }) {
  const rel = 'v6/science-classroom.html';
  const html = readFileSync(path.resolve(ROOT, rel), 'utf8');
  const at = html.indexOf('const lessons=');
  if (at < 0) throw new Error('SCI_LESSONS_ANCHOR_MISSING');
  const literal = balancedAt(html, html.indexOf('[', at));
  const lessons = vm.runInNewContext('(' + literal + ')', Object.create(null), { timeout: 8000 });
  if (!Array.isArray(lessons) || lessons.length === 0) throw new Error('SCI_LESSONS_EMPTY');

  const byDay = new Map();
  for (const d of schedule.days || []) {
    const lesson = d.lesson && Number(d.lesson.science);
    if (!Number.isInteger(lesson)) continue;
    const day = Number(d.day);
    const groups = lessons[lesson - 1];
    if (!Array.isArray(groups)) throw new Error('SCI_LESSON_' + lesson + '_MISSING');
    const quiz = groups[5];
    if (!Array.isArray(quiz) || quiz.length !== SCI_EXPECTED_PER_LESSON)
      throw new Error('SCI_LESSON_' + lesson + '_QUIZ_COUNT_' + (Array.isArray(quiz) ? quiz.length : 'null')
        + '_EXPECTED_' + SCI_EXPECTED_PER_LESSON);
    const rows = quiz.map((row, i) => {
      if (!Array.isArray(row) || row.length < 3) throw new Error('SCI_LESSON_' + lesson + '_Q' + (i + 1) + '_BAD_ROW');
      const stem = String(row[0]);
      const choices = row.slice(1, -1).map(String);
      const answer = Number(row[row.length - 1]);
      assertItem(day, 'sc', i, stem, choices, answer);
      return { stem, choices, answer, kind: 'science-quiz', visual: null, tip: null, point: null };
    });
    if (byDay.has(day)) throw new Error('SCI_DUPLICATE_DAY_' + day);
    byDay.set(day, rows);
  }
  return { byDay, source: { file: rel, lessons: lessons.length, per_lesson: SCI_EXPECTED_PER_LESSON } };
}

export const EXPECTED = { math_per_day: MATH_EXPECTED_PER_DAY, science_per_lesson: SCI_EXPECTED_PER_LESSON };
