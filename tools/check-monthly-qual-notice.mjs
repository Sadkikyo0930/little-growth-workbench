#!/usr/bin/env node
/**
 * tools/check-monthly-qual-notice.mjs
 *
 * 静态门禁：`db/candidates/20261214_r5_monthly_qual_notice.sql` 必须只是
 * 「生产原文 + 一段透出字段」——其余字节一律逐字相同（改判定/改阈值/动数据都会当场红）。
 *
 * 判定依据（不连库、不写库）：
 *   C1 候选只重定义 1 个函数，签名与生产原文一致；
 *   C2 生产原文里锚点唯一；
 *   C3 候选 = 生产原文前缀 + 改写块 + 生产原文后缀（三段拼接，逐字相等）；
 *   C4 改写块里 12 个键全部是 `v_qual -> '<key>'` 纯投影（无 CASE/函数/运算）；
 *   C5 两文件都不含 GRANT/REVOKE（CREATE OR REPLACE 不动 ACL，写 ACL 反而是越界）；
 *   C6 候选与回退均为 LF 行尾。
 *
 * 用法：node tools/check-monthly-qual-notice.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CAND = path.join(ROOT, 'db/candidates/20261214_r5_monthly_qual_notice.sql');
const ROLL = path.join(ROOT, 'db/candidates/20261214_r5_monthly_qual_notice_rollback.sql');

const KEYS = ['policy', 'gate_day', 'sub_reason', 'progress_day', 'progress_label', 'remaining_days',
  'day30_passed', 'day30_done_on', 'day30_subjects', 'day30_missing_subjects', 'unlock_on', 'completion_month'];

const ANCHOR = `      'missing_days', coalesce(v_qual -> 'missing_days', 'null'::jsonb),
      'zero_write', true);`;

const results = [];
function check(id, name, pass, detail) {
  const d = detail === undefined ? null : String(JSON.stringify(detail)).slice(0, 300);
  results.push({ id, name, pass: pass === true, detail: d });
  if (!pass) console.log('FAIL ' + id + ' ' + name + ' :: ' + d);
  return pass === true;
}

function stripHeader(text) {
  const lines = text.split('\n');
  let i = 0;
  while (i < lines.length && (/^\s*$/.test(lines[i]) || /^\s*--/.test(lines[i]))) i += 1;
  return lines.slice(i).join('\n');
}

const candRaw = fs.readFileSync(CAND, 'utf8');
const rollRaw = fs.readFileSync(ROLL, 'utf8');
const cand = stripHeader(candRaw.replace(/\r\n/g, '\n'));
const roll = stripHeader(rollRaw.replace(/\r\n/g, '\n'));

check('C1a', '候选只重定义 1 个函数',
  (cand.match(/CREATE OR REPLACE FUNCTION/g) || []).length === 1,
  (cand.match(/CREATE OR REPLACE FUNCTION/g) || []).length);

const sig = (t) => (t.match(/CREATE OR REPLACE FUNCTION\s+([\s\S]*?)\n\s*RETURNS/) || [null, ''])[1].replace(/\s+/g, ' ').trim();
check('C1b', '函数签名与生产原文一致', sig(cand).length > 0 && sig(cand) === sig(roll),
  { cand: sig(cand), roll: sig(roll) });

const at = roll.indexOf(ANCHOR);
check('C2', '锚点在生产原文中唯一出现', at > 0 && roll.indexOf(ANCHOR, at + 1) === -1, at);

const prefix = roll.slice(0, at);
const suffix = roll.slice(at + ANCHOR.length);
const block = cand.slice(prefix.length, cand.length - suffix.length);

check('C3a', '候选 = 生产原文前缀 + 改写块 + 生产原文后缀',
  cand.length > prefix.length + suffix.length && cand.startsWith(prefix) && cand.endsWith(suffix),
  { candLen: cand.length, prefixLen: prefix.length, suffixLen: suffix.length, blockLen: block.length });

check('C3b', '改写块以锚点开头并以 `);` 收尾',
  block.startsWith(ANCHOR.replace(/;$/, '')) && block.trimEnd().endsWith(');'),
  { head: block.slice(0, 48), tail: block.slice(-48) });

for (const k of KEYS) {
  const re = new RegExp("'" + k + "'\\s*,\\s*v_qual\\s*->\\s*'" + k + "'\\s*,?");
  check('C4.' + k, '透出键 ' + k + ' 是纯投影 v_qual -> ' + k, re.test(block));
}

const acl = (t) => /\b(GRANT|REVOKE)\b/.test(t);
check('C5', '两文件均未写 GRANT/REVOKE（CREATE OR REPLACE 不动 ACL）',
  acl(cand) === false && acl(roll) === false, { cand: acl(cand), roll: acl(roll) });

check('C6', '候选与回退均为 LF 行尾', !/\r/.test(candRaw) && !/\r/.test(rollRaw));

const passed = results.filter((r) => r.pass).length;
console.log('\n== MONTHLY_QUAL_NOTICE_CHECK ' + (passed === results.length ? 'OK' : 'FAILED')
  + ' (' + passed + '/' + results.length + ')');
if (passed !== results.length) process.exit(1);
