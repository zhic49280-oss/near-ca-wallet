'use strict';

/**
 * UI 全局耦合基线：src/app 里对 window.NearCA* / globalThis.NearCA* 的引用只减不增。
 * 目标不是立刻清零（迁移期还有 bridge），而是禁止新增耦合、防止 UI 继续直接摸旧全局。
 *
 * 运行：node scripts/check-ui-globals.js
 * 首次生成/更新基线：node scripts/check-ui-globals.js --write-baseline
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT_DIR, 'src', 'app');
const BASELINE_PATH = path.join(ROOT_DIR, 'docs', 'ui-globals-baseline.json');
const GLOBAL_RE = /\b(?:window|globalThis)\.(NearCA[A-Za-z]*|globalHandlers)\b/g;

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && /\.(js|jsx|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function toRel(absPath) {
  return path.relative(ROOT_DIR, absPath).split(path.sep).join('/');
}

function countGlobals(content) {
  const matches = content.match(GLOBAL_RE);
  return matches ? matches.length : 0;
}

function collect() {
  const counts = {};
  for (const absPath of walk(APP_DIR)) {
    const count = countGlobals(fs.readFileSync(absPath, 'utf8'));
    if (count > 0) counts[toRel(absPath)] = count;
  }
  return counts;
}

function main() {
  const current = collect();
  if (process.argv.includes('--write-baseline')) {
    fs.mkdirSync(path.dirname(BASELINE_PATH), { recursive: true });
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify({
      generatedAt: new Date().toISOString(),
      rule: 'src/app 对 window/globalThis.NearCA* 的引用只减不增',
      files: current
    }, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${path.relative(ROOT_DIR, BASELINE_PATH)} (${Object.keys(current).length} files).`);
    return;
  }

  if (!fs.existsSync(BASELINE_PATH)) {
    console.error('Missing docs/ui-globals-baseline.json. Run `node scripts/check-ui-globals.js --write-baseline` once.');
    process.exit(1);
  }

  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const baseCounts = baseline.files && typeof baseline.files === 'object' ? baseline.files : {};
  const errors = [];

  for (const [file, count] of Object.entries(current)) {
    const base = Number(baseCounts[file] || 0);
    if (count > base) {
      errors.push(`${file}: ${base} -> ${count} NearCA* global references`);
    }
  }

  if (errors.length > 0) {
    console.error('UI global coupling grew. New UI code must go through Domain hooks/bridge, not window.NearCA*.');
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  const total = Object.values(current).reduce((sum, n) => sum + Number(n || 0), 0);
  console.log(`UI globals baseline OK: ${Object.keys(current).length} files, ${total} references (only decreases allowed).`);
}

main();
