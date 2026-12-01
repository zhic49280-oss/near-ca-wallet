// Domain 层 · Relay / LI.FI 双桥询价与 Arc Mainnet (5042) 跨链桥接编排（原 060-bridges + 080 Case D/E）。
// 纯编排：Bridge 请求/解析端口（Infra）、DEX 合约端口与本地化端口由调用方注入，本模块不碰私钥。

import * as relayExecDefault from './relay-exec.mjs';
import { INTENTS_DEFAULT_TIMEOUT_MS, INTENTS_EVM_NATIVE_SENTINEL } from './intents-constants.mjs';

export async function quoteRelayBridgeClient({
  user,
  recipient,
  originChainId,
  destinationChainId,
  originCurrency,
  destinationCurrency,
  amount,
  slippageBps = 100,
  signal = null
} = {}, { getBridgeInfra, fetchJson, timeoutMs = INTENTS_DEFAULT_TIMEOUT_MS, translate } = {}) {
  const t = translate || ((_zh, en) => en);
  try {
    const infra = getBridgeInfra();
    const request = infra.buildRelayQuoteRequest({
      user,
      recipient,
      originChainId,
      destinationChainId,
      originCurrency,
      destinationCurrency,
      amount,
      slippageBps
    });
    if (!request.ok) {
      return { ok: false, error: t('缺少有效的 EVM 地址', 'Valid EVM address required for Relay bridge quote') };
    }
    const resp = await fetchJson(
      request.url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request.body),
        signal
      },
      timeoutMs
    );
    return infra.parseRelayQuoteResponse(resp);
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'Relay quote failed' };
  }
}

export async function quoteLifiBridgeClient({
  fromChain,
  toChain,
  fromToken,
  toToken,
  fromAmount,
  fromAddress,
  toAddress,
  slippageBps = 100,
  signal = null
} = {}, { getBridgeInfra, fetchJson, timeoutMs = INTENTS_DEFAULT_TIMEOUT_MS, translate } = {}) {
  const t = translate || ((_zh, en) => en);
  try {
    const infra = getBridgeInfra();
    const request = infra.buildLifiQuoteRequest({
      fromChain,
      toChain,
      fromToken,
      toToken,
      fromAmount,
      fromAddress,
      toAddress,
      slippageBps
    });
    if (!request.ok) {
      return { ok: false, error: t('缺少有效的 EVM 地址', 'Valid EVM address required for LI.FI bridge quote') };
    }
    const resp = await fetchJson(request.url, { signal }, timeoutMs);
    return infra.parseLifiQuoteResponse(resp);
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'LI.FI quote failed' };
  }
}

export async function compareEvmBridgesClient({
  user,
  recipient,
  originChainId,
  destinationChainId,
  originCurrency,
  destinationCurrency,
  amount,
  slippageBps = 100,
  signal = null
} = {}, { exec = relayExecDefault, quoteRelayBridge, quoteLifiBridge } = {}) {
  const [relayQ, lifiQ] = await Promise.all([
    quoteRelayBridge({ user, recipient, originChainId, destinationChainId, originCurrency, destinationCurrency, amount, slippageBps, signal }),
    quoteLifiBridge({
      fromChain: originChainId,
      toChain: destinationChainId,
      fromToken: originCurrency,
      toToken: destinationCurrency,
      fromAmount: amount,
      fromAddress: user,
      toAddress: recipient,
      slippageBps,
      signal
    })
  ]);
  const picked = exec.pickBestBridgeQuote([relayQ, lifiQ]);
  if (!picked.quote) return relayQ && relayQ.error ? relayQ : lifiQ;
  return { ...picked.quote, comparedBridgeCount: picked.comparedCount };
}

export async function quoteRelayToArcClient({
  fromBc,
  fromToken,
  toToken,
  amtStr,
  slippageBps = 100,
  recipient,
  evmAddress,
  signal = null
} = {}, ports = {}) {
  const {
    exec = relayExecDefault,
    contracts = null,
    arcBridgeEvmChains = {},
    arcUsdcContract = '',
    baseUsdc1ClickId = '',
    baseUsdcEvm = '',
    quoteBridgeToIntermediate,
    quoteRelayBridge,
    quoteLifiBridge,
    fromBaseUnits,
    translate
  } = ports;
  const t = translate || ((_zh, en) => en);

  const evmUser = exec.firstEvmAddress([evmAddress, recipient]);
  if (!evmUser) {
    return { ok: false, error: t('请先初始化或提供有效的 EVM 钱包地址', 'Valid EVM address required for Arc bridge quote') };
  }
  const arcRecip = exec.isEvmAddress(recipient) ? recipient : evmUser;
  const arcDestContract = exec.normalizeArcAssetContract(toToken.contractAddress, {
    sentinel: INTENTS_EVM_NATIVE_SENTINEL,
    arcUsdc: arcUsdcContract
  });
  const destIsArcUsdc = arcDestContract.toLowerCase() === String(arcUsdcContract || '').toLowerCase();
  const toDec = typeof toToken.decimals === 'number' ? toToken.decimals : (destIsArcUsdc ? 6 : 18);

  const directOriginChainId = arcBridgeEvmChains[fromBc];
  const arcBridgeRecip = destIsArcUsdc ? arcRecip : evmUser;
  let stage1 = null;
  let bridge = null;
  if (directOriginChainId && directOriginChainId !== 5042) {
    bridge = await compareEvmBridgesClient({
      user: evmUser,
      recipient: arcBridgeRecip,
      originChainId: directOriginChainId,
      destinationChainId: 5042,
      originCurrency: fromToken.contractAddress || INTENTS_EVM_NATIVE_SENTINEL,
      destinationCurrency: arcUsdcContract,
      amount: amtStr,
      slippageBps,
      signal
    }, { exec, quoteRelayBridge, quoteLifiBridge });
  } else {
    stage1 = await quoteBridgeToIntermediate(baseUsdc1ClickId, evmUser);
    if (!stage1 || !stage1.ok || !exec.isPositiveQuoteAmount(stage1.amountOut)) {
      return stage1 || { ok: false, error: t('跨链至 Base USDC 询价失败', 'Stage 1 Base USDC quote failed') };
    }
    bridge = await compareEvmBridgesClient({
      user: evmUser,
      recipient: arcBridgeRecip,
      originChainId: 8453,
      destinationChainId: 5042,
      originCurrency: baseUsdcEvm,
      destinationCurrency: arcUsdcContract,
      amount: stage1.amountOut,
      slippageBps,
      signal
    }, { exec, quoteRelayBridge, quoteLifiBridge });
  }

  if (!bridge || !bridge.ok) {
    return bridge || { ok: false, error: t('Relay/LI.FI 至 Arc 跨链询价失败', 'Bridge quote to Arc Mainnet failed') };
  }

  const arcUsdcOut = bridge.amountOut;
  let dexQuote = null;
  if (!destIsArcUsdc && contracts && typeof contracts.quoteEvmDexSwap === 'function') {
    dexQuote = await contracts.quoteEvmDexSwap({
      chainKey: 'arc',
      srcToken: arcUsdcContract,
      destToken: arcDestContract,
      amountRaw: arcUsdcOut,
      srcDecimals: 6,
      destDecimals: toDec,
      slippageBps,
      feeBps: 0,
      fromAddress: evmUser,
      signal
    });
    if (!dexQuote || !dexQuote.ok || !dexQuote.amountOut) {
      return dexQuote || { ok: false, error: t('Arc 链内 DEX 兑换询价失败', 'Arc DEX swap quote failed') };
    }
  }

  return exec.buildRelayToArcQuote({
    fromChain: fromBc,
    stage1,
    bridge,
    dexQuote,
    toDecimals: toDec,
    directOrigin: Boolean(directOriginChainId),
    baseUsdcAssetId: baseUsdc1ClickId,
    arcUsdcContract,
    formatAmount: fromBaseUnits
  });
}

export async function quoteRelayFromArcClient({
  toBc,
  fromToken,
  toToken,
  amtStr,
  slippageBps = 100,
  recipient,
  refundTo,
  nearAccountId,
  evmAddress,
  destIsPrl,
  resolvedDestAsset,
  signal = null
} = {}, ports = {}) {
  const {
    exec = relayExecDefault,
    contracts = null,
    arcUsdcContract = '',
    baseUsdc1ClickId = '',
    baseUsdcEvm = '',
    quoteRelayBridge,
    quoteLifiBridge,
    quoteCompositePrlSwap,
    quoteIntentSwapOrWithdraw,
    resolveTokenDecimals,
    fromBaseUnits,
    translate
  } = ports;
  const t = translate || ((_zh, en) => en);

  const evmUser = exec.firstEvmAddress([evmAddress, refundTo]);
  if (!evmUser) {
    return { ok: false, error: t('请先初始化或提供有效的 EVM 钱包地址', 'Valid EVM address required for Arc bridge quote') };
  }
  const arcSrcContract = exec.normalizeArcAssetContract(fromToken.contractAddress, {
    sentinel: INTENTS_EVM_NATIVE_SENTINEL,
    arcUsdc: arcUsdcContract
  });
  const srcIsArcUsdc = arcSrcContract.toLowerCase() === String(arcUsdcContract || '').toLowerCase();

  let arcUsdcAmt = srcIsArcUsdc && Number(fromToken.decimals) === 18
    ? exec.scaleArcNativeToUsdc6(amtStr)
    : amtStr;
  let stage1Dex = null;
  if (!srcIsArcUsdc && contracts && typeof contracts.quoteEvmDexSwap === 'function') {
    stage1Dex = await contracts.quoteEvmDexSwap({
      chainKey: 'arc',
      srcToken: arcSrcContract,
      destToken: arcUsdcContract,
      amountRaw: amtStr,
      srcDecimals: typeof fromToken.decimals === 'number' ? fromToken.decimals : 18,
      destDecimals: 6,
      slippageBps,
      feeBps: 0,
      fromAddress: evmUser,
      signal
    });
    if (!stage1Dex || !stage1Dex.ok || !stage1Dex.amountOut) {
      return stage1Dex || { ok: false, error: t('Arc 链内换出 USDC 失败', 'Arc DEX stage 1 quote failed') };
    }
    arcUsdcAmt = stage1Dex.amountOut;
  }

  const baseRecip = toBc === 'base' && exec.isEvmAddress(recipient) ? recipient : evmUser;
  const bestBridge = await compareEvmBridgesClient({
    user: evmUser,
    recipient: baseRecip,
    originChainId: 5042,
    destinationChainId: 8453,
    originCurrency: arcUsdcContract,
    destinationCurrency: baseUsdcEvm,
    amount: arcUsdcAmt,
    slippageBps,
    signal
  }, { exec, quoteRelayBridge, quoteLifiBridge });
  if (!bestBridge || !bestBridge.ok) {
    return bestBridge || { ok: false, error: t('Relay/LI.FI 至 Base 跨链询价失败', 'Bridge quote to Base failed') };
  }

  const destIsBaseUsdc = toBc === 'base' && String(toToken.contractAddress || '').toLowerCase() === String(baseUsdcEvm || '').toLowerCase();
  if (destIsBaseUsdc) {
    return exec.buildRelayFromArcQuote({
      stage1Dex,
      bridge: bestBridge,
      destIsBaseUsdc: true,
      arcUsdcRaw: arcUsdcAmt,
      comparedBridgeCount: bestBridge.comparedBridgeCount,
      formatAmount: fromBaseUnits
    });
  }

  const stage3 = destIsPrl
    ? await quoteCompositePrlSwap({
        originAsset: baseUsdc1ClickId,
        destinationAsset: resolvedDestAsset,
        amountRaw: bestBridge.amountOut,
        slippageBps,
        recipient,
        refundTo: evmUser,
        nearAccountId,
        signal
      })
    : await quoteIntentSwapOrWithdraw({
        originAsset: baseUsdc1ClickId,
        destinationAsset: resolvedDestAsset,
        amountRaw: bestBridge.amountOut,
        slippageBps,
        recipient,
        refundTo: evmUser,
        nearAccountId,
        depositType: 'ORIGIN_CHAIN',
        recipientType: 'DESTINATION_CHAIN',
        dry: true,
        signal
      });
  if (!stage3 || !stage3.ok) {
    return stage3 || { ok: false, error: t('Base USDC 转目标链询价失败', 'Stage 3 cross-chain quote failed') };
  }
  const toDec = typeof toToken.decimals === 'number' ? toToken.decimals : resolveTokenDecimals(resolvedDestAsset);
  return exec.buildRelayFromArcQuote({
    stage1Dex,
    bridge: bestBridge,
    stage3,
    arcUsdcRaw: arcUsdcAmt,
    toDecimals: toDec,
    comparedBridgeCount: bestBridge.comparedBridgeCount,
    formatAmount: fromBaseUnits
  });
}
