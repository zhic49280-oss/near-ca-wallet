'use strict';

/**
 * B5 文件体积门禁（单文件职责的机械底线）。
 *
 * 规则：
 * - 新分层 src/{app,domain,chains,infra} 源码：硬上限 600 行（超过直接失败），目标 300 行（超过只警告）。
 * - src/parts legacy 分片：单文件硬上限 60KB（61440 bytes），超过直接失败。
 * - 生成文件不参与检查（index.html、拼接产物 src/*.js、src/framework-ui.js、src/jsqr-lazy.js）。
 * - docs/file-size-baseline.json 只记录门禁落地时已超 600 行的存量文件（grandfather），
 *   存量文件行数只能持平或变小；一旦降到 600 行以内，基线条目必须删除（只减不增）。
 *
 * 运行：node scripts/check-file-size.js（已接入 npm run check 的 check:file-size）
 * 不提供自动写基线的开关：放宽上限必须人工改 docs/file-size-baseline.json 并走审查。
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const BASELINE_PATH = path.join(ROOT_DIR, 'docs', 'file-size-baseline.json');

const LAYER_DIRS = ['src/app', 'src/domain', 'src/chains', 'src/infra'];
const LAYER_SOURCE_RE = /\.(js|jsx|mjs|cjs)$/;
const PARTS_DIR = 'src/parts';
const LAYER_HARD_LIMIT_LINES = 600;
const LAYER_WARN_LINES = 300;
const PARTS_HARD_LIMIT_BYTES = 60 * 1024;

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

function toRel(absPath) {
  return path.relative(ROOT_DIR, absPath).split(path.sep).join('/');
}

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

function loadBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) {
    console.error(
      'Missing docs/file-size-baseline.json. It must exist (entries: [] when no file exceeds the limits).'
    );
    process.exit(1);
  }
  const parsed = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
  for (const entry of entries) {
    if (!entry || !entry.file || !Number.isFinite(Number(entry.lines)) || !entry.reason) {
      console.error(
        'docs/file-size-baseline.json: every entry needs file / lines / reason (grandfathered files only).'
      );
      process.exit(1);
    }
  }
  return new Map(entries.map((entry) => [entry.file, entry]));
}

function main() {
  const baseline = loadBaseline();
  const errors = [];
  const warnings = [];
  const seenBaseline = new Set();

  for (const dir of LAYER_DIRS) {
    const files = walk(
      path.join(ROOT_DIR, dir),
      (name) => LAYER_SOURCE_RE.test(name) && !GENERATED_FILES.has(`${dir}/${name}`.toLowerCase())
    );
    for (const absPath of files) {
      const relPath = toRel(absPath);
      if (GENERATED_FILES.has(relPath.toLowerCase())) continue;
      const lines = countLines(fs.readFileSync(absPath, 'utf8'));
      const grandfathered = baseline.get(relPath);

      if (grandfathered) {
        seenBaseline.add(relPath);
        const allowed = Number(grandfathered.lines);
        if (lines > allowed) {
          errors.push(
            `${relPath}: ${lines} lines > baseline ${allowed} (grandfathered file must not grow)`
          );
        } else if (lines <= LAYER_HARD_LIMIT_LINES) {
          errors.push(
            `${relPath}: now ${lines} lines (<= ${LAYER_HARD_LIMIT_LINES}); prune its baseline entry`
          );
        } else if (lines > LAYER_WARN_LINES) {
          warnings.push(`${relPath}: ${lines} lines (baselined debt, split it)`);
        }
        continue;
      }

      if (lines > LAYER_HARD_LIMIT_LINES) {
        errors.push(
          `${relPath}: ${lines} lines exceeds the ${LAYER_HARD_LIMIT_LINES}-line hard limit; ` +
            'split into focused modules (no new baseline entries allowed)'
        );
      } else if (lines > LAYER_WARN_LINES) {
        warnings.push(
          `${relPath}: ${lines} lines (target ${LAYER_WARN_LINES} lines, hard ${LAYER_HARD_LIMIT_LINES})`
        );
      }
    }
  }

  // legacy 分片：单文件硬上限 60KB。
  const partsRoot = path.join(ROOT_DIR, PARTS_DIR);
  const partFiles = walk(partsRoot, () => true);
  for (const absPath of partFiles) {
    const relPath = toRel(absPath);
    if (GENERATED_FILES.has(relPath.toLowerCase())) continue;
    const bytes = fs.statSync(absPath).size;
    if (bytes > PARTS_HARD_LIMIT_BYTES) {
      errors.push(
        `${relPath}: ${(bytes / 1024).toFixed(1)}KB exceeds ${PARTS_HARD_LIMIT_BYTES / 1024}KB ` +
          'legacy shard hard limit; split the fragment'
      );
    }
  }

  for (const entry of baseline.values()) {
    if (!seenBaseline.has(entry.file)) {
      errors.push(`stale baseline entry (prune it): ${entry.file}`);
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
      `${LAYER_WARN_LINES} lines), ${partFiles.length} legacy shard(s) (hard ` +
      `${PARTS_HARD_LIMIT_BYTES / 1024}KB), ${baseline.size} grandfathered file(s), ` +
      `${warnings.length} warning(s).`
  );
}

main();
