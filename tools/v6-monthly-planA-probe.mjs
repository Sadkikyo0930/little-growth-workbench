#!/usr/bin/env node
/**
 * AGO-WB-REAL-002 / PLAN-A / 2026-12-11 — 三条关键路径隔离验证探针
 * （SUPERVISOR 7608613057：只验证身份、跨设备成绩恢复、跨月补测；不重测题目/朗读）
 *
 * 结构：
 *   A 身份：真实 Chromium 首次进入补测页 → 预启动用「家长会话等价解析器」取家庭身份 → 落盘并可用；
 *          未登录（NO_SESSION）时 fail-closed 拒绝，且不写任何 id。
 *   B 跨设备成绩恢复：设备 A 交四科月测之一 → 隔离网关收到月度记录 → 新上下文（设备 B）打开同页
 *          恢复成绩；月测记录只进月测键，**日课键零变化**。
 *   C 跨月补测：当前 2026-12（已过 11 月）且 11 月课程全完成 → 11 月月测按跨月补完解锁；
 *          人为去掉一课 → hub 出现该日补测入口 → 真实作答达 80% → 回写**数字日课键**（可被
 *          family-auto-sync / family-progress-merge 识别）→ 剩余归零。
 *
 * 只用本机既有 Playwright + chromium-1148；只连 127.0.0.1 隔离入口；不装任何软件、不写生产。
 */
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const require = createRequire('C:/Users/Administrator/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/');
const {chromium} = require('playwright');
const CHROME = 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1148/chrome-win/chrome.exe';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const V6 = path.join(ROOT, 'v6');
const EVID = path.join(ROOT, 'evidence');
fs.mkdirSync(EVID, {recursive: true});
const FAMILY = 'm80iso20261210';
const results = [];
function check(id, name, ok, detail) {
  results.push({id, name, ok: !!ok, detail: detail === undefined ? null : detail});
  console.log((ok ? 'PASS ' : 'FAIL ') + id + ' ' + name + (detail === undefined ? '' : ' | ' + JSON.stringify(detail)));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function startServer(extraArgs, port) {
  const args = [path.join(HERE, 'v6-monthly-owner-entry.mjs'), '--serve', '--port', String(port), '--family', FAMILY, ...extraArgs];
  const child = spawn(process.execPath, args, {cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe']});
  let out = '';
  child.stdout.on('data', d => { out += d.toString(); });
  child.stderr.on('data', d => { out += d.toString(); });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(base + '/monthly-assessment-hub.html'); if (r.ok) return {child, base, out: () => out}; } catch {}
    await sleep(250);
  }
  child.kill();
  throw new Error('SERVER_NOT_READY ' + out.slice(0, 500));
}

const RESOLVER_OK = `window.__V6_TEST_BASE_URL__ = location.origin; window.__V6_ALLOWED_TEST_BASES__ = [location.origin];
window.__V6_IDENTITY_RESOLVER__ = async function(){
  const r = await fetch(location.origin + '/v1/identity/current', {method:'POST', headers:{'content-type':'application/json'},
    body: JSON.stringify({family_id: '${FAMILY}'})});
  const j = await r.json();
  return j && j.ok ? {ok:true, familyId:j.family_id, uid:j.uid, role:j.role} : {ok:false, code:(j&&j.code)||'NO_MEMBER'};
};`;
const RESOLVER_NONE = `window.__V6_IDENTITY_RESOLVER__ = async function(){ return {ok:false, code:'NO_SESSION'}; };`;

async function newCtx(browser, initScript) {
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'});
  if (initScript) await ctx.addInitScript(initScript);
  return ctx;
}

async function openAndSettle(page, url) {
  const errors = [];
  page.on('pageerror', e => errors.push(String(e && e.message || e)));
  await page.goto(url, {waitUntil: 'domcontentloaded'});
  // 首访会因身份落盘刷新一次；等待稳定。
  for (let i = 0; i < 40; i++) {
    await sleep(200);
    const h = await page.evaluate(() => location.href).catch(() => '');
    if (h) break;
  }
  return errors;
}

async function run() {
  const srvSeed = await startServer(['--owner-try'], 8123);
  const srvPlain = await startServer([], 8124);
  const browser = await chromium.launch({executablePath: CHROME, args: ['--no-sandbox']});
  const snap = {};
  try {
    /* ---------------- A 身份 ---------------- */
    {
      const ctx = await newCtx(browser, RESOLVER_OK);
      const page = await ctx.newPage();
      const errs = await openAndSettle(page, srvPlain.base + '/makeup-assessment.html?day=14&subject=cn');
      await page.waitForFunction(() => window.__V6_FAMILY__ !== undefined, null, {timeout: 15000}).catch(() => {});
      const st = await page.evaluate(() => ({
        id: localStorage.getItem('v6-family-id'),
        src: localStorage.getItem('v6-family-id-source'),
        at: localStorage.getItem('v6-family-id-at'),
        scope: localStorage.getItem('v6-family-scope:active'),
        title: document.getElementById('title') && document.getElementById('title').textContent,
        cards: document.querySelectorAll('#paper .card').length,
        boot: window.__V6_FAMILY_BOOT__ || null,
        fam: window.__V6_FAMILY__ || null,
      }));
      check('A1', '身份经等价解析器写入并可用（非硬编码）',
        st.id === FAMILY && st.src === 'isolated-fixture' && !!st.at && st.scope === FAMILY &&
        !/未识别/.test(String(st.title)) && st.cards > 0,
        {id: st.id, src: st.src, title: st.title, cards: st.cards, boot: st.boot});
      check('A2', '首次进入无例外错误', errs.length === 0, errs.slice(0, 3));
      await ctx.close();
    }
    {
      const ctx = await newCtx(browser, RESOLVER_NONE);
      const page = await ctx.newPage();
      await openAndSettle(page, srvPlain.base + '/makeup-assessment.html?day=14&subject=cn');
      await page.waitForFunction(() => window.__V6_FAMILY__ !== undefined, null, {timeout: 15000}).catch(() => {});
      const st = await page.evaluate(() => ({
        id: localStorage.getItem('v6-family-id'),
        title: document.getElementById('title') && document.getElementById('title').textContent,
        host: document.getElementById('paper') && document.getElementById('paper').textContent,
        login: !!document.querySelector('#paper a[href="./family-sync.html"]'),
        code: (window.__V6_FAMILY__ || {}).code || null,
      }));
      check('A3', '未登录（NO_SESSION）fail-closed：不写身份、给出登录入口',
        st.id === null && /未识别/.test(String(st.title)) && st.login === true && st.code === 'NO_SESSION',
        st);
      await ctx.close();
    }

    /* ---------------- B 跨设备成绩恢复 ---------------- */
    let scoreA = null, keyA = null;
    {
      const ctxA = await newCtx(browser, RESOLVER_OK);
      const pageA = await ctxA.newPage();
      const errsA = [];
      pageA.on('pageerror', e => errsA.push(String(e && e.message || e)));
      await pageA.goto(srvSeed.base + '/monthly-assessment.html?subject=cn', {waitUntil: 'domcontentloaded'});
      await pageA.waitForFunction(() => window.__V6_INIT_READY__ === true, null, {timeout: 20000}).catch(() => {});
      const ready = await pageA.evaluate(() => window.__V6_INIT_READY__ === true);
      const before = await pageA.evaluate(() => localStorage.getItem('growth-workbench-v6-adaptive-2'));
      // 真实点击 20 题正确答案（答案来自页面题库，不写死题号）
      await pageA.evaluate(() => {
        const D = window.V6_MONTHLY_DATA, paper = D.subjects.cn;
        const boxes = Array.from(document.querySelectorAll('#paper .card'));
        paper.questions.forEach((q, i) => {
          const box = boxes[i]; if (!box) return;
          const opts = box.querySelectorAll('.opt');
          const btn = opts[q.answer]; if (btn) btn.click();
        });
      });
      await pageA.click('button.primary');
      await pageA.waitForFunction(() => {
        const r = document.getElementById('result'); return r && !r.hidden && r.querySelector('h2');
      }, null, {timeout: 15000}).catch(() => {});
      const stA = await pageA.evaluate(() => {
        const h2 = document.querySelector('#result h2');
        const notes = Array.from(document.querySelectorAll('#result p.muted')).map(x => x.textContent);
        const keys = Object.keys(localStorage).filter(k => /monthly-exam-v1/.test(k));
        return {h2: h2 && h2.textContent, notes, keys, state: localStorage.getItem('growth-workbench-v6-adaptive-2')};
      });
      scoreA = stA.h2; keyA = stA.keys;
      const dailyUnchanged = before === stA.state;
      check('B1', '设备 A 交卷出分且写入独立月测键', /100 \/ 100/.test(String(stA.h2)) && stA.keys.some(k => k.includes(FAMILY)),
        {h2: stA.h2, keys: stA.keys});
      check('B2', '交卷不改写日课键（v6Course 状态逐字节不变）', dailyUnchanged,
        {beforeLen: (before || '').length, afterLen: (stA.state || '').length});
      check('B3', '月测页 ready 且无页面错误', ready === true && errsA.length === 0, {ready, errs: errsA.slice(0, 3)});

      // 设备 B：全新 localStorage，只靠网关恢复
      const ctxB = await newCtx(browser, RESOLVER_OK);
      const pageB = await ctxB.newPage();
      await pageB.goto(srvSeed.base + '/monthly-assessment.html?subject=cn', {waitUntil: 'domcontentloaded'});
      await pageB.waitForFunction(() => window.__V6_INIT_READY__ === true, null, {timeout: 20000}).catch(() => {});
      await sleep(1200);
      const stB = await pageB.evaluate(() => {
        const keys = Object.keys(localStorage).filter(k => /monthly-exam-v1/.test(k));
        const rec = keys.length ? JSON.parse(localStorage.getItem(keys[0]) || '[]') : [];
        // 日课键由试玩种子写入（带 seeded 标记）。月测恢复若越界写日课，会留下不带标记的记录。
        let foreign = 0, dailyDays = 0;
        try {
          const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
          const subs = (s.v6Course || {}).subjects || {};
          dailyDays = Object.keys(subs).length;
          for (const day of Object.keys(subs)) for (const name of Object.keys(subs[day] || {})) {
            const r = subs[day][name];
            if (!(r && typeof r === 'object' && r.seeded === 'owner-try-20261210')) foreign++;
          }
        } catch { foreign = -1; }
        return {keys, scores: rec.map(r => r.score), foreign, dailyDays,
          mode: (document.getElementById('mode') || {}).textContent || ''};
      });
      check('B4', '新设备从隔离网关恢复月测成绩（100 分）',
        stB.keys.length > 0 && stB.scores.includes(100), {keys: stB.keys, scores: stB.scores});
      check('B5', '恢复未写入任何日课键（全部仍是种子记录，月测与日课独立）',
        stB.foreign === 0 && stB.keys.length > 0, {foreignDailyWrites: stB.foreign, dailyDays: stB.dailyDays});
      const log = await (await fetch(srvSeed.base + '/__api_log')).json().catch(() => null);
      await ctxB.close();
      await ctxA.close();
      snap.apiLog = log;
    }

    /* ---------------- C 跨月补测（无种子服务；数字日课键 = 真实 index.html 形状） ---------------- */
    {
      const ctx = await newCtx(browser, RESOLVER_OK);
      const page = await ctx.newPage();
      await page.goto(srvPlain.base + '/monthly-assessment-hub.html', {waitUntil: 'domcontentloaded'});
      // 造「11 月课程全完成」：数字日课键（与 index.html v6MarkSubject 同形状，不写 ISO 键）
      const seeded = await page.evaluate(() => {
        const S = window.V6_NOV_SCHEDULE, K = 'growth-workbench-v6-adaptive-2';
        const st = {records: [], v6Course: {subjects: {}}};
        let n = 0;
        for (const d of S.days) for (const cn of (d.subjects || [])) {
          const k = String(d.day);
          st.v6Course.subjects[k] = st.v6Course.subjects[k] || {};
          st.v6Course.subjects[k][cn] = {passed: true, score: 100, total: 100,
            completedAt: '2026-11-' + String(d.day).padStart(2, '0') + 'T10:00:00.000Z'};
          n++;
        }
        localStorage.setItem(K, JSON.stringify(st));
        return {days: Object.keys(st.v6Course.subjects).length, lessons: n,
          numericOnly: Object.keys(st.v6Course.subjects).every(k => /^\d{1,2}$/.test(k))};
      });
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.waitForFunction(() => window.__V6_FLOW_WIRING__, null, {timeout: 20000}).catch(() => {});
      const c1 = await page.evaluate(() => {
        const C = window.V6MonthlyAssessment, S = window.V6_NOV_SCHEDULE;
        const lock = C.assessmentDayLocked(new Date(), {schedule: S, state: C.readV6State(localStorage), storage: localStorage});
        return {locked: lock.locked, cross: lock.crossMonthMakeupComplete, reason: lock.reason,
          now: C.shToday(new Date()).slice(0, 7), calendar: lock.calendar};
      });
      check('C1', '2026-12 已过 11 月且课程全完成（数字日键）→ 11 月按跨月补完解锁',
        seeded.numericOnly === true && c1.cross === true && c1.locked === false && c1.now === '2026-12',
        {seeded, c1});

      // 去掉 11-14 语文完成，制造跨月补测需求（不刷新种子的环境，改动可保留）
      const removed = await page.evaluate(() => {
        const K = 'growth-workbench-v6-adaptive-2';
        const s = JSON.parse(localStorage.getItem(K) || '{}');
        const subs = s.v6Course.subjects;
        if (!subs['14'] || !subs['14']['语文']) return {ok: false};
        delete subs['14']['语文'];
        localStorage.setItem(K, JSON.stringify(s));
        return {ok: true};
      });
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.waitForFunction(() => window.__V6_FLOW_WIRING__, null, {timeout: 20000}).catch(() => {});
      const c2 = await page.evaluate(() => {
        const C = window.V6MonthlyAssessment, S = window.V6_NOV_SCHEDULE;
        const rem = C.crossMonthRemaining(S, [], new Date(), {storage: localStorage, state: C.readV6State(localStorage)});
        return {count: rem.remainingCount, first: rem.remaining[0] || null};
      });
      check('C2', '去掉一课 → 跨月补测清单恰好 1 条且含真实 makeupUrl',
        removed.ok === true && c2.count === 1 && c2.first && c2.first.subject === 'cn' &&
        /day=14/.test(String(c2.first.makeupUrl)), {c2});

      const url = srvPlain.base + '/makeup-assessment.html?day=14&subject=cn';
      await page.goto(url, {waitUntil: 'domcontentloaded'});
      await page.waitForFunction(() => window.__V6_FLOW_WIRING__ && document.querySelectorAll('#paper .card').length > 0,
        null, {timeout: 20000}).catch(() => {});
      await page.evaluate(() => {
        const C = window.V6MonthlyAssessment, D = window.V6_MONTHLY_DATA, SUP = window.V6_CN_DAILY_SUPPLEMENT;
        let data = D;
        if (SUP && SUP.days && SUP.days['14']) {
          data = Object.assign({}, D, {subjects: Object.assign({}, D.subjects, {cn: {name: D.subjects.cn.name, id: 'cn',
            questions: (D.subjects.cn.questions || []).concat(SUP.days['14'].questions || [])}})});
        }
        const qs = C.makeupQuestionsForDay('cn', 14, data);
        const boxes = Array.from(document.querySelectorAll('#paper .card'));
        qs.forEach((q, i) => {
          const box = boxes[i]; if (!box) return;
          const opts = box.querySelectorAll('.opt');
          const btn = opts[q.answer]; if (btn) btn.click();
        });
      });
      await page.click('button.primary');
      await page.waitForFunction(() => { const r = document.getElementById('result'); return r && !r.hidden; },
        null, {timeout: 15000}).catch(() => {});
      const c3 = await page.evaluate(() => {
        const s = JSON.parse(localStorage.getItem('growth-workbench-v6-adaptive-2') || '{}');
        const subs = (s.v6Course || {}).subjects || {};
        const keys = Object.keys(subs);
        return {result: (document.getElementById('result') || {}).textContent || '',
          numeric14: !!(subs['14'] && subs['14']['语文']), isoCount: keys.filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).length,
          key14: subs['14'] && subs['14']['语文'] ? String(subs['14']['语文'].completedAt || subs['14']['语文']) : null};
      });
      check('C3', '补测达 80% → 回写数字日课键（既有同步可识别），不新写 ISO 键',
        c3.numeric14 === true && c3.isoCount === 0, {numeric14: c3.numeric14, isoKeys: c3.isoCount,
          result: String(c3.result).slice(0, 120)});

      await page.goto(srvPlain.base + '/monthly-assessment-hub.html', {waitUntil: 'domcontentloaded'});
      await page.waitForFunction(() => window.__V6_FLOW_WIRING__, null, {timeout: 20000}).catch(() => {});
      const c4 = await page.evaluate(() => {
        const C = window.V6MonthlyAssessment, S = window.V6_NOV_SCHEDULE;
        const rem = C.crossMonthRemaining(S, [], new Date(), {storage: localStorage, state: C.readV6State(localStorage)});
        const comp = C.allSubjectsComplete(C.readV6State(localStorage), S);
        return {remaining: rem.remainingCount, cnDone: comp.subjects.cn.done, cnTotal: comp.subjects.cn.total,
          complete: comp.complete};
      });
      check('C4', '补测后剩余归零、四科完成度恢复完整', c4.remaining === 0 && c4.complete === true, c4);
      await ctx.close();
    }
  } finally {
    await browser.close();
    srvSeed.child.kill();
    srvPlain.child.kill();
  }

  const pass = results.filter(r => r.ok).length;
  const out = {kind: 'v6-monthly-planA-probe', at: new Date().toISOString(), family: FAMILY,
    chrome: CHROME, viewport: '390x844', total: results.length, pass, fail: results.length - pass,
    results, snapshot: snap};
  fs.writeFileSync(path.join(EVID, 'V6-MONTHLY-PLANA-PROBE.json'), JSON.stringify(out, null, 2));
  console.log('\nSUMMARY ' + pass + '/' + results.length + ' PASS');
  process.exit(pass === results.length ? 0 : 1);
}

run().catch(e => { console.error('PROBE_CRASH', e); process.exit(2); });
