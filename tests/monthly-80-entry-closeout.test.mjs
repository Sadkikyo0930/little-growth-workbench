import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = f => readFile(path.join(ROOT, f), 'utf8');

// SUPERVISOR-CLOSEOUT-20261210（7578962602）第 1 项：入口并版式 + PWA 缓存版本 + 旧档兼容。
test('月测入口已并入既有导航与成长中心文档流，不再有浮动胶囊', async () => {
  const entry = await read('v6/v6-monthly-hub-entry.mjs');
  assert.match(entry, /function mountNavTab/);
  assert.match(entry, /function mountGrowthCard/);
  assert.doesNotMatch(entry, /position:fixed;right:10px/);
  assert.doesNotMatch(entry, /id = 'v6MonthlyHubEntry'/);
  assert.match(entry, /nav\.tabs/);
});

test('index.html 以带版本查询串的模块方式接入月测入口', async () => {
  const html = await read('v6/index.html');
  assert.match(html, /v6-monthly-hub-entry\.mjs\?v=2026\d{4}-/);
});

test('service worker 版本已升，且预缓存与实时名单覆盖月末测评模块', async () => {
  const sw = await read('v6/sw.js');
  const version = (/const VERSION='([^']+)'/.exec(sw) || [])[1];
  assert.ok(version && /^2026\d{4}-/.test(version), 'VERSION 应为本轮版本号，实际 ' + version);
  for (const f of ['monthly-80-gate.mjs', 'v6-monthly-hub-entry.mjs',
    'monthly-assessment-hub.html', 'monthly-assessment.html']) {
    assert.ok(sw.includes("'./" + f + "'"), 'CORE_FILES 缺少 ' + f);
  }
  assert.match(sw, /freshMonthly[\s\S]{0,700}monthly-80-gate\.mjs/);
});

test('四科阈值与边界仍是老板裁决的 80%（16/20 达标、15/20 不达标）', async () => {
  const gate = await import('file://' + path.join(ROOT, 'v6/monthly-80-gate.mjs').replace(/\\/g, '/'));
  assert.equal(gate.MONTHLY_80_RULE.paperThreshold, 0.8);
  assert.equal(gate.MONTHLY_80_RULE.decidedBy, 'OWNER');
  assert.equal(gate.paperOutcome({correct: 16, total: 20}).passed, true);
  assert.equal(gate.paperOutcome({correct: 15, total: 20}).passed, false);
  assert.equal(gate.percentText(5, 6), '83.33%');
});

test('旧档只有 score 时按百分制折算，非法值不误判为达标', async () => {
  const gate = await import('file://' + path.join(ROOT, 'v6/monthly-80-gate.mjs').replace(/\\/g, '/'));
  assert.equal(gate.paperOutcome({score: 85, total: 20}).correct, 17);
  assert.equal(gate.paperOutcome({score: 85, total: 20}).passed, true);
  assert.equal(gate.paperOutcome({score: 70, total: 20}).passed, false);
  assert.equal(gate.paperOutcome({score: 'x', total: 20}).status, 'UNREADABLE');
});
