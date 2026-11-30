'use strict';

/**
 * Legacy freeze：禁止在 src/parts 里继续新增代码。
 * 基线来自 docs/legacy-freeze-baseline.json（与 inventory 报告分离，避免 npm run inventory 自动放宽）。
 * 规则：
 * - 已存在的分片可以变小（迁移/删除），不能变大；
 * - 不允许新增 .part.js 分片；
 * - 文件被删除是允许的（迁移完成的正常结果）。
 *
 * 运行：node scripts/check-legacy-freeze.js
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const PARTS_DIR = path.join(ROOT_DIR, 'src', 'parts');
const BASELINE_PATH = path.join(ROOT_DIR, 'docs', 'legacy-freeze-baseline.json');

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && entry.name.endsWith('.part.js')) out.push(full);
  }
  return out;
}

function toRel(absPath) {
  return path.relative(ROOT_DIR, absPath).split(path.sep).join('/');
}

function lineCount(content) {
  return content.split(/\r?\n/).length;
}

function main() {
  const current = walk(PARTS_DIR).map((absPath) => {
    const relPath = toRel(absPath);
    return { path: relPath, lines: lineCount(fs.readFileSync(absPath, 'utf8')) };
  });

  if (process.argv.includes('--update-baseline')) {
    const payload = {
      generatedAt: new Date().toISOString(),
      totalLines: current.reduce((sum, f) => sum + f.lines, 0),
      files: current
    };
    fs.writeFileSync(BASELINE_PATH, JSON.stringify(payload, null, 2) + '\n');
    console.log(`Legacy freeze baseline updated: ${current.length} fragments, ${payload.totalLines} lines.`);
    return;
  }

  if (!fs.existsSync(BASELINE_PATH)) {
    console.error('Missing docs/legacy-freeze-baseline.json. Run `node scripts/check-legacy-freeze.js --update-baseline` first.');
    process.exit(1);
  }

  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const baseLines = new Map();
  for (const file of Array.isArray(baseline.files) ? baseline.files : []) {
    if (file && file.path) baseLines.set(file.path, Number(file.lines) || 0);
  }
  if (baseLines.size === 0) {
    console.error('Baseline contains no files; refusing to pass.');
    process.exit(1);
  }

  const errors = [];
  for (const file of current) {
    const base = baseLines.get(file.path);
    if (base === undefined) {
      errors.push(`new legacy fragment: ${file.path} (${file.lines} lines)`);
    } else if (file.lines > base) {
      errors.push(`legacy fragment grew: ${file.path} ${base} -> ${file.lines} lines`);
    }
  }

  if (errors.length > 0) {
    console.error('Legacy freeze failed: src/parts must only shrink. Move new code to src/app|domain|chains|infra.');
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  const currentLines = current.reduce((sum, f) => sum + f.lines, 0);
  console.log(`Legacy freeze OK: ${current.length} fragments, ${currentLines} lines (baseline ${baseline.totalLines || 'unknown'}).`);
}

main();
