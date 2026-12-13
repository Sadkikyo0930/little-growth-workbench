/**
 * db/isolated/run-subject-coverage-audit.mjs —— 「按真实每日课程核对四科覆盖与语文不足 10 题补足」
 *
 * 依据：AGO-WB-REAL-002 P0-2「按真实每日课程核对四科覆盖与语文不足 10 题补足规则」。
 * 只读审计：不改任何产品文件、不写库、不联网。
 *
 * 三份真实来源互相对账（全部是仓库里的真实资产，不是抄来的字符串）：
 *   1) 真实排课表  v6/november-subject-schedule.js      → 每天到底上哪两科、各科共几天
 *   2) 日卷注册表  evidence/DAY-PAPER-REGISTRY-20261212.json（tools/build-day-paper-registry.mjs 产物）
 *                  → 补测那天到底考哪几题（day-YYYY-MM-DD 命名空间 + 答案键）
 *   3) 语文课件运行时 v6/chinese-daily-questions.js#extend + 各日课件原题
 *                  → 孩子那天在课上到底做哪 10 题
 *
 * 输出 PASS/FAIL 明细 + 覆盖矩阵，退出码 1 表示有 FAIL。
 * 用法：node db/isolated/run-subject-coverage-audit.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const REGISTRY = path.join(ROOT, 'evidence/DAY-PAPER-REGISTRY-20261212.json');

let pass = 0;
const fails = [];
const checks = [];
function ok(id, desc, cond, extra) {
  checks.push({ id, desc, ok: !!cond, extra: extra === undefined ? null : extra });
  if (cond) { pass++; if (!JSON_OUT) console.log('PASS ' + id + ' ' + desc); }
  else { fails.push(id); if (!JSON_OUT) console.log('FAIL ' + id + ' ' + desc + (extra ? ' :: ' + JSON.stringify(extra) : '')); }
}
const JSON_OUT = process.argv.includes('--json');
const INVARIANTS = new Set(['COV-cn', 'COV-ma', 'COV-sc', 'COV-en', 'COV-total']); // + CAT-* / CN-<day>

/* ---------- 1. 真实排课表 ---------- */
const schedCtx = { window: {} };
vm.runInNewContext(readFileSync(path.join(ROOT, 'v6/november-subject-schedule.js'), 'utf8'), schedCtx);
const SCHED = schedCtx.window.V6_NOV_SCHEDULE;
const days = SCHED.days || [];
const subjectDays = new Map(); // 科目 -> Set(day)
for (const d of days) for (const s of (d.subjects || [])) {
  if (!subjectDays.has(s)) subjectDays.set(s, new Set());
  subjectDays.get(s).add(Number(d.day));
}

/* ---------- 2. 日卷注册表 ---------- */
const reg = JSON.parse(readFileSync(REGISTRY, 'utf8'));
const papers = reg.papers || [];
const paperOf = new Map(); // subject|day -> paper
for (const p of papers) paperOf.set(p.subject + '|' + p.day, p);

/* ---------- 3. 语文课件运行时 10 题 ---------- */
const CODE = { 语文: 'cn', 数学: 'ma', 科学: 'sc', 英语: 'en' };
const CN_SPECS = new Map([
  // 第 2 天走**课件主页**（v6/index.html 的 novQuizRender），不是 iframe 页也不是 classroom 故事卡：
  // index.html 的 `show()` 明确把第 2 天排除（`Number(novSelected)!==2`），当天由旧版 novQuizRender 出题。
  // 运行时：NOV_STORIES[story].slice(3) 的 4 题 + additions[2] 前 (10-4) 题 = 10 题。
  [2, ['index.html', 'novstory']],
  [4, ['chinese-day2-day3-preview.html', 'flat2']],
  [6, ['chinese-day2-day3-preview.html', 'flat3']],
  [7, ['chinese-day4-preview.html', 'qs']],
  [9, ['chinese-day5-preview.html', 'qs']],
  [11, ['chinese-day6-preview.html', 'quiz']],
  [13, ['chinese-day7-preview.html', 'questions']],
  [14, ['chinese-day8-preview.html', 'questions']],
  [16, ['chinese-day9-preview.html', 'questions']],
  [18, ['chinese-day10-preview.html', 'questions']],
  [20, ['chinese-day11-preview.html', 'questions']],
  [21, ['chinese-day12-preview.html', 'questions']],
  [23, ['chinese-day13-preview.html', 'questions']],
  [25, ['chinese-day14-preview.html', 'data']],
  [27, ['chinese-day15-preview.html', 'data']],
  [28, ['chinese-day16-preview.html', 'data']],
  [30, ['chinese-day17-preview.html', 'qs']],
]);

/** 从 JS 源码里取一个数组/对象字面量（与 tests/test-chinese-daily-ten 同一算法） */
function literal(src, name, sandbox) {
  const m = new RegExp('(?:^|[^\\w$.])' + name + '\\s*=\\s*([\\[{])').exec(src);
  if (!m) throw new Error('Missing literal ' + name);
  const start = m.index + m[0].length - 1;
  let depth = 0, quote = null, esc = false;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (quote) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === quote) quote = null; }
    else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { depth--; if (!depth) return vm.runInNewContext('(' + src.slice(start, i + 1) + ')', sandbox || {}); }
  }
  throw new Error('Unclosed literal ' + name);
}

const bankCtx = { window: {} };
vm.runInNewContext(readFileSync(path.join(ROOT, 'v6/chinese-daily-questions.js'), 'utf8'), bankCtx);
const bank = bankCtx.window.V6ChineseDailyQuestions;

/** 课件当日原题（与 test-chinese-daily-ten 的 specs 口径一致） */
function lessonRows(day, file, kind) {
  // 统一取基线 blob：补足是运行时叠加，基线原题才是那天课上原有的题。
  const src = execFileSync('git', ['show', '69608017a69fff5feae9b23e13e467e4acb729e3:v6/' + file],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 3e6 });
  const sb = { window: { V6ChineseDailyQuestions: bank } };
  if (kind === 'story') return literal(src, 'lessons', sb)[0].slice(4).map((q) => [q[0], q.slice(1), 0]);
  if (kind === 'novstory') {
    const stories = literal(src, 'NOV_STORIES', sb);
    const plan = literal(src, 'NOV_PLAN', sb);
    const p = plan.find((x) => Number(x && x.day) === 2);
    if (!p || !Number.isInteger(Number(p.story))) throw new Error('DAY2_PLAN_MISSING');
    return stories[Number(p.story)].slice(3).map((row) => {
      const parts = String(row).split('|');
      return [parts[0], [parts[1], parts[2], parts[3]], Number(parts[4] || 0)];
    });
  }
  if (kind === 'flat2' || kind === 'flat3') {
    const flat = literal(src, 'lessons', sb);
    const idx = kind === 'flat2' ? 2 : 3;
    return flat[idx].questions.map((q) => [q[0], q.slice(1, -1), q.at(-1)]);
  }
  if (kind === 'data') return literal(src, 'LESSON_DATA', sb).questions;
  return literal(src, kind, sb);
}

const norm = (s) => String(s || '').replace(/[\s\u3000]+/g, '').replace(/[《》「」“”"'’‘—…·,，。.？?！!：:；;（）()]/g, '');

/* ---------- A. 四科覆盖：排课日 × 科目 是否都有卷 ---------- */
const PLAN_SUBJECTS = ['语文', '数学', '科学'];  // 英语走原测评路径，不生成日卷
for (const cn of PLAN_SUBJECTS) {
  const code = CODE[cn];
  const want = [...(subjectDays.get(cn) || [])].sort((a, b) => a - b);
  const got = papers.filter((p) => p.subject === code).map((p) => p.day).sort((a, b) => a - b);
  // MA-SC-COURSEWARE（SUPERVISOR-2120 7652305281）：数学课件是「数独日历」，30 天每天都有 18 题，
  // 因此注册表对数学会生成整月卷；是否「该补这一天」由服务端资格判定（排课+非未来+真缺课）决定，
  // 不靠「有没有卷」决定。所以不变量是「排课日 ⊆ 有卷日」，而不是严格一一对应。
  // 语文仍要求严格一一对应（语文课件只对排课日有卷）。
  const covOk = code === 'ma'
    ? want.every((d) => got.includes(d))
    : (want.length === got.length && want.every((d, i) => d === got[i]));
  ok('COV-' + code, cn + ' 排课 ' + want.length + ' 天，注册表 ' + got.length + ' 卷'
    + (code === 'ma' ? '（日历课件含全月，排课日必须全覆盖）' : '，逐日一一对应'),
    covOk, { want, got });
}
const enDays = subjectDays.get('英语') || new Set();
ok('COV-en', '英语 ' + enDays.size + ' 天不生成日卷（policy: 走原测评路径），且注册表里确实为零',
  papers.filter((p) => p.subject === 'en').length === 0, { enDays: enDays.size });
ok('COV-total', '排课表总和 = 30 天 × 2 科 = ' + days.reduce((a, d) => a + (d.subjects || []).length, 0) + ' 科次，且四科各有排课',
  days.length === 30 && days.every((d) => (d.subjects || []).length === 2) &&
  PLAN_SUBJECTS.concat('英语').every((s) => (subjectDays.get(s) || new Set()).size > 0),
  (SCHED.counts || null));

/* ---------- B. 语文「不足 10 题补足」：课上必须 10 题 ---------- */
/**
 * 运行时的 **当天真实 10 题**（两种页面路径口径不同，别混用）：
 *   · 第 2 天：课件主页 novQuizRender → 基础 4 题 + additions[2] 取前 (10-4) 题；
 *   · 其余 16 天：iframe 页 `extend(learningDay, base)` → 基础题 + additions[learningDay] **全量**。
 */
function runtimeRows(d, base) {
  const add = (bank.additions || {})[d] || [];
  if (d === 2) {
    const pad = Math.max(0, 10 - base.length);
    return base.concat(add.slice(0, pad).map((r) => [r[0], r[1].map(String), Number(r[2])]));
  }
  return base.concat(add.map((r) => [r[0], r[1].map(String), Number(r[2])]));
}

const cnDays = [...(subjectDays.get('语文') || [])].sort((a, b) => a - b);
const lessonSets = new Map();
for (const d of cnDays) {
  const spec = CN_SPECS.get(d);
  if (!spec) { ok('CN-' + d, '语文 day ' + d + ' 有课件映射', false, { spec: null }); continue; }
  const [file, kind] = spec;
  const rows = lessonRows(d, file, kind);
  const all = runtimeRows(d, rows);
  lessonSets.set(d, all);
  const uniq = new Set(all.map((q) => norm(q[0])));
  ok('CN-' + d, '语文 day ' + d + '（' + file + '）课上 ' + rows.length + ' → 补足后 ' + all.length + ' 题，题干不重复、每题 3 选项且答案合法',
    all.length === 10 && uniq.size === 10 &&
    all.every((q) => Array.isArray(q[1]) && q[1].length === 3 && new Set(q[1]).size === 3 && Number.isInteger(q[2]) && q[2] >= 0 && q[2] < 3),
    { file, kind, base: rows.length, total: all.length, uniq: uniq.size });
}

/* ---------- B2. 语文：日卷（注册表真实产物）vs 当天课件 10 题 ---------- */
/**
 * SUPERVISOR-1921 `7650656741` ① 已批准修 D1/D2。本段的判定口径改成：
 *   「注册表里 cn 日卷的题干序列」必须与「课件运行时那 10 题」**逐题相同**。
 * 两侧实现**互相独立**：
 *   · 左：tools/cn-courseware-day-questions.mjs（生成器用的取题器，直接跑真实课件源码）；
 *   · 右：本文件的 lessonRows + runtimeRows（自带的取题实现 + 基线 blob）。
 * 同时保留**旧管线（monthly + supplement）**的对照统计，作为 A/B 证据：它答的是
 *   「修之前那天日卷上有几题、和课上重合几题」，只做记录，不参与 PASS 判定。
 */
const { pathToFileURL } = await import('node:url');
const { buildCoursewareDayQuestions } = await import(pathToFileURL(path.join(ROOT, 'tools/cn-courseware-day-questions.mjs')).href);
const cwPaper = buildCoursewareDayQuestions({ days: cnDays, schedule: SCHED });

const maCtx = { window: {} };
vm.runInNewContext(readFileSync(path.join(ROOT, 'v6/monthly-assessment-data.js'), 'utf8'), maCtx);
const MAD = Object.values(maCtx.window)[0];
const maCn = (MAD.subjects.cn.questions || []);
const supCtx = { window: {} };
vm.runInNewContext(readFileSync(path.join(ROOT, 'v6/cn-daily-supplement.js'), 'utf8'), supCtx);
const SUP = Object.values(supCtx.window)[0];

/** 旧管线（修之前）：monthly(q.day==d) 再叠加 supplement[d] —— 仅用于 A/B 对照 */
function legacyPaperPromptsCn(d) {
  const a = maCn.filter((q) => Number(q.day) === d).map((q) => q.q);
  const b = (((SUP.days || {})[d] || {}).questions || []).map((q) => q.q);
  return { monthly: a, supplement: b, all: a.concat(b) };
}

let exact = 0;
const cmpRows = [];
const legacyRows = [];
for (const d of cnDays) {
  const paper = (cwPaper.byDay.get(d) || { rows: [] }).rows;
  const lesson = lessonSets.get(d) || [];
  const a = paper.map((r) => norm(r[0]));
  const b = lesson.map((q) => norm(q[0]));
  const sameOrder = a.length === b.length && a.every((x, i) => x === b[i]);
  if (sameOrder) exact++;
  const legacy = legacyPaperPromptsCn(d);
  const lessonNorm = new Set(b);
  const legacyHit = legacy.all.filter((q) => lessonNorm.has(norm(q))).length;
  cmpRows.push({ day: d, paper_items: paper.length, lesson_items: lesson.length, same_order: sameOrder,
    first_paper: paper.length ? paper[0][0] : null, first_lesson: lesson.length ? lesson[0][0] : null });
  legacyRows.push({ day: d, legacy_items: legacy.all.length, legacy_overlap: legacyHit });
  if (!JSON_OUT) console.log('CMP day ' + String(d).padStart(2) + '  registry=' + paper.length +
    ' 课件=' + lesson.length + '  same_order=' + sameOrder +
    '  [旧管线 ' + legacy.all.length + ' 题 / 与课上重合 ' + legacyHit + ']');
}
ok('CN-SRC', '语文日卷题干序列 = 当天课件运行时 10 题（逐题同序，注册表即课件）',
  exact === cnDays.length, { exact, total: cnDays.length, rows: cmpRows, legacy: legacyRows });
ok('CN-LEN', '语文日卷题量 = 课上 10 题',
  cmpRows.every((r) => r.paper_items === 10 && r.lesson_items === 10),
  { lens: cmpRows.map((r) => [r.day, r.paper_items, r.lesson_items]) });

/* ---------- C. 补测卷 vs 课上题：同一批题？ ---------- */
/* 这是本轮要回答的核心问题：孩子补 11-07 的语文课时，补测卷上的题是不是他那天课上那 10 题。 */
/* 旧 C 段（按注册表 item_count 粗判 + 明细打印）已由 B2 的 CN-SRC / CN-LEN 取代，删除以免同一结论两处维护。 */

/* ---------- D. 注册表产物 vs 课件源码：题干 + 选项 + 正确载荷（三科） ----------
 * 主管 7652305281 点过：原审计实际比的是「取题器」而不是「注册表产物」，而且只比题干。
 * 这里改为**直接读注册表 JSON**（服务端判分用的同一份数据），并与课件源码里独立取出的题
 * 逐题比对 **stem / choices / correct 载荷** 三样 —— 只比题干会漏掉「选项错位」「正确载荷变了」。
 */
function balanced(text, openIdx) {
  const open = text[openIdx];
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
  throw new Error('UNBALANCED');
}

// 数学：只求值 `const bank=[]` 到第一个顶层 function 之间的建库段（与页面运行时同源）
const mathHtml = readFileSync(path.join(ROOT, 'v6/math-calendar-preview.html'), 'utf8');
const bankFrom = mathHtml.indexOf('const bank=[]');
const bankEnd = ['\nfunction ', '\r\nfunction '].map((t) => mathHtml.indexOf(t, bankFrom))
  .filter((i) => i > 0).sort((a, b) => a - b)[0];
const mathCtx = Object.create(null);
vm.createContext(mathCtx);
vm.runInContext(mathHtml.slice(bankFrom, bankEnd), mathCtx, { timeout: 8000 });
const mathBank = vm.runInContext('bank', mathCtx);
const mathByDay = new Map();
for (const q of mathBank) {
  if (!mathByDay.has(Number(q.d))) mathByDay.set(Number(q.d), []);
  mathByDay.get(Number(q.d)).push({ stem: String(q.q), choices: q.choices.map(String), correct: String(q.a) });
}

// 科学：lessons[lesson-1][5] 是该课 5 道闯关题
const sciHtml = readFileSync(path.join(ROOT, 'v6/science-classroom.html'), 'utf8');
const sciAt = sciHtml.indexOf('const lessons=');
const lessons = vm.runInNewContext('(' + balanced(sciHtml, sciHtml.indexOf('[', sciAt)) + ')', Object.create(null));
const sciByDay = new Map();
for (const d of days) {
  const lesson = d.lesson && Number(d.lesson.science);
  if (!Number.isInteger(lesson)) continue;
  const quiz = (lessons[lesson - 1] || [])[5] || [];
  sciByDay.set(Number(d.day), quiz.map((row) => {
    const ch = row.slice(1, -1).map(String);
    return { stem: String(row[0]), choices: ch, correct: ch[Number(row[row.length - 1])] };
  }));
}

const regByDay = new Map();
for (const p of papers) regByDay.set(p.subject + '|' + p.day, p);

function compareSubject(subject, sourceByDay, expectedCount, { onlyScheduled = true } = {}) {
  const rows = [];
  for (const [day, items] of sourceByDay.entries()) {
    if (onlyScheduled && !(subjectDays.get(CODE_OF[subject]) || new Set()).has(day)) continue;
    const paper = regByDay.get(subject + '|' + day);
    if (!paper) { rows.push({ day, reason: 'PAPER_MISSING' }); continue; }
    const regItems = paper.answers || [];
    if (regItems.length !== items.length) { rows.push({ day, reason: 'COUNT', reg: regItems.length, src: items.length }); continue; }
    for (let i = 0; i < items.length; i += 1) {
      const a = regItems[i], b = items[i];
      if (norm(a.stem) !== norm(b.stem)) { rows.push({ day, q: i + 1, reason: 'STEM' }); break; }
      const ac = (a.choices || []).map(norm).join('|'), bc = b.choices.map(norm).join('|');
      if (ac !== bc) { rows.push({ day, q: i + 1, reason: 'CHOICES' }); break; }
      if (norm(a.correct) !== norm(b.correct)) { rows.push({ day, q: i + 1, reason: 'CORRECT', reg: a.correct, src: b.correct }); break; }
    }
    if (regItems.length !== expectedCount) rows.push({ day, reason: 'EXPECTED_COUNT', reg: regItems.length, expected: expectedCount });
  }
  return rows;
}

const CODE_OF = { cn: '语文', ma: '数学', sc: '科学' };
const cnSourceByDay = new Map();
for (const d of cnDays) {
  const rows = (cwPaper.byDay.get(d) || { rows: [] }).rows;
  cnSourceByDay.set(d, rows.map((r) => ({ stem: String(r[0]), choices: r[1].map(String), correct: String(r[1][r[2]]) })));
}
// 语文的「源码」就是课件取题器取出的行（其本身已与课件页逐题同序核过 CN-SRC），
// 这里比的是**注册表 JSON** 与它的 stem/choices/correct 是否一致。
const cnBad = compareSubject('cn', cnSourceByDay, 10);
const maBad = compareSubject('ma', mathByDay, 18);
const scBad = compareSubject('sc', sciByDay, 5);

ok('REG-cn-payload', '注册表语文卷 vs 课件：题干/选项/正确载荷逐题一致', cnBad.length === 0, { bad: cnBad.slice(0, 6) });
ok('REG-ma-payload', '注册表数学卷 vs 真实数独日历课件：题干/选项/正确载荷逐题一致（每日 18 题）', maBad.length === 0, { bad: maBad.slice(0, 6) });
ok('REG-sc-payload', '注册表科学卷 vs 真实科学课堂课件：题干/选项/正确载荷逐题一致（每课 5 题）', scBad.length === 0, { bad: scBad.slice(0, 6) });

const findings = checks.filter((c) => !c.ok).map((c) => c.id);
if (JSON_OUT) {
  console.log(JSON.stringify({
    generated_at: new Date().toISOString(),
    schedule_version: SCHED.version,
    schedule_counts: SCHED.counts || null,
    papers: papers.length,
    registry_totals: reg.totals || null,
    checks,
    pass,
    fails: findings,
  }, null, 1));
} else {
  console.log('\nRESULT ' + pass + ' PASS / ' + findings.length + ' FAIL');
  if (findings.length) console.log('FAILED: ' + findings.join(','));
}
const invariantFails = findings.filter((id) => INVARIANTS.has(id) || /^CN-\d+$/.test(id));
if (process.argv.includes('--invariants-only')) {
  if (invariantFails.length) process.exitCode = 1;
} else if (findings.length) process.exitCode = 1;
