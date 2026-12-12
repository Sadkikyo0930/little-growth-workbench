/**
 * tools/build-release-manifest.mjs —— 生成「最小发布清单」与「SQL 执行顺序/回滚」清单
 *
 * 依据 M80-NO-REPEAT-OWNER `7643389344`：
 *   「提交最小发布清单、准确SHA、SQL顺序与回滚方案、生产只读兼容性及6项失败的真实发布影响」
 *
 * 口径（避免上一轮「规则写对、生成时漏文件」的问题）：
 *   1. **入口集** = sw.js 的 CORE_FILES ∪ 三个测评页/中心页/入口页的 <script src> ∪ 月测 hub 页面；
 *   2. **闭包** = 从入口集出发递归解析静态 `import ... from './x'`（含 .js/.mjs）；
 *   3. **运行时集** = 闭包 ∩ `git ls-files`，并排除 db/isolated、tests、docs、tools、evidence、art-preview；
 *   4. **增量清单** = 运行时集 ∩ `git diff --name-only <base>`（= 相对 main 的真实改动），
 *      —— 发布时只需要传这些；其余文件线上版本已存在且未变。
 *   5. 每个条目记录 bytes 与 sha256；`--check` 重新计算并与已提交 JSON 比对（防漂移）。
 *
 * 用法：
 *   node tools/build-release-manifest.mjs            # 打印统计
 *   node tools/build-release-manifest.mjs --write     # 写 docs/v6-release-manifest-20261212.json
 *   node tools/build-release-manifest.mjs --check     # 与已提交 JSON 逐字节比对
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'docs/v6-release-manifest-20261212.json');
const BASE_REF = process.env.MANIFEST_BASE || 'main';
const EXCLUDE_DIRS = ['db/isolated/', 'tests/', 'docs/', 'tools/', 'evidence/', 'art-preview/', 'work/'];

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function readText(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

/** sw.js 的 CORE_FILES（'./x' 相对 v6/） */
function coreFiles() {
  const sw = readText('v6/sw.js');
  const block = (sw.match(/const CORE_FILES=\[([\s\S]*?)\];/) || [])[1] || '';
  return [...block.matchAll(/'\.\/([^']+)'/g)]
    .map((m) => 'v6/' + m[1])
    .filter((p) => !p.endsWith('/'));   // './' 是导航根，不是文件
}

/** 页面里 <script src="./x">（相对 v6/） */
function pageScripts(rel) {
  const html = readText(rel);
  return [...html.matchAll(/<script[^>]+src="\.\/([^"]+)"/g)].map((m) => 'v6/' + m[1]);
}

function entrySet() {
  const entries = new Set(['v6/sw.js']);
  for (const f of coreFiles()) entries.add(f);
  const pages = [
    'v6/monthly-assessment.html', 'v6/english-monthly-assessment.html', 'v6/makeup-assessment.html',
    'v6/monthly-assessment-hub.html', 'v6/index.html', 'v6/family-grades.html',
  ];
  for (const p of pages) {
    if (!fs.existsSync(path.join(ROOT, p))) continue;
    entries.add(p);
    for (const s of pageScripts(p)) entries.add(s);
  }
  return entries;
}

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const BARE_IMPORT_RE = /(?:^|\n)\s*import\s*['"](\.{1,2}\/[^'"]+)['"]/g;
// 动态 import：本轮实测漏项来源（monthly-flow-*.mjs 只被测评页 `await import(...)` 引用）
const DYNAMIC_IMPORT_RE = /import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;

/** 从入口集做静态 import 闭包（只跟相对路径，且必须是仓库内已跟踪文件） */
function closure(entries, tracked) {
  const seen = new Set();
  const queue = [...entries];
  while (queue.length) {
    const rel = queue.pop();
    if (seen.has(rel) || !tracked.has(rel)) continue;
    seen.add(rel);
    const ext = path.extname(rel).toLowerCase();
    // 页面里的**内联 module script** 也会 import 相对模块（本轮实测：三个测评页与 hub 页
    // 在内联 <script type="module"> 里 import monthly-flow-*.mjs，只按外部 src 收集会漏发布）。
    if (!['.js', '.mjs', '.cjs', '.html'].includes(ext)) continue;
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

function fileInfo(rel) {
  const buf = fs.readFileSync(path.join(ROOT, rel));
  return { path: rel, bytes: buf.length, sha256: sha256(buf) };
}

const tracked = new Set(git('ls-files').split('\n').filter(Boolean));
const runtimeAll = [...closure(entrySet(), tracked)]
  .filter((p) => !EXCLUDE_DIRS.some((d) => p.startsWith(d)))
  .sort();

const changedVsBase = new Set(git('diff', '--name-only', `${BASE_REF}...HEAD`).split('\n').filter(Boolean));
const incremental = runtimeAll.filter((p) => changedVsBase.has(p));

/**
 * 发布顺序**显式写死**，不按文件名排序：文件名排序恰好把「成绩 RPC」排在「日卷注册表」之前，
 * 而 RPC 的 makeup 分支调用 `r5_day_paper_key(...)`，先建 RPC 会在调用期报 undefined_function。
 * 依赖：月测注册表(表+密钥函数) → 日卷注册表(表+密钥函数) → 周测兜底(独立) → 成绩 RPC → 碎片达标派生。
 */
const SQL_ORDER = [
  'db/candidates/20261211_r5_monthly_paper_registry.sql',
  'db/candidates/20261212_r5_day_paper_registry.sql',
  'db/candidates/20261211_weekly_paper_fallback.sql',
  'db/candidates/20261211_r5_assessment_rpc.sql',
  'db/candidates/20261211_fragment_derived_claim.sql',
];
const forwardSql = SQL_ORDER.filter((p) => fs.existsSync(path.join(ROOT, p)));
const missingSql = SQL_ORDER.filter((p) => !fs.existsSync(path.join(ROOT, p)));
/** 回滚 = 发布顺序的严格逆序，且每个前滚必须有自己的 rollback 文件（缺失即报错，不留半个不可回滚的发布） */
const rollbackSql = [...forwardSql].reverse().map((p) => p.replace(/\.sql$/, '_rollback.sql'));
const missingRollback = rollbackSql.filter((p) => !fs.existsSync(path.join(ROOT, p)));

const manifest = {
  generated_by: 'tools/build-release-manifest.mjs',
  base_ref: BASE_REF,
  head: git('rev-parse', 'HEAD'),
  scope_note: '增量清单 = 运行时 import 闭包 ∩ 相对 main 的改动；db/isolated、tests、docs、tools、evidence 不入发布',
  incremental_files: incremental.map(fileInfo),
  incremental_bytes: incremental.reduce((n, p) => n + fs.statSync(path.join(ROOT, p)).size, 0),
  runtime_closure_count: runtimeAll.length,
  runtime_closure: runtimeAll.map(fileInfo),
  sql: {
    forward_order: forwardSql,
    rollback_order: rollbackSql,
    missing_forward: missingSql,
    missing_rollback: missingRollback,
    note: '顺序=月测注册表 → 日卷注册表 → 周测兜底 → 成绩 RPC → 碎片派生达标；回滚为严格逆序。'
      + '生产执行需老板正式发布授权，本轮不执行任何 DDL。',
  },
};

const mode = process.argv[2];
if (mode === '--write') {
  fs.writeFileSync(OUT, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log('WROTE', path.relative(ROOT, OUT));
}
if (missingSql.length || missingRollback.length) {
  console.error('SQL_INCOMPLETE', JSON.stringify({ missingSql, missingRollback }));
  if (mode === '--check') process.exit(1);
}
if (mode === '--check') {
  const prior = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  const a = JSON.stringify(prior.incremental_files);
  const b = JSON.stringify(manifest.incremental_files);
  if (a !== b) { console.error('MANIFEST_DRIFT'); process.exit(1); }
  if (prior.head !== manifest.head) console.log('NOTE head 变了（清单文件内容一致）');
  console.log('MANIFEST_CHECK_OK', manifest.incremental_files.length, 'files');
}
if (!mode) {
  console.log('runtime_closure', manifest.runtime_closure_count);
  console.log('incremental', manifest.incremental_files.length, 'files', manifest.incremental_bytes, 'bytes');
  for (const f of manifest.incremental_files) console.log('  ', f.bytes, f.path);
}
