// REVIEW-J item 2 / P0-2: 月测测试依赖清单（补齐 9 个依赖失败中的 2 个 fixture 缺失类）。
// 背景：精简验证树缺少真实课程 HTML 与 course-attempt.js，导致 R10-V2 / R9C-2 报 ENOENT。
// 权威候选树 370d156a9 实际含这些文件；本测试把依赖显式化，任何精简树缺文件即硬失败并给出明确路径。
// 纯只读断言，不写生产、不联网、不改任何闸门/阈值。
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V6 = path.join(ROOT, 'v6');

// 月测套件真实读取的课程/提交文件（来自失败测试的 readFileSync 目标）。
const REQUIRED = [
  'chinese-day12-no-leak-20261115.html',
  'chinese-day13-no-leak-20261115.html',
  'chinese-day14-no-leak-20261115.html',
  'chinese-day15-no-leak-20261115.html',
  'chinese-day16-no-leak-20261115.html',
  'chinese-day17-no-leak-20261115.html',
  'course-attempt.js',
  'english-daily-phonics.js',
  'english-day-bank.js',
  'cn-daily-supplement.js',
  'november-subject-schedule.js',
  'real-course-coverage.js',
  'monthly-assessment-core.js',
  'monthly-assessment-data.js',
];

test('DEPS-1 月测真实依赖文件齐全（缺文件即明确失败，非静默跳过）', () => {
  const missing = REQUIRED.filter(f => !existsSync(path.join(V6, f)));
  assert.deepEqual(missing, [], '缺失依赖: ' + missing.join(', ') + '；请用完整候选树运行（git checkout 370d156a9 后 node --test tests/monthly-*.test.mjs）');
});

test('DEPS-2 course-attempt.js assessmentOnly 语义存在（R9C-2 依赖）', () => {
  const src = readFileSync(path.join(V6, 'course-attempt.js'), 'utf8');
  assert.match(src, /var assessmentOnly = o\.assessmentOnly === true \|\| o\.learningDay === 0/);
  assert.match(src, /var day = assessmentOnly \? 0 :/);
});

test('DEPS-3 语文指定日课程 HTML 含 LESSON_DATA（R10-V2 依赖）', () => {
  for (const f of ['chinese-day14-no-leak-20261115.html', 'chinese-day15-no-leak-20261115.html', 'chinese-day16-no-leak-20261115.html']) {
    const html = readFileSync(path.join(V6, f), 'utf8');
    assert.match(html, /const LESSON_DATA=(\{[\s\S]*?\});\(function lesson/, f + ' 必须含真实 LESSON_DATA');
  }
});

test('DEPS-4 80% 闸门未因依赖补齐被改动', () => {
  const core = readFileSync(path.join(V6, 'monthly-assessment-core.js'), 'utf8');
  assert.match(core, /PASS_RATIO\s*=\s*0\.8/);
  assert.ok(!/PASS_RATIO\s*=\s*0\.9/.test(core));
});
