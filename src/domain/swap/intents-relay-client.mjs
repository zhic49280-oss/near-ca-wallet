// Domain 层 · 跨链中继报价与多段路由编排客户端（原 080-cross-chain-relay）。
// 纯编排：DEX 合约端口、Domain 决策（支持测试 spy 注入）与本地化端口由调用方注入。

import * as relayExecDefault from './relay-exec.mjs';
import {
  EVM_NATIVE_1CLICK_MAP,
  INTENTS_EVM_NATIVE_SENTINEL,
  SOL_1CLICK_ASSET_ID,
  SOL_NATIVE_WSOL,
  isPrlAssetId
} from './intents-constants.mjs';
import { quoteRelayFromArcClient, quoteRelayToArcClient } from './intents-bridge-client.mjs';

function relayAmountOk(domain, value) {
  if (domain && typeof domain.isPositiveQuoteAmount === 'function') return domain.isPositiveQuoteAmount(value);
  const text = String(value === null || value === undefined ? '' : value);
  return /^\d+$/.test(text) && !/^0+$/.test(text);
}

export async function execQuoteCrossChainWithDexRelayClient(params = {}, ports = {}) {
  const { fromToken, toToken, signal = null } = params;
  const {
    relayDomain,
    warnFallback,
    legacyQuote,
    quoteSmartHubRoute,
    quoteNearcomConfidentialSwap,
    resolveOneClickAssetId,
    translate
  } = ports;
  const t = translate || ((_zh, en) => en);

  if (!fromToken || !toToken) return legacyQuote(params);
  const fromBc = String(fromToken.blockchain || '').toLowerCase();
  const toBc = String(toToken.blockchain || '').toLowerCase();
  if ((fromBc === 'near' && toBc === 'near') || fromBc === 'arc' || toBc === 'arc') {
    return legacyQuote(params);
  }

  const domain = relayDomain || null;
  if (!domain) {
    if (typeof warnFallback === 'function') warnFallback('selectRelayQuote');
    return legacyQuote(params);
  }
  const context = domain.analyzeRelayQuoteContext({
    fromToken,
    toToken,
    availNearBalance: params.availNearBalance,
    requireThirdPartyRecipient: Boolean(params.requireThirdPartyRecipient),
    hasConfidentialCreds: Boolean(params.nearPrivateSeedHex && params.nearPublicKey && (params.nearImplicitAddress || params.nearAddress)),
    resolveAssetId: (token, hint) => resolveOneClickAssetId(token, hint),
    isPrlAssetId,
    solNativeMint: SOL_NATIVE_WSOL
  });
  if (!context) return legacyQuote(params);

  const fanout = typeof domain.planRelayQuoteFanout === 'function'
    ? domain.planRelayQuoteFanout({ fastDirectPair: context.fastDirectPair, hasConfidentialCreds: context.tryConfidential })
    : { mode: context.fastDirectPair ? 'fast_direct' : 'parallel', confidentialTimeoutMs: context.tryConfidential ? 3500 : 0, smartGraceAfterLegacyMs: 2000 };

  if (fanout.mode === 'fast_direct') {
    const legacyDirect = await legacyQuote(params).catch((e) => ({ ok: false, error: e && e.message ? e.message : 'legacy failed' }));
    if ((signal && signal.aborted) || (legacyDirect && legacyDirect.ok && relayAmountOk(domain, legacyDirect.amountOut))) return legacyDirect;
    const smartFallback = await quoteSmartHubRoute(params).catch((e) => ({ ok: false, error: e && e.message ? e.message : 'smart route failed' }));
    return (smartFallback && smartFallback.ok) ? smartFallback : legacyDirect;
  }

  const smartPromise = quoteSmartHubRoute(params).catch((e) => ({ ok: false, error: e && e.message ? e.message : 'smart route failed' }));
  const legacyPromise = legacyQuote(params).catch((e) => ({ ok: false, error: e && e.message ? e.message : 'legacy failed' }));
  const confPromise = fanout.confidentialTimeoutMs > 0
    ? Promise.race([
        quoteNearcomConfidentialSwap({ ...params, dry: true }).catch((e) => ({ ok: false, error: e && e.message ? e.message : 'confidential quote failed' })),
        new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: 'confidential quote timeout' }), fanout.confidentialTimeoutMs))
      ])
    : Promise.resolve({ ok: false, error: 'skipped' });

  const cappedSmartPromise = new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(val);
    };
    smartPromise.then(finish);
    legacyPromise.then((leg) => {
      if (!settled && leg && leg.ok && relayAmountOk(domain, leg.amountOut)) {
        timer = setTimeout(() => finish({ ok: false, error: 'smart route timeout' }), fanout.smartGraceAfterLegacyMs);
      }
    });
  });

  const [smart, legacy, conf] = await Promise.all([cappedSmartPromise, legacyPromise, confPromise]);
  const selected = domain.selectRelayQuote({
    smart,
    legacy,
    conf,
    prlInvolved: context.prlInvolved,
    lowNearGas: context.lowNearGas,
    requireThirdPartyRecipient: Boolean(params.requireThirdPartyRecipient)
  });
  if (selected && selected.quote) return selected.quote;
  return { ok: false, error: t('暂无跨链报价', 'No cross-chain quote available') };
}

export async function quoteCrossChainWithDexRelayLegacyClient({
  fromToken,
  toToken,
  amountRaw,
  slippageBps = 100,
  recipient,
  refundTo,
  nearAccountId,
  solAddress,
  evmAddress,
  requireThirdPartyRecipient = false,
  signal = null
} = {}, ports = {}) {
  const t = ports.translate || ((_zh, en) => en);
  if (!fromToken || !toToken) {
    return { ok: false, error: t('缺少代币参数', 'Missing fromToken or toToken') };
  }
  const {
    execDomain = relayExecDefault,
    contracts = null,
    resolveOneClickAssetId,
    resolveTokenDecimals,
    fromBaseUnits,
    quoteBestNearPairSwap,
    quoteIntentSwapOrWithdraw,
    quoteCompositePrlSwap,
    quoteRelayBridge,
    quoteLifiBridge,
    arcBridgeEvmChains = {},
    arcUsdcContract = '',
    baseUsdc1ClickId = '',
    baseUsdcEvm = ''
  } = ports;

  const fromBc = String(fromToken.blockchain || '').toLowerCase();
  const toBc = String(toToken.blockchain || '').toLowerCase();
  const amtStr = String(amountRaw || '0').trim();

  if (fromBc === 'near' && toBc === 'near') {
    return quoteBestNearPairSwap({ fromToken, toToken, amountRaw: amtStr, slippageBps, recipient, nearAccountId, requireThirdPartyRecipient, signal });
  }

  const originIsPrl = isPrlAssetId(fromToken.assetId);
  const destIsPrl = isPrlAssetId(toToken.assetId);
  const resolvedOriginAsset = resolveOneClickAssetId(fromToken, fromBc);
  const resolvedDestAsset = resolveOneClickAssetId(toToken, toBc);
  const exec = execDomain;
  if (!exec) {
    return { ok: false, error: t('跨链路由模块不可用，请更新应用后重试', 'Cross-chain route module unavailable; please update the app') };
  }
  const route = exec.classifyLegacyRelayRoute({
    fromToken,
    toToken,
    resolvedOriginAsset,
    resolvedDestAsset,
    originIsPrl,
    destIsPrl,
    solNativeMint: SOL_NATIVE_WSOL,
    evmNativeSentinel: INTENTS_EVM_NATIVE_SENTINEL,
    evmChainKeys: ['eth', 'base', 'arb', 'bsc', 'hood']
  });
  if (!route) return { ok: false, error: t('缺少代币参数', 'Missing fromToken or toToken') };

  if (route.branch === 'PRL_PAIR') {
    const prlRes = await quoteIntentSwapOrWithdraw({
      originAsset: resolvedOriginAsset,
      destinationAsset: resolvedDestAsset,
      amountRaw: amtStr,
      slippageBps,
      recipient,
      refundTo,
      nearAccountId,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      dry: true,
      signal
    });
    return exec.labelPrlCompositeRoute(prlRes);
  }

  const quoteBridgeToIntermediate = async (interAssetId, interRecipient) => {
    if (originIsPrl) {
      return quoteCompositePrlSwap({
        originAsset: resolvedOriginAsset,
        destinationAsset: interAssetId,
        amountRaw: amtStr,
        slippageBps,
        recipient: interRecipient,
        refundTo,
        nearAccountId,
        signal
      });
    }
    if (route.originSolDex && contracts && typeof contracts.quoteSolanaJupiterSwap === 'function') {
      const solS1 = await contracts.quoteSolanaJupiterSwap({
        inputMint: fromToken.contractAddress,
        outputMint: SOL_NATIVE_WSOL,
        amountRaw: amtStr,
        slippageBps,
        signal
      });
      return quoteIntentSwapOrWithdraw({
        originAsset: SOL_1CLICK_ASSET_ID,
        destinationAsset: interAssetId,
        amountRaw: solS1.outAmount,
        slippageBps,
        recipient: interRecipient,
        refundTo: solAddress || refundTo,
        nearAccountId,
        depositType: 'ORIGIN_CHAIN',
        recipientType: 'DESTINATION_CHAIN',
        dry: true,
        signal
      });
    }
    if (resolvedOriginAsset.toLowerCase() === interAssetId.toLowerCase()) {
      return { ok: true, amountOut: amtStr, amountInUsd: null, serviceFeeBps: 0 };
    }
    return quoteIntentSwapOrWithdraw({
      originAsset: resolvedOriginAsset,
      destinationAsset: interAssetId,
      amountRaw: amtStr,
      slippageBps,
      recipient: interRecipient,
      refundTo,
      nearAccountId,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      dry: true,
      signal
    });
  };

  if (route.branch === 'TO_ARC') {
    return quoteRelayToArcClient(
      { fromBc, fromToken, toToken, amtStr, slippageBps, recipient, evmAddress, signal },
      { exec, contracts, arcBridgeEvmChains, arcUsdcContract, baseUsdc1ClickId, baseUsdcEvm, quoteBridgeToIntermediate, quoteRelayBridge, quoteLifiBridge, fromBaseUnits, translate: t }
    );
  }

  if (route.branch === 'FROM_ARC') {
    return quoteRelayFromArcClient(
      { toBc, fromToken, toToken, amtStr, slippageBps, recipient, refundTo, nearAccountId, evmAddress, destIsPrl, resolvedDestAsset, signal },
      { exec, contracts, arcUsdcContract, baseUsdc1ClickId, baseUsdcEvm, quoteRelayBridge, quoteLifiBridge, quoteCompositePrlSwap, quoteIntentSwapOrWithdraw, resolveTokenDecimals, fromBaseUnits, translate: t }
    );
  }

  if (route.branch === 'TO_SOL' && contracts && typeof contracts.quoteSolanaJupiterSwap === 'function') {
    const canTryDirect = exec.isOneClickDirectAsset(resolvedDestAsset);
    const solRecip = solAddress || recipient;
    const directPromise = canTryDirect
      ? quoteIntentSwapOrWithdraw({
          originAsset: resolvedOriginAsset,
          destinationAsset: resolvedDestAsset,
          amountRaw: amtStr,
          slippageBps,
          recipient: solRecip,
          refundTo,
          nearAccountId,
          depositType: 'ORIGIN_CHAIN',
          recipientType: 'DESTINATION_CHAIN',
          dry: true,
          signal
        }).catch(() => null)
      : Promise.resolve(null);

    const relayPromise = (async () => {
      if (!toToken.contractAddress || toToken.contractAddress === SOL_NATIVE_WSOL) return null;
      const stage1 = await quoteBridgeToIntermediate(SOL_1CLICK_ASSET_ID, solRecip);
      if (!stage1 || !stage1.ok || !relayAmountOk(exec, stage1.amountOut)) return stage1;
      const stage2 = await contracts.quoteSolanaJupiterSwap({
        inputMint: SOL_NATIVE_WSOL,
        outputMint: toToken.contractAddress,
        amountRaw: stage1.amountOut,
        slippageBps,
        signal
      });
      const toDec = typeof toToken.decimals === 'number' ? toToken.decimals : 6;
      return exec.buildRelayToSolQuote({ stage1, stage2, solAssetId: SOL_1CLICK_ASSET_ID, toDecimals: toDec, formatAmount: fromBaseUnits });
    })().catch((err) => ({ ok: false, error: err && err.message ? err.message : 'SOL DEX relay failed' }));

    const [dirRes, relRes] = await Promise.allSettled([directPromise, relayPromise]);
    const dirVal = dirRes.status === 'fulfilled' ? dirRes.value : null;
    const relVal = relRes.status === 'fulfilled' ? relRes.value : null;
    const directPayload = dirVal && dirVal.ok && relayAmountOk(exec, dirVal.amountOut)
      ? { ...dirVal, routeLabel: dirVal.routeLabel || '1Click Solver' }
      : null;
    const picked = exec.pickBestBridgeQuote([directPayload, relVal]);
    if (picked.quote) return picked.quote;
    return relVal || dirVal || { ok: false, error: t('暂无跨链至 Solana DEX 报价', 'No Solana DEX relay quote available') };
  }

  if (route.branch === 'FROM_SOL' && contracts && typeof contracts.quoteSolanaJupiterSwap === 'function') {
    try {
      const stage1 = await contracts.quoteSolanaJupiterSwap({
        inputMint: fromToken.contractAddress,
        outputMint: SOL_NATIVE_WSOL,
        amountRaw: amtStr,
        slippageBps,
        signal
      });
      const solRefund = solAddress || refundTo;
      const stage2 = await quoteIntentSwapOrWithdraw({
        originAsset: SOL_1CLICK_ASSET_ID,
        destinationAsset: resolvedDestAsset,
        amountRaw: stage1.outAmount,
        slippageBps,
        recipient,
        refundTo: solRefund,
        nearAccountId,
        depositType: 'ORIGIN_CHAIN',
        recipientType: 'DESTINATION_CHAIN',
        dry: true,
        signal
      });
      if (!stage2 || !stage2.ok) return stage2 || { ok: false, error: t('第二阶段跨链询价失败', 'Stage 2 cross-chain quote failed') };
      return exec.buildRelayFromSolQuote({ stage1, stage2, solAssetId: SOL_1CLICK_ASSET_ID });
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : t('Solana DEX 跨链询价失败', 'SOL DEX cross-chain quote failed') };
    }
  }

  const canTryDirectCross = route.originDirect && route.destDirect;
  const evmInterAsset = EVM_NATIVE_1CLICK_MAP[toBc];
  const canTryEvmRelay = Boolean(route.targetEvmToken && evmInterAsset && contracts && typeof contracts.quoteEvmDexSwap === 'function');

  const runEvmRelay = async () => {
    const targetEvmRecip = evmAddress || recipient;
    const stage1 = await quoteBridgeToIntermediate(evmInterAsset, targetEvmRecip);
    if (!stage1 || !stage1.ok || !relayAmountOk(exec, stage1.amountOut)) {
      return stage1 || { ok: false, error: 'Stage 1 EVM bridge failed' };
    }
    const stage2 = await contracts.quoteEvmDexSwap({
      chainKey: toBc,
      srcToken: INTENTS_EVM_NATIVE_SENTINEL,
      destToken: toToken.contractAddress,
      amountRaw: stage1.amountOut,
      srcDecimals: 18,
      destDecimals: typeof toToken.decimals === 'number' ? toToken.decimals : 18,
      slippageBps,
      fromAddress: exec.isEvmAddress(targetEvmRecip) ? targetEvmRecip : undefined,
      signal
    });
    if (!stage2 || !stage2.ok || !stage2.amountOut) return stage2 || { ok: false, error: 'Stage 2 EVM DEX quote failed' };
    return exec.buildRelayToEvmDexQuote({ toChain: toBc, intermediateAssetId: evmInterAsset, stage1, stage2 });
  };

  let dirVal = null;
  if (canTryDirectCross) {
    dirVal = await quoteIntentSwapOrWithdraw({
      originAsset: resolvedOriginAsset,
      destinationAsset: resolvedDestAsset,
      amountRaw: amtStr,
      slippageBps,
      recipient,
      refundTo,
      nearAccountId,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      dry: true,
      signal
    }).catch((err) => ({ ok: false, error: err && err.message ? err.message : 'Direct 1Click quote failed' }));
    if (dirVal && dirVal.ok && relayAmountOk(exec, dirVal.amountOut)) {
      return { ...dirVal, routeLabel: dirVal.routeLabel || '1Click Cross-Chain' };
    }
  }

  if (canTryEvmRelay) {
    const relVal = await runEvmRelay().catch((err) => ({ ok: false, error: err && err.message ? err.message : 'EVM DEX relay failed' }));
    if (relVal && relVal.ok && relayAmountOk(exec, relVal.amountOut)) return relVal;
    return dirVal || relVal;
  }

  return dirVal || { ok: false, error: t('暂无跨链报价', 'No cross-chain quote available') };
}
