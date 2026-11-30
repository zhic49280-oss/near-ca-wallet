'use strict';

/**
 * B1 依赖边界门禁：depcruise 规则 + 只减不增的历史豁免基线（锁死在代码里）。
 *
 * 规则本体在 .dependency-cruiser.cjs：
 * - 新分层 src/{app,domain,chains,infra} 禁止 import src/parts/*
 * - src/parts（legacy 区）只允许向内引用 chains/domain/infra（按允许目标目录约束）
 *
 * 本脚本负责：
 * 1. 调用 depcruise 生成 JSON 报告（不新增依赖，复用已有 dependency-cruiser）；
 * 2. 把 legacy 边界规则的历史违规与 docs/dep-boundary-legacy-baseline.json 对齐；
 * 3. 锁死审批集合：JSON 基线只是可读记录，必须是 APPROVED_LEGACY_EDGES 的子集；
 *    往 JSON 里加一条新边 = 擅自扩充审批集合，直接失败（基线只能收紧/删除）。
 *
 * 运行：npm run check:deps
 * 放宽必须改 APPROVED_LEGACY_EDGES 常量并走审查；脚本不提供 --update-baseline。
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

/**
 * 已审批的历史豁免边（frozen 常量，不是配置文件）。
 * 门禁落地时 legacy 区没有任何历史违规，所以这里是空集：
 * - 只允许删除（迁移完成后剪枝），不允许新增；
 * - docs/dep-boundary-legacy-baseline.json 必须是这里的子集，往 JSON 里加新边会被判为
 *   “擅自扩充审批集合”而失败；
 * - 确需豁免时必须先修代码；人工审批过再改本常量并走审查。
 */
const APPROVED_LEGACY_EDGES = Object.freeze([]);

/**
 * src/parts 里唯一允许的“不可解析相对引用”：分片在运行时按拼接后的位置 require 生成产物，
 * 单独巡航时无法解析（目录相对路径并不存在）。任何新增条都会失败——旧分片只能变薄。
 */
const APPROVED_PARTS_UNRESOLVED = Object.freeze([
  {
    file: 'src/parts/near-intents/050-near-pair-swap.part.js',
    specifier: './chain-contracts.js',
    reason: '拼接后指向 src/chain-contracts.js 构建产物；分片单独巡航不可解析，历史遗留。'
  },
  {
    file: 'src/parts/state/000-store.part.js',
    specifier: './crypto-engine.js',
    reason: '拼接后指向 src/crypto-engine.js 构建产物；分片单独巡航不可解析，历史遗留。'
  }
]);

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** 基线条目的唯一键：规则 + file:line -> target（缺行号会得到 '?'，永远无法匹配真实违规）。 */
function entryKey(entry) {
  return `[${entry.rule}] ${entry.file}:${entry.line} -> ${entry.target}`;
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

/**
 * 校验 docs/dep-boundary-legacy-baseline.json 的内容。
 * 纯函数（便于单元测试）：返回 { errors, entries, map }，不打印、不退出。
 *
 * 硬约束：
 * - 每条必须有 file / line（正整数）/ target / rule / reason；
 * - rule 必须是走基线的两条 legacy 规则之一；
 * - 每条必须精确命中 APPROVED_LEGACY_EDGES（审批集合不能扩充，只能收紧）；
 * - 不允许重复条目。
 */
function validateBaseline(parsed, approvedEdges = APPROVED_LEGACY_EDGES) {
  const rawEntries = parsed && Array.isArray(parsed.entries) ? parsed.entries : null;
  if (!rawEntries) {
    return {
      errors: ['baseline must be a JSON object with an "entries" array'],
      entries: [],
      map: new Map()
    };
  }

  const approved = new Set(approvedEdges.map(entryKey));
  const errors = [];
  const entries = [];
  const map = new Map();

  rawEntries.forEach((entry, index) => {
    const where = `entries[${index}]`;
    const problems = [];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${where}: must be an object with file/line/target/rule/reason`);
      return;
    }
    if (typeof entry.rule !== 'string' || !BASELINE_RULES.has(entry.rule)) {
      problems.push(`rule must be one of ${[...BASELINE_RULES].join(' / ')}`);
    }
    if (typeof entry.file !== 'string' || entry.file.trim() === '') {
      problems.push('file must be a non-empty repo-relative path');
    }
    if (!Number.isInteger(entry.line) || entry.line < 1) {
      problems.push(`line must be a positive integer (got ${JSON.stringify(entry.line)})`);
    }
    if (typeof entry.target !== 'string' || entry.target.trim() === '') {
      problems.push('target must be a non-empty module path');
    }
    if (typeof entry.reason !== 'string' || entry.reason.trim() === '') {
      problems.push('reason is required');
    }
    if (problems.length > 0) {
      errors.push(`${where}: ${problems.join('; ')}`);
      return;
    }

    const key = entryKey(entry);
    if (map.has(key)) {
      errors.push(`${where}: duplicate baseline entry ${key}`);
      return;
    }
    if (!approved.has(key)) {
      errors.push(
        `${where}: ${key} is NOT in the approved legacy edge set — baseline cannot be expanded, fix the import instead`
      );
      return;
    }
    entries.push(entry);
    map.set(key, entry);
  });

  return { errors, entries, map };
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
      key: entryKey({
        rule: ruleName,
        file: from,
        line: line === null ? '?' : line,
        target: to || violation.unresolvedTo
      })
    };
  });
}

/**
 * src/parts 的相对引用如果不可解析，depcruise 不会给出 to.path，规则匹配不到；
 * 这里单独锁死：只允许 APPROVED_PARTS_UNRESOLVED 里那两条拼接产物引用。
 */
function collectPartsUnresolved(report) {
  const approved = new Set(APPROVED_PARTS_UNRESOLVED.map((e) => `${e.file} -> ${e.specifier}`));
  const problems = [];
  const tolerated = [];
  for (const module of report.modules || []) {
    if (!module.source.startsWith('src/parts/')) continue;
    for (const dep of module.dependencies || []) {
      if (!dep.couldNotResolve) continue;
      const specifier = dep.module || dep.resolved;
      // 只关心相对引用；包名/核心模块交给 depcruise 判断，不在此重复。
      if (typeof specifier !== 'string' || !specifier.startsWith('.')) continue;
      const key = `${module.source} -> ${specifier}`;
      if (approved.has(key)) tolerated.push(key);
      else problems.push(key);
    }
  }
  return { problems, tolerated };
}

function loadBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) {
    fail(
      'Missing docs/dep-boundary-legacy-baseline.json. Create it with `"entries": []` ' +
        '(legacy boundary has no historical violations) before running this gate.'
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  } catch (err) {
    return fail(`Cannot parse ${path.relative(ROOT_DIR, BASELINE_PATH)}: ${err.message}`);
  }
  return validateBaseline(parsed);
}

function main() {
  const report = runDepcruise();
  const violations = collectViolations(report);
  const { errors: baselineErrors, entries, map: baseline } = loadBaseline();
  const unresolved = collectPartsUnresolved(report);

  const errors = baselineErrors.map(
    (err) => `baseline: ${path.relative(ROOT_DIR, BASELINE_PATH)} ${err}`
  );
  const tolerated = [];

  for (const violation of violations) {
    if (!BASELINE_RULES.has(violation.rule)) {
      errors.push(`[${violation.rule}] ${violation.from} -> ${violation.to}`);
      continue;
    }
    const entry = baseline.get(violation.key);
    if (!entry) {
      errors.push(violation.key);
    } else {
      tolerated.push(violation.key);
    }
  }

  // 只减不增：基线里已经不再违规的条目必须删除，否则基线会永久放行历史边。
  const seen = new Set(tolerated);
  for (const entry of entries) {
    const key = entryKey(entry);
    if (!seen.has(key)) {
      errors.push(`stale baseline entry (prune it): ${key}`);
    }
  }

  // 不可解析的相对引用：只允许预先登记的两条拼接产物引用，新增即失败。
  const seenUnresolved = new Set(unresolved.tolerated);
  for (const problem of unresolved.problems) {
    errors.push(`[parts-unresolved] ${problem} (only build-artifact references may stay unresolved)`);
  }
  for (const item of APPROVED_PARTS_UNRESOLVED) {
    const key = `${item.file} -> ${item.specifier}`;
    if (!seenUnresolved.has(key)) {
      errors.push(`stale approved unresolved reference (prune it): ${key}`);
    }
  }

  if (errors.length > 0) {
    console.error(
      `Dependency boundary violations: ${errors.length}. ` +
        '新分层不得回引 src/parts，legacy 分片只能向内引用；基线锁死在审批集合内，只减不增。'
    );
    for (const err of errors) console.error(`  - ${err}`);
    console.error(
      '\nFix the import. Baseline entries are NOT a whitelist: adding one without changing ' +
        'APPROVED_LEGACY_EDGES (scripts/check-dep-boundary.js) fails this gate on purpose.'
    );
    process.exit(1);
  }

  const summary = report.summary || {};
  console.log(
    `Dependency boundary OK: ${summary.totalCruised || 0} modules cruised, ` +
      `${tolerated.length}/${APPROVED_LEGACY_EDGES.length} approved legacy edge(s) baselined, ` +
      `${unresolved.tolerated.length}/${APPROVED_PARTS_UNRESOLVED.length} approved unresolved artifact reference(s) ` +
      '(only decreases allowed).'
  );
}

if (require.main === module) {
  main();
}

module.exports = {
  APPROVED_LEGACY_EDGES,
  APPROVED_PARTS_UNRESOLVED,
  BASELINE_RULES,
  entryKey,
  validateBaseline,
  collectViolations,
  collectPartsUnresolved,
  main
};
