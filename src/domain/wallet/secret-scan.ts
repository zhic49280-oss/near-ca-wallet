// Domain 层 · 钱包状态 secret 深度扫描（纯逻辑）
// 依赖规则：本目录不得依赖 UI / Infra / Chains（见 .dependency-cruiser.cjs）。
//
// 用途：state 在进入 UI / 存储前做最后一道泄漏检查。
// 与 wallet-record.mjs 的 isSecretField 相比，这里多做两件事：
//   1) 键名归一化后匹配（EVM_PRIVATE_KEY / evmPrivateKey / evm-private-key 都算）；
//   2) 扫描字符串值里被 JSON.stringify 后残留的明文 secret（二次编码、日志/缓存字符串）。
// 返回值只给路径（如 wallets[0].evmPrivateKey），绝不返回值内容，避免日志二次泄漏。

const IDENT_RE = /^[A-Za-z_$][\w$]*$/;
const HEX64_RE = /(?:^|[^0-9A-Za-z])0x[0-9A-Fa-f]{64}(?![0-9A-Za-z])/;
const WORD_RE = /^[A-Za-z]{3,8}$/;
// 12 个连续短单词即可视为 BIP-39 形态序列（24 词同样覆盖）。
const MNEMONIC_MIN_WORDS = 12;

// 扫描预算：真实钱包 state 远小于这些上限；一旦超出说明数据异常/攻击性构造。
// 关键红线：预算耗尽必须 fail-closed 抛错，绝不能当作“没有泄漏”返回空数组。
// 可以通过 opts.maxDepth / maxNodes / maxStringLength 收紧（测试用）。
const DEFAULT_MAX_DEPTH = 64;
const DEFAULT_MAX_NODES = 200000;
const DEFAULT_MAX_STRING_LENGTH = 1000000;

/** 扫描选项（预算与报错码；未给的走默认值）。 */
export interface SecretScanOptions {
  keys?: boolean;
  values?: boolean;
  maxDepth?: number;
  maxNodes?: number;
  maxStringLength?: number;
  incompleteCode?: string;
  label?: string;
  code?: string;
  [key: string]: unknown;
}

/** 键名归一化：去掉分隔符后小写，兼容 snake_case / kebab-case / camelCase / UPPER。 */
function normalizeKey(name: unknown): string {
  return String(name || '').replace(/[_\-\s]/g, '').toLowerCase();
}

const SECRET_KEY_PATTERNS = [
  /mnemonic$/,
  /privatekey$/,
  /privatekeyhex$/,
  /secretkey$/,
  /secret$/,
  /seedhex$/,
  /seedphrase$/,
  /^seed$/
];

export function isSecretKey(name: unknown): boolean {
  const key = normalizeKey(name);
  if (!key) return false;
  return SECRET_KEY_PATTERNS.some((pattern) => pattern.test(key));
}

/**
 * 字符串里任意位置出现 12 / 24 个连续 BIP-39 形态单词即命中（大小写不敏感）。
 * 覆盖 "Recovery phrase: word word ..." 这类带前缀文案，以及 JSON 引号包裹的标量；
 * 数字/标点/引号/下划线会断开序列，避免把长标识符或哈希当成助记词。
 */
function isMnemonicText(text: unknown): boolean {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  let run = 0;
  for (const token of trimmed.split(/[^A-Za-z]+/)) {
    if (token && WORD_RE.test(token)) {
      run += 1;
      if (run >= MNEMONIC_MIN_WORDS) return true;
    } else {
      run = 0;
    }
  }
  return false;
}

/** 0x + 64 hex（EVM 私钥形态）；不加 0x 的裸 hex 可能是交易哈希，不在此列。 */
function isHexPrivateKeyText(text: unknown): boolean {
  return HEX64_RE.test(String(text || ''));
}

/**
 * 字符串本身是序列化后的 JSON 时，递归进去看（覆盖 JSON.stringify 后的残留）。
 * 除对象/数组外也接受“字符串标量”：JSON.stringify(mnemonic) 得到带引号的助记词，
 * 多次 stringify 得到的是“带引号的 JSON 文本”，两者都必须继续按字符串/JSON 扫描。
 */
function tryParseJsonText(text: unknown): unknown {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  const head = trimmed[0];
  if (head !== '{' && head !== '[' && head !== '"') return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') return parsed;
    // 标量字符串：解析结果必须非空且已去掉外层引号（否则继续递归没有意义/可能自循环）。
    if (typeof parsed === 'string' && parsed.trim() && parsed !== trimmed) return parsed;
    return null;
  } catch (_) {
    return null;
  }
}

function joinPath(parent: string, key: string): string {
  if (IDENT_RE.test(key)) return parent ? `${parent}.${key}` : key;
  const quoted = `[${JSON.stringify(String(key))}]`;
  return parent ? `${parent}${quoted}` : quoted;
}

/**
 * 深度扫描 value 里的 secret。
 * @param value 待扫描值（对象 / 数组 / 原始值）
 * @param opts
 *   keys=false 不报告键名命中、也不再看 secret 字段自己的值（旧明文 state 里这些是设计内字段）；
 *   但序列化字符串里出现的 secret 键仍然算泄漏，因为字符串本身不该承载任何 secret。
 *   超出扫描预算（深度/节点数/字符串长度）时抛 SecretLeakError（默认 code WALLET_SECRET_SCAN_INCOMPLETE），
 *   绝不把“没扫完”表示为“没有泄漏”。
 * @returns 泄漏路径数组；按首次出现顺序去重
 */
export function findSecretLeaks(value: unknown, opts: SecretScanOptions = {}): string[] {
  const options: SecretScanOptions = opts && typeof opts === 'object' ? opts : {};
  const scanKeys = options.keys !== false;
  const scanValues = options.values !== false;
  const maxDepth = Number.isFinite(options.maxDepth) ? Math.max(1, Number(options.maxDepth)) : DEFAULT_MAX_DEPTH;
  const maxNodes = Number.isFinite(options.maxNodes) ? Math.max(1, Number(options.maxNodes)) : DEFAULT_MAX_NODES;
  const maxStringLength = Number.isFinite(options.maxStringLength)
    ? Math.max(1, Number(options.maxStringLength))
    : DEFAULT_MAX_STRING_LENGTH;

  const leaks = new Set<string>();
  const seen = new WeakSet<object>();
  let visited = 0;
  // 预算耗尽 = 扫描不完整。记录首个未扫描位置（只记路径，绝不记值）。
  let incomplete: { reason: string; path: string } | null = null;
  const markIncomplete = (reason: string, path: string): void => {
    if (!incomplete) incomplete = { reason, path: path || '$' };
  };

  const walk = (node: unknown, path: string, depth: number, forceKeys: boolean): void => {
    if (incomplete) return;
    if (node === null || node === undefined) return;
    const kind = typeof node;

    if (typeof node === 'string') {
      if (!scanValues) return;
      if (node.length > maxStringLength) {
        // 超长字符串无法保证扫完全部明文残留 → fail-closed。
        markIncomplete('string-length', path);
        return;
      }
      if (isMnemonicText(node) || isHexPrivateKeyText(node)) {
        leaks.add(path || '$');
        return;
      }
      const jsonText = tryParseJsonText(node);
      if (jsonText) {
        if (depth >= maxDepth) {
          markIncomplete('depth', path);
          return;
        }
        const before = leaks.size;
        walk(jsonText, path ? `${path}#json` : '#json', depth + 1, true);
        if (leaks.size > before) {
          // 外层字符串就是泄漏载体：统一报外层路径，方便按路径整段清除。
          const prefix = path ? `${path}#json` : '#json';
          for (const leaked of Array.from(leaks)) {
            // `#json` 多一层编码（JSON.stringify(JSON.stringify(...))）同样归并到外层路径。
            if (
              leaked === prefix ||
              leaked.startsWith(`${prefix}.`) ||
              leaked.startsWith(`${prefix}[`) ||
              leaked.startsWith(`${prefix}#`)
            ) {
              leaks.delete(leaked);
            }
          }
          leaks.add(path || '$');
        }
      }
      return;
    }

    if (kind !== 'object') return;
    if (depth > maxDepth) {
      markIncomplete('depth', path);
      return;
    }
    if (seen.has(node)) return;
    seen.add(node);
    visited += 1;
    if (visited > maxNodes) {
      markIncomplete('node-count', path);
      return;
    }

    if (Array.isArray(node)) {
      for (let index = 0; index < node.length; index += 1) {
        walk(node[index], `${path}[${index}]`, depth + 1, forceKeys);
      }
      return;
    }

    for (const [key, child] of Object.entries(node)) {
      const childPath = joinPath(path, key);
      if (isSecretKey(key)) {
        // 命中后不再深入：既不重复上报，也避免把 secret 的值带进任何后续处理。
        if (scanKeys || forceKeys) leaks.add(childPath);
        continue;
      }
      walk(child, childPath, depth + 1, forceKeys);
    }
  };

  walk(value, '', 0, false);
  if (incomplete) {
    const scanned: { reason: string; path: string } = incomplete;
    const code = options.incompleteCode || 'WALLET_SECRET_SCAN_INCOMPLETE';
    const label = options.label ? `${options.label}: ` : '';
    // 只暴露 code / 原因 / 安全路径；leakPaths 里也只有路径。
    throw new SecretLeakError(
      code,
      Array.from(leaks),
      `${label}secret scan incomplete (${scanned.reason}); unscanned at ${scanned.path}`
    );
  }
  return Array.from(leaks);
}

/** fail-closed 扫描错误：只带 code / 路径，绝不带任何 secret 值。 */
export class SecretLeakError extends Error {
  code: string;
  leakPaths: string[];

  constructor(code: string, paths: unknown, message?: string) {
    const list = Array.isArray(paths) ? paths.slice() as string[] : [];
    super(message || `${code}: ${list.join(', ')}`);
    this.name = 'SecretLeakError';
    this.code = code;
    // 只保留路径：错误对象可能被日志/上报序列化，绝不允许携带 secret 值。
    this.leakPaths = list;
  }
}

/**
 * fail-closed 检查：state 装配前，只要记录里还有“字段型”秘密（键名命中）就抛带 code 的错误。
 * 只认对象上的敏感键（含 JSON 字符串里的键，报外层路径）；纯字符串值里的残留属于值泄漏，
 * 由调用方用 scrubSecretLeaks 清空即可，不会阻塞装配。
 * 错误只带路径，不带值。
 */
export function assertNoSecretFieldLeaks(value: unknown, opts: SecretScanOptions = {}): string[] {
  const options: SecretScanOptions = opts && typeof opts === 'object' ? opts : {};
  const paths = findSecretLeaks(value, { ...options, values: false });
  if (paths.length === 0) return [];
  const code = options.code || 'WALLET_SECRET_FIELD_LEAK';
  const label = options.label || 'wallet state';
  throw new SecretLeakError(code, paths, `${label} contains secret fields at: ${paths.join(', ')}`);
}

function parseLeakPath(path: string): Array<string | number> | null {
  if (!path || path === '$') return [];
  const tokens: Array<string | number> = [];
  const tokenRe = /(?:^|\.)([A-Za-z_$][\w$]*)|\[(\d+)\]|\[("(?:\\.|[^"\\])*")\]/g;
  let lastIndex = 0;
  let match = tokenRe.exec(path);
  while (match) {
    if (match.index !== lastIndex) return null;
    if (match[1] !== undefined) tokens.push(match[1]);
    else if (match[2] !== undefined) tokens.push(Number(match[2]));
    else {
      try {
        tokens.push(JSON.parse(match[3]));
      } catch (_) {
        return null;
      }
    }
    lastIndex = tokenRe.lastIndex;
    match = tokenRe.exec(path);
  }
  return lastIndex === path.length ? tokens : null;
}

function clonePlain(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(value, out);
    for (const item of value) out.push(clonePlain(item, seen));
    return out;
  }
  const out: Record<string, unknown> = {};
  seen.set(value, out);
  for (const [key, child] of Object.entries(value)) out[key] = clonePlain(child, seen);
  return out;
}

/**
 * 按 findSecretLeaks 给出的路径清空命中的字符串叶子（返回新对象，不改入参）。
 * 只处理字符串值命中（keys=false 的场景）；键名命中交给 splitWalletRecord 处理。
 */
export function scrubSecretLeaks(value: unknown, paths: unknown = []): unknown {
  if (!Array.isArray(paths) || paths.length === 0) return value;
  const cloned = clonePlain(value, new WeakMap<object, unknown>());
  for (const path of paths) {
    const tokens = parseLeakPath(path as string);
    if (!tokens || tokens.length === 0) continue;
    let cursor: unknown = cloned;
    let reachable = true;
    for (let index = 0; index < tokens.length - 1; index += 1) {
      cursor = cursor ? (cursor as Record<string | number, unknown>)[tokens[index]] : null;
      if (!cursor || typeof cursor !== 'object') {
        reachable = false;
        break;
      }
    }
    if (!reachable || !cursor || typeof cursor !== 'object') continue;
    const leaf = tokens[tokens.length - 1];
    const record = cursor as Record<string | number, unknown>;
    if (typeof record[leaf] === 'string') record[leaf] = '';
  }
  return cloned;
}
