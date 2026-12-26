import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
import { LIFI_API_URL, OPENOCEAN_API_URL } from '../../shared/endpoints.ts';
// Chains 层 · EVM DEX 聚合报价（KyberSwap / ParaSwap / LI.FI / OpenOcean 竞速与冷却）。
// 依赖规则：只依赖同层 arc-usdc.mjs，不 import UI / Domain / 旧全局。
//
// 类型说明：本模块的共享 EVM 类型（EvmChainConfig / Translate / FetchJson / FromBaseUnits 等）
// 与 dex-exec、contracts-host 同层复用，统一从本文件导出，避免出现第二份链配置/注入面描述。
// 报价结果是判别联合：ok=false 时只有 error 文案，ok=true 时才有最优路由与金额。
import { normalizeArcUsdcParams } from './arc-usdc.ts';

/** EVM 链键（小写短名，如 'eth' / 'arb' / 'arc'）。 */
export type EvmChainKey = string;

/** EVM 链配置（EVM_CHAINS 的只读表项；字段以 ./registry.mjs 为准）。 */
export interface EvmChainConfig {
  chainId: number;
  name?: string;
  symbol?: string;
  rpc?: string;
  rpcs?: readonly string[];
  supportsMulticall3?: boolean;
  kyber?: string | null;
  openOcean?: string | null;
  explorer?: string;
  gasReserve?: number;
  [key: string]: unknown;
}

/** EVM 链表（键 = 链短名）。 */
export type EvmChainTable = Record<string, EvmChainConfig>;

/** 中英双语翻译函数（zh 中文, en 英文）。 */
export type Translate = (zh: string, en: string) => string;

/** 带超时的 JSON 抓取（注入实现；返回原始响应体）。 */
export type FetchJson = (url: string, options?: unknown, timeoutMs?: number) => Promise<unknown>;

/** 最小单位 → 人类可读金额（注入 domain/amounts 的实现）。 */
export type FromBaseUnits = (baseStr: string, decimals: number) => string;

/** 聚合器冷却表：值可以是旧格式的时间戳数字，或 { until, fetchRef } 记录。 */
export type EvmAggCooldownEntry = number | { until: number; fetchRef: unknown };

/** 聚合器冷却表（按 provider 键写入）。 */
export type EvmAggCooldownStore = Record<string, EvmAggCooldownEntry>;

/** settled 结果：保留 status 判别，避免把 rejected 的 reason 当响应体读。 */
export type SettledOf<T> = { status: 'fulfilled'; value: T } | { status: 'rejected'; reason: unknown };

/** 竞速执行器：先等 graceMs，任一候选就绪即可结束，最多等到 hardMs。 */
export type RaceWithGraceWindow = (
  promises: Array<Promise<unknown>>,
  isReady: (value: unknown) => boolean,
  graceMs: number,
  hardMs: number,
  ctrl: AbortController | null
) => Promise<unknown[]>;

/** 报价缓存 + 同键去重执行器（注入 src/chains/shared 的实现）。 */
export type QuoteCacheRunner<T> = (cacheKey: string, ttlMs: number, fn: () => Promise<T>) => Promise<T>;

/** 报价来源（决定 dex-exec 走哪个构建分支）。 */
export type EvmDexRouteSource = 'kyber' | 'paraswap' | 'lifi' | 'openocean';

/** 报价路由数据：聚合器原始报价 + Arc 归一标记（_arcNorm*）。 */
export interface EvmDexRouteData {
  _arcNormSrc?: string;
  _arcNormDest?: string;
  _arcNormAmtIn?: string;
  tokenTransferProxy?: string;
  [key: string]: unknown;
}

/** 竞速候选（内部结构，按 outBig 排序取最优）。 */
export interface EvmDexQuoteCandidate {
  routeSource: EvmDexRouteSource;
  label: string;
  outBig: bigint;
  amountOut: string;
  amountInUsd: string | null;
  amountOutUsd: string | null;
  routeData: EvmDexRouteData;
}

/** 报价失败：没有任何可用路由 / 金额过小（error 是本地化文案）。 */
export interface EvmDexQuoteFailure {
  ok: false;
  routeSource: null;
  label: null;
  amountOut: null;
  amountOutFormatted: null;
  amountInUsd: null;
  amountOutUsd: null;
  routeData: null;
  comparedPools: number;
  error: string;
}

/** 报价成功：最优路由 + 人类可读金额 + 参与比价的池数。 */
export interface EvmDexQuoteSuccess {
  ok: true;
  routeSource: EvmDexRouteSource;
  label: string;
  bestSource: string;
  comparedPools: number;
  routeLabel: string;
  amountOut: string;
  amountOutFormatted: string;
  amountInUsd: string | null;
  amountOutUsd: string | null;
  routeData: EvmDexRouteData;
  slippageBps: number;
  serviceFeeBps: number;
  error: null;
}

/** 报价结果（判别联合：ok 决定是否可读取 amountOut / routeData）。 */
export type EvmDexQuoteResult = EvmDexQuoteFailure | EvmDexQuoteSuccess;

/** KyberSwap /routes 响应（只声明本模块读取的字段）。 */
interface KyberRouteSummary {
  amountOut?: string | null;
  amountInUsd?: string | null;
  amountOutUsd?: string | null;
  [key: string]: unknown;
}

interface KyberRoutesResponse {
  code?: number;
  data?: { routeSummary?: KyberRouteSummary | null } | null;
}

/** ParaSwap /prices 响应（只声明本模块读取的字段）。 */
interface ParaSwapPriceRoute {
  destAmount?: string | null;
  srcUSD?: string | null;
  destUSD?: string | null;
  [key: string]: unknown;
}

interface ParaSwapPriceResponse {
  priceRoute?: ParaSwapPriceRoute | null;
}

/** LI.FI /quote 响应（只声明本模块读取的字段）。 */
interface LiFiEstimate {
  toAmount?: string | number | null;
  fromAmountUSD?: string | null;
  toAmountUSD?: string | null;
  approvalAddress?: string | null;
  [key: string]: unknown;
}

interface LiFiQuoteResponse {
  estimate?: LiFiEstimate | null;
  [key: string]: unknown;
}

/** OpenOcean /quote 响应（只声明本模块读取的字段）。 */
interface OpenOceanQuoteResponse {
  code?: number;
  data?: { outAmount?: string | number | null; [key: string]: unknown } | null;
}

/** Arc USDC 归一结果（./arc-usdc.mjs 的输出面）。 */
export interface ArcUsdcNormalizedParams {
  isArcMainnet: boolean;
  arcSrcNative: boolean;
  arcDestNative: boolean;
  effSrc: string;
  effDest: string;
  effSrcDec: number;
  effDestDec: number;
  effAmtStr: string;
  scaleArcOut: (rawOutStr: string) => bigint;
}

/** Arc USDC 归一入参（./arc-usdc.mjs normalizeArcUsdcParams 的入参面）。 */
export interface ArcUsdcNormalizeInput {
  chainKey?: string;
  chainId?: number | string | null;
  srcToken?: string | null;
  destToken?: string | null;
  amountRaw?: string | number | bigint | null;
  srcDecimals?: number;
  destDecimals?: number;
}

/**
 * ./arc-usdc.mjs 仍是 JS 实现（checkJs:false），入参面在 TS 里只推出带默认值的两个字段；
 * 这里在边界收窄一次，调用点就能拿到完整入参/返回类型。
 */
const normalizeArcUsdc = normalizeArcUsdcParams as unknown as (params: ArcUsdcNormalizeInput) => ArcUsdcNormalizedParams;

export function isAggCoolingDown(
  cooldownStore: EvmAggCooldownStore | null | undefined,
  prov: string,
  fetchRef: unknown,
  now: () => number = () => Date.now()
): boolean {
  const entry = cooldownStore ? cooldownStore[prov] : null;
  if (!entry) return false;
  if (typeof entry === 'number') return entry > now();
  return entry.fetchRef === fetchRef && entry.until > now();
}

export function markAggCooldown(
  cooldownStore: EvmAggCooldownStore | null | undefined,
  prov: string,
  fetchRef: unknown,
  ms = 120_000,
  now: () => number = () => Date.now()
): void {
  if (!cooldownStore) return;
  cooldownStore[prov] = { until: now() + ms, fetchRef };
}

/** 聚合器 URL 集合（某家冷却中或该链不支持时为 null）。 */
export interface EvmAggUrls {
  kyberUrl: string | null;
  paraUrl: string | null;
  ooUrl: string | null;
  lifiUrl: string | null;
}

export interface BuildEvmAggUrlsParams {
  key: EvmChainKey;
  cfg: EvmChainConfig;
  effSrc: string;
  effDest: string;
  effSrcDec: number;
  effDestDec: number;
  effAmtStr: string;
  slipNum: number;
  bps: number;
  feeReceiver: string;
  isArcMainnet: boolean;
  validFromAddr: string;
  aggCooldownStore: EvmAggCooldownStore | null | undefined;
  curFetch: unknown;
  fromBaseUnits: FromBaseUnits;
  openOceanApiUrl: string;
  lifiApiUrl: string;
  now: () => number;
}

function buildEvmAggUrls({
  key,
  cfg,
  effSrc,
  effDest,
  effSrcDec,
  effDestDec,
  effAmtStr,
  slipNum,
  bps,
  feeReceiver,
  isArcMainnet,
  validFromAddr,
  aggCooldownStore,
  curFetch,
  fromBaseUnits,
  openOceanApiUrl,
  lifiApiUrl,
  now
}: BuildEvmAggUrlsParams): EvmAggUrls {
  const cooling = (prov: string) => isAggCoolingDown(aggCooldownStore, prov, curFetch, now);
  const feeQueryKyber =
    bps > 0 && feeReceiver
      ? `&feeAmount=${bps}&isInBps=true&chargeFeeBy=currency_in&feeReceiver=${encodeURIComponent(feeReceiver)}`
      : '';
  const kyberUrl =
    cfg.kyber && !cooling(`kyber:${key}`)
      ? `https://aggregator-api.kyberswap.com/${cfg.kyber}/api/v1/routes?tokenIn=${encodeURIComponent(effSrc)}&tokenOut=${encodeURIComponent(effDest)}&amountIn=${encodeURIComponent(effAmtStr)}${feeQueryKyber}`
      : null;

  const feeQueryPara =
    bps > 0 && feeReceiver
      ? `&partner=pearlwallet&partnerAddress=${encodeURIComponent(feeReceiver)}&partnerFeeBps=${bps}`
      : '';
  const skipPara = cfg.chainId === 999 || cfg.chainId === 4663 || cfg.chainId === 5042 || cooling(`paraswap:${key}`);
  const paraUrl = !skipPara
    ? `https://api.paraswap.io/prices?srcToken=${encodeURIComponent(effSrc)}&destToken=${encodeURIComponent(effDest)}&amount=${encodeURIComponent(effAmtStr)}&srcDecimals=${effSrcDec}&destDecimals=${effDestDec}&network=${cfg.chainId}&side=SELL${feeQueryPara}`
    : null;

  const ooAmountHuman = fromBaseUnits(effAmtStr, effSrcDec);
  const ooSlippagePct = (slipNum / 100).toFixed(2);
  const ooUrl =
    cfg.openOcean && !cooling('openocean')
      ? `${openOceanApiUrl}/${cfg.openOcean}/quote?inTokenAddress=${encodeURIComponent(effSrc)}&outTokenAddress=${encodeURIComponent(effDest)}&amount=${encodeURIComponent(ooAmountHuman)}&slippage=${ooSlippagePct}`
      : null;

  const lifiSlip = (slipNum / 10000).toFixed(4);
  const lifiUrl =
    isArcMainnet && validFromAddr && !cooling(`lifi:${key}`)
      ? `${lifiApiUrl}/quote?fromChain=${cfg.chainId}&toChain=${cfg.chainId}&fromToken=${encodeURIComponent(effSrc)}&toToken=${encodeURIComponent(effDest)}&fromAmount=${encodeURIComponent(effAmtStr)}&fromAddress=${encodeURIComponent(validFromAddr)}&slippage=${lifiSlip}`
      : null;

  return { kyberUrl, paraUrl, ooUrl, lifiUrl };
}

/** 各聚合器 settled 结果 + Arc 输出放大函数，收集成候选列表（保持原始三家顺序）。 */
export interface CollectEvmQuoteCandidatesParams {
  kRes: SettledOf<KyberRoutesResponse>;
  pRes: SettledOf<ParaSwapPriceResponse>;
  lRes: SettledOf<LiFiQuoteResponse>;
  scaleArcOut: (rawOutStr: string) => bigint;
  effSrc: string;
  effDest: string;
  effAmtStr: string;
}

function collectEvmQuoteCandidates({
  kRes,
  pRes,
  lRes,
  scaleArcOut,
  effSrc,
  effDest,
  effAmtStr
}: CollectEvmQuoteCandidatesParams): EvmDexQuoteCandidate[] {
  const candidates: EvmDexQuoteCandidate[] = [];
  const kRoute =
    kRes.status === 'fulfilled' && kRes.value && kRes.value.code === 0 && kRes.value.data && kRes.value.data.routeSummary
      ? kRes.value.data.routeSummary
      : null;
  if (kRoute && kRoute.amountOut) {
    const scaledOut = scaleArcOut(kRoute.amountOut);
    candidates.push({
      routeSource: 'kyber',
      label: 'KyberSwap',
      outBig: scaledOut,
      amountOut: scaledOut.toString(),
      amountInUsd: kRoute.amountInUsd || null,
      amountOutUsd: kRoute.amountOutUsd || null,
      routeData: { ...kRoute, _arcNormSrc: effSrc, _arcNormDest: effDest, _arcNormAmtIn: effAmtStr }
    });
  }

  const pRoute =
    pRes.status === 'fulfilled' && pRes.value && pRes.value.priceRoute && pRes.value.priceRoute.destAmount
      ? pRes.value.priceRoute
      : null;
  if (pRoute && pRoute.destAmount) {
    candidates.push({
      routeSource: 'paraswap',
      label: 'ParaSwap',
      outBig: BigInt(pRoute.destAmount),
      amountOut: String(pRoute.destAmount),
      amountInUsd: pRoute.srcUSD || null,
      amountOutUsd: pRoute.destUSD || null,
      routeData: pRoute
    });
  }

  const lQuote = lRes.status === 'fulfilled' ? lRes.value : null;
  const lEstimate = lQuote && lQuote.estimate ? lQuote.estimate : null;
  const lRoute = lQuote && lEstimate && lEstimate.toAmount ? lQuote : null;
  if (lRoute && lEstimate && /^\d+$/.test(String(lEstimate.toAmount)) && BigInt(lEstimate.toAmount as string) > 0n) {
    const scaledOut = scaleArcOut(lEstimate.toAmount as string);
    candidates.push({
      routeSource: 'lifi',
      label: 'LI.FI',
      outBig: scaledOut,
      amountOut: scaledOut.toString(),
      amountInUsd: lEstimate.fromAmountUSD || null,
      amountOutUsd: lEstimate.toAmountUSD || null,
      routeData: { ...lRoute, _arcNormSrc: effSrc, _arcNormDest: effDest, _arcNormAmtIn: effAmtStr }
    });
  }
  return candidates;
}

export interface QuoteEvmDexSwapFlowParams {
  chainKey?: string;
  srcToken?: string | null;
  destToken?: string | null;
  amountRaw?: string | number | bigint | null;
  srcDecimals?: number;
  destDecimals?: number;
  slippageBps?: number;
  feeBps?: number | string | null;
  feeReceiver?: string;
  fromAddress?: string;
  signal?: AbortSignal | null;
  evmChains: EvmChainTable | null | undefined;
  aggCooldownStore: EvmAggCooldownStore | null | undefined;
  withQuoteCacheAndDedup: QuoteCacheRunner<EvmDexQuoteResult>;
  fetchJson: FetchJson;
  raceWithGraceWindow: RaceWithGraceWindow;
  fromBaseUnits: FromBaseUnits;
  openOceanApiUrl?: string;
  lifiApiUrl?: string;
  translate?: Translate | null;
  now?: () => number;
}

export async function quoteEvmDexSwapFlow({
  chainKey,
  srcToken,
  destToken,
  amountRaw,
  srcDecimals = 18,
  destDecimals = 18,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  feeBps = 0,
  feeReceiver = '',
  fromAddress = '',
  signal = null,
  evmChains,
  aggCooldownStore,
  withQuoteCacheAndDedup,
  fetchJson,
  raceWithGraceWindow,
  fromBaseUnits,
  openOceanApiUrl = OPENOCEAN_API_URL,
  lifiApiUrl = LIFI_API_URL,
  translate,
  now = () => Date.now()
}: QuoteEvmDexSwapFlowParams = {} as unknown as QuoteEvmDexSwapFlowParams): Promise<EvmDexQuoteResult> {
  const t: Translate = typeof translate === 'function' ? translate : (zh) => zh;
  const key = String(chainKey || '').toLowerCase();
  const cfg = evmChains && evmChains[key];
  if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));
  if (!srcToken || !destToken) throw new Error(t('缺少代币地址', 'Missing srcToken or destToken'));

  const amtStr = String(amountRaw === undefined || amountRaw === null ? '' : amountRaw).trim();
  if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
    throw new Error(t('兑换数量必须大于 0', 'amountRaw must be positive'));
  }

  const { isArcMainnet, effSrc, effDest, effSrcDec, effDestDec, effAmtStr, scaleArcOut } = normalizeArcUsdc({
    chainKey: key,
    chainId: cfg.chainId,
    srcToken,
    destToken,
    amountRaw: amtStr,
    srcDecimals,
    destDecimals
  });
  if (!/^\d+$/.test(effAmtStr) || BigInt(effAmtStr) <= 0n) {
    return {
      ok: false,
      routeSource: null,
      label: null,
      amountOut: null,
      amountOutFormatted: null,
      amountInUsd: null,
      amountOutUsd: null,
      routeData: null,
      comparedPools: 0,
      error: t('兑换数量过小', 'Amount too small')
    };
  }

  const bps =
    feeBps !== undefined && feeBps !== null && Number.isFinite(Number(feeBps)) ? Math.max(0, Math.round(Number(feeBps))) : 0;
  const validFromAddr = /^0x[0-9a-fA-F]{40}$/.test(String(fromAddress || '')) ? String(fromAddress).trim() : '';
  const slipNum = Number(slippageBps) || 100;
  const evmCacheKey = `evm:${key}:${effSrc.toLowerCase()}:${effDest.toLowerCase()}:${effAmtStr}:${slipNum}:${bps}:${validFromAddr.toLowerCase()}`;

  return withQuoteCacheAndDedup(evmCacheKey, 10_000, async () => {
    const curFetch = (typeof globalThis !== 'undefined' && globalThis.fetch) || null;
    const { kyberUrl, paraUrl, ooUrl, lifiUrl } = buildEvmAggUrls({
      key,
      cfg,
      effSrc,
      effDest,
      effSrcDec,
      effDestDec,
      effAmtStr,
      slipNum,
      bps,
      feeReceiver,
      isArcMainnet,
      validFromAddr,
      aggCooldownStore,
      curFetch,
      fromBaseUnits,
      openOceanApiUrl,
      lifiApiUrl,
      now
    });

    const localCtrl: AbortController | null = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const mergedSig: AbortSignal | null =
      localCtrl &&
      signal &&
      typeof AbortSignal !== 'undefined' &&
      typeof (AbortSignal as unknown as { any?: unknown }).any === 'function'
        ? (AbortSignal as unknown as { any: (signals: AbortSignal[]) => AbortSignal }).any([signal, localCtrl.signal])
        : localCtrl
          ? localCtrl.signal
          : signal;
    let onExtAbort: (() => void) | null = null;
    if (localCtrl && signal && (!mergedSig || mergedSig === localCtrl.signal)) {
      if (signal.aborted) localCtrl.abort();
      else {
        onExtAbort = () => localCtrl.abort();
        signal.addEventListener('abort', onExtAbort, { once: true });
      }
    }

    const fetchAgg = (url: string | null, prov: string, timeout = 4500): Promise<unknown> => {
      if (!url) return Promise.resolve(null);
      const fetchOpts: { signal: AbortSignal | null; headers?: Record<string, string> } = { signal: mergedSig };
      if (url.includes('aggregator-api.kyberswap.com')) {
        fetchOpts.headers = { 'x-client-id': 'nexus-wallet' };
      }
      return fetchJson(url, fetchOpts, timeout).catch((err) => {
        if (
          !(localCtrl && localCtrl.signal.aborted) &&
          err &&
          (err.status === 403 || err.status === 429 || err.name === 'AbortError' || err.status >= 500)
        ) {
          markAggCooldown(aggCooldownStore, prov, curFetch, err.status === 403 ? 10 * 60_000 : 120_000, now);
        }
        return null;
      });
    };

    try {
      const settled = (await raceWithGraceWindow(
        [fetchAgg(kyberUrl, `kyber:${key}`, 4500), fetchAgg(paraUrl, `paraswap:${key}`, 4500), fetchAgg(lifiUrl, `lifi:${key}`, 4500)],
        (v) => {
          const raw = v as
            | {
                code?: unknown;
                data?: { routeSummary?: { amountOut?: unknown } | null } | null;
                priceRoute?: { destAmount?: unknown } | null;
                estimate?: { toAmount?: unknown } | null;
              }
            | null
            | undefined;
          return Boolean(
            raw &&
              ((raw.code === 0 && raw.data && raw.data.routeSummary && raw.data.routeSummary.amountOut) ||
                (raw.priceRoute && raw.priceRoute.destAmount) ||
                (raw.estimate && raw.estimate.toAmount))
          );
        },
        1200,
        5000,
        localCtrl
      )) as unknown as [SettledOf<KyberRoutesResponse>, SettledOf<ParaSwapPriceResponse>, SettledOf<LiFiQuoteResponse>];
      const [kRes, pRes, lRes] = settled;

      const candidates = collectEvmQuoteCandidates({ kRes, pRes, lRes, scaleArcOut, effSrc, effDest, effAmtStr });

      if (candidates.length === 0 && ooUrl) {
        const ooVal = (await fetchJson(ooUrl, { signal }, 4000).catch((err) => {
          const msg = String((err && err.message) || '');
          const status = (err && Number(err.status)) || (/403|forbidden|cloudflare/i.test(msg) ? 403 : 0);
          if (status === 403 && err && !err.status) err.status = 403;
          if (status === 403 || status === 429 || (err && err.name === 'AbortError') || status >= 500) {
            markAggCooldown(aggCooldownStore, 'openocean', curFetch, status === 403 ? 10 * 60_000 : 120_000, now);
          }
          return null;
        })) as OpenOceanQuoteResponse | null;
        const ooRoute = ooVal && Number(ooVal.code) === 200 && ooVal.data && ooVal.data.outAmount ? ooVal.data : null;
        if (ooRoute && /^\d+$/.test(String(ooRoute.outAmount)) && BigInt(ooRoute.outAmount as string) > 0n) {
          const scaledOut = scaleArcOut(String(ooRoute.outAmount));
          candidates.push({
            routeSource: 'openocean',
            label: 'OpenOcean',
            outBig: scaledOut,
            amountOut: scaledOut.toString(),
            amountInUsd: null,
            amountOutUsd: null,
            routeData: { ...ooRoute, _arcNormSrc: effSrc, _arcNormDest: effDest, _arcNormAmtIn: effAmtStr }
          });
        }
      }

      if (candidates.length === 0) {
        return {
          ok: false,
          routeSource: null,
          label: null,
          amountOut: null,
          amountOutFormatted: null,
          amountInUsd: null,
          amountOutUsd: null,
          routeData: null,
          comparedPools: 0,
          error: t('暂无链上聚合报价', 'No DEX quote available')
        };
      }

      candidates.sort((a, b) => (b.outBig > a.outBig ? 1 : b.outBig < a.outBig ? -1 : 0));
      const best = candidates[0];
      const comparedPools = candidates.length;
      const routeLabel =
        comparedPools > 1
          ? `⚡ ${t('最优', 'Best')}: ${best.label} (${t(`比价 ${comparedPools} 池`, `${comparedPools} pools`)})`
          : best.label;
      return {
        ok: true,
        routeSource: best.routeSource,
        label: best.label,
        bestSource: best.label,
        comparedPools,
        routeLabel,
        amountOut: best.amountOut,
        amountOutFormatted: fromBaseUnits(best.amountOut, destDecimals),
        amountInUsd: best.amountInUsd,
        amountOutUsd: best.amountOutUsd,
        routeData: best.routeData,
        slippageBps,
        serviceFeeBps: bps,
        error: null
      };
    } finally {
      if (signal && onExtAbort) {
        try {
          signal.removeEventListener('abort', onExtAbort);
        } catch (_) {}
      }
    }
  });
}
