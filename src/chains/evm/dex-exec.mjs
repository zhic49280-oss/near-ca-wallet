// Chains 层 · EVM DEX 兑换交易构建、授权规划与多步执行。
// 依赖规则：只依赖同层 arc-usdc / erc20 / call / dex-quote，不 import UI / Domain / 旧全局。
import { normalizeArcUsdcParams } from './arc-usdc.mjs';
import { isNativeEvmToken, planEvmDexApproval } from './erc20.mjs';
import { flattenEvmCallSteps } from './call.mjs';
import { markAggCooldown } from './dex-quote.mjs';

async function buildEvmRouteTransaction({
  routeSource,
  routeData,
  cfg,
  wallet,
  srcToken,
  destToken,
  amountRaw,
  srcDecimals,
  slippageBps,
  feeBps,
  feeReceiver,
  isNative,
  isArcMainnet,
  effSrc,
  effDest,
  effAmt,
  aggCooldownStore,
  fetchJson,
  fromBaseUnits,
  toFriendlyError,
  openOceanApiUrl,
  lifiApiUrl,
  now
}) {
  if (routeSource === 'lifi') {
    const lifiSlip = ((Number(slippageBps) || 100) / 10000).toFixed(4);
    let lData = routeData;
    if (!lData.transactionRequest || String(lData.transactionRequest.from || '').toLowerCase() !== wallet.evmAddress.toLowerCase()) {
      lData = await fetchJson(
        `${lifiApiUrl}/quote?fromChain=${cfg.chainId}&toChain=${cfg.chainId}&fromToken=${encodeURIComponent(effSrc)}&toToken=${encodeURIComponent(effDest)}&fromAmount=${encodeURIComponent(effAmt)}&fromAddress=${encodeURIComponent(wallet.evmAddress)}&slippage=${lifiSlip}`,
        {},
        12000
      );
    }
    const txReq = lData && lData.transactionRequest;
    if (!txReq || !txReq.to || !txReq.data) {
      throw new Error(toFriendlyError(lData && lData.message, '兑换交易构建失败，请刷新报价后重试', 'Swap transaction build failed. Please refresh quote and retry.'));
    }
    return {
      toAddr: txReq.to,
      txData: txReq.data,
      txVal: txReq.value || '0',
      spenderAddr: (lData.estimate && lData.estimate.approvalAddress) || txReq.to
    };
  }

  if (routeSource === 'paraswap') {
    const bps = feeBps !== undefined && feeBps !== null && Number.isFinite(Number(feeBps)) ? Math.max(0, Math.round(Number(feeBps))) : 0;
    const paraPayload = {
      srcToken,
      destToken,
      srcAmount: String(amountRaw),
      priceRoute: routeData,
      userAddress: wallet.evmAddress,
      slippage: Number(slippageBps) || 100
    };
    if (bps > 0 && feeReceiver) {
      paraPayload.partner = 'pearlwallet';
      paraPayload.partnerAddress = feeReceiver;
      paraPayload.partnerFeeBps = bps;
    }
    const pBuild = await fetchJson(
      `https://api.paraswap.io/transactions/${cfg.chainId}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-client-id': 'nexus-wallet' },
        body: JSON.stringify(paraPayload)
      },
      12000
    ).catch((err) => {
      throw new Error(toFriendlyError(err, '兑换交易构建失败，请稍后重试', 'Swap transaction build failed. Please try again.'));
    });
    if (!pBuild || !pBuild.to || !pBuild.data) {
      throw new Error(toFriendlyError(pBuild && pBuild.error, '兑换交易构建失败，请刷新报价后重试', 'Swap transaction build failed. Please refresh quote and retry.'));
    }
    return {
      toAddr: pBuild.to,
      txData: pBuild.data,
      txVal: pBuild.value || '0',
      spenderAddr: (routeData && routeData.tokenTransferProxy) || pBuild.to
    };
  }

  if (routeSource === 'openocean' && cfg.openOcean) {
    const ooHuman = fromBaseUnits(String(amountRaw), srcDecimals);
    const ooSlip = ((Number(slippageBps) || 100) / 100).toFixed(2);
    const curFetch = (typeof globalThis !== 'undefined' && globalThis.fetch) || null;
    const ooBuild = await fetchJson(
      `${openOceanApiUrl}/${cfg.openOcean}/swap?inTokenAddress=${encodeURIComponent(srcToken)}&outTokenAddress=${encodeURIComponent(destToken)}&amount=${encodeURIComponent(ooHuman)}&slippage=${ooSlip}&account=${encodeURIComponent(wallet.evmAddress)}`,
      {},
      12000
    ).catch((err) => {
      if (err && (err.status === 403 || err.status === 429 || err.status >= 500)) {
        markAggCooldown(aggCooldownStore, 'openocean', curFetch, err.status === 403 ? 10 * 60_000 : 120_000, now);
      }
      throw new Error(toFriendlyError(err, '兑换路由暂时不可用，请刷新报价后重试', 'Swap route temporarily unavailable. Please refresh quote and retry.'));
    });
    const ooData = ooBuild && Number(ooBuild.code) === 200 ? ooBuild.data : null;
    if (!ooData || !ooData.to || !ooData.data) {
      throw new Error(toFriendlyError(ooBuild && ooBuild.message, '兑换交易构建失败，请刷新报价后重试', 'Swap transaction build failed. Please refresh quote and retry.'));
    }
    return {
      toAddr: ooData.to,
      txData: ooData.data,
      txVal: ooData.value || (isNative ? String(amountRaw) : '0'),
      spenderAddr: ooData.to
    };
  }

  const cleanSummary = { ...routeData };
  delete cleanSummary._arcNormSrc;
  delete cleanSummary._arcNormDest;
  delete cleanSummary._arcNormAmtIn;
  const buildRes = await fetchJson(
    `https://aggregator-api.kyberswap.com/${cfg.kyber}/api/v1/route/build`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-client-id': 'nexus-wallet' },
      body: JSON.stringify({
        routeSummary: cleanSummary,
        sender: wallet.evmAddress,
        recipient: wallet.evmAddress,
        slippageTolerance: Number(slippageBps) || 100
      })
    },
    12000
  ).catch((err) => {
    throw new Error(toFriendlyError(err, '兑换交易构建失败，请稍后重试', 'Swap transaction build failed. Please try again.'));
  });
  const buildData = buildRes && buildRes.code === 0 ? buildRes.data : null;
  if (!buildData || !buildData.routerAddress || !buildData.data) {
    throw new Error(toFriendlyError(buildRes && buildRes.message, '兑换交易构建失败，请刷新报价后重试', 'Swap transaction build failed. Please refresh quote and retry.'));
  }
  return {
    toAddr: buildData.routerAddress,
    txData: buildData.data,
    txVal: isArcMainnet ? String(buildData.transactionValue || '0') : (isNative ? String(amountRaw) : '0'),
    spenderAddr: buildData.routerAddress
  };
}

export async function executeEvmDexSwapFlow({
  wallet,
  chainKey,
  routeSource,
  routeData,
  srcToken,
  destToken,
  amountRaw,
  srcDecimals = 18,
  slippageBps = 100,
  tokenBalance = null,
  feeBps = 0,
  feeReceiver = '',
  gasBuffer = null,
  evmChains,
  aggCooldownStore,
  fetchJson,
  fromBaseUnits,
  validateBalance,
  resolveChainBalance,
  fetchNativeAndErc20Balance,
  ensureWalletSigningKeys,
  sendContractCall,
  toFriendlyError,
  openOceanApiUrl = 'https://open-api.openocean.finance/v4',
  lifiApiUrl = 'https://li.quest/v1',
  translate,
  now = () => Date.now()
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
  const key = String(chainKey || '').toLowerCase();
  const cfg = evmChains && evmChains[key];
  if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));

  const arcNorm = normalizeArcUsdcParams({
    chainKey: key,
    chainId: cfg.chainId,
    srcToken,
    destToken,
    amountRaw,
    srcDecimals
  });
  const isArcMainnet = arcNorm.isArcMainnet;
  const isNative = isNativeEvmToken(srcToken);
  const effSrc = (routeData && routeData._arcNormSrc) || arcNorm.effSrc;
  const effDest = (routeData && routeData._arcNormDest) || arcNorm.effDest;
  const effAmt = (routeData && routeData._arcNormAmtIn) || arcNorm.effAmtStr;

  const humanAmt = Number(fromBaseUnits(String(amountRaw), srcDecimals));
  if (isNative) {
    validateBalance({ wallet, chain: key, tokenSymbol: cfg.symbol, amount: humanAmt, isNative: true, gasBuffer });
  } else {
    let effectiveErc20 =
      tokenBalance !== null && tokenBalance !== undefined
        ? tokenBalance
        : (wallet.erc20Balances && wallet.erc20Balances[key] && wallet.erc20Balances[key][String(srcToken).toLowerCase()] !== undefined
            ? wallet.erc20Balances[key][String(srcToken).toLowerCase()]
            : null);
    if (effectiveErc20 === null && wallet.evmAddress) {
      const fetched = await fetchNativeAndErc20Balance(key, wallet.evmAddress, srcToken, srcDecimals).catch(() => null);
      if (fetched && fetched.tokenFormatted !== null && fetched.tokenFormatted !== undefined) {
        effectiveErc20 = fetched.tokenFormatted;
      }
    }
    if (effectiveErc20 !== null) {
      validateBalance({ wallet, chain: key, tokenSymbol: 'TOKEN', amount: humanAmt, isNative: false, tokenBalance: effectiveErc20 });
    }
    validateBalance({
      wallet,
      chain: key,
      tokenSymbol: cfg.symbol,
      amount: cfg.gasReserve,
      isNative: false,
      tokenBalance: resolveChainBalance(wallet, key)
    });
  }

  if (!routeData) throw new Error(t('缺少链上路由数据', 'Missing routeData'));

  await ensureWalletSigningKeys(wallet);
  const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);
  if (!wallet.evmAddress || (!wallet.evmPrivateKey && !hasNearMpc)) {
    throw new Error(t('NEAR 主账户或 MPC EVM 地址不可用', 'NEAR Master Account or MPC EVM address unavailable'));
  }

  const { toAddr, txData, txVal, spenderAddr } = await buildEvmRouteTransaction({
    routeSource,
    routeData,
    cfg,
    wallet,
    srcToken,
    destToken,
    amountRaw,
    srcDecimals,
    slippageBps,
    feeBps,
    feeReceiver,
    isNative,
    isArcMainnet,
    effSrc,
    effDest,
    effAmt,
    aggCooldownStore,
    fetchJson,
    fromBaseUnits,
    toFriendlyError,
    openOceanApiUrl,
    lifiApiUrl,
    now
  });

  const approval = planEvmDexApproval({
    srcToken: effSrc,
    isNative,
    isArcMainnet,
    spender: spenderAddr,
    to: toAddr,
    amountRaw: effAmt
  });
  return sendContractCall({
    wallet,
    chainKey: key,
    to: toAddr,
    data: txData,
    value: txVal,
    approvalToken: approval.approvalToken,
    spender: approval.spender,
    approvalAmount: approval.approvalAmount
  });
}

export async function executeEvmRawStepsFlow({
  wallet,
  chainKey,
  steps = [],
  evmChains,
  ensureWalletSigningKeys,
  sendEvmSteps,
  translate
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
  const key = String(chainKey || '').toLowerCase();
  const cfg = evmChains && evmChains[key];
  if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));
  if (!Array.isArray(steps) || steps.length === 0) throw new Error(t('缺少链上交易步骤', 'Missing EVM execution steps'));
  await ensureWalletSigningKeys(wallet);
  const execQueue = flattenEvmCallSteps(steps);
  if (execQueue.length === 0) throw new Error(t('未执行任何链上交易步骤', 'No executable EVM step found'));
  return sendEvmSteps({ wallet, chainKey: key, chainId: cfg.chainId, steps: execQueue });
}
