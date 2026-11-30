'use strict';

/**
 * B5 文件体积门禁（单文件职责的机械底线）。
 *
 * 规则：
 * - 新分层 src/{app,domain,chains,infra} 源码：硬上限 600 行（超过直接失败），目标 300 行（超过只警告）。
 * - src/parts legacy 分片：单文件硬上限 60KB（61440 bytes），超过直接失败。
 * - 生成文件不参与检查（index.html、拼接产物 src/*.js、src/framework-ui.js、src/jsqr-lazy.js）。
 * - 存量豁免（grandfather）锁死在 APPROVED_GRANDFATHERED 常量里：只有门禁落地时已存在的两条，
 *   允许减少行数或删除条目，禁止新增路径、禁止提高行数。docs/file-size-baseline.json 只是可读记录，
 *   必须是审批集合的子集；往 JSON 里加一条新文件直接失败。
 *
 * 运行：node scripts/check-file-size.js（已接入 npm run check 的 check:file-size）
 * 不提供自动写基线的开关；放宽上限必须改常量并走审查。
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const BASELINE_PATH = path.join(ROOT_DIR, 'docs', 'file-size-baseline.json');

const LAYER_DIRS = ['src/app', 'src/domain', 'src/chains', 'src/infra'];
// 新代码会逐步加 TypeScript（docs/ARCHITECTURE.md），.ts/.tsx/.mts/.cts 同样受 600 行硬上限约束。
const LAYER_SOURCE_RE = /\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/;
const PARTS_DIR = 'src/parts';
const LAYER_HARD_LIMIT_LINES = 600;
const LAYER_WARN_LINES = 300;
const PARTS_HARD_LIMIT_BYTES = 60 * 1024;

/**
 * 已审批的存量超大文件（frozen 常量）：门禁落地时只有这两个文件超 600 行。
 * - 允许减少行数上限、允许删除条目（拆分完成后）；
 * - 禁止新增路径（新文件必须 <= 600 行）、禁止提高行数（不能靠改基线放松门禁）。
 */
const APPROVED_GRANDFATHERED = Object.freeze(
  new Map([
    ['src/app/sheets/ToolsAndChainSheets.jsx', 665],
    ['src/app/views/PerpsView.jsx', 604]
  ])
);

/** build 产物：即使落在被扫描目录内也不检查。 */
const GENERATED_FILES = new Set(
  [
    'index.html',
    'src/chain-contracts.js',
    'src/crypto-engine.js',
    'src/framework-ui.js',
    'src/infra.js',
    'src/jsqr-lazy.js',
    'src/near-intents.js',
    'src/state.js',
    'src/token-registry.js',
    'src/ui-controller.js'
  ].map((p) => p.toLowerCase())
);

function walk(dirAbs, filter) {
  const out = [];
  if (!fs.existsSync(dirAbs)) return out;
  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, filter));
    else if (entry.isFile() && filter(entry.name)) out.push(full);
  }
  return out;
}

function countLines(content) {
  // 与 scripts/check-legacy-freeze.js 保持同一口径（末尾换行算一行）。
  return content.split(/\r?\n/).length;
}

/**
 * 校验 docs/file-size-baseline.json 的内容。
 * 纯函数（便于单元测试）：返回 { errors, map }，不打印、不退出。
 *
 * 硬约束：
 * - 每条必须有 file / lines（正整数）/ reason；
 * - file 必须在 APPROVED_GRANDFATHERED 里（禁止新增豁免路径）；
 * - lines 必须 <= 已审批上限（禁止抬高上限）；
 * - 不允许重复条目。
 */
function validateBaselineEntries(parsed, approved = APPROVED_GRANDFATHERED) {
  const rawEntries = parsed && Array.isArray(parsed.entries) ? parsed.entries : null;
  if (!rawEntries) {
    return { errors: ['baseline must be a JSON object with an "entries" array'], map: new Map() };
  }

  const errors = [];
  const map = new Map();

  rawEntries.forEach((entry, index) => {
    const where = `entries[${index}]`;
    const problems = [];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${where}: must be an object with file/lines/reason`);
      return;
    }
    if (typeof entry.file !== 'string' || entry.file.trim() === '') {
      problems.push('file must be a non-empty repo-relative path');
    }
    if (!Number.isInteger(entry.lines) || entry.lines < 1) {
      problems.push(`lines must be a positive integer (got ${JSON.stringify(entry.lines)})`);
    }
    if (typeof entry.reason !== 'string' || entry.reason.trim() === '') {
      problems.push('reason is required');
    }
    if (problems.length > 0) {
      errors.push(`${where}: ${problems.join('; ')}`);
      return;
    }

    const cap = approved.get(entry.file);
    if (cap === undefined) {
      errors.push(
        `${where}: ${entry.file} is NOT an approved grandfathered file — new files must stay under ` +
          `${LAYER_HARD_LIMIT_LINES} lines, baseline cannot be expanded`
      );
      return;
    }
    if (entry.lines > cap) {
      errors.push(
        `${where}: ${entry.file} lines ${entry.lines} exceeds the approved cap ${cap} — ` +
          'baseline cannot raise limits'
      );
      return;
    }
    if (map.has(entry.file)) {
      errors.push(`${where}: duplicate baseline entry ${entry.file}`);
      return;
    }
    map.set(entry.file, entry);
  });

  return { errors, map };
}

function loadBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) {
    console.error(
      'Missing docs/file-size-baseline.json. It must exist (entries: [] when no file exceeds the limits).'
    );
    process.exit(1);
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  } catch (err) {
    console.error(`Cannot parse docs/file-size-baseline.json: ${err.message}`);
    process.exit(1);
  }
  const result = validateBaselineEntries(parsed);
  if (result.errors.length > 0) {
    console.error('docs/file-size-baseline.json is invalid:');
    for (const err of result.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  return result.map;
}

/**
 * 扫描新分层源码，返回 { files, errors, warnings, seenBaseline }（不打印、不退出，便于行为测试）。
 * options.rootDir 可指向临时目录，让测试用真实文件验证 .ts/.tsx 等扩展名是否参与门禁。
 */
function scanLayers({
  rootDir = ROOT_DIR,
  baseline = new Map(),
  approved = APPROVED_GRANDFATHERED,
  hardLimit = LAYER_HARD_LIMIT_LINES,
  warnLimit = LAYER_WARN_LINES,
  sourceRe = LAYER_SOURCE_RE
} = {}) {
  const errors = [];
  const warnings = [];
  const files = [];
  const seenBaseline = new Set();

  for (const dir of LAYER_DIRS) {
    const found = walk(path.join(rootDir, dir), (name) => sourceRe.test(name));
    for (const absPath of found) {
      const relPath = path.relative(rootDir, absPath).split(path.sep).join('/');
      if (GENERATED_FILES.has(relPath.toLowerCase())) continue;
      files.push(relPath);
      const lines = countLines(fs.readFileSync(absPath, 'utf8'));
      const cap = approved.get(relPath);
      const entry = baseline.get(relPath);

      if (lines > hardLimit) {
        if (cap === undefined) {
          errors.push(
            `${relPath}: ${lines} lines exceeds the ${hardLimit}-line hard limit; ` +
              'split into focused modules (no new baseline entries allowed)'
          );
          continue;
        }
        if (lines > cap) {
          errors.push(
            `${relPath}: ${lines} lines exceeds the approved grandfather cap ${cap} (file must not grow)`
          );
          continue;
        }
        if (!entry) {
          errors.push(
            `${relPath}: ${lines} lines is over the hard limit but its baseline entry is missing ` +
              `(keep it frozen at <= ${cap} lines until split)`
          );
          continue;
        }
        if (lines > Number(entry.lines)) {
          errors.push(
            `${relPath}: ${lines} lines > baseline ${entry.lines} (grandfathered file must not grow)`
          );
          continue;
        }
        seenBaseline.add(relPath);
        warnings.push(`${relPath}: ${lines} lines (grandfathered debt, cap ${cap}; split it)`);
        continue;
      }

      if (entry) {
        // 已降到硬上限内的文件必须删除基线条目，否则基线变成永久放行。
        seenBaseline.add(relPath);
        errors.push(`${relPath}: now ${lines} lines (<= ${hardLimit}); prune its baseline entry`);
        continue;
      }

      if (lines > warnLimit) {
        warnings.push(`${relPath}: ${lines} lines (target ${warnLimit} lines, hard ${hardLimit})`);
      }
    }
  }

  return { files, errors, warnings, seenBaseline };
}

/** legacy 分片扫描：单文件硬上限（默认 60KB）。返回 { files, errors }。 */
function scanParts({ rootDir = ROOT_DIR, limit = PARTS_HARD_LIMIT_BYTES } = {}) {
  const errors = [];
  const files = [];
  for (const absPath of walk(path.join(rootDir, PARTS_DIR), () => true)) {
    const relPath = path.relative(rootDir, absPath).split(path.sep).join('/');
    if (GENERATED_FILES.has(relPath.toLowerCase())) continue;
    files.push(relPath);
    const bytes = fs.statSync(absPath).size;
    if (bytes > limit) {
      errors.push(
        `${relPath}: ${(bytes / 1024).toFixed(1)}KB exceeds ${limit / 1024}KB ` +
          'legacy shard hard limit; split the fragment'
      );
    }
  }
  return { files, errors };
}

function main() {
  const baseline = loadBaseline();
  const layers = scanLayers({ baseline });
  const parts = scanParts();
  const errors = [...layers.errors, ...parts.errors];
  const warnings = layers.warnings;

  for (const file of baseline.keys()) {
    if (!layers.seenBaseline.has(file)) {
      errors.push(`stale baseline entry (prune it): ${file}`);
    }
  }

  for (const warning of warnings) console.warn(`  warn: ${warning}`);

  if (errors.length > 0) {
    console.error(`File size gate failed: ${errors.length} problem(s).`);
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  console.log(
    `File size gate OK: ${LAYER_DIRS.length} layer dirs (hard ${LAYER_HARD_LIMIT_LINES} / warn ` +
      `${LAYER_WARN_LINES} lines), ${parts.files.length} legacy shard(s) (hard ` +
      `${PARTS_HARD_LIMIT_BYTES / 1024}KB), ${baseline.size}/${APPROVED_GRANDFATHERED.size} approved ` +
      `grandfathered file(s) baselined, ${warnings.length} warning(s).`
  );
}

if (require.main === module) {
  main();
}

module.exports = {
  APPROVED_GRANDFATHERED,
  LAYER_DIRS,
  LAYER_HARD_LIMIT_LINES,
  LAYER_SOURCE_RE,
  LAYER_WARN_LINES,
  PARTS_HARD_LIMIT_BYTES,
  countLines,
  scanLayers,
  scanParts,
  validateBaselineEntries,
  main
};
