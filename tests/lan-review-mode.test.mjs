/**
 * tests/lan-review-mode.test.mjs —— 手机审阅模式（SUPERVISOR-0916 7663481937）的静态契约
 *
 * 为什么要有这条：`?lan=1` 分支是**给局域网审阅用的开关**，一旦
 *   ①默认不关闭（生产会走没判分的路径）、
 *   ②题卷路由把答案键漏出去、
 *   ③渲染器被删掉（回到纯文字、可视化题无法作答），
 * 手机验收就会「看起来正常、其实不对」。这里把三件事钉死。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const page = read('v6/makeup-assessment.html');
const server = read('tools/v6-lan-candidate.mjs');

test('LAN-1 默认关闭：只有 ?lan=1 才进审阅分支，生产无该端点时回落本地路径', () => {
  assert.match(page, /else if\(new URLSearchParams\(location\.search\)\.get\('lan'\)==='1'\)\{/);
  assert.match(page, /get\('lan'\)==='1'/);
  // 取不到就必须回落原本地路径，而不是空白页
  assert.match(page, /else\{questions=C\.makeupQuestionsForDay\(subject,day,D\);\}/);
});

test('LAN-2 声明与使用同层（不是掉进 en 分支的块作用域里）', () => {
  const decl = page.indexOf('let lanReview=false;');
  const firstUse = page.indexOf('lanReview=true;');
  assert.ok(decl > 0 && firstUse > decl, 'lanReview 必须先声明再使用');
  // 声明必须出现在 if(subject==='en') 之前，否则作用域只在 en 分支内
  assert.ok(decl < page.indexOf("if(subject==='en'){"), '声明必须在 en 分支之外');
});

test('LAN-3 审阅模式不判分、不写记录（交卷直接返回）', () => {
  assert.match(page, /if\(lanReview\)\{out\.hidden=false;out\.replaceChildren\(\);/);
  assert.match(page, /审阅模式不判分/);
  assert.match(page, /不提交、不写本机/);
});

test('LAN-4 题卷路由只出题面字段，且出网前自检答案键', () => {
  // 构造 items 时只允许这些键
  const mapBlock = server.slice(server.indexOf('const items = (p.answers'), server.indexOf('const body = {'));
  for (const allowed of ['q:', 'stem:', 'choices:', 'opt:', 'kind:', 'visual:', 'point:', 'source:']) {
    assert.ok(mapBlock.includes(allowed), '题面字段缺失: ' + allowed);
  }
  for (const banned of ['answer:', 'correct:', 'tip:']) {
    assert.ok(!mapBlock.includes(banned), '审阅题卷禁止输出答案键: ' + banned);
  }
  assert.match(server, /ANSWER_KEY_LEAK_BLOCKED/);
});

test('LAN-5 题型媒体渲染器在（calc/cube/cube3d/group/sudoku 五类，且不画答案）', () => {
  assert.match(page, /function renderVisual\(item,box\)\{/);
  for (const kind of ["kind==='calc'", "kind==='cube'", "kind==='cube3d'", "kind==='group'", "kind==='sudoku'"]) {
    assert.ok(page.includes(kind), '缺少渲染分支: ' + kind);
  }
  // 数独缺格必须是 ?，不能直接给答案
  assert.match(page, /miss\?'\?':String\(sol\[r\]\[k\]\)/);
  // 逐题挂载
  assert.match(page, /box\.append\(qrow\);\r?\nrenderVisual\(item,box\);/);
});

test('LAN-6 可回滚发布清单完整（每个前滚都有回滚，且新对象都被覆盖）', () => {
  const out = execFileSync(process.execPath, ['tools/build-rollback-manifest.mjs'], { cwd: ROOT, encoding: 'utf8' });
  assert.match(out, /missing_forward 0 missing_rollback 0/);
  assert.match(out, /created_but_not_dropped 0/);
  assert.match(out, /ROLLBACK_MANIFEST_OK/);
});
