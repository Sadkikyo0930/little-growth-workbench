#!/usr/bin/env node
/**
 * tools/monthly-release-gate-readonly.mjs —— 月测发布前**只读**核查（SUPERVISOR `7668852345`）
 *
 * 用途：把「发布前最后一项」的核查固化为可复跑脚本，产出脱敏证据 JSON。
 * 边界（必须保持）：
 *   · 只调用 CloudBase MCP 的 `queryPgDatabase(action="sql")`——该工具只接受只读 SQL，
 *     CREATE/ALTER/DROP/INSERT/UPDATE/DELETE 由工具侧直接拒绝；本脚本不调用 managePgDatabase。
 *   · 不打印、不落盘任何凭据；不输出家庭/孩子标识与逐行数据，只输出结构与聚合计数。
 *   · 不安装任何软件：复用本机 npx 缓存里已有的 `@cloudbase/cloudbase-mcp`（未找到则如实报 BLOCKED）。
 *
 * 用法：node tools/monthly-release-gate-readonly.mjs [--out evidence/MONTHLY-RELEASE-GATE-<date>.json]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const argv = process.argv.slice(2);
const arg = (f, d) => { const i = argv.indexOf('--' + f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const ENV = arg('env', 'normal-goose-d5g4qyzr8bb389a4a');
const OUT = path.resolve(REPO, arg('out', 'evidence/MONTHLY-RELEASE-GATE-readonly.json'));

/** 在本机 npx 缓存里找已存在的 cloudbase-mcp（找不到就报告，不下载）。 */
function findMcp() {
  const base = path.join(os.homedir(), 'AppData', 'Local', 'npm-cache', '_npx');
  if (!fs.existsSync(base)) return null;
  for (const d of fs.readdirSync(base)) {
    const p = path.join(base, d, 'node_modules', '@cloudbase', 'cloudbase-mcp', 'dist', 'cli.cjs');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const SQLS = [
  {
    name: 'preflight_object_existence',
    sql: "SELECT jsonb_build_object(" +
      "'table:r5_exam_papers', to_regclass('public.r5_exam_papers') IS NOT NULL," +
      "'table:r5_course_month_plan', to_regclass('public.r5_course_month_plan') IS NOT NULL," +
      "'function:r5_exam_papers_validate', to_regprocedure('public.r5_exam_papers_validate()') IS NOT NULL," +
      "'function:r5_exam_paper_key', to_regprocedure('public.r5_exam_paper_key(text,text)') IS NOT NULL," +
      "'function:r5_course_day_covered_basis', to_regprocedure('public.r5_course_day_covered_basis(text,text,text,int)') IS NOT NULL," +
      "'function:r5_course_day_covered', to_regprocedure('public.r5_course_day_covered(text,text,text,int)') IS NOT NULL," +
      "'function:r5_month_course_qualification', to_regprocedure('public.r5_month_course_qualification(text,text,text)') IS NOT NULL," +
      "'function:r5_child_record_assessment', to_regprocedure('public.r5_child_record_assessment(text,text,text,text,text,integer,jsonb)') IS NOT NULL," +
      "'function:r5_child_assessment_best', to_regprocedure('public.r5_child_assessment_best(text,text,text,text)') IS NOT NULL," +
      "'trigger:r5_exam_papers_validate_tg', EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid " +
      "WHERE t.tgname='r5_exam_papers_validate_tg' AND NOT t.tgisinternal AND c.relnamespace='public'::regnamespace)," +
      "'out_of_scope:table:r5_day_papers', to_regclass('public.r5_day_papers') IS NOT NULL," +
      "'out_of_scope:table:r5_makeup_grants', to_regclass('public.r5_makeup_grants') IS NOT NULL," +
      "'out_of_scope:function:r5_makeup_qualified', to_regprocedure('public.r5_makeup_qualified(text,text,text,int)') IS NOT NULL" +
      ") AS preflight",
  },
  {
    name: 'glr_columns',
    sql: "SELECT ordinal_position, column_name, data_type, is_nullable FROM information_schema.columns " +
      "WHERE table_schema='public' AND table_name='growth_learning_records' ORDER BY ordinal_position",
  },
  {
    name: 'glr_constraints',
    sql: "SELECT conname, contype, pg_get_constraintdef(oid) AS def FROM pg_constraint " +
      "WHERE conrelid='public.growth_learning_records'::regclass ORDER BY contype, conname",
  },
  {
    name: 'glr_triggers',
    sql: "SELECT tgname, tgenabled, pg_get_triggerdef(oid) AS def FROM pg_trigger " +
      "WHERE tgrelid='public.growth_learning_records'::regclass AND NOT tgisinternal ORDER BY tgname",
  },
  {
    name: 'guard_function_meta',
    sql: "SELECT p.oid::regprocedure::text AS sig, p.prosecdef, coalesce(array_to_string(p.proacl,','),'(default)') AS acl, " +
      "p.proconfig, length(pg_get_functiondef(p.oid)) AS def_chars FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace " +
      "WHERE n.nspname='public' AND p.proname IN ('r5_record_write_guard','r5_guard_record_write')",
  },
  {
    name: 'acl_and_rls',
    sql: "SELECT c.relname, coalesce(array_to_string(c.relacl,','),'(default)') AS acl, c.relrowsecurity AS rls, " +
      "c.relforcerowsecurity AS forced FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace " +
      "WHERE n.nspname='public' AND c.relname IN ('growth_learning_records','growth_family_members','r5_device') ORDER BY 1",
  },
  {
    name: 'existing_data_aggregate',
    sql: "SELECT record_type, count(*) AS rows, count(*) FILTER (WHERE learning_day IS NULL) AS null_day, " +
      "count(DISTINCT family_id) AS families FROM public.growth_learning_records GROUP BY record_type ORDER BY record_type",
  },
  {
    name: 'monthly_rows',
    sql: "SELECT count(*) AS monthly_rows FROM public.growth_learning_records " +
      "WHERE record_id LIKE 'v6-assess-monthly-%' OR record_type='monthly-exam'",
  },
];

let child = null;
let buf = '';
const pending = new Map();
let nextId = 1;
function send(method, params) {
  const id = nextId++;
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  return new Promise((res) => pending.set(id, res));
}
function attach(proc) {
  proc.stdout.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('{')) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    }
  });
}
const timeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r({ __timeout: true }), ms))]);

(async () => {
  const pkg = findMcp();
  if (!pkg) {
    console.log('BLOCKED: 本机 npx 缓存内未找到 @cloudbase/cloudbase-mcp（按边界不下载安装）。');
    process.exit(2);
  }
  child = spawn(process.execPath, [pkg], {
    env: { ...process.env, CLOUDBASE_ENV_ID: ENV, TCB_ENV: ENV },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  attach(child);
  const init = await timeout(send('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'monthly-gate-ro', version: '1' } }), 20000);
  if (init.__timeout) { console.log('BLOCKED: MCP initialize 超时'); process.exit(2); }
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');

  const results = [];
  for (const q of SQLS) {
    const r = await timeout(send('tools/call', { name: 'queryPgDatabase', arguments: { action: 'sql', sql: q.sql, limit: 50, envId: ENV } }), 60000);
    if (r.__timeout) { results.push({ name: q.name, ok: false, error: 'TIMEOUT' }); continue; }
    if (r.error) { results.push({ name: q.name, ok: false, error: JSON.stringify(r.error).slice(0, 300) }); continue; }
    const txt = r.result && r.result.content && r.result.content[0] ? r.result.content[0].text : null;
    let parsed = txt;
    try { parsed = JSON.parse(txt); } catch { /* keep text */ }
    results.push({ name: q.name, ok: !(r.result && r.result.isError), result: parsed });
    console.log('== ' + q.name + ' :: ' + (results[results.length - 1].ok ? 'OK' : 'FAIL'));
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({
    api: 'monthly-release-gate-readonly-v1',
    at_utc: new Date().toISOString(),
    env_id: ENV,
    channel: 'CloudBase MCP queryPgDatabase(action=sql) — 只读，工具侧拒绝 DDL/DML',
    results,
  }, null, 1), 'utf8');
  console.log('WROTE ' + OUT);
  process.exit(0);
})();
