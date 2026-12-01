// Domain 层 · Smart Hub 路由编排与跨链报价缓存/单飞去重客户端（原 070-smart-hub 编排）。
// 纯编排：网络报价、合约 DEX 报价、竞速器与本地化端口由调用方注入，本模块不碰私钥、不直接 import infra/chains。

import * as smartHubDefault from './smart-hub.mjs';
import {
  EVM_NATIVE_1CLICK_MAP,
  INTENTS_EVM_NATIVE_SENTINEL,
  SMART_HUB_EVM_CHAINS,
  SOL_1CLICK_ASSET_ID,
  SOL_NATIVE_WSOL,
  extractNearTokenContract
} from './intents-constants.mjs';
import { mergeAbortSignal } from './intents-near-pair-client.mjs';

function hubChainLabel(bc) {
  const b = String(bc || '').toLowerCase();
  return b === 'prl' ? 'Pearl' : b.toUpperCase();
}

export async function quoteSmartHubRouteClient({
  fromToken,
  toToken,
  amountRaw,
  slippageBps = 100,
  recipient,
  refundTo,
  nearAccountId,
  evmAddress = '',
  solAddress = '',
  signal = null
} = {}, ports = {}) {
  const t = ports.translate || ((_zh, en) => en);
  try {
    const domain = ports.smartHubDomain || smartHubDefault;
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
      const okAmt = (q) => q && q.ok && /^\d+$/.test(String(q.amountOut || '')) && BigInt(q.amountOut) > 0n;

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

      let stage0Dex = null;
      let bridgeInOriginAsset = fromAsset;
      let bridgeInAmountRaw = amtStr;
      const bridgeInRefundTo = refundTo || nearAcct;
      if (legs.originIsSolDex && typeof contracts.quoteSolanaJupiterSwap === 'function') {
        const jupS0 = await contracts.quoteSolanaJupiterSwap({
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
      } else if (legs.originIsEvmDex && EVM_NATIVE_1CLICK_MAP[fromBc] && typeof contracts.quoteEvmDexSwap === 'function') {
        const validEvmFrom = domain.pickEvmAddress([evmAddress, refundTo, recipient]);
        const evmS0 = await contracts.quoteEvmDexSwap({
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
        bridgeInOriginAsset = EVM_NATIVE_1CLICK_MAP[fromBc];
        bridgeInAmountRaw = String(evmS0.amountOut);
      }

      const hasBridgeOut = toBc !== 'near';
      const entryFeeBps = domain.resolveHubEntryFeeBps({ hasBridgeOut });
      let entries = [];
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
        const bridged = await Promise.all(domain.selectHubEntryPools(fromBc).map(async (h) => {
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
          }).catch((err) => ({ ok: false, error: err && err.message ? err.message : '' }));
          if (!okAmt(q) && q && q.error && !bridgeInErr) bridgeInErr = q.error;
          return domain.createBridgedEntryOption({ pool: h, quote: q });
        }));
        entries = bridged.filter(Boolean);
      }
      if (entries.length === 0) {
        return { ok: false, error: bridgeInErr || t('该来源资产暂无法跨入 NEAR 流动性', 'Origin asset cannot be bridged into NEAR liquidity') };
      }

      const exits = toBc === 'near'
        ? [domain.createNearExitOption({ contract: toNearContract, decimals: toDec, symbol: toToken.symbol, asset: toAsset })]
        : domain.selectHubExitPools(toBc).map((h) => domain.createHubExitOption({ pool: h })).filter(Boolean);
      const combos = domain.buildHubCombinations({ entries, exits, fromBc, bridgeInOriginAsset, bridgeOutDestAsset });

      const evaluated = await safeRaceWithGraceWindow(combos.map(async ({ e, x }) => {
        try {
          let midOut = e.out;
          let swapQ = null;
          if (e.contract !== x.contract) {
            swapQ = await contracts.quoteNearRefFinanceSwap({ tokenIn: e.contract, tokenOut: x.contract, amountRaw: e.out, slippageBps, signal: hubSignal }).catch(() => null);
            if (!okAmt(swapQ)) return null;
            midOut = String(swapQ.amountOut);
          }
          let bridgeOut = null;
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
              appFeeBps: 25,
              dry: true,
              signal: hubSignal
            }).catch(() => null);
            if (!okAmt(bridgeOut)) return null;
            finalOut = String(bridgeOut.amountOut);
          }
          let destDexQ = null;
          if (legs.targetIsSolDex && typeof contracts.quoteSolanaJupiterSwap === 'function') {
            destDexQ = await contracts.quoteSolanaJupiterSwap({
              inputMint: SOL_NATIVE_WSOL,
              outputMint: toToken.contractAddress,
              amountRaw: finalOut,
              slippageBps,
              signal: hubSignal
            }).catch(() => null);
            if (!destDexQ || !destDexQ.outAmount || BigInt(destDexQ.outAmount) <= 0n) return null;
            finalOut = String(destDexQ.outAmount);
          } else if (legs.targetIsEvmDex && typeof contracts.quoteEvmDexSwap === 'function') {
            const validEvmFrom = domain.pickEvmAddress([evmAddress, recipient, refundTo]);
            destDexQ = await contracts.quoteEvmDexSwap({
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
        evaluated.map((r) => (r && r.status === 'fulfilled' ? r.value : null)).filter(Boolean)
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
      const labels = [];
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
    return { ok: false, error: err && err.message ? err.message : t('智能路由询价失败', 'Smart route quote failed') };
  }
}

export async function quoteCrossChainWithDexRelayCached(params = {}, ports = {}) {
  const { fromToken, toToken, amountRaw, slippageBps = 100, recipient, signal = null } = params;
  const {
    quoteCache,
    quoteInFlight,
    getFetchRef = () => (typeof globalThis !== 'undefined' && globalThis.fetch) || null,
    execQuote,
    legacyQuote,
    translate
  } = ports;
  const t = translate || ((_zh, en) => en);

  if (!fromToken || !toToken) return legacyQuote(params);
  const curFetch = getFetchRef();
  const cacheKey = `xc|${fromToken.blockchain}:${fromToken.assetId}|${toToken.blockchain}:${toToken.assetId}|${String(amountRaw || '')}|${slippageBps}|${String(recipient || '')}`;
  const hit = quoteCache ? quoteCache.get(cacheKey) : null;
  if (hit && hit.fetchRef === curFetch && Date.now() - hit.ts < 10_000) return { ...hit.val };

  const raceWithAbort = (promise) => {
    if (!signal) return promise;
    return Promise.race([
      promise,
      new Promise((resolve) => {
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
      if (quoteCache.size > 60) quoteCache.delete(quoteCache.keys().next().value);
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
