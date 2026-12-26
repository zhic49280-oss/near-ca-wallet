import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · Smart Hub 路由编排与跨链报价缓存/单飞去重客户端（原 070-smart-hub 编排）。
// 纯编排：网络报价、合约 DEX 报价、竞速器与本地化端口由调用方注入，本模块不碰私钥、不直接 import infra/chains。
//
// 类型口径：Smart Hub 的 Domain 决策面用 SmartHubDomain 显式声明（真实实现是 smart-hub.mjs）；
// 组合候选一律带 outBig（BigInt）参与排序，金额字符串原样透传给报价结果。

import * as smartHubDefault from './smart-hub.ts';
import { PLATFORM_FEE_BPS } from './service-fee-policy.ts';
import {
  EVM_NATIVE_1CLICK_MAP,
  INTENTS_EVM_NATIVE_SENTINEL,
  SMART_HUB_EVM_CHAINS,
  SOL_1CLICK_ASSET_ID,
  SOL_NATIVE_WSOL,
  extractNearTokenContract
} from './intents-constants.ts';
import { mergeAbortSignal } from './intents-near-pair-client.ts';
import type {
  DexContractsPort,
  MaybeQuote,
  QuoteFn,
  SwapQuotePayload,
  SwapTokenLike,
  TrFn
} from './client-types.ts';

/** 一条腿的判定结果。 */
interface HubLegs {
  originIsSolDex: boolean;
  originIsEvmDex: boolean;
  targetIsSolDex: boolean;
  targetIsEvmDex: boolean;
}

/** 入场候选（near 直连 or 跨链桥入）。 */
interface HubEntry {
  out: string;
  contract: string;
  symbol: string;
  bridgeIn?: SwapQuotePayload | null;
  hubAsset?: string;
}

/** 出场候选。 */
interface HubExit {
  contract: string;
  isFinal: boolean;
  asset: string;
}

/** 组合（入场 × 出场）。 */
interface HubCombo {
  e: HubEntry;
  x: HubExit;
}

/** 一条已完成的候选路径（排序与阶段构造的唯一输入）。 */
interface HubCandidate {
  ok: boolean;
  amountOut: string;
  e: HubEntry;
  x: HubExit;
  swapQ?: SwapQuotePayload | null;
  bridgeOut?: SwapQuotePayload | null;
  destDexQ?: SwapQuotePayload | null;
  midOut: string;
  finalOut: string;
  outBig: bigint;
  stageCount: number;
}

/** 入口池/出口池（Domain 从常量表挑选）。 */
interface HubPool {
  asset: string;
  [field: string]: unknown;
}

/** Smart Hub Domain 决策面（smart-hub.mjs 的真实导出）。 */
export interface SmartHubDomain {
  classifyHubLegs(
    args: { fromBc: string; toBc: string; fromToken: SwapTokenLike; toToken: SwapTokenLike; fromAsset: string; toAsset: string },
    deps: { solNativeMint: string; evmNativeSentinel: string; evmChains: readonly string[] }
  ): HubLegs;
  resolveHubBridgeOutDestination(args: Record<string, unknown>): string;
  resolveHubBridgeOutRecipient(args: Record<string, unknown>): string;
  pickEvmAddress(candidates: unknown[]): string | null;
  resolveHubEntryFeeBps(args: { hasBridgeOut: boolean }): number;
  createNearEntryOption(args: Record<string, unknown>): HubEntry;
  selectHubEntryPools(chain: string): HubPool[];
  createBridgedEntryOption(args: { pool: HubPool; quote: MaybeQuote }): HubEntry | null;
  createNearExitOption(args: Record<string, unknown>): HubExit;
  selectHubExitPools(chain: string): HubPool[];
  createHubExitOption(args: { pool: HubPool }): HubExit | null;
  buildHubCombinations(args: Record<string, unknown>): HubCombo[];
  countHubStages(args: Record<string, unknown>): number;
  rankHubCandidates(candidates: HubCandidate[]): HubCandidate[];
  buildHubStages(args: Record<string, unknown>): SwapQuotePayload['stages'];
  isDirectHubBridge(candidate: HubCandidate): boolean;
  resolveHubServiceFeeBps(args: { hasBridgeIn: boolean; hasBridgeOut: boolean }): number;
}

const smartHubDomainPort = smartHubDefault as unknown as SmartHubDomain;

/** Smart Hub 报价端口。 */
export interface SmartHubQuotePorts {
  translate?: TrFn;
  smartHubDomain?: SmartHubDomain;
  contracts?: DexContractsPort | null;
  resolveOneClickAssetId: (token: SwapTokenLike, chainHint?: string) => string;
  resolveTokenDecimals: (assetId: string) => number;
  fromBaseUnits: (raw: string, decimals: number) => string;
  quoteRawOneClick: QuoteFn;
  safeRaceWithGraceWindow: (
    promises: Array<Promise<HubCandidate | null>>,
    graceMs: number,
    totalMs: number
  ) => Promise<Array<PromiseSettledResult<HubCandidate | null>>>;
}

/** 跨链缓存/单飞端口。 */
export interface CrossChainCachePorts {
  quoteCache?: Map<string, { ts: number; fetchRef: unknown; val: SwapQuotePayload }> | null;
  quoteInFlight?: Map<string, { fetchRef: unknown; promise: Promise<SwapQuotePayload | null> }> | null;
  getFetchRef?: () => unknown;
  execQuote: (params: Record<string, unknown>) => Promise<SwapQuotePayload | null>;
  legacyQuote: (params: Record<string, unknown>) => Promise<SwapQuotePayload | null>;
  translate?: TrFn;
}

const EVM_NATIVE_MAP: Readonly<Record<string, string>> = EVM_NATIVE_1CLICK_MAP;

function errText(err: unknown, fallback: string): string {
  const message = err && typeof err === 'object' ? (err as { message?: unknown }).message : null;
  return typeof message === 'string' && message ? message : fallback;
}

function hubChainLabel(bc: unknown): string {
  const b = String(bc || '').toLowerCase();
  return b === 'prl' ? 'Pearl' : b.toUpperCase();
}

export async function quoteSmartHubRouteClient({
  fromToken,
  toToken,
  amountRaw,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  recipient,
  refundTo,
  nearAccountId,
  evmAddress = '',
  solAddress = '',
  signal = null
}: {
  fromToken?: SwapTokenLike | null;
  toToken?: SwapTokenLike | null;
  amountRaw?: unknown;
  slippageBps?: number;
  recipient?: string;
  refundTo?: string;
  nearAccountId?: string;
  evmAddress?: string;
  solAddress?: string;
  signal?: AbortSignal | null;
} = {}, ports: SmartHubQuotePorts): Promise<SwapQuotePayload> {
  const t: TrFn = ports.translate || ((_zh, en) => en);
  try {
    const domain = ports.smartHubDomain || smartHubDomainPort;
    const {
      contracts = null,
      resolveOneClickAssetId,
      resolveTokenDecimals,
      fromBaseUnits,
      quoteRawOneClick,
      safeRaceWithGraceWindow
    } = ports;

    const nearAcct = String(nearAccountId || '').trim();
    if (!fromToken || !toToken || !nearAcct || !contracts || typeof contracts.quoteNearRefFinanceSwap !== 'function') {
      return { ok: false, error: t('智能路由参数不完整', 'Smart route parameters incomplete') };
    }
    const fromBc = String(fromToken.blockchain || '').toLowerCase();
    const toBc = String(toToken.blockchain || '').toLowerCase();
    const amtStr = String(amountRaw || '0').trim();
    if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) return { ok: false, error: t('兑换数量无效', 'Invalid amount') };

    const { ctrl: hubCtrl, mergedSignal: hubSignal, cleanup } = mergeAbortSignal(signal);
    try {
      const fromAsset = resolveOneClickAssetId(fromToken, fromBc);
      const toAsset = resolveOneClickAssetId(toToken, toBc);
      const toDec = typeof toToken.decimals === 'number' ? toToken.decimals : resolveTokenDecimals(toAsset);
      const fromDec = typeof fromToken.decimals === 'number' ? fromToken.decimals : resolveTokenDecimals(fromAsset);
      const toNearContract = toBc === 'near' ? (toToken.contractAddress || extractNearTokenContract(toToken.assetId) || 'wrap.near') : null;
      const fromNearContract = fromBc === 'near' ? (fromToken.contractAddress || extractNearTokenContract(fromToken.assetId) || 'wrap.near') : null;
      if (fromBc === 'near' && toBc === 'near') return { ok: false, error: 'same-chain' };
      const okAmt = (q: MaybeQuote): boolean => Boolean(q && q.ok && /^\d+$/.test(String(q.amountOut || '')) && BigInt(String(q.amountOut)) > 0n);

      const legs = domain.classifyHubLegs(
        { fromBc, toBc, fromToken, toToken, fromAsset, toAsset },
        { solNativeMint: SOL_NATIVE_WSOL, evmNativeSentinel: INTENTS_EVM_NATIVE_SENTINEL, evmChains: SMART_HUB_EVM_CHAINS }
      );
      const bridgeOutDestAsset = domain.resolveHubBridgeOutDestination({
        targetIsSolDex: legs.targetIsSolDex,
        targetIsEvmDex: legs.targetIsEvmDex,
        toBc,
        toAsset,
        solAssetId: SOL_1CLICK_ASSET_ID,
        evmNativeMap: EVM_NATIVE_1CLICK_MAP
      });
      const bridgeOutRecipient = domain.resolveHubBridgeOutRecipient({
        targetIsSolDex: legs.targetIsSolDex,
        targetIsEvmDex: legs.targetIsEvmDex,
        solAddress,
        evmAddress,
        recipient
      });

      let stage0Dex: { chain: string; quote: SwapQuotePayload; label: string } | null = null;
      let bridgeInOriginAsset = fromAsset;
      let bridgeInAmountRaw = amtStr;
      const bridgeInRefundTo = refundTo || nearAcct;
      const jupQuote = contracts.quoteSolanaJupiterSwap;
      const evmQuote = contracts.quoteEvmDexSwap;
      if (legs.originIsSolDex && typeof jupQuote === 'function') {
        const jupS0 = await jupQuote({
          inputMint: fromToken.contractAddress,
          outputMint: SOL_NATIVE_WSOL,
          amountRaw: amtStr,
          slippageBps,
          signal: hubSignal
        }).catch(() => null);
        if (!jupS0 || !jupS0.outAmount || BigInt(jupS0.outAmount) <= 0n) {
          return { ok: false, error: t('Solana 源链 DEX 询价失败', 'Origin Solana DEX quote failed') };
        }
        stage0Dex = { chain: 'sol', quote: jupS0, label: `${jupS0.bestSource || 'Jupiter'} (➔SOL)` };
        bridgeInOriginAsset = SOL_1CLICK_ASSET_ID;
        bridgeInAmountRaw = String(jupS0.outAmount);
      } else if (legs.originIsEvmDex && EVM_NATIVE_MAP[fromBc] && typeof evmQuote === 'function') {
        const validEvmFrom = domain.pickEvmAddress([evmAddress, refundTo, recipient]);
        const evmS0 = await evmQuote({
          chainKey: fromBc,
          srcToken: fromToken.contractAddress,
          destToken: INTENTS_EVM_NATIVE_SENTINEL,
          amountRaw: amtStr,
          srcDecimals: fromDec,
          destDecimals: 18,
          slippageBps,
          fromAddress: validEvmFrom || undefined,
          signal: hubSignal
        }).catch(() => null);
        if (!evmS0 || !evmS0.ok || !evmS0.amountOut || BigInt(evmS0.amountOut) <= 0n) {
          return { ok: false, error: t('EVM 源链 DEX 询价失败', 'Origin EVM DEX quote failed') };
        }
        stage0Dex = { chain: fromBc, quote: evmS0, label: `${evmS0.bestSource || evmS0.label} (➔${fromBc.toUpperCase()})` };
        bridgeInOriginAsset = EVM_NATIVE_MAP[fromBc];
        bridgeInAmountRaw = String(evmS0.amountOut);
      }

      const hasBridgeOut = toBc !== 'near';
      const entryFeeBps = domain.resolveHubEntryFeeBps({ hasBridgeOut });
      let entries: HubEntry[] = [];
      let bridgeInErr = '';
      if (fromBc === 'near') {
        entries.push(domain.createNearEntryOption({
          contract: fromNearContract,
          decimals: fromDec,
          symbol: fromToken.symbol,
          amountRaw: amtStr,
          hubAsset: fromAsset
        }));
      } else {
        const bridged: Array<HubEntry | null> = await Promise.all(domain.selectHubEntryPools(fromBc).map(async (h: HubPool) => {
          if (String(bridgeInOriginAsset).toLowerCase() === h.asset.toLowerCase()) return null;
          const q = await quoteRawOneClick({
            originAsset: bridgeInOriginAsset,
            destinationAsset: h.asset,
            amountRaw: bridgeInAmountRaw,
            slippageBps,
            recipient: nearAcct,
            refundTo: bridgeInRefundTo,
            nearAccountId: nearAcct,
            depositType: 'ORIGIN_CHAIN',
            recipientType: 'DESTINATION_CHAIN',
            appFeeBps: entryFeeBps,
            dry: true,
            signal: hubSignal
          }).catch((err: unknown): SwapQuotePayload => ({ ok: false, error: errText(err, '') }));
          if (!okAmt(q) && q && q.error && !bridgeInErr) bridgeInErr = q.error;
          return domain.createBridgedEntryOption({ pool: h, quote: q });
        }));
        entries = bridged.filter((entry): entry is HubEntry => Boolean(entry));
      }
      if (entries.length === 0) {
        return { ok: false, error: bridgeInErr || t('该来源资产暂无法跨入 NEAR 流动性', 'Origin asset cannot be bridged into NEAR liquidity') };
      }

      const exits = toBc === 'near'
        ? [domain.createNearExitOption({ contract: toNearContract, decimals: toDec, symbol: toToken.symbol, asset: toAsset })]
        : domain.selectHubExitPools(toBc).map((h: HubPool) => domain.createHubExitOption({ pool: h })).filter((x): x is HubExit => Boolean(x));
      const combos = domain.buildHubCombinations({ entries, exits, fromBc, bridgeInOriginAsset, bridgeOutDestAsset });

      const nearRefQuote = contracts.quoteNearRefFinanceSwap;
      const evaluated = await safeRaceWithGraceWindow(combos.map(async ({ e, x }: HubCombo) => {
        try {
          let midOut = e.out;
          let swapQ: MaybeQuote = null;
          if (e.contract !== x.contract) {
            swapQ = await nearRefQuote({ tokenIn: e.contract, tokenOut: x.contract, amountRaw: e.out, slippageBps, signal: hubSignal }).catch(() => null);
            if (!okAmt(swapQ) || !swapQ) return null;
            midOut = String(swapQ.amountOut);
          }
          let bridgeOut: MaybeQuote = null;
          let finalOut = midOut;
          if (!x.isFinal) {
            bridgeOut = await quoteRawOneClick({
              originAsset: x.asset,
              destinationAsset: bridgeOutDestAsset,
              amountRaw: midOut,
              slippageBps,
              recipient: bridgeOutRecipient,
              refundTo: nearAcct,
              nearAccountId: nearAcct,
              depositType: 'ORIGIN_CHAIN',
              recipientType: 'DESTINATION_CHAIN',
              appFeeBps: PLATFORM_FEE_BPS,
              dry: true,
              signal: hubSignal
            }).catch(() => null);
            if (!okAmt(bridgeOut) || !bridgeOut) return null;
            finalOut = String(bridgeOut.amountOut);
          }
          let destDexQ: MaybeQuote = null;
          if (legs.targetIsSolDex && typeof jupQuote === 'function') {
            destDexQ = await jupQuote({
              inputMint: SOL_NATIVE_WSOL,
              outputMint: toToken.contractAddress,
              amountRaw: finalOut,
              slippageBps,
              signal: hubSignal
            }).catch(() => null);
            if (!destDexQ || !destDexQ.outAmount || BigInt(destDexQ.outAmount) <= 0n) return null;
            finalOut = String(destDexQ.outAmount);
          } else if (legs.targetIsEvmDex && typeof evmQuote === 'function') {
            const validEvmFrom = domain.pickEvmAddress([evmAddress, recipient, refundTo]);
            destDexQ = await evmQuote({
              chainKey: toBc,
              srcToken: INTENTS_EVM_NATIVE_SENTINEL,
              destToken: toToken.contractAddress,
              amountRaw: finalOut,
              srcDecimals: 18,
              destDecimals: toDec,
              slippageBps,
              fromAddress: validEvmFrom || undefined,
              signal: hubSignal
            }).catch(() => null);
            if (!destDexQ || !destDexQ.ok || !destDexQ.amountOut || BigInt(destDexQ.amountOut) <= 0n) return null;
            finalOut = String(destDexQ.amountOut);
          }
          const stageCount = domain.countHubStages({
            hasOriginDex: Boolean(stage0Dex),
            hasBridgeIn: Boolean(e.bridgeIn),
            hasNearSwap: Boolean(swapQ),
            hasBridgeOut: Boolean(bridgeOut),
            hasDestDex: Boolean(destDexQ)
          });
          if (stageCount === 0) return null;
          return { ok: true, amountOut: finalOut, e, x, swapQ, bridgeOut, destDexQ, midOut, finalOut, outBig: BigInt(finalOut), stageCount };
        } catch (_) {
          return null;
        }
      }), 1200, 11000);
      if (hubCtrl && !hubCtrl.signal.aborted) hubCtrl.abort();

      const ranked = domain.rankHubCandidates(
        evaluated.map((r) => (r && r.status === 'fulfilled' ? r.value : null)).filter((r): r is HubCandidate => Boolean(r))
      );
      if (ranked.length === 0) {
        return { ok: false, error: t('暂无可用的跨链/多跳兑换路径', 'No viable multi-stage route found') };
      }
      const best = ranked[0];
      const stages = domain.buildHubStages({
        best,
        stage0Dex,
        fromBc,
        toBc,
        bridgeInOriginAsset,
        bridgeOutDestAsset,
        bridgeOutRecipient
      });
      const labels: string[] = [];
      if (stage0Dex) labels.push(stage0Dex.label);
      if (best.e.bridgeIn) {
        labels.push(
          domain.isDirectHubBridge(best)
            ? `1Click (${hubChainLabel(fromBc)}➔${hubChainLabel(toBc)})`
            : `1Click (${hubChainLabel(fromBc)}➔NEAR ${best.e.symbol})`
        );
      }
      if (best.swapQ) labels.push(best.swapQ.label || 'Ref Finance');
      if (best.bridgeOut) labels.push(`1Click (NEAR➔${hubChainLabel(toBc)})`);
      if (best.destDexQ) {
        labels.push(best.destDexQ.routeLabel || best.destDexQ.bestSource || best.destDexQ.label || `${toBc.toUpperCase()} DEX`);
      }
      const routeLabel = `${ranked.length > 1 ? '⚡ ' : ''}${labels.join(' + ')}`;
      return {
        ok: true,
        compositeType: 'SMART_HUB_ROUTE',
        stages,
        depositAddress: null,
        memo: null,
        amountOut: best.finalOut,
        amountOutFormatted: fromBaseUnits(best.finalOut, toDec),
        amountInUsd: (best.e.bridgeIn && best.e.bridgeIn.amountInUsd) || null,
        amountOutUsd: (best.bridgeOut && best.bridgeOut.amountOutUsd) || null,
        serviceFeeBps: domain.resolveHubServiceFeeBps({ hasBridgeIn: Boolean(best.e.bridgeIn), hasBridgeOut: Boolean(best.bridgeOut) }),
        comparedPools: ranked.length,
        bestSource: labels.join(' + '),
        routeLabel,
        error: null
      };
    } finally {
      cleanup();
    }
  } catch (err) {
    const message = err && typeof err === 'object' ? (err as { message?: unknown }).message : null;
    return { ok: false, error: typeof message === 'string' && message ? message : t('智能路由询价失败', 'Smart route quote failed') };
  }
}

export async function quoteCrossChainWithDexRelayCached(
  params: Record<string, unknown> = {},
  ports: CrossChainCachePorts
): Promise<SwapQuotePayload | null> {
  const { fromToken, toToken, amountRaw, slippageBps = DEFAULT_SLIPPAGE_BPS, recipient, signal = null } = params as {
    fromToken?: SwapTokenLike | null;
    toToken?: SwapTokenLike | null;
    amountRaw?: unknown;
    slippageBps?: number;
    recipient?: string;
    signal?: AbortSignal | null;
  };
  const {
    quoteCache,
    quoteInFlight,
    getFetchRef = () => (typeof globalThis !== 'undefined' && globalThis.fetch) || null,
    execQuote,
    legacyQuote,
    translate
  } = ports;
  const t: TrFn = translate || ((_zh, en) => en);

  if (!fromToken || !toToken) return legacyQuote(params);
  const curFetch = getFetchRef();
  const cacheKey = `xc|${fromToken.blockchain}:${fromToken.assetId}|${toToken.blockchain}:${toToken.assetId}|${String(amountRaw || '')}|${slippageBps}|${String(recipient || '')}`;
  const hit = quoteCache ? quoteCache.get(cacheKey) : null;
  if (hit && hit.fetchRef === curFetch && Date.now() - hit.ts < 10_000) return { ...hit.val };

  const raceWithAbort = (promise: Promise<SwapQuotePayload | null>): Promise<SwapQuotePayload | null> => {
    if (!signal) return promise;
    return Promise.race([
      promise,
      new Promise<SwapQuotePayload>((resolve) => {
        const onA = () => resolve({ ok: false, error: t('请求已取消', 'Request aborted') });
        if (signal.aborted) onA();
        else signal.addEventListener('abort', onA, { once: true });
      })
    ]);
  };

  const inflight = quoteInFlight ? quoteInFlight.get(cacheKey) : null;
  if (inflight && inflight.fetchRef === curFetch) return raceWithAbort(inflight.promise);

  const run = execQuote({ ...params, signal: null }).then((res) => {
    if (res && res.ok && quoteCache) {
      quoteCache.set(cacheKey, { ts: Date.now(), fetchRef: curFetch, val: res });
      if (quoteCache.size > 60) {
        const oldest = quoteCache.keys().next().value;
        if (oldest !== undefined) quoteCache.delete(oldest);
      }
    }
    return res;
  }).finally(() => {
    if (!quoteInFlight) return;
    const cur = quoteInFlight.get(cacheKey);
    if (cur && cur.promise === run) quoteInFlight.delete(cacheKey);
  });
  if (quoteInFlight) quoteInFlight.set(cacheKey, { fetchRef: curFetch, promise: run });
  return raceWithAbort(run);
}
