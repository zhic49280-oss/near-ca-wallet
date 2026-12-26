import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
import { NEAR_WRAP_ASSET_ID } from '../../shared/assets.ts';
// Chains 层 · Ref Finance / Rhea DCL 池表、单池报价与路径常量。

import { viewNearContractCall } from './account.ts';
import type { NearRpcPost } from './transfer.ts';

export class NearRefDexError extends Error {
  declare code: string;

  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'NearRefDexError';
    this.code = code;
  }
}

import { DCL_CONTRACT_ID, NEAR_USDC_CONTRACT, REF_FINANCE_CONTRACT, WRAP_NEAR_CONTRACT } from '../../shared/assets.ts';
import { REF_SMART_ROUTER_URL } from '../../shared/endpoints.ts';
export { DCL_CONTRACT_ID, NEAR_USDC_CONTRACT, REF_FINANCE_CONTRACT, REF_SMART_ROUTER_URL, WRAP_NEAR_CONTRACT };
export const REF_POOL_API_URL = 'https://api.ref.finance/list-pools-by-tokens';
export const REF_HUB_TOKENS = Object.freeze(['token.rhealab.near', WRAP_NEAR_CONTRACT, NEAR_USDC_CONTRACT]);

/** 已知 Ref v2 池（按 token 对排序后的 key）。命中则省掉一次 list-pools API 请求。 */
export const KNOWN_REF_V2_POOLS = Object.freeze({
  'otoken.rhealab.near|token.rhealab.near': 6573,
  'token.rhealab.near|xtoken.rhealab.near': 6472,
  'lst.rhealab.near|wrap.near': 6494,
  'otoken.rhealab.near|wrap.near': 6574,
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|token.rhealab.near': 6484,
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|prl.omft.near': 9010,
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|wrap.near': 4512,
  'meta-pool.near|wrap.near': 3514,
  'linear-protocol.near|wrap.near': 3515
});

/** 已配置的 Rhea CLMM 池（`tokenIn|tokenOut` → pool_id 列表；pool_id 自带费率档位后缀）。 */
export const NEAR_DCL_POOLS = Object.freeze({
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|qtc.omft.near': [
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|qtc.omft.near|2000'
  ],
  'qtc.omft.near|wrap.near': ['qtc.omft.near|wrap.near|10000'],
  'otoken.rhealab.near|token.rhealab.near': ['otoken.rhealab.near|token.rhealab.near|10000'],
  'token.rhealab.near|xtoken.rhealab.near': ['token.rhealab.near|xtoken.rhealab.near|400'],
  'lst.rhealab.near|token.rhealab.near': ['lst.rhealab.near|token.rhealab.near|2000'],
  'token.rhealab.near|wrap.near': [
    'token.rhealab.near|wrap.near|2000',
    'token.rhealab.near|wrap.near|100',
    'token.rhealab.near|wrap.near|10000'
  ],
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|token.rhealab.near': [
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|token.rhealab.near|100'
  ],
  'qtc.omft.near|token.rhealab.near': ['qtc.omft.near|token.rhealab.near|2000'],
  'otoken.rhealab.near|wrap.near': ['otoken.rhealab.near|wrap.near|100'],
  'lst.rhealab.near|wrap.near': ['lst.rhealab.near|wrap.near|100']
});

const defaultTranslate = (zh: string, en: string): string => String(en || zh || '');
export const sayRefDex = (translate: unknown, zh: string, en: string): string => (typeof translate === 'function' ? translate as (zh: string, en: string) => string : defaultTranslate)(zh, en);

/** 报价缓存（按 token 对），5 分钟有效；命中即免掉 list-pools 请求。 */
const _refV2PoolIdCache = new Map<string, { id: number; ts: number }>();
const REF_POOL_CACHE_TTL_MS = 300_000;

/** 报价函数的注入端口（RPC / 翻译 / 池表 / HTTP 全部由调用方给）。 */
export interface NearRefDexDeps {
  rpcPost?: NearRpcPost;
  translate?: unknown;
  dclContractId?: string;
  dclPools?: Record<string, unknown> | null;
  knownPools?: Record<string, number> | null;
  poolApiUrl?: string;
  fetchJson?: ((url: string, opts: unknown, timeoutMs: number) => Promise<unknown>) | null;
  toUserFriendlyError?: ((err: unknown, zh: string, en: string) => string) | null;
  [field: string]: unknown;
}

/** 报价结果（失败与成功共用同一出口形状；`ok` 区分）。 */
export interface NearDexQuote {
  ok: boolean;
  isDcl?: boolean;
  dclContract?: string;
  poolIds?: string[];
  amountOut?: string | null;
  minAmountOut?: string;
  error?: unknown;
  [field: string]: unknown;
}

/** 只读调用：统一从 deps 取 rpcPost，避免每个报价函数各写一遍 RPC 组装。 */
function callView(deps: NearRefDexDeps | null | undefined, contractId: string, methodName: string, args: Record<string, unknown>, signal?: AbortSignal | null): Promise<unknown> {
  return viewNearContractCall({
    rpcPost: (deps as NearRefDexDeps | undefined) && (deps as NearRefDexDeps).rpcPost,
    contractId,
    methodName,
    args,
    timeoutMs: 5000,
    signal
  });
}

/** 代币 ID 归一：`near` / `nep141:wrap.near` 一律视为 wrap.near（原生 NEAR 的 NEP-141 形态）。 */
export function normalizeNearRefTokenContract(tokenId: unknown): string {
  const s = String(tokenId || '').trim();
  if (!s || s.toLowerCase() === 'near' || s === NEAR_WRAP_ASSET_ID) return WRAP_NEAR_CONTRACT;
  if (s.startsWith('1cs_v1:near:nep141:')) return s.slice('1cs_v1:near:nep141:'.length);
  if (s.startsWith('nep141:')) return s.slice('nep141:'.length);
  return s;
}

/** 交易对 → 已配置的 DCL 池 ID 列表（双向匹配；同币种返回空）。 */
export function resolveNearDclPoolIds(inId: unknown, outId: unknown, dclPools: Record<string, unknown> | null | undefined = NEAR_DCL_POOLS): string[] {
  if (!inId || !outId || inId === outId) return [];
  const pools: Record<string, unknown> = dclPools && typeof dclPools === 'object' ? dclPools : {};
  const hit = pools[`${inId}|${outId}`] || pools[`${outId}|${inId}`];
  if (!hit) return [];
  return Array.isArray(hit) ? hit as string[] : [hit as string];
}

/**
 * 滑点后最小输出：`floor(amountOut * (10000 - bps) / 10000)`。
 * bps 夹在 1..5000（0 会被当成 100，超过 50% 视为 50%）。
 */
export function computeSlippageMinAmount(amountOutStr: unknown, slippageBps: unknown = 100): string {
  const out = BigInt(String(amountOutStr || '0'));
  if (out <= 0n) return '0';
  const clampedBps = Math.max(1, Math.min(5000, Number(slippageBps) || 100));
  return ((out * BigInt(10000 - clampedBps)) / 10000n).toString();
}

/** `quoteFailure` 参数（失败报价的统一出口字段）。 */
interface NearQuoteFailureParams {
  isDcl?: boolean;
  dclContract?: string;
  poolIds?: string[];
  zh: string;
  en: string;
  extra?: Record<string, unknown>;
}

function quoteFailure(translate: unknown, { isDcl = false, dclContract = '', poolIds = [], zh, en, extra = {} }: NearQuoteFailureParams): NearDexQuote {
  return {
    ok: false,
    ...(isDcl ? { isDcl: true, dclContract } : {}),
    poolIds,
    amountOut: null,
    minAmountOut: '0',
    error: sayRefDex(translate, zh, en),
    ...extra
  };
}

/**
 * Rhea / Ref CLMM（`dclv2.ref-labs.near`）报价：对每个已配置池调用只读 `quote`，取输出最高的一档。
 */
/** `quoteNearDclPoolSwap` 入参。 */
export interface QuoteNearDclParams {
  tokenIn?: unknown;
  tokenOut?: unknown;
  amountRaw?: unknown;
  slippageBps?: unknown;
  signal?: AbortSignal | null;
  deps?: NearRefDexDeps;
}

export async function quoteNearDclPoolSwap({
  tokenIn,
  tokenOut,
  amountRaw,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  signal = null,
  deps = {}
}: QuoteNearDclParams = {}): Promise<NearDexQuote> {
  const dclContract = deps.dclContractId || DCL_CONTRACT_ID;
  const translate = deps.translate;
  const inId = normalizeNearRefTokenContract(tokenIn);
  const outId = normalizeNearRefTokenContract(tokenOut);
  const amtStr = String(amountRaw || '0').trim();
  if (!inId || !outId || inId === outId || !/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
    return quoteFailure(translate, {
      isDcl: true, dclContract, zh: '报价参数无效', en: 'Invalid quote parameters'
    });
  }
  const poolIdsList = resolveNearDclPoolIds(inId, outId, deps.dclPools);
  if (poolIdsList.length === 0) {
    return quoteFailure(translate, {
      isDcl: true, dclContract, zh: '未配置该交易对 DCL 池', en: 'No DCL pool configured for this pair'
    });
  }

  try {
    const results = await Promise.all(
      poolIdsList.map(async (poolId) => {
        const qRes = await callView(deps, dclContract, 'quote', {
          pool_ids: [poolId],
          input_token: inId,
          output_token: outId,
          input_amount: amtStr
        }, signal).catch(() => null);
        const outAmt = qRes && (qRes as { amount?: unknown }).amount !== undefined ? String((qRes as { amount?: unknown }).amount) : '0';
        if (!/^\d+$/.test(outAmt) || BigInt(outAmt) <= 0n) return null;
        return { poolId, outAmt, outBig: BigInt(outAmt) };
      })
    ) as Array<{ poolId: string; outAmt: string; outBig: bigint }>;
    const valid = results.filter(Boolean).sort((a, b) => (b.outBig > a.outBig ? 1 : b.outBig < a.outBig ? -1 : 0));
    if (valid.length === 0) {
      return quoteFailure(translate, {
        isDcl: true,
        dclContract,
        poolIds: [poolIdsList[0]],
        zh: '流动池暂无可用报价',
        en: 'Liquidity pool returned zero quote'
      });
    }
    const best = valid[0];
    const outAmt = best.outAmt;
    const minAmountOut = computeSlippageMinAmount(outAmt, slippageBps);
    return {
      ok: true,
      isDcl: true,
      dclContract,
      contractId: dclContract,
      label: 'Rhea CLMM (dclv2.ref-labs.near)',
      routeSource: 'Ref DCL',
      poolIds: [best.poolId],
      tokenIn: inId,
      tokenOut: outId,
      amountIn: amtStr,
      amountOut: outAmt,
      minAmountOut,
      serviceFeeBps: 0,
      actions: [],
      routeData: { isDcl: true, poolIds: [best.poolId], amount_out: outAmt, min_amount_out: minAmountOut },
      error: null
    };
  } catch (err) {
    const fallback = sayRefDex(deps.translate, '获取报价失败，请稍后重试', 'Failed to fetch quote. Please try again.');
    const message = typeof deps.toUserFriendlyError === 'function'
      ? deps.toUserFriendlyError(err, '获取报价失败，请稍后重试', 'Failed to fetch quote. Please try again.')
      : fallback;
    return quoteFailure(deps.translate, {
      isDcl: true, dclContract, poolIds: [poolIdsList[0]], zh: message, en: message
    });
  }
}

/** token 对 → Ref v2 池 ID（先查已知表，再落到 list-pools API 并按 TVL 选最高）。 */
export async function resolveKnownOrApiRefV2PoolId(tokenA: unknown, tokenB: unknown, allowApiLookup = true, signal: AbortSignal | null = null, deps: NearRefDexDeps = {}): Promise<number | null> {
  if (!tokenA || !tokenB || tokenA === tokenB) return null;
  const sortedKey = [tokenA, tokenB].sort().join('|');
  const knownPools = deps.knownPools || KNOWN_REF_V2_POOLS;
  if ((knownPools as Record<string, number>)[sortedKey] !== undefined) return (knownPools as Record<string, number>)[sortedKey];
  if (!allowApiLookup) return null;
  const cached = _refV2PoolIdCache.get(sortedKey);
  if (cached && Date.now() - cached.ts < REF_POOL_CACHE_TTL_MS) return cached.id;
  try {
    const apiUrl = deps.poolApiUrl || REF_POOL_API_URL;
    const url = `${apiUrl}?token0=${encodeURIComponent(tokenA as string)}&token1=${encodeURIComponent(tokenB as string)}`;
    const fetchJson = deps.fetchJson;
    if (typeof fetchJson !== 'function') return null;
    const res = await fetchJson(url, signal ? { signal } : {}, 5000).catch(() => null);
    if (!Array.isArray(res) || res.length === 0) return null;
    const sorted = [...res as Array<Record<string, unknown>>].sort((a, b) => Number(b.tvl || 0) - Number(a.tvl || 0));
    const topId = Number(sorted[0] && sorted[0].id);
    const validId = Number.isFinite(topId) && topId >= 0 ? topId : null;
    if (validId !== null) _refV2PoolIdCache.set(sortedKey, { id: validId, ts: Date.now() });
    return validId;
  } catch (_) {
    return null;
  }
}

/** 直连 v2.ref-finance.near 单池报价（`get_return`）→ 可提交的 Swap action。 */
/** `quoteDirectRefV2SingleHop` 入参。 */
export interface QuoteDirectRefV2Params {
  poolId?: unknown;
  tokenIn?: unknown;
  tokenOut?: unknown;
  amountRaw?: unknown;
  slippageBps?: unknown;
  signal?: AbortSignal | null;
  deps?: NearRefDexDeps;
}

export async function quoteDirectRefV2SingleHop({
  poolId,
  tokenIn,
  tokenOut,
  amountRaw,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  signal = null,
  deps = {}
}: QuoteDirectRefV2Params = {}): Promise<NearDexQuote | null> {
  if (poolId === null || poolId === undefined) return null;
  const inId = tokenIn;
  const outId = tokenOut;
  const amtStr = String(amountRaw || '0');
  const retStr = await callView(deps, REF_FINANCE_CONTRACT, 'get_return', {
    pool_id: Number(poolId),
    token_in: inId,
    amount_in: amtStr,
    token_out: outId
  }, signal).catch(() => null);
  const outAmt = retStr !== null && retStr !== undefined ? String(retStr).trim() : '';
  if (!/^\d+$/.test(outAmt) || BigInt(outAmt) <= 0n) return null;
  const minOut = computeSlippageMinAmount(outAmt, slippageBps);
  const actions = [{
    pool_id: Number(poolId),
    token_in: inId,
    token_out: outId,
    amount_in: amtStr,
    min_amount_out: minOut
  }];
  return {
    ok: true,
    label: `Ref Finance V2 (#${poolId})`,
    routeSource: 'Ref Finance',
    contractId: REF_FINANCE_CONTRACT,
    tokenIn: inId,
    tokenOut: outId,
    amountIn: amtStr,
    amountOut: outAmt,
    minAmountOut: minOut,
    serviceFeeBps: 0,
    actions,
    routeData: { directPoolId: Number(poolId), actions, amount_out: outAmt },
    error: null
  };
}
