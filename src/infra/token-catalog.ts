// Infra 层 · NEAR 代币目录（原 src/parts/near-intents/010-near-tokens.part.js 的数据与纯逻辑唯一实现）。
// 只放纯数据 + 纯函数：不发网络请求、不碰 DOM、不做国际化、不持私钥。
// 网络能力（RPC / HTTP）与文案仍由旧分片注入，本模块只负责：
// - 代币精度表与 NEP-141 合约清单（含别名表归一）；
// - ft_metadata 图标的回退规则（占位图/死链剔除）与去重规划；
// - 代币记录（Defuse/1Click）字段与精度归一。
//
// 类型口径：静态表给确定形状；入参一律 unknown（旧调用方传数组/映射/对象都有），
// 归一函数仍按旧规则容忍缺字段，禁止把「缺字段」变成抛错。

/** 默认查询的 NEP-141 合约 → 精度（未知合约交给注入的 decimals 解析器）。 */
export const DEFAULT_NEAR_NEP141_CONTRACTS: Record<string, number> = Object.freeze({
  'prl.omft.near': 8,
  'qtc.omft.near': 12,
  'usdt.tether-token.near': 6,
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1': 6,
  'eth.omft.near': 18,
  'sol.omft.near': 9,
  'btc.omft.near': 8,
  'token.rhealab.near': 18,
  'lst.rhealab.near': 24,
  'xtoken.rhealab.near': 18,
  'otoken.rhealab.near': 18,
  'meta-pool.near': 24,
  'linear-protocol.near': 24,
  'v2-nearx.stader-labs.near': 24
});

/** 1Click / Intents 资产 ID（大小写不敏感）→ 精度。键与旧层 NEAR_ASSET_DECIMALS 完全一致。 */
export const NEAR_ASSET_DECIMALS: Record<string, number> = Object.freeze({
  'nep141:wrap.near': 24,
  'nep141:usdt.tether-token.near': 6,
  'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1': 6,
  'nep141:prl.omft.near': 8,
  '1cs_v1:near:nep141:prl.omft.near': 8,
  'nep141:qtc.omft.near': 12,
  '1cs_v1:near:nep141:qtc.omft.near': 12
});

/** 已知钱包/桥合约不需要再拉 ft_metadata 图标（官方钱包里已有静态图标）。 */
export const NEAR_FT_ICON_SKIP_CONTRACTS: readonly string[] = Object.freeze([
  'wrap.near',
  'eth.bridge.near',
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
  'usdt.tether-token.near',
  'prl.omft.near',
  'qtc.omft.near'
]);

/** ft_metadata 里常见的 1x1 占位 gif 前缀与死链域名：一律视为“没有图标”。 */
export const NEAR_FT_ICON_PLACEHOLDER_PREFIX = 'R0lGODlhAQABAIAAAAAAAP';
export const NEAR_FT_ICON_DEAD_HOST_RE = /ref-new-1\.s3\.amazonaws\.com/i;

/** Solana 代币在 DexScreener 上的已知 mint（价格兜底来源）。 */
export const SOL_DEXSCREENER_MINTS: readonly string[] = Object.freeze([
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
  '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
  'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',
  'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
  'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So',
  '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
  'MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5',
  '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
  '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN',
  'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof',
  'hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux',
  'KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS',
  'DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7',
  'Grass7B4RdKfBCjTKgSqnXkqjwiGvQyFbuSCUJr3XXjs',
  '85VBFQZC9TZkfaptBWjvUw7YbZjy52A6mjtPGjstQAmQ'
]);

/** EVM 原生币的 1Click/聚合器哨兵地址（小写）。 */
export const EVM_NATIVE_SENTINEL_LOWER = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

/** 1Click 报价里已知失效/停牌的符号（报价过滤用）。 */
export const DEAD_ONECLICK_SYMBOL_REGEX = /^(SSC1_PIT|FOGO|TITN|INX|ADI|VVV|TLO|FMS|TMU|NZHIPU|STJACK|STRKBTC|KV-GTSOLB|GTUSDCP|SPARKUSDC|MWUSDC|LAUSDC|SUSDC|STEAKUSDC|USAD|USDCX|HEMIBTC)$/i;

/** 自动发现钱包余额时需要跳过的合约（旧合约 / LP / 质押凭证 / 影子账户）。 */
const NEAR_AUTO_EXCLUDED_CONTRACT_RE = /^(shadow|receipt|lp-|farm-|lockup)/i;
const NEAR_AUTO_EXCLUDED_NAME_RE = /DEPRECATED|TESTNEBULA/i;
const NEAR_AUTO_EXCLUDED_EXACT = Object.freeze(['aa-harvest-moon.near']);

const defaultResolveDecimals = (): number => 18;

/** 自动发现的 NEP-141 合约是否应跳过（空/旧/测试网/LP/质押凭证）。 */
export function isExcludedAutoNearContract(contractId: unknown): boolean {
  const cid = String(contractId || '').trim().toLowerCase();
  if (!cid) return true;
  if (NEAR_AUTO_EXCLUDED_EXACT.includes(cid)) return true;
  if (NEAR_AUTO_EXCLUDED_NAME_RE.test(cid)) return true;
  if (NEAR_AUTO_EXCLUDED_CONTRACT_RE.test(cid)) return true;
  return false;
}

/**
 * 合约清单入参归一，返回 `{ contractId: decimals }`。
 * - null/undefined → 默认表副本；
 * - 数组 → 字符串项查默认表，缺省交给 resolveDecimals(`nep141:${cid}`)；`{contractId, decimals}` 项按给定精度；
 * - 对象 → `{ alias: contractId }` 视为别名（键是别名），`{ contractId: decimals }` 视为直表。
 * 精度必须是有限数字，否则按旧行为落到 18。
 */
export function normalizeNep141ContractsInput(
  contractsMap?: unknown,
  resolveDecimals: (assetId: string) => number = defaultResolveDecimals
): Record<string, number> {
  const resolve = typeof resolveDecimals === 'function' ? resolveDecimals : defaultResolveDecimals;
  if (!contractsMap) return { ...DEFAULT_NEAR_NEP141_CONTRACTS };
  if (Array.isArray(contractsMap)) {
    const out: Record<string, number> = {};
    for (const item of contractsMap as unknown[]) {
      if (typeof item === 'string' && item.trim()) {
        const cid = item.trim();
        out[cid] = DEFAULT_NEAR_NEP141_CONTRACTS[cid] !== undefined
          ? DEFAULT_NEAR_NEP141_CONTRACTS[cid]
          : resolve(`nep141:${cid}`);
      } else if (item && typeof item === 'object' && 'contractId' in item) {
        const rec = item as { contractId?: unknown; decimals?: unknown };
        out[String(rec.contractId).trim()] = typeof rec.decimals === 'number' ? rec.decimals : 18;
      }
    }
    return out;
  }
  if (typeof contractsMap === 'object') {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(contractsMap as Record<string, unknown>)) {
      if (!k) continue;
      if (typeof v === 'string' && v.trim()) {
        const cid = v.trim();
        const dec = DEFAULT_NEAR_NEP141_CONTRACTS[cid] !== undefined
          ? DEFAULT_NEAR_NEP141_CONTRACTS[cid]
          : resolve(`nep141:${cid}`);
        out[cid] = dec;
      } else {
        out[String(k).trim()] = typeof v === 'number' ? v : (Number(v) || 18);
      }
    }
    return out;
  }
  return { ...DEFAULT_NEAR_NEP141_CONTRACTS };
}

/** ft_metadata 的 icon 是否不可用（空 / 1x1 占位 gif / 已知死链）。 */
export function isRejectedNearFtIcon(rawIcon: unknown): boolean {
  const icon = String(rawIcon === undefined || rawIcon === null ? '' : rawIcon).trim();
  if (!icon) return true;
  if (icon.includes(NEAR_FT_ICON_PLACEHOLDER_PREFIX)) return true;
  if (NEAR_FT_ICON_DEAD_HOST_RE.test(icon)) return true;
  return false;
}

/** 缓存读取器：支持 Map 与普通对象两种缓存；缺失返回 undefined。 */
function toCachedIconGetter(cachedIcons?: unknown): (cidLower: string) => string | undefined {
  if (!cachedIcons) return () => undefined;
  if (typeof (cachedIcons as { get?: unknown }).get === 'function') {
    const store = cachedIcons as { get(key: string): unknown };
    return (cidLower: string) => store.get(cidLower) as string | undefined;
  }
  const store = cachedIcons as Record<string, unknown>;
  return (cidLower: string) =>
    (Object.prototype.hasOwnProperty.call(store, cidLower) ? (store[cidLower] as string | undefined) : undefined);
}

/** 待查图标项（顺序稳定，供批量 RPC 拉取）。 */
export interface NearFtIconPending {
  cid: string;
  cidLower: string;
  symUpper: string;
}

/** ft_metadata 图标回退计划。 */
export interface NearFtIconPlan {
  byContract: Record<string, string>;
  bySymbol: Record<string, string>;
  pending: NearFtIconPending[];
}

/** planNearFtIconLookups 可选项（缓存可注入，便于测试与跨会话复用）。 */
export interface NearFtIconLookupOptions {
  skipContracts?: unknown;
  cachedIcons?: unknown;
  maxPending?: number;
}

/**
 * 规划 ft_metadata 图标回退：按输入顺序做大小写不敏感去重（先出现的赢），
 * 命中缓存的图标直接填进 byContract/bySymbol，其余进入待查列表（默认最多 24 个）。
 * 返回 `{ byContract, bySymbol, pending }`：pending 项形如 `{ cid, cidLower, symUpper }`，顺序稳定。
 */
export function planNearFtIconLookups(nearTokens: unknown, options: NearFtIconLookupOptions = {}): NearFtIconPlan {
  const skipList = Array.isArray(options.skipContracts)
    ? options.skipContracts as unknown[]
    : NEAR_FT_ICON_SKIP_CONTRACTS;
  const skip = new Set(skipList.map((c) => String(c).toLowerCase()));
  const getCached = toCachedIconGetter(options.cachedIcons);
  const requestedMax = options.maxPending;
  const maxPending = typeof requestedMax === 'number' && Number.isInteger(requestedMax) && requestedMax >= 0 ? requestedMax : 24;

  const byContract: Record<string, string> = Object.create(null);
  const bySymbol: Record<string, string> = Object.create(null);
  const pending: NearFtIconPending[] = [];
  const seenCids = new Set<string>();

  for (const raw of Array.isArray(nearTokens) ? nearTokens as unknown[] : []) {
    if (!raw || typeof raw !== 'object') continue;
    const tok = raw as { contractAddress?: unknown; symbol?: unknown };
    if (!tok.contractAddress) continue;
    const cid = String(tok.contractAddress).trim();
    const cidLower = cid.toLowerCase();
    const symUpper = String(tok.symbol || '').trim().replace(/^\$/, '').toUpperCase();
    if (!cid || skip.has(cidLower) || seenCids.has(cidLower)) continue;
    seenCids.add(cidLower);
    const cached = getCached(cidLower);
    if (cached) {
      byContract[cidLower] = cached;
      if (symUpper && !bySymbol[symUpper]) bySymbol[symUpper] = cached;
      continue;
    }
    if (pending.length < maxPending) pending.push({ cid, cidLower, symUpper });
  }

  return { byContract, bySymbol, pending };
}

/** 已解析图标项（`{ cidLower, symUpper, icon }`）。 */
export interface NearFtIconResolved {
  cidLower?: string;
  symUpper?: string;
  icon?: string;
}

/** 把已解析出的图标（`{ cidLower, symUpper, icon }`）并入 plan；同符号只保留第一个。 */
export function mergeNearFtIconResults(
  plan: unknown,
  resolvedIcons: unknown
): { byContract: Record<string, string>; bySymbol: Record<string, string> } {
  const candidate = plan as Partial<NearFtIconPlan> | null | undefined;
  const fallback: NearFtIconPlan = {
    byContract: Object.create(null),
    bySymbol: Object.create(null),
    pending: []
  };
  const target: NearFtIconPlan = candidate && candidate.byContract ? (candidate as NearFtIconPlan) : fallback;
  for (const raw of Array.isArray(resolvedIcons) ? resolvedIcons as unknown[] : []) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as NearFtIconResolved;
    if (!item.cidLower || !item.icon) continue;
    target.byContract[item.cidLower] = item.icon;
    const symUpper = String(item.symUpper || '');
    if (symUpper && !target.bySymbol[symUpper]) target.bySymbol[symUpper] = item.icon;
  }
  return { byContract: target.byContract, bySymbol: target.bySymbol };
}

/** Defuse/1Click 代币记录归一后的固定形状。 */
export interface NormalizedTokenRecord {
  symbol: string;
  name: string;
  blockchain: string;
  /** 上游未给 assetId 时保持 undefined（与迁移前一致，不补 null）。 */
  assetId?: string;
  decimals: number;
  contractAddress: string | null;
  coingeckoId: string | null;
  price: number | null;
  priceUpdatedAt: string | null;
  networkName: string;
}

/** normalizeTokenRecord 可选项：网络名映射表由调用方注入（不在此层固化文案）。 */
export interface NormalizeTokenRecordOptions {
  networkLabels?: unknown;
}

/**
 * Defuse/1Click 代币记录归一：符号/名称兜底、精度兜底 18、价格必须是有限正数否则 null。
 * `networkLabels` 由调用方注入（旧层 NETWORK_LABELS），Hyperliquid 的 spot/EVM 后缀在这里区分。
 */
export function normalizeTokenRecord(item: unknown, options: NormalizeTokenRecordOptions = {}): NormalizedTokenRecord {
  const src = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
  const labels = (options.networkLabels && typeof options.networkLabels === 'object'
    ? options.networkLabels
    : {}) as Record<string, unknown>;
  const bc = String(src.blockchain || '').toLowerCase();
  let netLabel = (labels[bc] as string) || bc.toUpperCase();
  if (bc === 'hypercore') {
    if (String(src.assetId || '').includes(':hip1:')) netLabel = 'Hyperliquid (Spot)';
    else if (String(src.assetId || '').includes(':erc20:')) netLabel = 'Hyperliquid (HyperEVM)';
  }
  const parsedPrice = src.price !== null && src.price !== undefined ? Number(src.price) : NaN;
  const price = Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : null;

  return {
    symbol: (src.symbol as string) || 'TOKEN',
    name: (src.name as string) || (src.symbol as string) || 'Token',
    blockchain: bc,
    assetId: src.assetId as string | undefined,
    decimals: typeof src.decimals === 'number' ? src.decimals : (Number(src.decimals) || 18),
    contractAddress: (src.contractAddress as string) || null,
    coingeckoId: (src.coingeckoId as string) || null,
    price,
    priceUpdatedAt: (src.priceUpdatedAt as string) || null,
    networkName: netLabel
  };
}
