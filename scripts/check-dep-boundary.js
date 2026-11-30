'use strict';

/**
 * B1 依赖边界门禁：depcruise 规则 + 历史豁免基线（只减不增）。
 *
 * 规则本体在 .dependency-cruiser.cjs：
 * - 新分层 src/{app,domain,chains,infra} 禁止 import src/parts/*
 * - src/parts（legacy 区）只允许向内引用 chains/domain/infra，不得反向依赖 app / src 根目录旧模块
 *
 * 本脚本负责：
 * 1. 调用 depcruise 生成 JSON 报告（不新增依赖，复用已有 dependency-cruiser）；
 * 2. 把 legacy 边界规则的历史违规按 `file:line -> target` 与 docs/dep-boundary-legacy-baseline.json 对齐；
 * 3. 基线只减不增：新违规立刻失败；基线里已失效的条目也必须删除（防止基线变成永久放行）。
 *
 * 运行：npm run check:deps
 * 基线更新只允许人工删除/收紧，脚本不提供 --update-baseline 自动放宽入口。
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(ROOT_DIR, '.dependency-cruiser.cjs');
const BASELINE_PATH = path.join(ROOT_DIR, 'docs', 'dep-boundary-legacy-baseline.json');
const DEPCRUISE_BIN = path.join(
  ROOT_DIR,
  'node_modules',
  'dependency-cruiser',
  'bin',
  'dependency-cruiser.mjs'
);

/** 允许走基线的规则；其他分层规则违规一律直接失败，不给豁免口子。 */
const BASELINE_RULES = new Set(['new-layers-no-legacy-parts', 'parts-inward-only']);

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** depcruise 的 dependency 条目不带行号，这里回到源码里定位 import 说明符所在行。 */
function findDependencyLine(relFile, specifiers) {
  const abs = path.join(ROOT_DIR, relFile);
  if (!fs.existsSync(abs)) return null;
  const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (specifiers.some((spec) => spec && lines[i].includes(spec))) return i + 1;
  }
  return null;
}

function runDepcruise() {
  if (!fs.existsSync(DEPCRUISE_BIN)) {
    fail(
      `Missing dependency-cruiser at ${path.relative(ROOT_DIR, DEPCRUISE_BIN)}. ` +
        'Run `npm ci` in the repo root (node_modules missing).'
    );
  }
  const result = spawnSync(
    process.execPath,
    [DEPCRUISE_BIN, 'src', '--config', path.basename(CONFIG_PATH), '--output-type', 'json'],
    { cwd: ROOT_DIR, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  );
  if (result.error) fail(`depcruise failed to start: ${result.error.message}`);
  if (!result.stdout || !result.stdout.trim()) {
    fail(`depcruise produced no JSON. stderr:\n${result.stderr || '(empty)'}`);
  }
  try {
    return JSON.parse(result.stdout);
  } catch (err) {
    return fail(`Cannot parse depcruise JSON: ${err.message}\n${result.stderr || ''}`);
  }
}

function collectViolations(report) {
  const raw = (report.summary && report.summary.violations) || [];
  const modules = new Map((report.modules || []).map((m) => [m.source, m]));
  return raw.map((violation) => {
    const ruleName = (violation.rule && violation.rule.name) || '(unnamed)';
    const from = violation.from;
    const to = violation.to;
    const module = modules.get(from);
    const dependency = module
      ? (module.dependencies || []).find(
          (dep) => dep.resolved === to || dep.module === violation.unresolvedTo
        )
      : null;
    const specifiers = [
      violation.unresolvedTo,
      dependency && dependency.module,
      to ? path.posix.relative(path.posix.dirname(from), to) : null,
      to ? `./${path.posix.relative(path.posix.dirname(from), to)}` : null
    ].filter(Boolean);
    const line = findDependencyLine(from, specifiers);
    return {
      rule: ruleName,
      severity: (violation.rule && violation.rule.severity) || 'error',
      from,
      to: to || violation.unresolvedTo || '(unresolved)',
      line,
      key: `${from}:${line === null ? '?' : line} -> ${to || violation.unresolvedTo}`
    };
  });
}

function loadBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) {
    fail(
      'Missing docs/dep-boundary-legacy-baseline.json. Create it with `"entries": []` ' +
        '(legacy boundary has no historical violations) before running this gate.'
    );
  }
  const parsed = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
  for (const entry of entries) {
    if (!entry || !entry.file || !entry.target || !entry.rule || !entry.reason) {
      fail(
        'docs/dep-boundary-legacy-baseline.json: every entry needs file / line / target / rule / reason.'
      );
    }
  }
  const map = new Map();
  for (const entry of entries) {
    const key = `${entry.file}:${entry.line} -> ${entry.target}`;
    map.set(key, entry);
  }
  return { map, entries };
}

function main() {
  const report = runDepcruise();
  const violations = collectViolations(report);
  const { map: baseline, entries } = loadBaseline();

  const errors = [];
  const tolerated = [];

  for (const violation of violations) {
    if (!BASELINE_RULES.has(violation.rule)) {
      errors.push(`[${violation.rule}] ${violation.from} -> ${violation.to}`);
      continue;
    }
    const entry = baseline.get(violation.key);
    if (!entry) {
      errors.push(`[${violation.rule}] ${violation.key}`);
    } else {
      tolerated.push(violation.key);
    }
  }

  // 只减不增：基线里已经不再违规的条目必须删除，否则基线会永久放行历史边。
  const seen = new Set(tolerated);
  for (const entry of entries) {
    const key = `${entry.file}:${entry.line} -> ${entry.target}`;
    if (!seen.has(key)) {
      errors.push(`stale baseline entry (prune it): ${key}`);
    }
  }

  if (errors.length > 0) {
    console.error(
      `Dependency boundary violations: ${errors.length}. ` +
        '新分层不得回引 src/parts，legacy 分片只允许向内引用；基线只减不增。'
    );
    for (const err of errors) console.error(`  - ${err}`);
    console.error(
      `\nFix the import, or (only for an already-tracked legacy edge) add a line to ` +
        `${path.relative(ROOT_DIR, BASELINE_PATH)} with a reason and get it reviewed.`
    );
    process.exit(1);
  }

  const summary = report.summary || {};
  console.log(
    `Dependency boundary OK: ${summary.totalCruised || 0} modules cruised, ` +
      `${tolerated.length} baselined legacy edge(s) (only decreases allowed).`
  );
}

main();
