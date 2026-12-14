/**
 * 生成 db/candidates/20261214_r5_course_day_binding_rollback.sql
 * 做法：从现网等价的 20261214_r5_subject_alias_fix.sql 里**逐字**取出 basis / qualification
 * 两个函数块，加上 DROP 掉本轮新增的 5 参数重载 ⇒ 回退后与现网定义逐字一致。
 * 用法：node tools/make-course-day-binding-rollback.mjs [--check]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = 'db/candidates/20261214_r5_subject_alias_fix.sql';
const OUT = 'db/candidates/20261214_r5_course_day_binding_rollback.sql';

const text = fs.readFileSync(path.join(ROOT, SRC), 'utf8');

function block(sig) {
  const start = text.indexOf(sig);
  if (start < 0) throw new Error('signature not found: ' + sig);
  const end = text.indexOf('$function$;', start);
  if (end < 0) throw new Error('end not found: ' + sig);
  return text.slice(start, end + '$function$;'.length);
}

const basis = block('CREATE OR REPLACE FUNCTION public.r5_course_day_covered_basis(');
const qual = block('CREATE OR REPLACE FUNCTION public.r5_month_course_qualification(');

const out = `-- AGO-WB-REAL-002 / COURSE-DAY-BINDING 回退（生成物，勿手改：tools/make-course-day-binding-rollback.mjs）
-- 幂等：重复执行结果相同。
-- 回退内容：
--   1) DROP 本轮新增的 r5_child_complete_course(text,text,integer,text,text) 5 参数重载
--      （4 参数 v1 从未被替换，仍在位，DROP 后即恢复原行为）；
--   2) r5_course_day_covered_basis / r5_month_course_qualification 逐字退回
--      20261214_r5_subject_alias_fix.sql 的定义（去掉 'chinese' 别名与 COURSE_PROGRESS 口径）。
-- 回退不动任何业务行：不 DELETE / 不 UPDATE growth_learning_records。

DROP FUNCTION IF EXISTS public.r5_child_complete_course(text, text, integer, text, text);

${basis}

${qual}

REVOKE ALL ON FUNCTION public.r5_course_day_covered_basis(text, text, text, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_course_day_covered_basis(text, text, text, int) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.r5_month_course_qualification(text, text, text) FROM anon, authenticated;
`;

const abs = path.join(ROOT, OUT);
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
  if (cur !== out) { console.error('ROLLBACK_CHECK_FAIL'); process.exit(1); }
  console.log('ROLLBACK_CHECK_OK', out.length, 'chars');
} else {
  fs.writeFileSync(abs, out);
  console.log('WROTE', OUT, out.length, 'chars');
}
