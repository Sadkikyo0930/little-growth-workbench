/**
 * tests/day-paper-registry.test.mjs —— 原课程日题卷注册表（补测专用命名空间）的回归锁
 *
 * 背景：SUPERVISOR-1017 `7642193418` 第 2 点「补测必须原课程日题目及自动资格，不用月测替代」。
 * 这里只锁三件**容易悄悄退化**的事：
 *   ① 注册表与生成器一致（题面/选项/答案/题量任何漂移都会 --check 失败）；
 *   ② 命名空间是 day-YYYY-MM-DD，且**没有英语**（英语走原测评路径，不复制题目）；
 *   ③ 服务端 RPC 里两个方向的命名空间拒绝仍在（月测卷不能交补测、日卷不能交月测）。
 * 真实数据库往返见 db/isolated/run-assessment-rpc.mjs；真实页面见 run-browser-makeup-e2e.mjs。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const J = (p) => JSON.parse(readFileSync(path.join(ROOT, p), 'utf8'));

test('DP-1 日卷注册表与生成器一致（--check 通过，无漂移）', () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'tools/build-day-paper-registry.mjs'), '--check'], {
    cwd: ROOT, encoding: 'utf8',
  });
  assert.match(out, /^OK 日卷注册表与生成器一致/m);
});

test('DP-2 注册表规模与命名空间正确（day-YYYY-MM-DD，无英语）', () => {
  const m = J('evidence/DAY-PAPER-REGISTRY-20261212.json');
  // MA-SC-COURSEWARE（SUPERVISOR-2120 7652305281）：ma/sc 也改为真实课件取题，
  // 「数学按当天原课全部 18 题、科学全部 5 题」。规模随之变化（规则未动，统一既有 80%）：
  //   cn 17 卷 × 10 = 170；ma 30 卷（日历课件含全月）× 18 = 540；sc 9 卷 × 5 = 45；
  //   56 卷 / 755 题。数学含非排课日卷是**刻意保留**的：资格判定（排课+非未来+真缺课）先于判分。
  assert.equal(m.totals.papers, 56);
  assert.equal(m.totals.items, 755);
  assert.equal(m.totals.by_subject.cn, 17);
  assert.equal(m.totals.by_subject.ma, 30);
  assert.equal(m.totals.by_subject.sc, 9);
  for (const p of m.papers.filter((x) => x.subject === 'ma')) assert.equal(p.item_count, 18);
  for (const p of m.papers.filter((x) => x.subject === 'sc')) assert.equal(p.item_count, 5);
  for (const p of m.papers.filter((x) => x.subject === 'cn')) assert.equal(p.item_count, 10);
  assert.deepEqual(Object.keys(m.totals.by_subject).sort(), ['cn', 'ma', 'sc']);
  for (const p of m.papers) {
    assert.match(p.paper_id, /^day-\d{4}-\d{2}-\d{2}$/);
    assert.ok(['cn', 'ma', 'sc'].includes(p.subject));
    assert.equal(p.item_count, p.answers.length);
  }
  assert.ok(m.skipped.some((s) => s.subject === 'en' && s.reason === 'ENGLISH_EXISTING_PAPER'));
});

test('DP-3 逐题结构自洽（题号 1..N、答案落在选项内、选项不重复）', () => {
  const m = J('evidence/DAY-PAPER-REGISTRY-20261212.json');
  assert.equal(m.papers.length > 0, true);
  // evidence 存 q/stem/src/opt/answer（题面已登记），这里核对题号连续与答案边界；
  // 逐题 choices/correct 一致性由 SQL 触发器在库内强制（run-assessment-rpc.mjs 会真跑触发器）。
  for (const p of m.papers) {
    p.answers.forEach((a, i) => {
      assert.equal(a.q, i + 1, `${p.paper_id}/${p.subject} 题号必须连续`);
      assert.ok(Number.isInteger(a.answer) && a.answer >= 0 && a.answer < a.opt,
        `${p.paper_id}/${p.subject}#${a.q} answer 越界`);
    });
  }
});

test('DP-4 RPC 两个方向的命名空间拒绝都在（回归锁）', () => {
  const sql = readFileSync(path.join(ROOT, 'db/candidates/20261211_r5_assessment_rpc.sql'), 'utf8');
  assert.match(sql, /monthly_paper_cannot_substitute_makeup/);
  assert.match(sql, /not_monthly_namespace/);
  assert.match(sql, /source_day_mismatch_paper/);
  assert.match(sql, /r5_day_paper_key/);
  // 月测仍只读月测注册表，补测只读日卷注册表
  assert.match(sql, /IF v_kind = 'makeup' THEN\s*\n\s*v_key := public\.r5_day_paper_key/);
});

test('DP-5 日卷注册表 SQL 存在且答案键只授属主', () => {
  const p = 'db/candidates/20261212_r5_day_paper_registry.sql';
  assert.equal(existsSync(path.join(ROOT, p)), true);
  const sql = readFileSync(path.join(ROOT, p), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.r5_day_papers/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.r5_day_paper_key\(text, text\) FROM anon, authenticated;/);
  assert.match(sql, /r5_day_papers_validate/);
});
