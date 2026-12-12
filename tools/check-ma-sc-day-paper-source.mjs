/**
 * tools/check-ma-sc-day-paper-source.mjs —— 数学/科学日卷「是否与真实课件同源」的只读核对
 *
 * 依据 SUPERVISOR-1921 `7650656741` ①：「数学科学按真实课件核对并仅修错源，英语既有政策不变」。
 * 本轮**只核对、不改**（cn 已按批准修完；ma/sc 的修法涉及题量与卷结构变更，需先报差异）。
 *
 * 核对口径：
 *   · 科学：课件 `v6/science-classroom.html` 的 `lessons[lesson-1][5]` 是该课 5 道闯关题；
 *     排课表 `lesson.science` 给出当天课次 → 与日卷 register 的题干比对。
 *   · 数学：课件 `v6/math-calendar-preview.html` 用 `add(d,q,a,choices,tip,kind)` 逐日生成题库，
 *     脚本后半段依赖 DOM/URLSearchParams，因此只截取「建库段」在沙箱里求值（不碰 DOM）。
 *   · 输出每题集合的**重合率**；重合率 0 且两边都非空 = 题源不同源（缺陷），如实记录。
 *
 * 用法：node tools/check-ma-sc-day-paper-source.mjs [--json]
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const REGISTRY = path.join(ROOT, 'evidence/DAY-PAPER-REGISTRY-20261212.json');
const JSON_OUT = process.argv.includes('--json');
const norm = (s) => String(s || '').replace(/[\s\u3000]+/g, '').replace(/[《》「」“”"'’‘—…·,，。.？?！!：:；;（）()]/g, '');

function balancedAt(text, openIdx) {
  const open = text[openIdx];
  const close = open === '[' ? ']' : '}';
  let depth = 0, quote = null, esc = false;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === open) depth += 1;
    else if (ch === close) { depth -= 1; if (depth === 0) return text.slice(openIdx, i + 1); }
  }
  throw new Error('UNBALANCED');
}

const schedCtx = { window: {} };
vm.createContext(schedCtx);
vm.runInContext(readFileSync(path.join(ROOT, 'v6/november-subject-schedule.js'), 'utf8'), schedCtx);
const S = schedCtx.window.V6_NOV_SCHEDULE;
const reg = JSON.parse(readFileSync(REGISTRY, 'utf8'));
const paperStems = new Map(); // subject|day -> [stems]
for (const p of reg.papers || []) {
  paperStems.set(p.subject + '|' + p.day, (p.answers || []).map((a) => a.stem || a.src));
}

/* ---------- 科学课件：9 课 × 5 题 ---------- */
const sciHtml = readFileSync(path.join(ROOT, 'v6/science-classroom.html'), 'utf8');
const sciAt = sciHtml.indexOf('const lessons=');
const sciLessons = vm.runInNewContext('(' + balancedAt(sciHtml, sciHtml.indexOf('[', sciAt)) + ')', {});
const sciByDay = new Map();
for (const d of S.days || []) {
  const lesson = d.lesson && Number(d.lesson.science);
  if (!Number.isInteger(lesson)) continue;
  const qs = (sciLessons[lesson - 1] || [])[5] || [];
  sciByDay.set(Number(d.day), qs.map((q) => q[0]));
}

/* ---------- 数学课件：只求值建库段 ---------- */
let mathByDay = new Map();
let mathNote = null;
try {
  const mathHtml = readFileSync(path.join(ROOT, 'v6/math-calendar-preview.html'), 'utf8');
  const from = mathHtml.indexOf('const bank=[]');
  if (from < 0) throw new Error('BANK_ANCHOR_MISSING');
  // 建库段 = `const bank=[]` 到第一个顶层 `function` 声明之间（之后就是渲染/DOM 代码）。
  const fnAt = ['\nfunction ', '\r\nfunction ']
    .map((s) => mathHtml.indexOf(s, from)).filter((i) => i > 0).sort((a, b) => a - b)[0];
  if (!fnAt) throw new Error('BANK_END_NOT_FOUND');
  const ctx = Object.create(null);
  vm.createContext(ctx);
  vm.runInContext(mathHtml.slice(from, fnAt), ctx, { timeout: 8000 });
  const bank = vm.runInContext('bank', ctx);
  const m = new Map();
  for (const q of bank || []) {
    const d = Number(q.d);
    if (!m.has(d)) m.set(d, []);
    m.get(d).push(String(q.q));
  }
  mathByDay = m;
  mathNote = 'OK bank=' + (bank || []).length + ' questions / ' + m.size + ' days';
} catch (err) {
  mathNote = 'UNAVAILABLE: ' + err.message;   // 只报 null，不猜
}

const rows = [];
for (const d of S.days || []) {
  const day = Number(d.day);
  for (const [subject, label, source] of [['ma', '数学', mathByDay], ['sc', '科学', sciByDay]]) {
    const paper = paperStems.get(subject + '|' + day) || [];
    const les = source.get(day) || [];
    if (!paper.length || !les.length) continue;
    const set = new Set(les.map(norm));
    const hit = paper.map(norm).filter((x) => set.has(x)).length;
    rows.push({ day, subject, paper_items: paper.length, courseware_items: les.length,
      overlap: hit, same_order: paper.length === les.length && paper.map(norm).every((x, i) => x === norm(les[i])) });
  }
}

const summarize = (subject) => {
  const rs = rows.filter((r) => r.subject === subject);
  return {
    days: rs.length,
    paper_items: rs.reduce((a, r) => a + r.paper_items, 0),
    courseware_items: rs.reduce((a, r) => a + r.courseware_items, 0),
    overlap_total: rs.reduce((a, r) => a + r.overlap, 0),
    days_with_zero_overlap: rs.filter((r) => r.overlap === 0).length,
    exact_days: rs.filter((r) => r.same_order).length,
  };
};

const out = {
  generated_at: new Date().toISOString(),
  note: '只读核对：日卷题干是否出现在当天真实课件题里。不做任何题卷/规则改动。',
  math_bank: mathNote,
  sc_courseware: 'v6/science-classroom.html lessons[lesson-1][5]（9 课 × 5 题）',
  summary: { ma: summarize('ma'), sc: summarize('sc') },
  rows,
};
if (JSON_OUT) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }
console.log('math_bank:', mathNote);
for (const s of ['ma', 'sc']) {
  const x = out.summary[s];
  console.log(s + ': 日 ' + x.days + ' 天 / 日卷题 ' + x.paper_items + ' / 课件题 ' + x.courseware_items +
    ' / 重合 ' + x.overlap_total + ' / 零重合日 ' + x.days_with_zero_overlap + ' / 逐题同序 ' + x.exact_days);
}
for (const r of rows.filter((r) => r.overlap === 0)) {
  console.log('  零重合 day ' + r.day + ' ' + r.subject + ' 日卷 ' + r.paper_items + ' 题 vs 课件 ' + r.courseware_items + ' 题');
}
