// 本地/公网通用验证：parent preview trial site vs frozen candidate 47cc99b9
// 用法: node preview-weekly-1220-1216-test.mjs <baseUrl> [outEvidenceJson] [screenshotDir]
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const BASE = process.argv[2];
if (!BASE) { console.log('usage: node preview-weekly-1220-1216-test.mjs <baseUrl> [outJson] [shotDir]'); process.exit(2); }
const OUT = process.argv[3] || null;
const SHOTS = process.argv[4] || null;

const PW_CANDIDATES = [
  process.env.PLAYWRIGHT_CORE_DIR || null,
  'C:/Users/Administrator/WorkBuddy/2026-12-01-23-06-44/golden-harbour-3d/node_modules/playwright-core',
  'C:/Users/Administrator/WorkBuddy/B10-production-workbench/_tools/node_modules/playwright-core',
].filter(Boolean);
const CHROME_CANDIDATES = [
  process.env.CHROME_BIN || null,
  'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe',
].filter(Boolean);
async function loadPlaywright() {
  for (const c of PW_CANDIDATES) {
    if (!fs.existsSync(c)) continue;
    try {
      const mod = await import(pathToFileURL(path.join(c, 'index.js')).href);
      const api = (mod && mod.chromium) ? mod : (mod && mod.default) || null;
      if (api && api.chromium) return api;
    } catch (e) {}
  }
  return null;
}

// Independent extraction straight from frozen candidate git object
function candidateBank() {
  const src = execFileSync('git', ['-C', 'E:/塔防/work/v6-cl-20261211', 'show', '47cc99b9090e34beaf7e0d089a9adb880d733448:v6/weekly-exam.js'], { encoding: 'utf8', maxBuffer: 40 * 1024 * 1024 });
  const a = src.indexOf('const WEEK4_QUESTIONS={');
  const end = src.indexOf('};', a) + 1;
  const objSrc = src.slice(a + 'const WEEK4_QUESTIONS='.length, end);
  const fn = new Function('return (' + objSrc + ');');
  return fn();
}

const SUBJECTS = { cn: '语文', ma: '数学', en: '英语', sc: '科学' };
const ids = ['cn', 'ma', 'en', 'sc'];
function expectedOrder(bank) {
  const ordered = [];
  for (let r = 0; r < 6; r++) for (const id of ids) ordered.push({ id, idx: r, row: bank[id][r] });
  return ordered;
}
function optionOrder(n, idx, week) {
  return [0, 1, 2].sort((a, b) => ((a + n * 7 + idx * 3 + Number(week.replace(/-/g, ''))) % 3) - ((b + n * 7 + idx * 3 + Number(week.replace(/-/g, ''))) % 3));
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? null : detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && !ok ? ' :: ' + JSON.stringify(detail) : ''));
}

const pw = await loadPlaywright();
const chromePath = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!pw || !chromePath) { console.log('BROWSER_UNAVAILABLE'); process.exit(2); }

const bank = candidateBank();
const exp = expectedOrder(bank);
check('candidate_bank_24', Object.keys(bank).length === 4 && ids.every((id) => bank[id].length === 6) && exp.length === 24, { counts: ids.map((id) => bank[id].length) });

const browser = await pw.chromium.launch({ executablePath: chromePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  locale: 'zh-CN', timezoneId: 'Asia/Shanghai'
});
const page = await context.newPage();
const requests = [];
const mainOrigin = new URL(BASE).origin;
page.on('request', (r) => requests.push({ url: r.url(), method: r.method(), type: r.resourceType() }));
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push('PAGEERROR ' + String(e && e.message || e)));

const resp = await page.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 });
check('http_status_200', resp && resp.status() === 200, resp ? resp.status() : null);
const BASE_REDACTED = BASE.replace(/sharecode=[^&]+/i, 'sharecode=***');
check('https_or_local', BASE.startsWith('https://') || BASE.startsWith('http://127.0.0.1') || BASE.startsWith('http://localhost'), BASE_REDACTED);

// Label
const bannerText = await page.locator('#previewBanner').innerText();
check('label_parent_review_nonformal', bannerText.includes('家长审题 · 非正式考试'), bannerText.slice(0, 80));
const titleText = await page.title();
check('title_nonformal', titleText.includes('家长审题') && titleText.includes('非正式考试'), titleText);

// Direct entry: Q1 visible without any click, regardless of weekday
await page.waitForSelector('#weeklyPlay:not([hidden])', { timeout: 10000 });
const p1 = await page.locator('#weeklyProgress').innerText();
check('direct_entry_q1', p1.includes('12月20日 · 第 5 次正式周测') && p1.includes('第 1 / 24 题'), p1);
check('exam_date_header_round5', p1.includes('12月20日 · 第 5 次正式周测'), p1);

// Bank embedded in page must be byte-identical (JSON) to candidate
const pageBank = await page.evaluate(() => window.PREVIEW_PAPER && window.PREVIEW_PAPER.bank);
check('page_bank_equals_candidate', JSON.stringify(pageBank) === JSON.stringify(bank), { pageKeys: pageBank && Object.keys(pageBank), candKeys: Object.keys(bank) });
const meta = await page.evaluate(() => ({ src: window.PREVIEW_PAPER.sourceCommit, week: window.PREVIEW_PAPER.week, examDate: window.PREVIEW_PAPER.examDate }));
check('meta_week_examdate', meta.src === '47cc99b9090e34beaf7e0d089a9adb880d733448' && meta.week === '2026-12-13' && meta.examDate === '2026-12-20', meta);

// Walk all 24 questions
let wrongSeen = [];
for (let n = 0; n < 24; n++) {
  const e = exp[n];
  const prog = await page.locator('#weeklyProgress').innerText();
  const subj = await page.locator('#weeklySubject').innerText();
  const qText = await page.locator('#weeklyQuestion').innerText();
  const opts = await page.locator('#weeklyOptions .weekly-choice').allInnerTexts();
  const audioCount = await page.locator('#weeklyOptions .weekly-option-audio').count();
  const expOrder = optionOrder(n, e.idx, meta.week);
  const expTexts = expOrder.map((c) => e.row[1][c]);
  const isPinyin = e.id === 'cn' && /拼音|音节|声母|韵母|认读/.test(e.row[0]);
  const okQ = prog.includes('第 ' + (n + 1) + ' / 24 题') && prog.includes('家长试做') &&
    subj === SUBJECTS[e.id] + ' · 知识挑战' && qText === e.row[0] &&
    JSON.stringify(opts) === JSON.stringify(expTexts) &&
    audioCount === (isPinyin ? 0 : 3);
  if (!okQ) { check('q' + (n + 1) + '_content_match', false, { prog, subj, qText, opts, expTexts, audioCount, isPinyin }); break; }
  // listen buttons present
  const listenVisible = await page.locator('#weeklyListen').isVisible();
  const listenText = await page.locator('#weeklyListen').innerText();
  if (!listenVisible || !listenText.includes('听题')) { check('q' + (n + 1) + '_listen', false, { listenVisible, listenText }); break; }
  // answer: make exactly one wrong (Q2) and rest correct
  const correctText = e.row[1][e.row[2]];
  const correctDomIdx = expTexts.indexOf(correctText);
  const wantWrong = (n === 1);
  let clickDomIdx = correctDomIdx;
  if (wantWrong) clickDomIdx = (correctDomIdx + 1) % 3;
  const clickedText = expTexts[clickDomIdx];
  await page.locator('#weeklyOptions .weekly-choice').nth(clickDomIdx).click();
  const fb = await page.locator('#weeklyFeedback').innerText();
  const fbOk = wantWrong ? (fb.includes('这道题再记住') && fb.includes(e.row[3])) : (fb.includes('恭喜你回答正确') && fb.includes(e.row[3]));
  if (!fbOk) { check('q' + (n + 1) + '_feedback', false, { fb, exp: e.row[3], wantWrong }); break; }
  // disabled all 3 after answer
  const dis = await page.locator('#weeklyOptions .weekly-choice').evaluateAll((els) => els.every((b) => b.disabled));
  if (!dis) { check('q' + (n + 1) + '_options_disabled', false, null); break; }
  if (wantWrong) wrongSeen.push({ n: n + 1, subject: e.id, question: e.row[0], chosen: clickedText, answer: correctText, explanation: e.row[3] });
  const nextBtn = await page.locator('#weeklyNext').innerText();
  if (n < 23) {
    if (nextBtn !== '下一题 →') { check('q' + (n + 1) + '_next_label', false, nextBtn); break; }
    if (n === 0 && SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, 'preview-q1-mobile.png'), fullPage: false }); }
    await page.locator('#weeklyNext').click();
  } else {
    if (nextBtn !== '查看四科成绩') { check('q24_next_label', false, nextBtn); break; }
    await page.locator('#weeklyNext').click();
  }
}
check('all_24_questions_content_order_audio_feedback', results.every((r) => r.ok), { failed: results.filter((r) => !r.ok) });

// Result
await page.waitForSelector('#weeklyResult:not([hidden])', { timeout: 10000 });
const resText = await page.locator('#weeklyResult').innerText();
const resTextContent = await page.locator('#weeklyResult').evaluate((el) => el.textContent);
check('result_header_round5', resText.includes('12月20日 · 第 5 次正式周测') && resText.includes('家长试做结果'), resText.slice(0, 120));
// 23 correct out of 24 -> 96 points
check('result_score_23_of_24_96', resText.includes('本轮成绩：23 / 24（96分）'), resText.match(/本轮成绩：[^\n]*/)?.[0] || resText.slice(0, 200));
const subjectLines = ['语文', '数学', '英语', '科学'].map((s) => {
  const m = new RegExp(s + '：(\\d) / 6 · (\\d+)%').exec(resText);
  return m ? { s, c: Number(m[1]), pct: Number(m[2]) } : null;
});
// Q2 is ma idx0 -> 数学 5/6 83%; others 6/6 100%
check('result_subject_lines', JSON.stringify(subjectLines) === JSON.stringify([{ s: '语文', c: 6, pct: 100 }, { s: '数学', c: 5, pct: 83 }, { s: '英语', c: 6, pct: 100 }, { s: '科学', c: 6, pct: 100 }]), subjectLines);
const ws = wrongSeen[0];
const expWrongLine = '1. 【数学】' + ws.question + '  你选：' + ws.chosen + '。正确：' + ws.answer + '。' + ws.explanation;
check('result_wrong_review_exact', resText.includes('错题回顾（1题）') && resTextContent.includes(expWrongLine), { hasHeader: resText.includes('错题回顾（1题）'), expWrongLine, resTextTail: resText.slice(-600) });
if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, 'preview-result-mobile.png'), fullPage: false }); }

// Reset retry
await page.locator('#previewRetry').click();
await page.waitForSelector('#weeklyPlay:not([hidden])');
const pAfter = await page.locator('#weeklyProgress').innerText();
const qAfter = await page.locator('#weeklyQuestion').innerText();
const optDisabled = await page.locator('#weeklyOptions .weekly-choice').evaluateAll((els) => els.some((b) => b.disabled));
check('reset_returns_q1_clean', pAfter.includes('第 1 / 24 题') && qAfter === exp[0].row[0] && !optDisabled && await page.locator('#weeklyResult').isHidden(), { pAfter, qAfter, optDisabled });

// No Sunday restriction: evaluate on a Wednesday & Sunday via clock not required; page has no date gate - verify no Sunday check code strings and works at current real date
const now = new Date();
check('no_date_gate_static', !(await page.evaluate(() => document.documentElement.innerHTML)).includes('getUTCDay') , null);

// Network: only same-origin GETs expected; zero production/cloud/third-party
const external = requests.filter((r) => {
  try { return new URL(r.url).origin !== mainOrigin; } catch (e) { return true; }
});
const nonGet = requests.filter((r) => r.method !== 'GET');
check('zero_external_requests', external.length === 0, external);
check('zero_non_get_requests', nonGet.length === 0, nonGet);
const prodHits = requests.filter((r) => /tcloudbase|cloudbase|github\.io|little-growth|normal-goose|jsdelivr|googleapis|doubleclick/i.test(r.url));
check('zero_production_cloud_thirdparty_requests', prodHits.length === 0, prodHits);
check('console_no_errors', consoleErrors.length === 0, consoleErrors);

// storage untouched
const storage = await page.evaluate(() => ({ ls: localStorage.length, ss: sessionStorage.length, cookies: document.cookie, sw: navigator.serviceWorker ? 'available-not-registered' : 'none' }));
check('no_storage_written', storage.ls === 0 && storage.ss === 0 && storage.cookies === '' , storage);
const swRegs = await page.evaluate(async () => { try { const r = await navigator.serviceWorker.getRegistrations(); return r.length; } catch (e) { return -1; } });
check('no_service_worker_registered', swRegs === 0, swRegs);

// Mobile operability: touch target sizes & horizontal overflow
const metrics = await page.evaluate(() => {
  const w = window.innerWidth;
  const doc = document.documentElement;
  const btns = Array.from(document.querySelectorAll('#weeklyOptions .weekly-choice, #weeklyListen')).map((b) => { const r = b.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; });
  return { innerWidth: w, scrollWidth: doc.scrollWidth, overflowX: doc.scrollWidth > w + 1, btns };
});
check('mobile_no_horizontal_overflow', !metrics.overflowX, metrics);
check('mobile_touch_targets', metrics.btns.every((b) => b.h >= 44), metrics.btns);

await browser.close();

const summary = {
  generatedAt: new Date().toISOString(),
  baseUrl: BASE_REDACTED,
  browser: 'Chromium 1148 headless (mobile emulation 390x844, iPhone UA)',
  candidate: '47cc99b9090e34beaf7e0d089a9adb880d733448:v6/weekly-exam.js WEEK4_QUESTIONS',
  total: results.length,
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  requests: requests.map((r) => r.url.replace(/sharecode=[^&]+/i, 'sharecode=***')),
  checks: results,
};
console.log('SUMMARY ' + summary.passed + '/' + summary.total + ' ' + (summary.failed === 0 ? 'ALL_OK' : 'FAILED'));
console.log('REQUESTS ' + JSON.stringify(summary.requests));
if (OUT) { fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(summary, null, 2), 'utf8'); console.log('WROTE ' + OUT); }
process.exit(summary.failed === 0 ? 0 : 1);
