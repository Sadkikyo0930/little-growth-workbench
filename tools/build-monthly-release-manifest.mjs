/**
 * tools/build-monthly-release-manifest.mjs —— 「原月测最小发布」清单（SUPERVISOR-SCOPE-CORRECTION-20261213 `7667662145`）
 *
 * 与 tools/build-release-manifest.mjs 的差别**只有范围**，不是另一套算法：
 *   1. 入口集**不含** v6/makeup-assessment.html（独立日课补测页，已按老板纠正撤出发布范围）；
 *   2. 运行时闭包里出现任何「已撤出发布」的文件 → 直接 FAIL（防止清单又悄悄把补测/日卷带回来）；
 *   3. SQL 只保留原月测实际需要的三份：月测试卷注册表 → 课程日覆盖 basis → 成绩 RPC（+各自回滚）；
 *      日卷注册表、周测兜底、碎片派生达标均不在本次发布差异内；
 *   4. 每个条目带 bytes/sha256；`--check` 重新计算并与已提交 JSON 比对。
 *
 * 用法：node tools/build-monthly-release-manifest.mjs [--write|--check]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'docs/v6-monthly-release-manifest-20261213.json');
const BASE_REF = process.env.MANIFEST_BASE || 'main';
const EXCLUDE_DIRS = ['db/isolated/', 'tests/', 'docs/', 'tools/', 'evidence/', 'art-preview/', 'work/'];

/** 老板 2026-12-13 范围纠正：这些文件**不得**出现在原月测发布差异里 */
const RETIRED_FROM_RELEASE = [
  'v6/makeup-assessment.html',
  'v6/r5/makeup-records-client.mjs',
  'v6/cn-daily-supplement.js',
  'v6/english-day-bank.js',
  'db/candidates/20261212_r5_day_paper_registry.sql',
  'db/candidates/20261212_r5_day_paper_registry_rollback.sql',
  'db/candidates/20261211_weekly_paper_fallback.sql',
  'db/candidates/20261211_weekly_paper_fallback_rollback.sql',
  'db/candidates/20261211_fragment_derived_claim.sql',
  'db/candidates/20261211_fragment_derived_claim_rollback.sql',
];

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const readText = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function coreFiles() {
  const sw = readText('v6/sw.js');
  const block = (sw.match(/const CORE_FILES=\[([\s\S]*?)\];/) || [])[1] || '';
  return [...block.matchAll(/'\.\/([^']+)'/g)].map((m) => 'v6/' + m[1]).filter((p) => !p.endsWith('/'));
}

function pageScripts(rel) {
  if (!fs.existsSync(path.join(ROOT, rel))) return [];
  return [...readText(rel).matchAll(/<script[^>]+src="\.\/([^"]+)"/g)].map((m) => 'v6/' + m[1]);
}

function entrySet() {
  const entries = new Set(['v6/sw.js']);
  for (const f of coreFiles()) entries.add(f);
  // 原月测入口页：首页 / 月测中心 / 四科试卷 / 英语月测 / 四科日历 / 成绩页（**不含**补测页）
  const pages = ['v6/index.html', 'v6/monthly-assessment-hub.html', 'v6/monthly-assessment.html',
    'v6/english-monthly-assessment.html', 'v6/november-subject-calendar.html', 'v6/family-grades.html'];
  for (const p of pages) {
    if (!fs.existsSync(path.join(ROOT, p))) continue;
    entries.add(p);
    for (const s of pageScripts(p)) entries.add(s);
  }
  return entries;
}

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const BARE_IMPORT_RE = /(?:^|\n)\s*import\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const DYNAMIC_IMPORT_RE = /import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;

function closure(entries, tracked) {
  const seen = new Set();
  const queue = [...entries];
  while (queue.length) {
    const rel = queue.pop();
    if (seen.has(rel) || !tracked.has(rel)) continue;
    seen.add(rel);
    if (!['.js', '.mjs', '.cjs', '.html'].includes(path.extname(rel).toLowerCase())) continue;
    const src = readText(rel);
    for (const re of [IMPORT_RE, BARE_IMPORT_RE, DYNAMIC_IMPORT_RE]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(src))) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
        if (!target.startsWith('..')) queue.push(target);
      }
    }
  }
  return seen;
}

const tracked = new Set(git('ls-files').split('\n').filter(Boolean));
const runtimeAll = [...closure(entrySet(), tracked)]
  .filter((p) => !EXCLUDE_DIRS.some((d) => p.startsWith(d)))
  .sort();

const changedVsBase = new Set(git('diff', '--name-only', `${BASE_REF}...HEAD`).split('\n').filter(Boolean));
const incremental = runtimeAll.filter((p) => changedVsBase.has(p));

const FIRST_INSTALL = 'db/candidates/20261213_r5_monthly_first_install.sql';
const ARCHIVED_REGISTRY = 'db/candidates/20261211_r5_monthly_paper_registry.sql';
const SQL_ORDER = [
  // SUPERVISOR-MONTHLY-FIRST-INSTALL-20261213（issue#30 comment 7673981415）：
  // 原注册表档案里有 1 条 DROP TRIGGER IF EXISTS，会让「首次安装」被工具确认闸门整体拦下。
  // 因此发布前滚优先用**零破坏性语句**的首次安装变体；原档案保留不删、继续可审。
  fs.existsSync(path.join(ROOT, FIRST_INSTALL)) ? FIRST_INSTALL : ARCHIVED_REGISTRY,
  'db/candidates/20261212_r5_course_day_covered_legacy.sql',
  // SUPERVISOR-1516 `7668048453`：成绩 RPC 换成**纯 monthly** 版本（不建 r5_makeup_grants、
  // 不引用 r5_day_papers / r5_day_paper_key、kind 只接受 monthly）。
  'db/candidates/20261213_r5_monthly_assessment_rpc.sql',
];
const PRE_FORWARD_READONLY = ['db/candidates/20261213_r5_monthly_preflight_ro.sql'];
const SNAPSHOT = ['db/candidates/20261213_r5_monthly_presnapshot.sql'];
// 月测回滚改为「按 run_id 快照 + 条件 DROP」，不再是每份迁移背后的无条件 `*_rollback.sql`
const ROLLBACK_GUARDED = ['db/candidates/20261213_r5_monthly_restore_guarded.sql'];const SUPERSEDED_ROLLBACKS = [
  'db/candidates/20261211_r5_assessment_rpc_rollback.sql',
  'db/candidates/20261211_r5_monthly_paper_registry_rollback.sql',
  'db/candidates/20261212_r5_course_day_covered_legacy_rollback.sql',
];
const forwardSql = SQL_ORDER.filter((p) => fs.existsSync(path.join(ROOT, p)));
const missingSql = [...SQL_ORDER, ...PRE_FORWARD_READONLY, ...SNAPSHOT, ...ROLLBACK_GUARDED]
  .filter((p) => !fs.existsSync(path.join(ROOT, p)));
const rollbackSql = ROLLBACK_GUARDED.slice();

// 回滚安全闸门（静态）：脱离快照的无条件 DROP TABLE / DROP FUNCTION 一律不许出现在发布回滚里。
const unconditionalDrop = [];
for (const rel of rollbackSql) {
  const src = readText(rel).split('\n').map((l) => l.replace(/--.*$/, ''));
  src.forEach((line, i) => {
    if (/\bDROP\s+(TABLE|FUNCTION)\b/i.test(line)
      && !/EXECUTE|format\(/i.test(line)
      && !/^\s*--/.test(line)) {
      unconditionalDrop.push(`${rel}:${i + 1}: ${line.trim()}`);
    }
  });
}

/** 违规检查：闭包/增量里混入已撤出发布范围的文件，或已交付文件仍引用它们 → 一律失败 */
const leakedInClosure = RETIRED_FROM_RELEASE.filter((p) => runtimeAll.includes(p));
const leakedInIncremental = RETIRED_FROM_RELEASE.filter((p) => incremental.includes(p));
const danglingRefs = [];
for (const rel of runtimeAll) {
  if (!['.js', '.mjs', '.cjs', '.html'].includes(path.extname(rel).toLowerCase())) continue;
  const src = readText(rel);
  for (const retired of RETIRED_FROM_RELEASE) {
    const base = path.posix.basename(retired);
    const re = new RegExp("(?:src|href)=[\"']\\./[^\"']*" + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      + "|import\\(\\s*['\"][^'\"]*" + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "['\"]");
    // 注释里的说明文字不算引用；只抓「可执行引用」形态
    if (re.test(src.split('\n').filter((l) => !/^\s*(?:\/\/|\*|\/\*\*)/.test(l)).join('\n'))) {
      danglingRefs.push(rel + ' -> ' + base);
    }
  }
}

/** 前滚 SQL 的「零破坏性语句」门禁：首次安装批次不许出现任何删除类语句 */
const DESTRUCTIVE_STMT = [
  { kind: 'DROP', re: /^\s*DROP\s+(TABLE|FUNCTION|TRIGGER|VIEW|INDEX|SCHEMA|POLICY|TYPE)\b/i },
  { kind: 'DELETE', re: /^\s*DELETE\s+FROM\b/i },
  { kind: 'TRUNCATE', re: /^\s*TRUNCATE\b/i },
];
const destructiveInForward = [];
for (const rel of forwardSql) {
  readText(rel).split('\n').forEach((raw, i) => {
    const text = raw.replace(/--.*$/, '');
    if (!text.trim()) return;
    for (const d of DESTRUCTIVE_STMT) {
      if (d.re.test(text)) destructiveInForward.push(`${rel}:${i + 1}: ${d.kind}: ${text.trim()}`);
    }
    if (/(EXECUTE|format\s*\()/i.test(text) && /DROP|DELETE|TRUNCATE/i.test(text)) {
      destructiveInForward.push(`${rel}:${i + 1}: DYNAMIC: ${text.trim()}`);
    }
  });
}
const firstInstallInfo = fs.existsSync(path.join(ROOT, FIRST_INSTALL))
  ? {
    path: FIRST_INSTALL,
    bytes: fs.statSync(path.join(ROOT, FIRST_INSTALL)).size,
    sha256: sha256(fs.readFileSync(path.join(ROOT, FIRST_INSTALL))),
    generator: 'tools/make-monthly-first-install.mjs',
    archived_original: {
      path: ARCHIVED_REGISTRY,
      bytes: fs.statSync(path.join(ROOT, ARCHIVED_REGISTRY)).size,
      sha256: sha256(fs.readFileSync(path.join(ROOT, ARCHIVED_REGISTRY))),
      destructive_statements: 1,
      note: '原档案保留未改；唯一 DROP TRIGGER IF EXISTS 在首次安装变体中被换成「不存在才建」的 DO 块',
    },
    destructive_statements: destructiveInForward.filter((x) => x.startsWith(FIRST_INSTALL)),
    authority: 'SUPERVISOR-MONTHLY-FIRST-INSTALL-20261213 issue#30 comment 7673981415',
  }
  : null;

const manifest = {
  generated_by: 'tools/build-monthly-release-manifest.mjs',
  scope: 'MONTHLY-ONLY（原四科月底测评 80 题最小发布差异；不含独立日课补测页/题库/迁移）',
  scope_authority: 'SUPERVISOR-SCOPE-CORRECTION-20261213 issue#30 comment 7667662145',
  base_ref: BASE_REF,
  head: git('rev-parse', 'HEAD'),
  scope_note: '增量清单 = 原月测入口的运行时 import 闭包 ∩ 相对 main 的改动；'
    + '补测页/日卷题库/日卷与周测兜底/碎片 DDL 全部不在本次发布范围',
  retired_from_release: RETIRED_FROM_RELEASE,
  incremental_files: incremental.map((p) => ({ path: p, bytes: fs.readFileSync(path.join(ROOT, p)).length, sha256: sha256(fs.readFileSync(path.join(ROOT, p))) })),
  incremental_bytes: incremental.reduce((n, p) => n + fs.statSync(path.join(ROOT, p)).size, 0),
  runtime_closure_count: runtimeAll.length,
  runtime_closure: runtimeAll,
  integrity: { leaked_in_closure: leakedInClosure, leaked_in_incremental: leakedInIncremental, dangling_refs: danglingRefs },
  sql: {
    forward_order: forwardSql,
    pre_forward_readonly: PRE_FORWARD_READONLY,
    snapshot_before_forward: SNAPSHOT,
    rollback_order: rollbackSql,
    superseded_rollbacks: SUPERSEDED_ROLLBACKS,
    missing_files: missingSql,
    unconditional_drop_in_rollback: unconditionalDrop,
    first_install: firstInstallInfo,
    destructive_in_forward: destructiveInForward,
    note: '顺序=月测试卷注册表(表+密钥函数，首次安装用零破坏性变体) → 课程日覆盖 basis → 纯 monthly 成绩 RPC；'
      + '回滚不再是无条件 DROP，而是「预检 → 快照 → 按 run_id 还原 + 条件 DROP」。'
      + '生产执行需老板正式发布授权；本轮不执行任何 DDL。',
  },
};

const mode = process.argv[2];
const bad = leakedInClosure.length || leakedInIncremental.length || danglingRefs.length
  || missingSql.length || unconditionalDrop.length || destructiveInForward.length;

if (mode === '--write') {
  fs.writeFileSync(OUT, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log('WROTE', path.relative(ROOT, OUT));
}
if (mode === '--check') {
  const prior = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  const same = JSON.stringify(prior.incremental_files) === JSON.stringify(manifest.incremental_files);
  if (!same) { console.error('MANIFEST_DRIFT'); process.exit(1); }
  if (prior.head !== manifest.head) console.log('NOTE head 已变（清单内容一致）');
  console.log('MONTHLY_MANIFEST_CHECK_OK', manifest.incremental_files.length, 'files');
}
if (!mode) {
  console.log('runtime_closure', manifest.runtime_closure_count);
  console.log('incremental', manifest.incremental_files.length, 'files', manifest.incremental_bytes, 'bytes');
  for (const f of manifest.incremental_files) console.log('  ', f.bytes, f.path);
}
if (bad) {
  console.error('SCOPE_INTEGRITY_FAIL', JSON.stringify({
    leakedInClosure, leakedInIncremental, danglingRefs, missingSql, unconditionalDrop, destructiveInForward,
  }, null, 1));
  if (mode !== '--write') process.exit(1);
}
