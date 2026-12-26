// Domain 层 · 多链余额同步的聚合/整形纯逻辑（零 DOM / 零网络 / 不 import Chains、UI、State）。
// 覆盖：
// - 查询列生成：EVM 代币合约去重、非法地址过滤、原生币哨兵剔除、每链隔离；Solana SPL mint 去重；
// - 结果整形：每条链产出 `{ status, isLive, native, tokens, spl, nep141 }`，失败链 `isLive=false` 且金额 `null`；
// - 幂等写回：只写 live 链，失败/未知链保持旧值（UI 显示 `--`），绝不把失败写成 0；
// - 同步状态汇总（可选链不参与判定）与符号价格索引（WNEAR/WETH 别名，缺失即 null）。
// 旧分片（ui-controller/040-balance-sync）只保留请求编排、DOM 与 renderAll；缺桥时显式失败。
//
// 类型口径：金额一律保持迁移前的 number（formatted 十进制值），本模块不做任何最小单位换算，
// 因此精度与四则运算路径零变化；类型只做编译期收窄，不改数据形状。

export const CHAIN_LIVE = 'live';
export const CHAIN_FAILED = 'failed';
export const CHAIN_UNKNOWN = 'unknown';

import { EVM_NATIVE_SENTINEL } from '../../shared/assets.ts';
export { EVM_NATIVE_SENTINEL };
export const EVM_TOKEN_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
export const DEFAULT_TOKEN_DECIMALS = 18;
export const DEFAULT_SOLANA_WRAPPED_MINT = 'So11111111111111111111111111111111111111112';

/** 链同步状态码。 */
export type ChainSyncStatus = 'live' | 'failed' | 'unknown';

/** EVM 代币查询列条目（合约地址 + 精度）。 */
export interface TokenQuery {
  contract: string;
  decimals: number;
}

/** 余额同步额外跟踪的 EVM 金库代币定义。 */
export interface VaultToken {
  readonly contract: string;
  readonly decimals: number;
}

/** DEX 代币表条目的最小形状（只读 contractAddress / decimals）。 */
export interface DexTokenLike {
  contractAddress?: unknown;
  decimals?: unknown;
}

/** 符号价格别名表：包装币 → 底层币。 */
export type PriceSymbolAliases = Readonly<Record<string, string>>;

/** 符号价格别名：包装币缺独立价格时按底层币展示（与旧行为一致，只做单向回填）。 */
export const PRICE_SYMBOL_ALIASES: PriceSymbolAliases = Object.freeze({ WNEAR: 'NEAR', WETH: 'ETH' });

/**
 * 余额同步额外跟踪的 EVM 金库代币（LST / aToken / 生息凭证）。
 * 只列地址与精度，不含任何价格；未被 DEX 列表覆盖时补进余额查询列。
 */
export const EXTRA_EVM_VAULT_TOKENS: Readonly<Record<string, readonly VaultToken[]>> = Object.freeze({
  eth: Object.freeze([
    Object.freeze({ contract: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', decimals: 18 }),
    Object.freeze({ contract: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', decimals: 18 }),
    Object.freeze({ contract: '0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c', decimals: 6 }),
    Object.freeze({ contract: '0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8', decimals: 18 })
  ]),
  base: Object.freeze([Object.freeze({ contract: '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB', decimals: 6 })]),
  arb: Object.freeze([Object.freeze({ contract: '0x724dc807b04555b71ed48a6896b6F41593b8C637', decimals: 6 })]),
  hype: Object.freeze([Object.freeze({ contract: '0xfD739d4e423301CE9385c1fb8850539D657C296D', decimals: 18 })]),
  arc: Object.freeze([Object.freeze({ contract: '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298', decimals: 18 })])
});

/** 带 `code` 的错误（旧实现直接给 Error 挂 code，类型上用该形状描述）。 */
export interface CodedError extends Error {
  code?: string;
}

/** 余额抓取失败分类结果。 */
export interface BalanceFailure {
  code: string;
  retryable: boolean;
}

/** 异步信封（fanout.settle 的整形结果）。 */
export interface SettledEnvelope {
  ok: boolean;
  value?: unknown;
  error?: unknown;
}

/** 同步目标（顺序即扇出顺序；纯计划，不含函数/网络句柄）。 */
export interface SyncTarget {
  key: string;
  kind: string;
  chain: string;
  required: boolean;
  summary: boolean;
  reconcile: boolean;
  mints?: readonly string[];
  queries?: readonly TokenQuery[];
}

/** 单链整形结果：失败/未知链金额恒为 null，绝不写 0。 */
export interface NormalizedChainResult {
  key: string;
  chain: string;
  kind: string;
  required: boolean;
  includeInSummary: boolean;
  reconcile: boolean;
  status: ChainSyncStatus;
  isLive: boolean;
  failure: BalanceFailure | null;
  native: Record<string, number> | null;
  tokens: TokenQueryBalance[];
  spl: Record<string, number> | null;
  ataMints: Record<string, boolean> | null;
  nep141: Record<string, unknown> | null;
}

/** ERC-20 余额（合约地址 + 十进制余额）。 */
export interface TokenQueryBalance {
  contract: string;
  value: number;
}

/** 写回目标钱包（调用方持有；Domain 不 import State）。 */
export interface WalletBalanceHost {
  id?: string;
  nativeBalances?: Record<string, number>;
  splBalances?: Record<string, number>;
  solAtaMints?: Record<string, boolean>;
  nearNep141Balances?: Record<string, unknown>;
  [key: string]: unknown;
}

/** 写回统计。 */
export interface AppliedChainBalances {
  appliedChains: string[];
  skippedChains: string[];
  written: number;
}

/** 同步汇总条目（喂给 balance-sync.summarizeChainSync）。 */
export interface ChainSyncEntry {
  chain: string;
  required: boolean;
  status: ChainSyncStatus;
}

/** 数组化守卫：非数组一律空数组（与旧 `Array.isArray(x) ? x : []` 等价）。 */
function toArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** 对象化守卫：非对象一律空对象（调用点只做属性读取，不改入参）。 */
function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** 只接受真正的 number（旧分片对 EVM/NEAR/SOL 的 typeof 判定口径），字符串一律视为未知。 */
function strictNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 接受可转数字的值（PRL/BTC 旧路径走 `Number(value)`），非法一律 null。 */
function looseNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function invalidResponse(kind: string): CodedError {
  const err: CodedError = new Error(`invalid ${kind} balance response`);
  err.code = 'INVALID_RESPONSE';
  return err;
}

/**
 * 余额抓取失败分类（只做分类，不含文案）：timeout / aborted / http4xx / http5xx / rpc / invalid / unknown。
 * `retryable` 只用于调用方决定是否值得重试，不参与 UI 判定。
 */
export function classifyBalanceFetchFailure(error: unknown): BalanceFailure {
  if (!error) return { code: 'unknown', retryable: false };
  const err = asRecord(error);
  const code = String(err.code || '').toUpperCase();
  const name = String(err.name || '');
  const message = String(err.message || '');
  const signature = `${code} ${name} ${message}`;
  if (/TIMEOUT|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(signature)) return { code: 'timeout', retryable: true };
  if (/ABORT/i.test(signature)) return { code: 'aborted', retryable: false };
  const statusMatch = message.match(/\b(4\d\d|5\d\d)\b/);
  if (statusMatch) {
    const status = Number(statusMatch[1]);
    return { code: status >= 500 ? 'http5xx' : 'http4xx', retryable: status >= 500 || status === 429 };
  }
  if (code === 'INVALID_RESPONSE' || /RPC|JSONRPC/i.test(signature)) return { code: 'rpc', retryable: true };
  return { code: 'unknown', retryable: false };
}

/** `buildEvmChainTokenQueries` 入参。 */
export interface BuildEvmTokenQueriesInput {
  chainKeys?: readonly string[] | null;
  dexTokensByChain?: Record<string, readonly DexTokenLike[] | undefined> | null;
  extraTokensByChain?: Record<string, readonly VaultToken[] | undefined> | null;
  fallbackDecimals?: number;
}

/**
 * 单链 EVM 代币查询列：DEX 列表在前、额外金库代币在后，按合约地址小写去重，
 * 过滤非法地址与原生币哨兵，精度缺失回落 18。返回 `{ [chainKey]: [{ contract, decimals }] }`。
 */
export function buildEvmChainTokenQueries({
  chainKeys = [],
  dexTokensByChain = {},
  extraTokensByChain = EXTRA_EVM_VAULT_TOKENS,
  fallbackDecimals = DEFAULT_TOKEN_DECIMALS
}: BuildEvmTokenQueriesInput = {}): Record<string, TokenQuery[]> {
  const out: Record<string, TokenQuery[]> = {};
  const dexMap = dexTokensByChain && typeof dexTokensByChain === 'object' ? dexTokensByChain : {};
  const extraMap = extraTokensByChain && typeof extraTokensByChain === 'object' ? extraTokensByChain : {};
  for (const chainKey of toArray<string>(chainKeys)) {
    const seen = new Set<string>();
    const queries: TokenQuery[] = [];
    const addQuery = (address: unknown, decimals: unknown): void => {
      const clean = address ? String(address).trim() : '';
      if (!clean || !EVM_TOKEN_ADDRESS_PATTERN.test(clean)) return;
      const lower = clean.toLowerCase();
      if (lower === EVM_NATIVE_SENTINEL || seen.has(lower)) return;
      seen.add(lower);
      const dec = typeof decimals === 'number' && Number.isFinite(decimals) && decimals >= 0 ? decimals : fallbackDecimals;
      queries.push({ contract: clean, decimals: dec });
    };
    for (const token of toArray<DexTokenLike>(dexMap[chainKey])) {
      if (token) addQuery(token.contractAddress, token.decimals);
    }
    for (const extra of toArray<VaultToken>(extraMap[chainKey])) {
      if (extra) addQuery(extra.contract, extra.decimals);
    }
    out[chainKey] = queries;
  }
  return out;
}

/** `buildSolanaSplMints` 入参。 */
export interface BuildSolanaSplMintsInput {
  tokens?: readonly DexTokenLike[] | null;
  wrappedMint?: string;
}

/** Solana SPL mint 查询表：去重、剔除空值与包装 SOL（原生 SOL 单独查）。 */
export function buildSolanaSplMints({ tokens = [], wrappedMint = DEFAULT_SOLANA_WRAPPED_MINT }: BuildSolanaSplMintsInput = {}): string[] {
  const seen = new Set<string>();
  const mints: string[] = [];
  for (const token of toArray<DexTokenLike>(tokens)) {
    if (!token) continue;
    const mint = token.contractAddress ? String(token.contractAddress).trim() : '';
    if (!mint || mint === wrappedMint || seen.has(mint)) continue;
    seen.add(mint);
    mints.push(mint);
  }
  return mints;
}

/** 各链抓取能力开关（缺失即视为具备，与旧实现 `flags.x !== false` 口径一致）。 */
export interface ChainFetchCapabilities {
  nearNative?: boolean;
  nearNep141?: boolean;
  prl?: boolean;
  btc?: boolean;
}

/** `planChainSyncTargets` 入参。 */
export interface PlanChainSyncTargetsInput {
  nearAccountId?: string | null;
  solAddress?: string | null;
  evmAddress?: string | null;
  prlAddress?: string | null;
  btcAddress?: string | null;
  evmChainKeys?: readonly string[] | null;
  evmQueriesByChain?: Record<string, readonly TokenQuery[] | undefined> | null;
  solMints?: readonly string[] | null;
  canFetch?: ChainFetchCapabilities | null;
}

/**
 * 同步目标清单（顺序即旧分片的扇出顺序：near → nep141 → sol → prl → btc → evm*）。
 * 只包含「有钱包地址」的链；NEAR 明细与 PRL/BTC 还要求对应抓取能力存在（与旧分片一致，
 * 能力缺失时该链不参与状态汇总，也不会伪造失败）。`summary:false` 的目标（NEP-141 明细）不进汇总。
 * 纯计划，不含任何函数/网络句柄。
 */
export function planChainSyncTargets({
  nearAccountId = '',
  solAddress = '',
  evmAddress = '',
  prlAddress = '',
  btcAddress = '',
  evmChainKeys = [],
  evmQueriesByChain = {},
  solMints = [],
  canFetch = {}
}: PlanChainSyncTargetsInput = {}): SyncTarget[] {
  const flags = canFetch && typeof canFetch === 'object' ? canFetch : {};
  const targets: SyncTarget[] = [];
  const near = String(nearAccountId || '');
  if (near) {
    if (flags.nearNative !== false) {
      targets.push({ key: 'near:native', kind: 'nearNative', chain: 'near', required: true, summary: true, reconcile: false });
    }
    if (flags.nearNep141 !== false) {
      targets.push({ key: 'near:nep141', kind: 'nearNep141', chain: 'near', required: true, summary: false, reconcile: false });
    }
  }
  if (solAddress) {
    targets.push({ key: 'sol:native', kind: 'solana', chain: 'sol', required: true, summary: true, reconcile: false, mints: toArray<string>(solMints) });
  }
  if (prlAddress && flags.prl !== false) {
    targets.push({ key: 'prl:native', kind: 'prl', chain: 'prl', required: true, summary: true, reconcile: true });
  }
  if (btcAddress && flags.btc !== false) {
    targets.push({ key: 'btc:native', kind: 'btc', chain: 'btc', required: true, summary: true, reconcile: true });
  }
  if (evmAddress) {
    for (const chainKey of toArray<string>(evmChainKeys)) {
      const chainQueries = evmQueriesByChain ? evmQueriesByChain[chainKey] : undefined;
      const queries = toArray<TokenQuery>(chainQueries);
      targets.push({ key: `evm:${chainKey}`, kind: 'evm', chain: chainKey, required: true, summary: true, reconcile: false, queries });
    }
  }
  return targets;
}

function envelopeOf(result: unknown): SettledEnvelope {
  const rec = asRecord(result);
  if (result && typeof result === 'object' && Object.prototype.hasOwnProperty.call(rec, 'ok')) {
    return { ok: rec.ok !== false, value: rec.value, error: rec.error };
  }
  return { ok: true, value: result, error: null };
}

/** `normalizeChainFetchResult` 入参。 */
export interface NormalizeChainFetchInput {
  target?: Partial<SyncTarget> | null;
  result?: unknown;
}

/**
 * 单链抓取结果 → 统一整形。**失败链永远 `isLive=false`、金额 `null`**，不产生 0；
 * 成功链保留真实 0（链上真的是 0）。
 * 入参 `result` 支持 `{ ok, value, error }` 信封或裸值。
 */
export function normalizeChainFetchResult({ target = {}, result = null }: NormalizeChainFetchInput = {}): NormalizedChainResult {
  const tgt = target || {};
  const kind = String(tgt.kind || '');
  const base = {
    key: String(tgt.key || `${kind}:${tgt.chain || ''}`),
    chain: String(tgt.chain || ''),
    kind,
    required: tgt.required !== false,
    includeInSummary: tgt.summary !== false,
    reconcile: Boolean(tgt.reconcile)
  };
  const blank = { native: null, tokens: [], spl: null, ataMints: null, nep141: null };
  const failed = (error: unknown): NormalizedChainResult => ({ ...base, ...blank, status: CHAIN_FAILED, isLive: false, failure: classifyBalanceFetchFailure(error) });
  const unknown = (): NormalizedChainResult => ({ ...base, ...blank, status: CHAIN_UNKNOWN, isLive: false, failure: null });

  const envelope = envelopeOf(result);
  if (!envelope.ok) return failed(envelope.error);
  const value = envelope.value;
  if (value === null || value === undefined) return unknown();

  switch (kind) {
    case 'nearNative': {
      const near = strictNumberOrNull(value);
      if (near === null) return unknown();
      return { ...base, ...blank, status: CHAIN_LIVE, isLive: true, failure: null, native: { near } };
    }
    case 'nearNep141': {
      if (typeof value !== 'object') return failed(invalidResponse(kind));
      // 富结构（raw/formatted/symbol/decimals/icon）原样透传，只做浅拷贝，绝不篡改成数字
      return { ...base, ...blank, status: CHAIN_LIVE, isLive: true, failure: null, nep141: { ...asRecord(value) } };
    }
    case 'solana': {
      if (typeof value !== 'object') return failed(invalidResponse(kind));
      const solValue = asRecord(value);
      const nativeSol = strictNumberOrNull(solValue.nativeSol);
      let spl: Record<string, number> | null = null;
      let ataMints: Record<string, boolean> | null = null;
      if (!solValue.splFetchFailed) {
        const nextAtaMints: Record<string, boolean> = {};
        const ataSource = asRecord(solValue.ataMints);
        for (const [mint, exists] of Object.entries(ataSource)) {
          if (exists) nextAtaMints[mint] = true;
        }
        const nextSpl: Record<string, number> = {};
        const tokenSource = asRecord(solValue.tokens);
        for (const [mint, info] of Object.entries(tokenSource)) {
          const infoRec = asRecord(info);
          const formatted = info ? strictNumberOrNull(infoRec.formatted) : null;
          if (formatted === null) continue;
          nextSpl[mint] = formatted;
          if (infoRec.hasAta === true || (infoRec.hasAta !== false && formatted > 0)) nextAtaMints[mint] = true;
        }
        spl = nextSpl;
        ataMints = nextAtaMints;
      }
      return {
        ...base,
        ...blank,
        status: CHAIN_LIVE,
        isLive: true,
        failure: null,
        native: nativeSol === null ? null : { sol: nativeSol },
        spl,
        ataMints
      };
    }
    case 'prl': {
      // 旧实现只读 `res.formatted`：直接返回数字的 PRL 响应视为未知，不做隐式猜测
      const formatted = value && typeof value === 'object' ? looseNumberOrNull(asRecord(value).formatted) : null;
      if (formatted === null) return unknown();
      return { ...base, ...blank, status: CHAIN_LIVE, isLive: true, failure: null, native: { prl: formatted } };
    }
    case 'btc': {
      const raw = typeof value === 'number' ? value : value && typeof value === 'object' ? asRecord(value).formatted : value;
      const formatted = looseNumberOrNull(raw);
      if (formatted === null) return unknown();
      return { ...base, ...blank, status: CHAIN_LIVE, isLive: true, failure: null, native: { btc: formatted } };
    }
    case 'evm': {
      if (typeof value !== 'object') return failed(invalidResponse(kind));
      const evmValue = asRecord(value);
      const native = strictNumberOrNull(evmValue.nativeFormatted);
      const tokens: TokenQueryBalance[] = [];
      if (evmValue.tokens && typeof evmValue.tokens === 'object') {
        for (const info of Object.values(asRecord(evmValue.tokens))) {
          const infoRec = asRecord(info);
          if (!infoRec.contract) continue;
          const formatted = strictNumberOrNull(infoRec.formatted);
          if (formatted === null) continue;
          tokens.push({ contract: String(infoRec.contract), value: formatted });
        }
      } else {
        const queries = toArray<TokenQuery>(tgt.queries);
        const firstQuery = queries.length > 0 ? queries[0] : null;
        const fallbackToken = strictNumberOrNull(evmValue.tokenFormatted);
        if (firstQuery && fallbackToken !== null) tokens.push({ contract: String(firstQuery.contract), value: fallbackToken });
      }
      return {
        ...base,
        ...blank,
        status: CHAIN_LIVE,
        isLive: true,
        failure: null,
        native: native === null ? null : { [base.chain]: native },
        tokens
      };
    }
    default:
      return failed(invalidResponse(kind || 'unknown'));
  }
}

/** `applyChainBalanceResults` 入参。 */
export interface ApplyChainBalanceInput {
  wallet?: WalletBalanceHost | null;
  results?: readonly NormalizedChainResult[] | null;
  setErc20?: ((chain: string, contract: string, value: number) => void) | null;
  reconcileChainBalance?: ((chain: string, value: number) => number) | null;
}

/**
 * 把整形结果写回钱包（wallet 由调用方持有，Domain 不 import State）。
 * 只写 `isLive === true` 的链；失败/未知链**不写任何值**（保持旧值 → UI `--`），也不写 NaN。
 * `setErc20(chain, contract, value)` / `reconcileChainBalance(chain, value)` 由旧层注入。
 */
export function applyChainBalanceResults({ wallet, results = [], setErc20 = null, reconcileChainBalance = null }: ApplyChainBalanceInput = {}): AppliedChainBalances {
  const appliedChains: string[] = [];
  const skippedChains: string[] = [];
  let written = 0;
  if (!wallet || typeof wallet !== 'object') return { appliedChains, skippedChains, written };
  if (!wallet.nativeBalances || typeof wallet.nativeBalances !== 'object') wallet.nativeBalances = {};
  for (const result of toArray<NormalizedChainResult>(results)) {
    if (!result || result.isLive !== true) {
      if (result && result.chain) skippedChains.push(result.chain);
      continue;
    }
    let touched = false;
    if (result.native && typeof result.native === 'object') {
      for (const [chainKey, value] of Object.entries(result.native)) {
        const balance = strictNumberOrNull(value);
        if (balance === null) continue;
        wallet.nativeBalances[chainKey] = result.reconcile && typeof reconcileChainBalance === 'function'
          ? reconcileChainBalance(chainKey, balance)
          : balance;
        touched = true;
        written += 1;
      }
    }
    if (Array.isArray(result.tokens)) {
      for (const token of result.tokens) {
        if (!token || !token.contract) continue;
        const balance = strictNumberOrNull(token.value);
        if (balance === null) continue;
        if (typeof setErc20 === 'function') setErc20(result.chain, token.contract, balance);
        touched = true;
        written += 1;
      }
    }
    if (result.spl && typeof result.spl === 'object') {
      wallet.splBalances = { ...result.spl };
      wallet.solAtaMints = { ...(result.ataMints || {}) };
      touched = true;
      written += 1;
    }
    if (result.nep141 && typeof result.nep141 === 'object') {
      wallet.nearNep141Balances = { ...result.nep141 };
      touched = true;
      written += 1;
    }
    if (touched) appliedChains.push(result.chain);
  }
  return { appliedChains, skippedChains, written };
}

/** 同步状态汇总的入参整形：跳过 `includeInSummary === false` 的目标（如 NEP-141 明细）。 */
export function buildChainSyncEntries({ results = [] }: { results?: readonly NormalizedChainResult[] | null } = {}): ChainSyncEntry[] {
  return toArray<NormalizedChainResult>(results)
    .filter((result) => result && result.includeInSummary !== false && result.chain)
    .map((result) => ({ chain: result.chain, required: result.required !== false, status: result.status }));
}

/** 价格表条目（symbol + 十进制价格）。 */
export interface PriceIndexTokenLike {
  symbol?: unknown;
  price?: unknown;
  assetId?: unknown;
  blockchain?: unknown;
}

/** `buildPriceIndexMap` 入参。 */
export interface BuildPriceIndexMapInput {
  tokenLists?: readonly (readonly PriceIndexTokenLike[] | null | undefined)[] | null;
  aliases?: PriceSymbolAliases | null;
}

/**
 * 符号价格索引：按「首个有效正价格」去重（不覆盖），零/负/非数全部跳过，
 * 最后按别名单向回填（WNEAR←NEAR、WETH←ETH），绝不编造价格。
 */
export function buildPriceIndexMap({ tokenLists = [], aliases = PRICE_SYMBOL_ALIASES }: BuildPriceIndexMapInput = {}): Map<string, number> {
  const map = new Map<string, number>();
  for (const list of toArray<readonly PriceIndexTokenLike[]>(tokenLists)) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item) continue;
      const symbol = String(item.symbol || '').toUpperCase();
      if (!symbol || map.has(symbol)) continue;
      if (typeof item.price === 'number' && Number.isFinite(item.price) && item.price > 0) map.set(symbol, item.price);
    }
  }
  const aliasMap: PriceSymbolAliases = aliases && typeof aliases === 'object' ? aliases : {};
  for (const [alias, baseSymbol] of Object.entries(aliasMap)) {
    if (map.has(alias)) continue;
    const basePrice = map.get(baseSymbol);
    if (typeof basePrice === 'number' && basePrice > 0) map.set(alias, basePrice);
  }
  return map;
}

/** `resolveSymbolPrice` 入参。 */
export interface ResolveSymbolPriceInput {
  index?: unknown;
  symbol?: unknown;
  aliases?: PriceSymbolAliases | null;
}

/** 按符号取价：命中正数才返回，别名缺失时返回 null（UI 显示 `--`，不是 0）。 */
export function resolveSymbolPrice({ index, symbol, aliases = PRICE_SYMBOL_ALIASES }: ResolveSymbolPriceInput = {}): number | null {
  const map = index instanceof Map ? (index as Map<string, number>) : new Map<string, number>();
  const symbolUpper = String(symbol || '').toUpperCase();
  if (!symbolUpper) return null;
  const hit = map.get(symbolUpper);
  if (typeof hit === 'number' && hit > 0) return hit;
  const aliasMap: PriceSymbolAliases = aliases && typeof aliases === 'object' ? aliases : {};
  const baseSymbol = aliasMap[symbolUpper];
  if (!baseSymbol) return null;
  const basePrice = map.get(baseSymbol);
  return typeof basePrice === 'number' && basePrice > 0 ? basePrice : null;
}
