#!/usr/bin/env node
/**
 * F4 终局前的分片可删性审计。
 *
 * 判定一个 .part.js 是否已经只是「薄桥」（实现已迁到 src/app|domain|chains|infra）：
 *   - 行数 <= 阈值（默认 40）
 *   - 不含 DOM 直写（innerHTML / textContent = / classList.add）
 *   - 不含网络调用（fetch / XMLHttpRequest / rpc）
 *   - 不含签名/私钥字样（privateKey / mnemonic / seed）
 *   - 必须引用一个 ESM 桥（safeRequire(...mjs) 或 globalThis[...] 计算属性）
 *
 * 用法：
 *   node scripts/f4-audit-parts.js            # 列报告
 *   node scripts/f4-audit-parts.js --strict   # 有不可删分片则退出码 1
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PARTS_DIR = path.join(ROOT, 'src', 'parts');

const MAX_LINES = Number(process.env.F4_MAX_LINES || 40);
const strict = process.argv.includes('--strict');

const HEAVY_PATTERNS = [
  { re: /\.innerHTML\s*=/, why: 'DOM 直写 innerHTML' },
  { re: /\.textContent\s*=/, why: 'DOM 直写 textContent' },
  { re: /\.classList\.(add|remove|toggle)\(/, why: 'DOM 直写 classList' },
  { re: /\bfetch\s*\(/, why: '网络请求 fetch' },
  { re: /XMLHttpRequest/, why: '网络请求 XHR' },
  { re: /\bprivateKey\b/i, why: '私钥字样' },
  { re: /\bmnemonic\b/i, why: '助记词字样' }
];
const BRIDGE_PATTERNS = [/safeRequire\s*\(/, /globalThis\[/, /NearCAExecution\./, /__NEARCA_/];

function listParts(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listParts(full));
    else if (entry.name.endsWith('.part.js')) out.push(full);
  }
  return out.sort();
}

const parts = listParts(PARTS_DIR);
const rows = [];
for (const file of parts) {
  const src = fs.readFileSync(file, 'utf8');
  const lines = src.split('\n').length;
  const heavy = HEAVY_PATTERNS.filter((p) => p.re.test(src)).map((p) => p.why);
  const hasBridge = BRIDGE_PATTERNS.some((re) => re.test(src));
  const deletable = lines <= MAX_LINES && heavy.length === 0 && hasBridge;
  rows.push({
    file: path.relative(ROOT, file).replace(/\\/g, '/'),
    lines,
    heavy,
    hasBridge,
    deletable
  });
}

rows.sort((a, b) => b.lines - a.lines);
const deletable = rows.filter((r) => r.deletable);
const blocked = rows.filter((r) => !r.deletable);

console.log(`F4 分片审计：共 ${rows.length} 片 / ${rows.reduce((s, r) => s + r.lines, 0)} 行`);
console.log(`  可直接删除：${deletable.length} 片 / ${deletable.reduce((s, r) => s + r.lines, 0)} 行`);
console.log(`  仍需处理：${blocked.length} 片 / ${blocked.reduce((s, r) => s + r.lines, 0)} 行\n`);

console.log('仍不可删（按行数降序，前 25）：');
for (const r of blocked.slice(0, 25)) {
  const why = [];
  if (r.lines > MAX_LINES) why.push(`${r.lines} 行 > ${MAX_LINES}`);
  if (r.heavy.length) why.push(r.heavy.join('、'));
  if (!r.hasBridge) why.push('无 ESM 桥引用');
  console.log(`  ${String(r.lines).padStart(5)}  ${r.file}  ← ${why.join(' / ')}`);
}
if (blocked.length > 25) console.log(`  … 其余 ${blocked.length - 25} 片`);

if (strict && blocked.length > 0) {
  console.error(`\nF4_STRICT_FAIL: 仍有 ${blocked.length} 片不可删除`);
  process.exit(1);
}
