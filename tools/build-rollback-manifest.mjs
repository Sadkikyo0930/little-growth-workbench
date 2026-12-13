#!/usr/bin/env node
/**
 * tools/build-rollback-manifest.mjs —— 可回滚发布清单（只生成清单，**不执行任何 DDL**）
 *
 * 响应 SUPERVISOR-0916 `7663481937` 第 5 项：
 *   「生产 RPC 开关与 DDL 仅做只读兼容核查及可回滚发布清单，禁止执行。」
 *
 * 输出 docs/v6-rollback-manifest-20261213.json：
 *   · forward_order：发布顺序（显式写死，不按文件名排序——RPC 依赖日卷注册表的密钥函数）；
 *   · 每个前滚：bytes / sha256 / 其创建的对象（函数、表、视图、触发器、策略）；
 *   · 每个回滚：bytes / sha256 / 其删除的对象；
 *   · 覆盖差集：`created_but_not_dropped`（应当为空，非空即列出，绝不假装可回滚）；
 *   · `executed: false` —— 本轮**未执行**任何 DDL。
 *
 * 用法：node tools/build-rollback-manifest.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'docs/v6-rollback-manifest-20261213.json');

const SQL_ORDER = [
  'db/candidates/20261211_r5_monthly_paper_registry.sql',
  'db/candidates/20261212_r5_day_paper_registry.sql',
  'db/candidates/20261211_weekly_paper_fallback.sql',
  'db/candidates/20261211_r5_assessment_rpc.sql',
  'db/candidates/20261211_fragment_derived_claim.sql',
];

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** 前滚创建的对象（只看 schema 级对象，不看行数据） */
function created(text) {
  const out = new Set();
  // 只把「首次创建」算新对象；CREATE OR REPLACE 视为**替换既有函数**，
  // 其回滚要求是「恢复旧定义」而不是 DROP（生产里这些函数本来就存在）。
  for (const m of text.matchAll(/create\s+function\s+(?:public\.)?([a-z0-9_]+)/gi)) out.add('function ' + m[1].toLowerCase());
  for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-z0-9_]+)/gi)) out.add('table ' + m[1].toLowerCase());
  for (const m of text.matchAll(/create\s+view\s+(?:public\.)?([a-z0-9_]+)/gi)) out.add('view ' + m[1].toLowerCase());
  for (const m of text.matchAll(/create\s+trigger\s+([a-z0-9_]+)/gi)) out.add('trigger ' + m[1].toLowerCase());
  for (const m of text.matchAll(/create\s+policy\s+([a-z0-9_]+)/gi)) out.add('policy ' + m[1].toLowerCase());
  return [...out].sort();
}

/** 回滚删除的对象 */
function dropped(text) {
  const out = new Set();
  for (const m of text.matchAll(/drop\s+function\s+(?:if\s+exists\s+)?(?:public\.)?([a-z0-9_]+)/gi)) out.add('function ' + m[1].toLowerCase());
  for (const m of text.matchAll(/drop\s+table\s+(?:if\s+exists\s+)?(?:public\.)?([a-z0-9_]+)/gi)) out.add('table ' + m[1].toLowerCase());
  for (const m of text.matchAll(/drop\s+view\s+(?:if\s+exists\s+)?(?:public\.)?([a-z0-9_]+)/gi)) out.add('view ' + m[1].toLowerCase());
  for (const m of text.matchAll(/drop\s+trigger\s+(?:if\s+exists\s+)?([a-z0-9_]+)/gi)) out.add('trigger ' + m[1].toLowerCase());
  for (const m of text.matchAll(/drop\s+policy\s+(?:if\s+exists\s+)?([a-z0-9_]+)/gi)) out.add('policy ' + m[1].toLowerCase());
  return [...out].sort();
}

const items = [];
const missingForward = [], missingRollback = [], notDropped = [];

for (const fwd of SQL_ORDER) {
  const rb = fwd.replace(/\.sql$/, '_rollback.sql');
  if (!fs.existsSync(path.join(ROOT, fwd))) { missingForward.push(fwd); continue; }
  if (!fs.existsSync(path.join(ROOT, rb))) { missingRollback.push(rb); continue; }
  const fBuf = fs.readFileSync(path.join(ROOT, fwd));
  const rBuf = fs.readFileSync(path.join(ROOT, rb));
  const fText = fBuf.toString('utf8');
  const rText = rBuf.toString('utf8');
  const replaced = [...fText.matchAll(/create\s+or\s+replace\s+function\s+(?:public\.)?([a-z0-9_]+)/gi)].map((m) => 'function ' + m[1].toLowerCase());
  const restored = new Set([...rText.matchAll(/create\s+or\s+replace\s+function\s+(?:public\.)?([a-z0-9_]+)/gi)].map((m) => 'function ' + m[1].toLowerCase()));
  const c = created(fText), d = new Set(dropped(rText));
  // 新对象必须在回滚里 DROP；被替换的函数必须在回滚里「恢复旧定义」
  const gaps = c.filter((x) => !d.has(x)).concat(replaced.filter((x) => !restored.has(x) && !d.has(x)));
  for (const g of gaps) notDropped.push({ file: path.basename(fwd), object: g });
  items.push({
    forward: fwd, forward_bytes: fBuf.length, forward_sha256: sha256(fBuf),
    rollback: rb, rollback_bytes: rBuf.length, rollback_sha256: sha256(rBuf),
    creates: c, replaces: replaced, rollback_drops: [...d].sort(), rollback_restores: [...restored].sort(), not_dropped: gaps,
    destructive: /drop\s+(table|function|view|trigger|policy)|delete\s+from|truncate/i.test(fText),
  });
}

const manifest = {
  generated_by: 'tools/build-rollback-manifest.mjs',
  at: new Date().toISOString(),
  executed: false,
  note: '仅清单；本轮未连生产、未执行任何 DDL。顺序=月测注册表→日卷注册表→周测兜底→成绩RPC→碎片派生达标，回滚为严格逆序。',
  forward_order: SQL_ORDER,
  rollback_order: [...SQL_ORDER].reverse(),
  missing_forward: missingForward,
  missing_rollback: missingRollback,
  created_but_not_dropped: notDropped,
  items,
};

if (process.argv.includes('--write')) {
  fs.writeFileSync(OUT, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log('WROTE', path.relative(ROOT, OUT));
}
console.log('forward', items.length, 'files; missing_forward', missingForward.length, 'missing_rollback', missingRollback.length);
console.log('created_but_not_dropped', notDropped.length);
for (const n of notDropped) console.log('  GAP', n.file, n.object);
const okAll = !missingForward.length && !missingRollback.length && !notDropped.length;
console.log(okAll ? 'ROLLBACK_MANIFEST_OK' : 'ROLLBACK_MANIFEST_INCOMPLETE');
process.exit(okAll ? 0 : 1);
