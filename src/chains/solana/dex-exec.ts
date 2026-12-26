import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Chains 层 · Solana DEX（Jupiter / Raydium）报价与执行编排。
// 依赖规则：只依赖同层 jupiter.ts，不 import UI / Domain / 旧全局。
import {
  buildJupiterSwapTransaction,
  buildRaydiumSwapTransaction,
  quoteSolanaSwap
} from './jupiter.ts';
import type { SolanaDexFetchJson, SolanaDexQuote, SolanaDexRunRpc } from './jupiter.ts';

const JITO_SOL_MINT = 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn';

/** 注入的代币注册表（只声明本模块读取的分组）。 */
export interface SolanaDexTokenRegistry {
  UNIFIED_CORE_TOKENS?: unknown;
  DEX_CHAIN_TOKENS?: { sol?: unknown } | null;
  DEX_SWAP_TOKENS?: { sol?: unknown } | null;
  [field: string]: unknown;
}

/** 注入的钱包对象（只声明本模块读写的字段）。 */
export interface SolanaDexWallet {
  solAddress?: string;
  solPrivateSeedHex?: string | null;
  splBalances?: Record<string, unknown> | null;
  nearNamedAccount?: string;
  nearAddress?: string;
  nearPublicKey?: string;
  nearPrivateKey?: string;
  [field: string]: unknown;
}

/** Quoting 返回结果（多带了 routeLabel 与内部原始响应）。 */
export interface SolanaDexQuoteResult extends SolanaDexQuote {
  bestSource?: string;
  comparedPools?: number;
  detail?: unknown;
  routeLabel?: string;
  platformFee?: unknown;
  _jupiterQuote?: SolanaDexQuote | null;
  _raydiumRawResponse?: unknown;
}

/** 注入的报价缓存去重端口（Infra createQuoteCacheAndDedup 的形状）。 */
export type SolanaDexQuoteRunner = <T>(key: string, ttlMs: number, loader: () => Promise<T>) => Promise<T>;

/** 注入的余额校验端口入参。 */
export interface SolanaDexValidateBalanceArgs {
  wallet: SolanaDexWallet;
  chain: string;
  tokenSymbol: string;
  amount: number;
  isNative: boolean;
  tokenBalance?: unknown;
  gasBuffer?: number | null;
}

/** 注入的签名广播端口。 */
export type SolanaDexSignAndBroadcast = (
  base64Tx: string,
  seedHex: string | null,
  wallet: SolanaDexWallet,
  path: string
) => Promise<unknown>;

/** 可覆盖的同层函数表（旧层组合根注入）。 */
export interface SolanaDexChains {
  quoteSolanaSwap?: typeof quoteSolanaSwap;
  buildRaydiumSwapTransaction?: typeof buildRaydiumSwapTransaction;
  buildJupiterSwapTransaction?: typeof buildJupiterSwapTransaction;
}

export function resolveSolanaTokenDecimals({
  mint,
  registry = null,
  wsolMint,
  fallback = 6
}: {
  mint?: unknown;
  registry?: SolanaDexTokenRegistry | null;
  wsolMint?: string;
  fallback?: number;
} = {}): number {
  if (wsolMint && mint === wsolMint) return 9;
  if (mint === JITO_SOL_MINT) return 9;
  if (registry) {
    const lists: unknown[] = [
      registry.UNIFIED_CORE_TOKENS,
      registry.DEX_CHAIN_TOKENS && registry.DEX_CHAIN_TOKENS.sol,
      registry.DEX_SWAP_TOKENS && registry.DEX_SWAP_TOKENS.sol
    ];
    for (const list of lists) {
      if (Array.isArray(list)) {
        const hit = (list as Array<{ assetId?: unknown; decimals?: unknown } | null>).find((item) => item && item.assetId === mint);
        if (hit && typeof hit.decimals === 'number') return hit.decimals;
      }
    }
  }
  return fallback;
}

/** `quoteSolanaJupiterSwapFlow` 入参。 */
export interface SolanaQuoteFlowArgs {
  inputMint?: unknown;
  outputMint?: unknown;
  amountRaw?: unknown;
  slippageBps?: unknown;
  platformFeeBps?: unknown;
  signal?: AbortSignal | null;
  chains?: SolanaDexChains | null;
  withQuoteCacheAndDedup?: SolanaDexQuoteRunner;
  jupiterBases?: readonly string[];
  raydiumApi?: string;
  fetchJson?: SolanaDexFetchJson | null;
  translate?: (zh: string, en: string) => string | null;
}

export async function quoteSolanaJupiterSwapFlow({
  inputMint,
  outputMint,
  amountRaw,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  platformFeeBps = 0,
  signal = null,
  chains = null,
  withQuoteCacheAndDedup,
  jupiterBases,
  raydiumApi,
  fetchJson,
  translate
}: SolanaQuoteFlowArgs = {}) {
  const t = (typeof translate === 'function' ? translate : (zh: string) => zh) as (zh: string, en: string) => string;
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
  const runner = withQuoteCacheAndDedup as SolanaDexQuoteRunner;

  return runner(cacheKey, 10_000, async () => {
    let quote: SolanaDexQuoteResult;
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
      const code = err && (err as { code?: unknown }).code;
      if (code === 'SOLANA_DEX_MINT_REQUIRED') {
        throw new Error(t('缺少 Solana 代币 Mint 地址', 'Missing Solana inputMint or outputMint'));
      }
      if (code === 'SOLANA_DEX_AMOUNT_INVALID') {
        throw new Error(t('兑换数量必须大于 0', 'amountRaw must be a positive integer string'));
      }
      if (code === 'SOLANA_DEX_QUOTE_UNAVAILABLE') {
        throw new Error(((err as { detail?: string }).detail) || t('Jupiter / Raydium 暂无报价', 'Solana DEX quote unavailable'));
      }
      throw err;
    }
    const comparedPools = Number(quote.comparedPools) || 0;
    const routeLabel = comparedPools > 1
      ? `⚡ ${t('最优', 'Best')}: ${quote.bestSource} (${t(`比价 ${comparedPools} 池`, `${comparedPools} pools`)})`
      : String(quote.bestSource || '');
    return { ...quote, routeLabel };
  });
}

/** `executeSolanaJupiterSwapFlow` 入参。 */
export interface SolanaSwapExecArgs {
  wallet?: SolanaDexWallet | null;
  quoteResponse?: SolanaDexQuoteResult | null;
  wrapAndUnwrapSol?: unknown;
  feeAccount?: unknown;
  tokenBalance?: unknown;
  inputDecimals?: number | null;
  gasBuffer?: number | null;
  wsolMint?: string;
  jupiterApi?: string;
  raydiumApi?: string;
  chains?: SolanaDexChains | null;
  fromBaseUnits?: (raw: string, decimals: number) => string | number;
  validateBalance?: (args: SolanaDexValidateBalanceArgs) => void;
  resolveSolBalance?: (wallet: SolanaDexWallet) => number;
  ensureWalletSigningKeys?: (wallet: SolanaDexWallet) => Promise<unknown>;
  resolveTokenDecimals?: (mint: string, fallback?: number) => number;
  resolveFeeAta?: (mint: string) => Promise<unknown>;
  requoteWithoutFee?: (args: Record<string, unknown>) => Promise<SolanaDexQuoteResult>;
  fetchJson?: SolanaDexFetchJson | null;
  runRpc?: SolanaDexRunRpc | null;
  signAndBroadcastBase64Tx?: SolanaDexSignAndBroadcast;
  toFriendlyError?: (err: unknown, zh: string, en: string) => string;
  translate?: (zh: string, en: string) => string | null;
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
}: SolanaSwapExecArgs = {}) {
  const t = (typeof translate === 'function' ? translate : (zh: string) => zh) as (zh: string, en: string) => string;
  if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
  if (!quoteResponse || !quoteResponse.inputMint || !quoteResponse.inAmount) {
    throw new Error(t('缺少有效的 Jupiter 报价数据', 'Valid quoteResponse is required'));
  }

  const fromBase = fromBaseUnits as (raw: string, decimals: number) => string | number;
  const checkBalance = validateBalance as (args: SolanaDexValidateBalanceArgs) => void;
  const solBalance = resolveSolBalance as (wallet: SolanaDexWallet) => number;
  const ensureKeys = ensureWalletSigningKeys as (wallet: SolanaDexWallet) => Promise<unknown>;
  const tokenDecimals = resolveTokenDecimals as (mint: string, fallback?: number) => number;
  const feeAta = resolveFeeAta as (mint: string) => Promise<unknown>;
  const requote = requoteWithoutFee as (args: Record<string, unknown>) => Promise<SolanaDexQuoteResult>;
  const signAndBroadcast = signAndBroadcastBase64Tx as SolanaDexSignAndBroadcast;
  const friendly = toFriendlyError as (err: unknown, zh: string, en: string) => string;

  const inputMint = quoteResponse.inputMint;
  if (inputMint === wsolMint) {
    const amtSol = Number(fromBase(String(quoteResponse.inAmount), 9));
    checkBalance({ wallet, chain: 'sol', tokenSymbol: 'SOL', amount: amtSol, isNative: true, gasBuffer });
  } else {
    const dec = typeof inputDecimals === 'number' ? inputDecimals : tokenDecimals(inputMint, 6);
    const amtToken = Number(fromBase(String(quoteResponse.inAmount), dec));
    const cachedSplBal =
      tokenBalance !== null && tokenBalance !== undefined
        ? tokenBalance
        : (wallet.splBalances && wallet.splBalances[inputMint] !== undefined ? wallet.splBalances[inputMint] : null);
    if (cachedSplBal !== null) {
      checkBalance({ wallet, chain: 'sol', tokenSymbol: 'SPL', amount: amtToken, isNative: false, tokenBalance: cachedSplBal });
    }
    checkBalance({ wallet, chain: 'sol', tokenSymbol: 'SOL', amount: 0.002, isNative: false, tokenBalance: solBalance(wallet) });
  }

  await ensureKeys(wallet);
  const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);
  if (!wallet.solAddress || (!wallet.solPrivateSeedHex && !hasNearMpc)) {
    throw new Error(t('NEAR 主账户或 MPC Solana 地址不可用', 'NEAR Master Account or MPC Solana address unavailable'));
  }
  const solAddress = wallet.solAddress;

  const buildRayFn = (chains && chains.buildRaydiumSwapTransaction) || buildRaydiumSwapTransaction;
  const buildJupFn = (chains && chains.buildJupiterSwapTransaction) || buildJupiterSwapTransaction;

  let activeQuote: SolanaDexQuoteResult = quoteResponse;
  if (activeQuote.bestSource === 'Raydium V1' && activeQuote._raydiumRawResponse) {
    let rayTx: string | null = null;
    try {
      rayTx = await buildRayFn({
        quote: activeQuote,
        owner: solAddress,
        runRpc,
        apiBase: raydiumApi,
        fetchJson
      });
    } catch (_) {
      rayTx = null;
    }
    if (rayTx) {
      return signAndBroadcast(rayTx, wallet.solPrivateSeedHex || null, wallet, 'solana-1');
    }
    if (activeQuote._jupiterQuote) {
      activeQuote = activeQuote._jupiterQuote;
    } else {
      throw new Error(t('兑换交易构建失败，请刷新报价后重试', 'Swap transaction build failed. Please refresh quote and retry.'));
    }
  } else if (activeQuote._jupiterQuote) {
    activeQuote = activeQuote._jupiterQuote;
  }

  let resolvedFeeAccount: unknown = feeAccount;
  if (activeQuote.platformFee && !resolvedFeeAccount) {
    resolvedFeeAccount = await feeAta(String(activeQuote.outputMint || ''));
    if (!resolvedFeeAccount) {
      const requoted = await requote({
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
    owner: solAddress,
    wrapAndUnwrapSol: Boolean(wrapAndUnwrapSol),
    feeAccount: resolvedFeeAccount,
    apiBase: jupiterApi,
    fetchJson
  }) as { swapTransaction?: string; error?: unknown } | null;

  if (!swapRes || !swapRes.swapTransaction) {
    throw new Error(friendly(swapRes && swapRes.error, '兑换交易构建失败，请稍后重试', 'Swap transaction build failed. Please try again.'));
  }

  return signAndBroadcast(swapRes.swapTransaction, wallet.solPrivateSeedHex || null, wallet, 'solana-1');
}
