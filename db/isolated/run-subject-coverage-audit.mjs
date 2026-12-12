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
  [2, ['chinese-classroom.js', 'story']],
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
  ok('COV-' + code, cn + ' 排课 ' + want.length + ' 天 / 日卷 ' + got.length + ' 卷，逐日一一对应',
    want.length === got.length && want.every((d, i) => d === got[i]), { want, got });
}
const enDays = subjectDays.get('英语') || new Set();
ok('COV-en', '英语 ' + enDays.size + ' 天不生成日卷（policy: 走原测评路径），且注册表里确实为零',
  papers.filter((p) => p.subject === 'en').length === 0, { enDays: enDays.size });
ok('COV-total', '排课表总和 = 30 天 × 2 科 = ' + days.reduce((a, d) => a + (d.subjects || []).length, 0) + ' 科次，且四科各有排课',
  days.length === 30 && days.every((d) => (d.subjects || []).length === 2) &&
  PLAN_SUBJECTS.concat('英语').every((s) => (subjectDays.get(s) || new Set()).size > 0),
  (SCHED.counts || null));

/* ---------- B. 语文「不足 10 题补足」：课上必须 10 题 ---------- */
const cnDays = [...(subjectDays.get('语文') || [])].sort((a, b) => a - b);
const lessonSets = new Map();
for (const d of cnDays) {
  const spec = CN_SPECS.get(d);
  if (!spec) { ok('CN-' + d, '语文 day ' + d + ' 有课件映射', false, { spec: null }); continue; }
  const [file, kind] = spec;
  const rows = lessonRows(d, file, kind);
  const all = bank.extend(d, rows);
  lessonSets.set(d, all);
  const uniq = new Set(all.map((q) => norm(q[0])));
  ok('CN-' + d, '语文 day ' + d + '（' + file + '）课上 ' + rows.length + ' → 补足后 ' + all.length + ' 题，题干不重复、每题 3 选项且答案合法',
    all.length === 10 && uniq.size === 10 &&
    all.every((q) => Array.isArray(q[1]) && q[1].length === 3 && new Set(q[1]).size === 3 && Number.isInteger(q[2]) && q[2] >= 0 && q[2] < 3),
    { file, kind, base: rows.length, total: all.length, uniq: uniq.size });
}

/* ---------- B2. 语文：日卷题干 vs 课上题干（按生成器真实取题口径） ---------- */
const maCtx = { window: {} };
vm.runInNewContext(readFileSync(path.join(ROOT, 'v6/monthly-assessment-data.js'), 'utf8'), maCtx);
const MAD = Object.values(maCtx.window)[0];
const maCn = (MAD.subjects.cn.questions || []);
const supCtx = { window: {} };
vm.runInNewContext(readFileSync(path.join(ROOT, 'v6/cn-daily-supplement.js'), 'utf8'), supCtx);
const SUP = Object.values(supCtx.window)[0];

/** 与 tools/build-day-paper-registry.mjs 同口径：monthly(q.day==d) 再叠加 supplement[d] */
function paperPromptsCn(d) {
  const a = maCn.filter((q) => Number(q.day) === d).map((q) => q.q);
  const b = (((SUP.days || {})[d] || {}).questions || []).map((q) => q.q);
  return { monthly: a, supplement: b, all: a.concat(b) };
}

let fromCourseware = 0, fromMonthOnly = 0, zeroOverlap = 0;
const cmpRows = [];
for (const d of cnDays) {
  const paper = paperPromptsCn(d);
  const lesson = lessonSets.get(d) || [];
  const lessonNorm = new Set(lesson.map((q) => norm(q[0])));
  const hit = paper.all.filter((q) => lessonNorm.has(norm(q))).length;
  const kind = paper.all.length === 0 ? 'EMPTY'
    : hit === 0 ? 'MONTH_ONLY'
    : (paper.supplement.length && hit >= paper.supplement.length * 0.8) ? 'COURSEWARE' : 'PARTIAL';
  if (kind === 'COURSEWARE') fromCourseware++;
  else if (kind === 'MONTH_ONLY') fromMonthOnly++;
  else if (kind === 'PARTIAL') zeroOverlap++;
  cmpRows.push({ day: d, paper_items: paper.all.length, monthly: paper.monthly.length,
    supplement: paper.supplement.length, overlap: hit, kind });
  if (!JSON_OUT) console.log('CMP day ' + String(d).padStart(2) + '  paper=' + paper.all.length +
    ' (monthly ' + paper.monthly.length + ' + sup ' + paper.supplement.length + ')' +
    '  overlap=' + hit + '/' + paper.all.length + '  ' + kind);
}
ok('CN-SRC', '语文日卷题干 = 当天课件题（补测考的确实是那天课上的题）',
  fromCourseware === cnDays.length, { fromCourseware, fromMonthOnly, partial: zeroOverlap, total: cnDays.length, rows: cmpRows });
ok('CN-LEN', '语文日卷题量 = 课上 10 题',
  cmpRows.every((r) => r.paper_items === 10), { lens: cmpRows.map((r) => [r.day, r.paper_items]) });

/* ---------- C. 补测卷 vs 课上题：同一批题？ ---------- */
/* 这是本轮要回答的核心问题：孩子补 11-07 的语文课时，补测卷上的题是不是他那天课上那 10 题。 */
/* 旧 C 段（按注册表 item_count 粗判 + 明细打印）已由 B2 的 CN-SRC / CN-LEN 取代，删除以免同一结论两处维护。 */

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
