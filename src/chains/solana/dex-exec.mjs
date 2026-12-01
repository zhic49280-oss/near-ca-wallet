// Chains 层 · Solana DEX（Jupiter / Raydium）报价与执行编排。
// 依赖规则：只依赖同层 jupiter.mjs，不 import UI / Domain / 旧全局。
import {
  buildJupiterSwapTransaction,
  buildRaydiumSwapTransaction,
  quoteSolanaSwap
} from './jupiter.mjs';

const JITO_SOL_MINT = 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn';

export function resolveSolanaTokenDecimals({ mint, registry = null, wsolMint, fallback = 6 } = {}) {
  if (wsolMint && mint === wsolMint) return 9;
  if (mint === JITO_SOL_MINT) return 9;
  if (registry) {
    const lists = [
      registry.UNIFIED_CORE_TOKENS,
      registry.DEX_CHAIN_TOKENS && registry.DEX_CHAIN_TOKENS.sol,
      registry.DEX_SWAP_TOKENS && registry.DEX_SWAP_TOKENS.sol
    ];
    for (const list of lists) {
      if (Array.isArray(list)) {
        const hit = list.find((item) => item && item.assetId === mint);
        if (hit && typeof hit.decimals === 'number') return hit.decimals;
      }
    }
  }
  return fallback;
}

export async function quoteSolanaJupiterSwapFlow({
  inputMint,
  outputMint,
  amountRaw,
  slippageBps = 100,
  platformFeeBps = 0,
  signal = null,
  chains = null,
  withQuoteCacheAndDedup,
  jupiterBases,
  raydiumApi,
  fetchJson,
  translate
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  if (!inputMint || !outputMint) {
    throw new Error(t('缺少 Solana 代币 Mint 地址', 'Missing Solana inputMint or outputMint'));
  }
  const amtStr = String(amountRaw === undefined || amountRaw === null ? '' : amountRaw).trim();
  if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
    throw new Error(t('兑换数量必须大于 0', 'amountRaw must be a positive integer string'));
  }
  const slip = Number(slippageBps) || 100;
  const solFeeBps = Number.isFinite(Number(platformFeeBps)) ? Math.max(0, Math.round(Number(platformFeeBps))) : 0;
  const cacheKey = `sol:${inputMint}:${outputMint}:${amtStr}:${slip}:${solFeeBps}`;
  const quoteFn = (chains && chains.quoteSolanaSwap) || quoteSolanaSwap;

  return withQuoteCacheAndDedup(cacheKey, 10_000, async () => {
    let quote;
    try {
      quote = await quoteFn({
        inputMint,
        outputMint,
        amountRaw: amtStr,
        slippageBps: slip,
        platformFeeBps: solFeeBps,
        jupiterBases,
        raydiumApi,
        fetchJson,
        signal
      });
    } catch (err) {
      if (err && err.code === 'SOLANA_DEX_MINT_REQUIRED') {
        throw new Error(t('缺少 Solana 代币 Mint 地址', 'Missing Solana inputMint or outputMint'));
      }
      if (err && err.code === 'SOLANA_DEX_AMOUNT_INVALID') {
        throw new Error(t('兑换数量必须大于 0', 'amountRaw must be a positive integer string'));
      }
      if (err && err.code === 'SOLANA_DEX_QUOTE_UNAVAILABLE') {
        throw new Error(err.detail || t('Jupiter / Raydium 暂无报价', 'Solana DEX quote unavailable'));
      }
      throw err;
    }
    const routeLabel = quote.comparedPools > 1
      ? `⚡ ${t('最优', 'Best')}: ${quote.bestSource} (${t(`比价 ${quote.comparedPools} 池`, `${quote.comparedPools} pools`)})`
      : quote.bestSource;
    return { ...quote, routeLabel };
  });
}

export async function executeSolanaJupiterSwapFlow({
  wallet,
  quoteResponse,
  wrapAndUnwrapSol = true,
  feeAccount = null,
  tokenBalance = null,
  inputDecimals = null,
  gasBuffer = null,
  wsolMint,
  jupiterApi,
  raydiumApi,
  chains = null,
  fromBaseUnits,
  validateBalance,
  resolveSolBalance,
  ensureWalletSigningKeys,
  resolveTokenDecimals,
  resolveFeeAta,
  requoteWithoutFee,
  fetchJson,
  runRpc,
  signAndBroadcastBase64Tx,
  toFriendlyError,
  translate
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
  if (!quoteResponse || !quoteResponse.inputMint || !quoteResponse.inAmount) {
    throw new Error(t('缺少有效的 Jupiter 报价数据', 'Valid quoteResponse is required'));
  }

  const inputMint = quoteResponse.inputMint;
  if (inputMint === wsolMint) {
    const amtSol = Number(fromBaseUnits(String(quoteResponse.inAmount), 9));
    validateBalance({ wallet, chain: 'sol', tokenSymbol: 'SOL', amount: amtSol, isNative: true, gasBuffer });
  } else {
    const dec = typeof inputDecimals === 'number' ? inputDecimals : resolveTokenDecimals(inputMint, 6);
    const amtToken = Number(fromBaseUnits(String(quoteResponse.inAmount), dec));
    const cachedSplBal =
      tokenBalance !== null && tokenBalance !== undefined
        ? tokenBalance
        : (wallet.splBalances && wallet.splBalances[inputMint] !== undefined ? wallet.splBalances[inputMint] : null);
    if (cachedSplBal !== null) {
      validateBalance({ wallet, chain: 'sol', tokenSymbol: 'SPL', amount: amtToken, isNative: false, tokenBalance: cachedSplBal });
    }
    validateBalance({ wallet, chain: 'sol', tokenSymbol: 'SOL', amount: 0.002, isNative: false, tokenBalance: resolveSolBalance(wallet) });
  }

  await ensureWalletSigningKeys(wallet);
  const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);
  if (!wallet.solAddress || (!wallet.solPrivateSeedHex && !hasNearMpc)) {
    throw new Error(t('NEAR 主账户或 MPC Solana 地址不可用', 'NEAR Master Account or MPC Solana address unavailable'));
  }

  const buildRayFn = (chains && chains.buildRaydiumSwapTransaction) || buildRaydiumSwapTransaction;
  const buildJupFn = (chains && chains.buildJupiterSwapTransaction) || buildJupiterSwapTransaction;

  let activeQuote = quoteResponse;
  if (activeQuote.bestSource === 'Raydium V1' && activeQuote._raydiumRawResponse) {
    let rayTx = null;
    try {
      rayTx = await buildRayFn({
        quote: activeQuote,
        owner: wallet.solAddress,
        runRpc,
        apiBase: raydiumApi,
        fetchJson
      });
    } catch (_) {
      rayTx = null;
    }
    if (rayTx) {
      return signAndBroadcastBase64Tx(rayTx, wallet.solPrivateSeedHex || null, wallet, 'solana-1');
    }
    if (activeQuote._jupiterQuote) {
      activeQuote = activeQuote._jupiterQuote;
    } else {
      throw new Error(t('兑换交易构建失败，请刷新报价后重试', 'Swap transaction build failed. Please refresh quote and retry.'));
    }
  } else if (activeQuote._jupiterQuote) {
    activeQuote = activeQuote._jupiterQuote;
  }

  let resolvedFeeAccount = feeAccount;
  if (activeQuote.platformFee && !resolvedFeeAccount) {
    resolvedFeeAccount = await resolveFeeAta(activeQuote.outputMint);
    if (!resolvedFeeAccount) {
      const requoted = await requoteWithoutFee({
        inputMint: activeQuote.inputMint,
        outputMint: activeQuote.outputMint,
        amountRaw: activeQuote.inAmount,
        slippageBps: activeQuote.slippageBps || 100,
        platformFeeBps: 0
      });
      activeQuote = requoted._jupiterQuote || requoted;
    }
  }

  const swapRes = await buildJupFn({
    quote: activeQuote,
    owner: wallet.solAddress,
    wrapAndUnwrapSol: Boolean(wrapAndUnwrapSol),
    feeAccount: resolvedFeeAccount,
    apiBase: jupiterApi,
    fetchJson
  });

  if (!swapRes || !swapRes.swapTransaction) {
    throw new Error(toFriendlyError(swapRes && swapRes.error, '兑换交易构建失败，请稍后重试', 'Swap transaction build failed. Please try again.'));
  }

  return signAndBroadcastBase64Tx(swapRes.swapTransaction, wallet.solPrivateSeedHex || null, wallet, 'solana-1');
}
