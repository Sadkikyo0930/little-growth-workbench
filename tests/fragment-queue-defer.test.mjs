import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * 碎片待领队列对「未达标」（服务端 INELIGIBLE）的处理（SUPERVISOR-2320 `7625134036`）
 *
 * 背景：候选补丁把「未达标」从「写一行 outcome='none' 并返回 CLAIMED」改成「零写入 + INELIGIBLE」。
 * `resumeRewardQueue()` 每次只结算 items[0]，未知状态若不处理，一条暂未达标的记录会把整条队列
 * 永久卡死（后面的记录永远轮不到）。本测试锁「让位」这条纯逻辑与上限；
 * 端到端那一段需要真实浏览器 + 云端，本机不具备（见交付帖的未验项）。
 */
const A = 'v6c-dev1-complete-数学-d9-20261207123456';
const B = 'v6c-dev1-complete-语文-d9-20261207123456';
const C = 'v6c-dev1-complete-英语-d9-20261207123456';

test('QUEUE-1 未达标让位：记录移到队尾，其它顺序不变，且不丢任务', async () => {
  const hook = await import('../v6/r5/reward-hook.mjs');
  assert.deepEqual(hook.rotateForDefer([A, B, C], A), [B, C, A]);
  assert.deepEqual(hook.rotateForDefer([B], B), [B], '只有一条时仍保留（不丢任务）');
  assert.deepEqual(hook.rotateForDefer([], A), [A]);
  const input = [A, B];
  hook.rotateForDefer(input, A);
  assert.deepEqual(input, [A, B], '纯函数：不修改入参');
});

test('QUEUE-2 轮转上限是有限小整数（否则会话内无限轮转）', async () => {
  const hook = await import('../v6/r5/reward-hook.mjs');
  assert.ok(Number.isInteger(hook.DEFER_LIMIT) && hook.DEFER_LIMIT >= 1 && hook.DEFER_LIMIT <= 5,
    'DEFER_LIMIT 必须是有限小整数：' + hook.DEFER_LIMIT);
});

test('QUEUE-3 源码锁：INELIGIBLE 分支在「判为过期」分支之前，且不写 SEEN', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const path = await import('node:path');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(path.resolve(here, '../v6/r5/reward-hook.mjs'), 'utf8');
  const inel = src.indexOf("if (status === 'INELIGIBLE')");
  const expired = src.indexOf('EXPIRED_OR_INVALID');
  assert.ok(inel > 0, '找不到 INELIGIBLE 分支');
  assert.ok(inel < expired, '未达标分支必须先于「判为过期/移出队列」的分支');
  const block = src.slice(inel, expired);
  assert.match(block, /rotateForDefer/, '未达标必须让位而不是原地不动');
  assert.ok(!/put\(SEEN_KEY/.test(block), '未达标不得写入 SEEN（否则算分达标后永远领不到）');
});
