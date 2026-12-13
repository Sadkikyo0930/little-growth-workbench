/**
 * tests/ma-sc-day-paper-courseware.test.mjs —— 数学 18 题 / 科学 5 题「真实课件题源」回归锁
 *
 * 依据 SUPERVISOR-2120 `7652305281`：
 *   「批准数学按当天原课全部 18 题（15/18 达标）、科学全部 5 题（4/5 达标）、语文 10 题（8/10），
 *    不是新阈值，统一既有 80%；英语原政策不变。…
 *    注意审计脚本实际比较取题器而非注册表产物，现有测试主要比较题干，补核选项与正确载荷一致即可。」
 *
 * 这里锁四件事：
 *   ① 取题器输出（ma 30×18 / sc 9×5）与真实课件源码一致，且答案下标可解析、选项不重复；
 *   ② **注册表产物**（evidence JSON，服务端判分用的那一份）与取题器逐题一致 —— 而且比的是
 *      stem + choices + correct **三样**，不只比题干（只比题干会漏掉选项错位/正确载荷漂移）；
 *   ③ 80% 整数闸门在三科题量上分别落在 15/18、4/5、8/10（15/18=83.33 达标、14/18=77.78 不达标）；
 *   ④ 补测「卷版本绑定」在服务端存在（PAPER_VERSION_REQUIRED / PAPER_VERSION_MISMATCH），
 *      且页面的题面只经 r5_day_paper_public 读取（RPC 分支不再走本地月测题库取题）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import {
  buildMathCoursewareQuestions,
  buildScienceCoursewareQuestions,
} from '../tools/ma-sc-courseware-day-questions.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const J = (p) => JSON.parse(readFileSync(path.join(ROOT, p), 'utf8'));
const norm = (s) => String(s == null ? '' : s).replace(/[\s\u3000]+/g, '');

const schedCtx = { window: {} };
vm.createContext(schedCtx);
vm.runInContext(readFileSync(path.join(ROOT, 'v6/november-subject-schedule.js'), 'utf8'), schedCtx);
const S = schedCtx.window.V6_NOV_SCHEDULE;

test('MSC-1 数学取题器：整月每天 18 题，答案可解析、选项合法且不重复', () => {
  const { byDay, source } = buildMathCoursewareQuestions();
  assert.equal(source.bank_size, 540);
  assert.equal(byDay.size, 30);
  for (const [day, rows] of byDay.entries()) {
    assert.equal(rows.length, 18, `day ${day} 应 18 题`);
    for (const r of rows) {
      assert.ok(r.stem && r.stem.trim(), `day ${day} 题干为空`);
      assert.ok(r.choices.length >= 2 && r.choices.length <= 6, `day ${day} 选项数越界`);
      assert.ok(Number.isInteger(r.answer) && r.answer >= 0 && r.answer < r.choices.length,
        `day ${day} 答案下标越界`);
      assert.equal(new Set(r.choices).size, r.choices.length, `day ${day} 同题选项重复`);
    }
  }
  // 17 个数学排课日必须都能取到（取不到就是「当天没课」被误当缺题）
  const maDays = S.days.filter((d) => (d.subjects || []).includes('数学')).map((d) => Number(d.day));
  assert.equal(maDays.length, 17);
  for (const d of maDays) assert.ok(byDay.has(d), `排课日 ${d} 无数学课卷`);
});

test('MSC-2 科学取题器：9 课 × 5 题，课次↔日按排课表对齐', () => {
  const { byDay } = buildScienceCoursewareQuestions({ schedule: S });
  assert.equal(byDay.size, 9);
  for (const [day, rows] of byDay.entries()) {
    assert.equal(rows.length, 5, `day ${day} 应 5 题`);
    for (const r of rows) {
      assert.ok(r.choices.length === 3, `day ${day} 科学题应为 3 选项`);
      assert.ok(r.answer >= 0 && r.answer < 3);
    }
  }
  const lessonDays = S.days.filter((d) => Number.isInteger(Number(d.lesson && d.lesson.science)))
    .map((d) => Number(d.day)).sort((a, b) => a - b);
  // 注意：vm 上下文里造出来的数组原型与主 realm 不同，deepStrictEqual 会判「结构相同但非同一引用」，
  // 这里按值序列化比较（本轮踩过：跨 realm 的 deepEqual 是假失败源）。
  assert.equal(JSON.stringify([...byDay.keys()].sort((a, b) => a - b)), JSON.stringify(lessonDays));
});

test('MSC-3 注册表产物 vs 取题器：题干 + 选项 + 正确载荷逐题一致（不只比题干）', () => {
  const m = J('evidence/DAY-PAPER-REGISTRY-20261212.json');
  const ma = buildMathCoursewareQuestions();
  const sc = buildScienceCoursewareQuestions({ schedule: S });
  const check = (subject, byDay, expected) => {
    const papers = m.papers.filter((p) => p.subject === subject);
    assert.ok(papers.length > 0, subject + ' 无卷');
    for (const p of papers) {
      const src = byDay.get(p.day);
      assert.ok(src, `${p.paper_id} 取题器无此日`);
      assert.equal(p.item_count, expected, `${p.paper_id} 题量应 ${expected}`);
      assert.equal(p.answers.length, expected);
      p.answers.forEach((a, i) => {
        const s = src[i];
        assert.equal(norm(a.stem), norm(s.stem), `${p.paper_id}#${a.q} 题干不一致`);
        assert.equal(JSON.stringify((a.choices || []).map(norm)), JSON.stringify(s.choices.map(norm)),
          `${p.paper_id}#${a.q} 选项不一致`);
        assert.equal(norm(a.correct), norm(s.choices[s.answer]), `${p.paper_id}#${a.q} 正确载荷不一致`);
        assert.equal(Number(a.answer), s.answer, `${p.paper_id}#${a.q} 正确下标不一致`);
      });
    }
  };
  check('ma', ma.byDay, 18);
  check('sc', sc.byDay, 5);
});

test('MSC-4 既有 80% 整数闸门在三科题量上的边界（15/18、4/5、8/10）', () => {
  const pass = (c, t) => c * 100 >= t * 80;
  assert.equal(pass(15, 18), true);   // 83.33
  assert.equal(pass(14, 18), false);  // 77.78
  assert.equal(pass(4, 5), true);     // 80.00 恰好达标
  assert.equal(pass(3, 5), false);    // 60
  assert.equal(pass(8, 10), true);    // 80.00
  assert.equal(pass(7, 10), false);   // 70
  // 数学「15/18」正是主管 7652305281 的原话，不是本轮新设的阈值
  assert.equal(Math.round(15 * 10000 / 18) / 100, 83.33);
});

test('MSC-5 服务端卷版本绑定存在（拒绝旧卷提交新卷、拒绝不带版本）', () => {
  const sql = readFileSync(path.join(ROOT, 'db/candidates/20261211_r5_assessment_rpc.sql'), 'utf8');
  assert.match(sql, /PAPER_VERSION_REQUIRED/);
  assert.match(sql, /PAPER_VERSION_MISMATCH/);
  assert.match(sql, /stale_paper_resubmitted/);
  assert.match(sql, /v_cur_digest IS DISTINCT FROM v_digest/);
  // 版本比对必须取自注册表 source_digest，而不是客户端自报的别的字段
  assert.match(sql, /SELECT p\.source_digest INTO v_cur_digest/);
  // 记录里留版本（审计与「旧成绩不重判」可追溯）
  assert.match(sql, /'paper_digest', v_digest/);
  assert.doesNotMatch(sql, /'score',\s*p_/);   // 分数不可能来自入参
});

test('MSC-6 题面读取函数不含答案键（answer/correct/tip 不下发）', () => {
  const sql = readFileSync(path.join(ROOT, 'db/candidates/20261212_r5_day_paper_registry.sql'), 'utf8');
  const pub = sql.slice(sql.indexOf('FUNCTION public.r5_day_paper_public'), sql.indexOf('REVOKE ALL ON FUNCTION public.r5_day_paper_public'));
  assert.ok(pub.length > 0, 'r5_day_paper_public 未找到');
  assert.match(pub, /source_digest/);
  assert.match(pub, /'kind'/);
  assert.match(pub, /'visual'/);
  assert.doesNotMatch(pub, /'answer'/);
  assert.doesNotMatch(pub, /'correct'/);
  assert.doesNotMatch(pub, /'tip'/);
});

test('MSC-7 补测页 RPC 分支从服务端原课程日卷取题（不再走本地月测题库）', () => {
  const html = readFileSync(path.join(ROOT, 'v6/makeup-assessment.html'), 'utf8');
  assert.match(html, /import \{ fetchDayPaper, submitPicks \}/);
  assert.match(html, /__V6_ASSESSMENT_RPC__===true/);
  assert.match(html, /fetchDayPaper\(\{familyId,month:courseMonth\(\),subject,sourceDay:day\}\)/);
  // RPC 分支必须早于本地取题分支（服务端卷优先）
  const rpcBranch = html.indexOf("}else if(globalThis.__V6_ASSESSMENT_RPC__===true){");
  const legacyBranch = html.indexOf('C.makeupQuestionsForDay(subject,day,dayData)');
  assert.ok(rpcBranch > 0 && legacyBranch > rpcBranch, 'RPC 分支必须优先');
  // 服务端判分后不得再用本地 answers 冒充成绩：提交分支里有 serverRpc.record 的独立渲染并 return
  assert.match(html, /submitServerGradedMakeupAttempt/);
  assert.match(html, /服务端算分/);
  // 服务端判分后**不得**再用本机重算：RPC 分支渲染完服务端分数即 return，
  // 早于本地判分起点 `const answers=picks.map(...)`（顺序断言，不依赖提示文案措辞）。
  const serverReturn = html.indexOf("out.scrollIntoView({behavior:'smooth'});return;");
  const localScore = html.indexOf('const answers=picks.map(');
  assert.ok(serverReturn > 0 && localScore > serverReturn, 'RPC 分支必须先 return，不走本地判分');
  // 提交必须带卷版本；被拒时先 replaceChildren + return，一个分数都不上屏（失败不假成功）。
  assert.match(html, /paperDigest:serverPaper\?serverPaper\.digest:null/);
  const rejectClear = html.indexOf("out.hidden=false;out.replaceChildren();\r\n     const rh=");
  const scoreRender = html.indexOf("sh.textContent=sr.score");
  assert.ok(rejectClear > 0 && scoreRender > rejectClear, '被拒分支先清屏 return，不渲染分数');
});
