/** 生成可回滚发布清单（只读静态核查，不执行任何 SQL） */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.argv[2] || '.';
const DIR = path.join(ROOT, 'db', 'candidates');
const files = fs.readdirSync(DIR).filter(f => f.endsWith('.sql')).sort();
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const stripBodies = t => t.replace(/\$[a-z_]*\$[\s\S]*?\$[a-z_]*\$/g, '');
const DDL = /(^|\n)\s*(create|alter|drop)\s/i;
const DATAWRITE = /(^|\n)\s*(insert\s+into|update\s+[a-z_]+\s+set|delete\s+from)\s/i;
const TXN = /(^|\n)\s*(begin|commit|rollback)\s*;/i;

const pairs = [];
const problems = [];

for (const f of files) {
  if (f.includes('_rollback')) continue;
  const buf = fs.readFileSync(path.join(DIR, f), 'utf8');
  const rb = f.replace(/\.sql$/, '_rollback.sql');
  const hasRb = fs.existsSync(path.join(DIR, rb));
  const rbuf = hasRb ? fs.readFileSync(path.join(DIR, rb), 'utf8') : '';
  const rec = {
    forward: 'db/candidates/' + f,
    bytes: Buffer.byteLength(buf),
    sha256: sha(buf).slice(0, 16),
    rollback: hasRb ? 'db/candidates/' + rb : null,
    rollback_sha256: hasRb ? sha(rbuf).slice(0, 16) : null,
    rollback_bytes: hasRb ? Buffer.byteLength(rbuf) : null,
    ddl_only: DDL.test(buf) && !DATAWRITE.test(stripBodies(buf)),
    rollback_restores: hasRb ? (/drop\s+(function|table|view|policy|trigger)/i.test(rbuf)
      || /create\s+or\s+replace\s+function/i.test(rbuf)) : false,
    self_txn: TXN.test(buf),
    objects: [...buf.matchAll(/create\s+(or\s+replace\s+)?(function|table|view|policy|trigger|index)\s+(?:if\s+not\s+exists\s+)?([a-z0-9_.]+)/gi)]
      .map(m => m[2] + ' ' + m[3]).slice(0, 8)
  };
  if (!hasRb) problems.push(f + ': 缺回滚文件');
  if (!rec.rollback_restores) problems.push(f + ': 回滚文件既未 drop 也未 create or replace 还原');
  if (!rec.ddl_only) problems.push(f + ': 函数体之外存在数据写语句或非 DDL（需人工确认）');
  pairs.push(rec);
}

function grepCount(relDir, re) {
  let hits = 0; const where = [];
  const seen = new Set();
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) { if (!/node_modules|\.git|\.isolated-build/.test(fp)) walk(fp); continue; }
      if (!/\.(mjs|js|html)$/.test(e.name)) continue;
      const t = fs.readFileSync(fp, 'utf8');
      const m = t.match(re);
      if (m) {
        hits += m.length;
        const rel = path.relative(ROOT, fp).replace(/\\/g, '/');
        if (!seen.has(rel)) { seen.add(rel); where.push(rel); }
      }
    }
  };
  walk(path.join(ROOT, relDir));
  return { hits, where };
}

const rpcSwitch = grepCount('v6', /__V6_ASSESSMENT_RPC__/g);
const prodHost = grepCount('v6', /https?:\/\/[a-z0-9.-]*(cloudbase|tcloudbase|myqcloud|supabase)[a-z0-9./-]*/gi);

const out = {
  generated_at: new Date().toISOString(),
  mode: 'READ_ONLY_STATIC',
  note: '未连接生产数据库、未执行任何 SQL；仅比对文件与静态开关引用',
  candidate_sql: pairs,
  rollback_manifest_complete: problems.length === 0,
  problems,
  rpc_switch_refs: rpcSwitch,
  production_host_literals_in_v6: prodHost
};
console.log(JSON.stringify(out, null, 2));
