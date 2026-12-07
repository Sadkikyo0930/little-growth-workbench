/**
 * AGO-WB-REAL-002 / REVIEW-F / REVIEW-G / P0-2 — V6 月测「Node 测试加载器」（候选，未合并 main）
 *
 * REVIEW-G: f86c5e6 旧版把 node:fs / node:vm 与业务流程写在同一文件，浏览器不能直接加载。
 * 本文件现在只做「Node 侧装载真实 core」的加载器；全部纯业务入口已拆到
 * monthly-flow-browser.mjs（浏览器可直接 import，无任何 node 内置依赖）。
 * 本加载器 re-export 纯模块的同一批函数，保持 REVIEW-F 既有测试的 import 兼容。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

export { questionsForDay, requireSubjectQuestions, submitCourseAttempt, reconcileCrossMonth, pageMode }
  from './monthly-flow-browser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const V6 = HERE;

/** 以浏览器同源语义加载真实 core + 数据脚本（仅 Node 测试加载器使用，不写机器绝对路径）。 */
export function loadMonthlyCore(dataFiles = null) {
  const w = {};
  const win = w;
  const run = (f) => {
    const src = readFileSync(path.join(V6, f), 'utf8');
    vm.runInNewContext(src, { window: win, globalThis: win, localStorage: win.localStorage,
      Math, Date, JSON, Number, String, Object, Array, Set, Map, isNaN, parseInt, parseFloat });
  };
  const defaults = dataFiles || ['monthly-assessment-data.js', 'november-subject-schedule.js',
    'real-course-coverage.js', 'cn-daily-supplement.js', 'english-day-bank.js'];
  for (const f of defaults) run(f);
  run('monthly-assessment-core.js');
  const C = win.V6MonthlyAssessment;
  if (!C) throw new Error('MONTHLY_CORE_NOT_LOADED');
  return { C, D: win.V6_MONTHLY_DATA, S: win.V6_NOV_SCHEDULE, window: win };
}
