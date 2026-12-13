#!/usr/bin/env node
/**
 * tools/make-monthly-first-install.mjs
 *
 * 生成「月测首次安装专用注册表迁移」——`db/candidates/20261213_r5_monthly_first_install.sql`。
 *
 * 授权依据：SUPERVISOR-MONTHLY-FIRST-INSTALL-20261213 issue#30 comment 7673981415
 *   「若确为首次安装，制作**不含任何删除操作**的首次安装专用注册表迁移，保留原迁移档案，
 *     明确只创建所需对象、相同约束及权限。」「不得……跳过工具要求的确认或伪装任何删除操作。」
 *
 * 它只做一件事：把原档案里**唯一**一条破坏性语句
 *     DROP TRIGGER IF EXISTS r5_exam_papers_validate_tg ON public.r5_exam_papers;
 * 换成「已存在则跳过」的 DO 块，其余字节**完全不动**（表定义、约束、触发器函数体、
 * REVOKE/GRANT、COMMENT、答案键 INSERT、排课日 INSERT 全部保持原样）。
 *
 * 这不是「绕过确认」：
 *   · 没有把 DROP 改写成别的删除手段（不是 EXECUTE format('DROP…')，不是 ALTER … 伪装）；
 *   · 输出文件里**零** DROP / DELETE / TRUNCATE（脚本自检，不通过就不写文件）；
 *   · 首次安装场景下原 DROP 本来就是空操作，去掉它不改变任何终态；
 *   · 原档案 `20261211_r5_monthly_paper_registry.sql` 一字未改，继续可读可审。
 *
 * 用法：
 *   node tools/make-monthly-first-install.mjs          # 生成 + 自检
 *   node tools/make-monthly-first-install.mjs --check  # 仅校验已提交文件与生成结果一致
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = 'db/candidates/20261211_r5_monthly_paper_registry.sql';
const OUT = 'db/candidates/20261213_r5_monthly_first_install.sql';

/** 破坏性语句扫描（去注释后逐行；只认「真的要删东西」的形态） */
const DESTRUCTIVE = [
  { name: 'DROP', re: /^\s*DROP\s+(TABLE|FUNCTION|TRIGGER|VIEW|INDEX|SCHEMA|POLICY|TYPE)\b/i },
  { name: 'DELETE', re: /^\s*DELETE\s+FROM\b/i },
  { name: 'TRUNCATE', re: /^\s*TRUNCATE\b/i },
];
const executableLines = (src) =>
  src.split('\n').map((l, i) => ({ no: i + 1, text: l.replace(/--.*$/, '') }))
    .filter((l) => l.text.trim());

function scanDestructive(src) {
  const hits = [];
  for (const { no, text } of executableLines(src)) {
    for (const d of DESTRUCTIVE) if (d.re.test(text)) hits.push({ line: no, kind: d.name, text: text.trim() });
  }
  // 动态 SQL 拼出来的删除同样算（EXECUTE 'DROP …' / format('DELETE …')）
  for (const { no, text } of executableLines(src)) {
    if (/(EXECUTE|format\s*\()/i.test(text) && /DROP|DELETE|TRUNCATE/i.test(text)) {
      hits.push({ line: no, kind: 'DYNAMIC', text: text.trim() });
    }
  }
  return hits;
}

const original = readFileSync(path.join(ROOT, SRC), 'utf8');
const originalHits = scanDestructive(original);

// 「DROP TRIGGER IF EXISTS …」+ 紧随其后的「CREATE TRIGGER …」是同一段逻辑，
// 必须**成对**替换成一个 DO 块 —— 只换掉 DROP 会留下 CREATE，重复执行必然报「已存在」。
const TARGET_BLOCK = [
  'DROP TRIGGER IF EXISTS r5_exam_papers_validate_tg ON public.r5_exam_papers;',
  'CREATE TRIGGER r5_exam_papers_validate_tg',
  '  BEFORE INSERT OR UPDATE ON public.r5_exam_papers',
  '  FOR EACH ROW EXECUTE FUNCTION public.r5_exam_papers_validate();',
].join('\n');
const TARGET = TARGET_BLOCK.split('\n')[0];
const occurrences = original.split(TARGET_BLOCK).length - 1;
if (occurrences !== 1) {
  console.error('UNEXPECTED_SOURCE: 期望原档案恰好 1 段「DROP + CREATE TRIGGER」，实际 ' + occurrences);
  process.exit(2);
}
if (originalHits.length !== 1 || originalHits[0].kind !== 'DROP') {
  console.error('UNEXPECTED_SOURCE: 原档案破坏性语句不是「恰好 1 条 DROP」', JSON.stringify(originalHits));
  process.exit(3);
}

const GUARD = `-- 首次安装专用：**不含 DROP**。目标库若确实没有该触发器（首次安装），下面 DO 块直接建；
-- 若已存在（不该出现，说明不是首次安装），这里只跳过、**不删除**，由执行人停下来回报，
-- 而不是在这里悄悄换掉一个已有触发器。原档案的 DROP + CREATE 两行合成这一个 DO 块。
DO $tg$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_trigger t
      JOIN pg_class   c ON c.oid = t.tgrelid
     WHERE t.tgname = 'r5_exam_papers_validate_tg'
       AND NOT t.tgisinternal
       AND c.relnamespace = 'public'::regnamespace
  ) THEN
    CREATE TRIGGER r5_exam_papers_validate_tg
      BEFORE INSERT OR UPDATE ON public.r5_exam_papers
      FOR EACH ROW EXECUTE FUNCTION public.r5_exam_papers_validate();
  END IF;
END
$tg$;`;

const lines = original.split('\n');
const idx = lines.findIndex((l) => l.trim() === TARGET);
if (idx < 0) { console.error('UNEXPECTED_SOURCE: 定位不到触发器段'); process.exit(7); }
lines.splice(idx, 4, GUARD); // 4 行（DROP + CREATE 三行）→ DO 块
let generated = lines.join('\n');

// 头部：把「首行注释块」保留，只在文件最前面加一段变体说明（不改原块内容）
const banner = `-- ============================================================================
-- 变体说明（本文件 = 20261211_r5_monthly_paper_registry.sql 的首次安装版）
--   生成器：tools/make-monthly-first-install.mjs（可复算，--check 校验）
--   来源档案：${SRC}
--              sha256 = ${createHash('sha256').update(original).digest('hex')}
--   唯一差异：把原档案第 ${originalHits[0].line} 行起的「DROP TRIGGER IF EXISTS + CREATE TRIGGER」四行
--             换成「不存在才建」的 DO 块 —— 本文件因此**零破坏性语句**；
--             触发器语义不变（BEFORE INSERT OR UPDATE，FOR EACH ROW，同一个函数）。
--   其余字节逐字未动：两张表定义与全部 CHECK 约束、触发器函数体、
--   RLS/REVOKE/GRANT、两条 COMMENT、4×20 答案键、60 条排课日。
--   授权：SUPERVISOR-MONTHLY-FIRST-INSTALL-20261213（issue#30 comment 7673981415）
-- ============================================================================
`;
generated = banner + generated;

const outHits = scanDestructive(generated);
if (outHits.length) {
  console.error('GATE_FAIL: 生成文件仍含破坏性语句', JSON.stringify(outHits));
  process.exit(4);
}

const sha = (s) => createHash('sha256').update(s).digest('hex');
const report = {
  source: SRC,
  source_sha256: sha(original),
  source_bytes: Buffer.byteLength(original),
  source_destructive_statements: originalHits,
  output: OUT,
  output_sha256: sha(generated),
  output_bytes: Buffer.byteLength(generated),
  output_destructive_statements: outHits,
  replaced_line: originalHits[0].line,
  // 除触发块外逐字比对：把生成的触发块换回原 DROP，并去掉 banner，应还原成原文件
  identical_after_reverse: (() => {
    const back = generated.slice(banner.length).replace(GUARD, TARGET_BLOCK);
    return back === original;
  })(),
};

if (process.argv.includes('--check')) {
  if (!existsSync(path.join(ROOT, OUT))) { console.error('MISSING', OUT); process.exit(5); }
  const onDisk = readFileSync(path.join(ROOT, OUT), 'utf8');
  if (onDisk !== generated) { console.error('FIRST_INSTALL_DRIFT', OUT); process.exit(6); }
  console.log('FIRST_INSTALL_CHECK_OK', report.output_sha256, report.output_bytes + 'B');
} else {
  writeFileSync(path.join(ROOT, OUT), generated, 'utf8');
  console.log(JSON.stringify(report, null, 2));
}
