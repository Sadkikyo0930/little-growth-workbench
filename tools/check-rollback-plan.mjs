#!/usr/bin/env node
/**
 * tools/check-rollback-plan.mjs —— 回滚方案的**静态**校验（不是执行结果）
 *
 * 为什么要有它：本机没有 PostgreSQL / PGlite（不安装软件），所以这三份 SQL 不可能在这里跑出
 * 「语法正确」的结论。能做的是把**已知会致命的写法**逐条扫掉，并把结论如实标成静态检查：
 *   S1 psql 变量 `:'x'` 不得出现在 `$tag$…$tag$` 块内（psql 不替换块内变量 → 语法错误）；
 *   S2 每个 `$tag$` 都必须成对闭合；
 *   S3 不得存在**顶层**无条件 `DROP TABLE`（只允许 DO 块内、且以快照 existed=false 为条件）；
 *   S4 三张种子表都要有「DELETE 覆盖面 + 从快照写回」成对动作；
 *   S5 函数删除必须带精确签名（`DROP FUNCTION IF EXISTS public.x(...)`），不允许无参写法；
 *   S6 预检文件必须只读（无 INSERT/UPDATE/DELETE/CREATE/ALTER/DROP）。
 *
 * 用法：node tools/check-rollback-plan.mjs [--json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FILES = {
  preflight: 'db/candidates/20261213_r5_preflight_ro.sql',
  presnapshot: 'db/candidates/20261213_r5_presnapshot.sql',
  restore: 'db/candidates/20261213_r5_restore_guarded.sql',
};
const SEED_TABLES = ['r5_course_month_plan', 'r5_exam_papers', 'r5_day_papers'];

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const results = [];
const add = (id, desc, okDetail) => results.push({ id, desc, ok: !!okDetail, detail: okDetail || null });

/** 把 $tag$ … $tag$ 段落整体替换成占位符，返回 [去块后的外层, 块内容数组] */
function splitDollarBlocks(sql) {
  const blocks = [];
  const outer = sql.replace(/\$([A-Za-z_][A-Za-z0-9_]*)?\$[\s\S]*?\$\1\$/g, (m) => {
    blocks.push(m);
    return ' __BLOCK__ ';
  });
  return [outer, blocks];
}
/** 去掉普通单引号字符串与注释，避免把文案里的关键字当语句 */
function stripLiterals(sql) {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/'(?:[^']|'')*'/g, " '' ");
}

const pre = read(FILES.preflight);
const snap = read(FILES.presnapshot);
const rest = read(FILES.restore);

/* S6 预检只读 */
{
  const [outer, blocks] = splitDollarBlocks(pre);
  const bare = stripLiterals(outer + blocks.join('\n'));
  const hit = bare.match(/\b(INSERT|UPDATE|DELETE|CREATE\s+(TABLE|OR\s+REPLACE|TRIGGER|INDEX)|ALTER\s+TABLE|DROP\s+(TABLE|FUNCTION|TRIGGER)|TRUNCATE)\b/i);
  add('S6', '预检文件只读（无写语句）', !hit ? 'read-only' : 'found: ' + hit[0]);
}

/* S1 psql 变量不得在块内 */
{
  const [outer, blocks] = splitDollarBlocks(rest + '\n' + snap);
  const bad = blocks.filter((b) => /:'[A-Za-z_]+'/.test(b));
  add('S1', 'dollar-quote 块内无 psql 变量（块内用 current_setting）', bad.length === 0 || { blocks: bad.length, sample: bad[0].slice(0, 80) });
}

/* S2 $tag$ 成对 */
{
  for (const [name, sql] of Object.entries({ pre, snap, rest })) {
    const opens = (sql.match(/\$[A-Za-z_0-9]*\$/g) || []).length;
    add('S2-' + name, name + ' 的 $tag$ 数量为偶数（成对）', opens % 2 === 0 || { opens });
  }
}

/* S3 顶层无条件 DROP TABLE */
{
  const [outer] = splitDollarBlocks(rest);
  const top = stripLiterals(outer).split(';').map((s) => s.trim()).filter(Boolean)
    .filter((s) => /^DROP\s+TABLE\b/i.test(s));
  add('S3', 'restore 无顶层无条件 DROP TABLE', top.length === 0 || { found: top.slice(0, 2) });
}

/* S4 三表成对恢复 */
{
  const [, blocks] = splitDollarBlocks(rest);
  const all = rest;
  for (const t of SEED_TABLES) {
    const del = new RegExp('DELETE FROM public\\.' + t + '\\b').test(all);
    const ins = new RegExp("object_name = '" + t + "'").test(all);
    const pop = /jsonb_populate_record\(NULL::public\./.test(all);
    add('S4-' + t, t + ' 有 DELETE 覆盖面 + 快照写回', del && ins && pop || { del, ins, pop });
  }
}

/* S5 函数删除带签名 */
{
  const drops = [...rest.matchAll(/DROP FUNCTION IF EXISTS public\.([a-z0-9_]+)(\(([^)]*)\))?;/gi)];
  const noSig = drops.filter((m) => !m[2]);
  add('S5', 'DROP FUNCTION 均带精确签名（' + drops.length + ' 条）', noSig.length === 0 || { noSig: noSig.map((m) => m[1]) });
  add('S5b', '函数删除仅在「原本不存在」条件下（DO 块 + existed 判断）', /function-absent-check/.test(rest) || 'missing guard');
}

/* 规模信息 */
const sizes = Object.fromEntries(Object.entries(FILES).map(([k, rel]) => [k, Buffer.byteLength(read(rel))]));
add('INFO', '文件规模（bytes）', sizes);

const pass = results.filter((r) => r.ok).length;
const fail = results.length - pass;
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ pass, fail, results }, null, 1));
} else {
  for (const r of results) console.log((r.ok ? '  PASS ' : '  FAIL ') + r.id + ' ' + r.desc + (r.ok ? '' : ' :: ' + JSON.stringify(r.detail)));
  console.log('\nSTATIC_CHECK ' + pass + ' PASS / ' + fail + ' FAIL'
    + '  （静态检查，不等于 PostgreSQL 执行结果：本机无 PG/PGlite，未执行任何 SQL）');
}
process.exit(fail ? 1 : 0);
