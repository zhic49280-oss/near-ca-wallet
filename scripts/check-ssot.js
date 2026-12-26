'use strict';

/**
 * 架构单源（SSOT）门禁：只减不增的重复/魔法数字基线。
 *
 * 检查项：
 * 1. duplicateConst：同一导出的常量名在 >1 个源码文件里重复定义（基线只减不增）；
 * 2. duplicateFn：同一导出函数名在 >1 个源码文件里重复定义（基线只减不增，薄 delegate 逐步收口）；
 * 3. duplicateAssetIds：核心资产 ID 字符串在 >1 个源码文件里重复出现（基线只减不增）；
 * 4. duplicateUrls：同一 URL 在 >1 个源码文件里重复出现（基线只减不增）；
 * 5. feeLiterals：调用点直接写死 appFeeBps 数字，或 owner 之外定义 *_FEE_BPS = 数字（基线必须为空）。
 * 6. sharedBoundary：src/shared 只能引用 src/shared 内部模块（保持纯数据内核）。
 *
 * 运行：node scripts/check-ssot.js（npm run check:ssot）
 *   初始化只读打印基线：node scripts/check-ssot.js --print-baseline
 * 不提供自动写基线入口：基线只能逐项删除，新增条目必须走代码审查。
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const BASELINE_PATH = path.join(__dirname, 'ssot-baseline.json');
const LAYER_DIRS = ['src/app', 'src/domain', 'src/chains', 'src/infra', 'src/shared'];
const SOURCE_EXT_RE = /\.(ts|tsx|mjs|js|jsx)$/;
const GENERATED_NAMES = new Set(['app-bundle.js', 'app-main.js', 'jsqr-lazy.js']);
const FEE_OWNER = 'src/shared/fees.ts';

function walk(dirAbs, out = []) {
  if (!fs.existsSync(dirAbs)) return out;
  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'chunks' || entry.name === 'node_modules') continue;
      walk(full, out);
    } else if (entry.isFile() && SOURCE_EXT_RE.test(entry.name) && !GENERATED_NAMES.has(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function isCommentLine(line) {
  return /^\s*(\/\/|\*|\/\*)/.test(line);
}

function collectSourceFiles() {
  const out = [];
  for (const dir of LAYER_DIRS) {
    for (const abs of walk(path.join(ROOT_DIR, dir))) {
      out.push({ abs, rel: path.relative(ROOT_DIR, abs).split(path.sep).join('/') });
    }
  }
  return out;
}

function scanCurrent() {
  const files = collectSourceFiles();
  const constDefs = new Map(); // name -> Set(files)
  const fnDefs = new Map();
  const assetFiles = new Map();
  const urlFiles = new Map();
  const feeLiterals = [];
  const sharedBoundary = [];

  const exportConstRe = /^\s*export\s+const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=/gm;
  const exportFnRe = /^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm;
  const assetRe = /(?:1cs_v1|nep141|nep245):[A-Za-z0-9._://-]+/g;
  const urlRe = /https?:\/\/[^\s"'`)]+/g;
  const appFeeRe = /\bappFeeBps\s*[:=]\s*(-?\d+(?:\.\d+)?)\b/g;
  const feeConstRe = /^\s*(?:export\s+)?const\s+([A-Z0-9_]*FEE_BPS)\s*(?::[^=]+)?=\s*(-?\d+(?:\.\d+)?)\b/gm;

  for (const { abs, rel } of files) {
    const text = fs.readFileSync(abs, 'utf8');
    const code = text;

    for (const m of code.matchAll(exportConstRe)) {
      if (!constDefs.has(m[1])) constDefs.set(m[1], new Set());
      constDefs.get(m[1]).add(rel);
    }
    for (const m of code.matchAll(exportFnRe)) {
      if (!fnDefs.has(m[1])) fnDefs.set(m[1], new Set());
      fnDefs.get(m[1]).add(rel);
    }
    for (const m of code.matchAll(assetRe)) {
      const id = m[0].replace(/[.,;'"`]+$/, '');
      if (id.length < 8) continue;
      if (!assetFiles.has(id)) assetFiles.set(id, new Set());
      assetFiles.get(id).add(rel);
    }
    for (const m of code.matchAll(urlRe)) {
      const url = m[0].replace(/[.,;'"`]+$/, '');
      if (url.length < 8) continue;
      if (!urlFiles.has(url)) urlFiles.set(url, new Set());
      urlFiles.get(url).add(rel);
    }

    // 费率字面量：调用点 appFeeBps 必须引用单源变量；*_FEE_BPS 只能在 shared/fees.ts 定义数值。
    const lines = code.split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (isCommentLine(line)) return;
      for (const m of line.matchAll(appFeeRe)) {
        feeLiterals.push(`${rel}:${idx + 1}:appFeeBps literal ${m[1]}`);
      }
      if (rel !== FEE_OWNER) {
        for (const m of line.matchAll(feeConstRe)) {
          feeLiterals.push(`${rel}:${idx + 1}:${m[1]} = ${m[2]}`);
        }
      }
    });

    if (rel.startsWith('src/shared/')) {
      const importRe = /\b(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g;
      for (const m of code.matchAll(importRe)) {
        const spec = m[1] || m[2] || '';
        if (!spec.startsWith('.')) {
          sharedBoundary.push(`${rel}: external import '${spec}' not allowed in src/shared`);
          continue;
        }
        const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
        if (!resolved.startsWith('src/shared/')) {
          sharedBoundary.push(`${rel}: import '${spec}' escapes src/shared`);
        }
      }
    }
  }

  const mapCounts = (map) => {
    const out = {};
    for (const [key, set] of [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (set.size > 1) out[key] = set.size;
    }
    return out;
  };

  return {
    duplicateConst: mapCounts(constDefs),
    duplicateFn: mapCounts(fnDefs),
    duplicateAssetIds: mapCounts(assetFiles),
    duplicateUrls: mapCounts(urlFiles),
    feeLiterals: [...new Set(feeLiterals)].sort(),
    sharedBoundary: [...new Set(sharedBoundary)].sort()
  };
}

function readBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  } catch (err) {
    return { __invalid: err.message };
  }
}

function compareCountMap(label, actual, allowed, errors) {
  const base = allowed && typeof allowed === 'object' && !Array.isArray(allowed) ? allowed : {};
  for (const [key, count] of Object.entries(actual)) {
    const cap = Number(base[key]);
    if (!Number.isFinite(cap) || cap <= 0) {
      errors.push(`[${label}] NEW duplicate: ${key} (${count} files) — no baseline allowance; reference a single source`);
    } else if (count > cap) {
      errors.push(`[${label}] ${key} grew: ${count} files > baseline ${cap}`);
    }
  }
}

function main() {
  const current = scanCurrent();

  if (process.argv.includes('--print-baseline')) {
    const baseline = {
      note: 'SSOT baseline — only decrease; entries must be removed as duplicates are consolidated. No auto-write.',
      duplicateConst: current.duplicateConst,
      duplicateFn: current.duplicateFn,
      duplicateAssetIds: current.duplicateAssetIds,
      duplicateUrls: current.duplicateUrls,
      feeLiterals: current.feeLiterals
    };
    console.log(JSON.stringify(baseline, null, 2));
    return;
  }

  const baseline = readBaseline();
  if (!baseline || baseline.__invalid) {
    console.error(`check:ssot: missing or invalid scripts/ssot-baseline.json${baseline && baseline.__invalid ? `: ${baseline.__invalid}` : ''}`);
    process.exit(1);
  }

  const errors = [];
  compareCountMap('duplicate-const', current.duplicateConst, baseline.duplicateConst, errors);
  compareCountMap('duplicate-fn', current.duplicateFn, baseline.duplicateFn, errors);
  compareCountMap('duplicate-asset', current.duplicateAssetIds, baseline.duplicateAssetIds, errors);
  compareCountMap('duplicate-url', current.duplicateUrls, baseline.duplicateUrls, errors);

  const allowedFee = new Set(Array.isArray(baseline.feeLiterals) ? baseline.feeLiterals : []);
  for (const violation of current.feeLiterals) {
    if (!allowedFee.has(violation)) errors.push(`[fee-literal] ${violation} — use shared/fees.ts or service-fee-policy.ts`);
  }
  for (const violation of current.sharedBoundary) {
    errors.push(`[shared-boundary] ${violation}`);
  }

  if (errors.length > 0) {
    console.error('check:ssot FAILED:');
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  const dupConstCount = Object.keys(current.duplicateConst).length;
  const dupFnCount = Object.keys(current.duplicateFn).length;
  console.log(
    `check:ssot OK: duplicate consts ${dupConstCount} (baseline ${Object.keys(baseline.duplicateConst || {}).length}), ` +
      `duplicate fns ${dupFnCount}, fee literals 0, shared boundary OK`
  );
}

if (require.main === module) main();

module.exports = { scanCurrent };
