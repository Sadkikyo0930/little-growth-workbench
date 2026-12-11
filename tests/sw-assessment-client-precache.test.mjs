/**
 * tests/sw-assessment-client-precache.test.mjs —— 服务端算分客户端「能不能到设备上」
 *
 * 为什么单独一条：2026-12-11 二次实测发现 `v6/r5/assessment-client.mjs` 既不在
 * `CORE_FILES` 预缓存清单、也不在 `freshSync` 网络优先名单里 → cache-first 会让已装设备
 * 一直用旧客户端（上一轮 family-progress-merge 同一类缺陷）。修好后用本测试锁住：
 *   ① 必须在 CORE_FILES 里（首次安装即可离线用）；
 *   ② 必须在网络优先名单里（升级后不会拿旧脚本）；
 *   ③ SW VERSION 必须随本次改动升版（否则 activate 不会换缓存）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SW = readFileSync(path.resolve(ROOT, 'v6/sw.js'), 'utf8');

test('SW-AC1 assessment-client 在 CORE_FILES 里（首装即可用）', () => {
  const core = SW.slice(SW.indexOf('const CORE_FILES=['), SW.indexOf('];', SW.indexOf('const CORE_FILES=[')));
  assert.ok(core.includes("'./r5/assessment-client.mjs'"), 'CORE_FILES 缺少 assessment-client.mjs');
});

test('SW-AC2 assessment-client 走网络优先（升级后不拿旧脚本）', () => {
  const fresh = SW.slice(SW.indexOf('const freshSync'), SW.indexOf('const freshMonthly'));
  assert.match(fresh, /assessment-client/);
});

test('SW-AC3 SW VERSION 相对上一版已升（否则 activate 不换缓存）', () => {
  const m = SW.match(/const VERSION='([^']+)'/);
  assert.ok(m, '找不到 VERSION');
  // 不写死具体日期串：下次升版照样过，但「没升版」一定失败
  assert.equal(/^2026\d{4}-v6-[a-z0-9-]+$/.test(m[1]), true, 'VERSION 形状不符：' + m[1]);
  assert.notEqual(m[1], '20261212-v6-makeup-detail', 'SW VERSION 未升版');
});
