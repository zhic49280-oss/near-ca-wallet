import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Chains 层 · Ref Finance / DCL 报价回退、wNEAR 解包、资金准备端口与执行端口构造。
// 不依赖 Domain / UI；limitDomain 执行通过调用方传入的 domain 端口完成。
import { say } from './errors.ts';
import type { NearDexQuote } from './ref-dex-quotes.ts';
import type { NearRpcPost } from './transfer.ts';
import type { NearSwapFundingPorts } from './swap-funding.ts';

/** 注入的 Ref/DCL 链出口面（报价 + 代币归一 + 池表）。 */
interface NearRefDexChainsPort {
  normalizeNearRefTokenContract: (tokenId: unknown) => string;
  resolveNearDclPoolIds: (inId: unknown, outId: unknown, dclPools?: Record<string, unknown> | null) => string[];
  quoteNearDclPoolSwap: (params: Record<string, unknown>) => Promise<NearDexQuote>;
}

/** NearCAIntents 共享报价端口（可选，失败时回退 Chains 适配器）。 */
interface NearIntentsQuoteRefPort {
  quoteNearDclPoolSwap?: (params: Record<string, unknown>) => Promise<NearDexQuote | null>;
}

/** `quoteNearDclWithFallback` 入参。 */
interface QuoteNearDclFallbackParams {
  refDexChains: NearRefDexChainsPort;
  dclContractId?: string;
  dclPools?: Record<string, unknown> | null;
  intentsRef?: NearIntentsQuoteRefPort | null;
  tokenIn?: unknown;
  tokenOut?: unknown;
  amountRaw?: unknown;
  slippageBps?: unknown;
  signal?: AbortSignal | null;
  deps?: Record<string, unknown>;
  translate?: unknown;
}

/** 签名合约调用入参（私钥由调用方闭包持有）。 */
interface NearSignFunctionCallParams {
  accountId?: unknown;
  publicKeyStr?: unknown;
  privateKeyStr?: unknown;
  receiverId?: unknown;
  methodName?: unknown;
  argsJson?: unknown;
  gas?: unknown;
  depositYocto?: unknown;
}

/** 注入的 NEAR 账户/存储只读查询端口。 */
interface NearAccountChainsPort {
  queryNearStorageBalance: (params: { rpcPost?: NearRpcPost; contractId: string; accountId: string }) => Promise<{ registered?: unknown } | null>;
  queryNearStorageMinimum: (params: { rpcPost?: NearRpcPost; contractId: string }) => Promise<unknown>;
  queryNearFtBalance: (params: { rpcPost?: NearRpcPost; contractId: string; accountId: string }) => Promise<unknown>;
}

/** 钱包记录（只读取 NEAR 签名凭据字段）。 */
interface NearSwapWalletRecord {
  nearNamedAccount?: unknown;
  nearAddress?: unknown;
  nearPublicKey?: unknown;
  nearPrivateKey?: unknown;
  [field: string]: unknown;
}

/** DCL 报价（参数校验 + NearCAIntents 共享报价优先 + Chains 适配器回退）。 */
export async function quoteNearDclWithFallback({
  refDexChains,
  dclContractId,
  dclPools,
  intentsRef = null,
  tokenIn,
  tokenOut,
  amountRaw,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  signal = null,
  deps = {},
  translate
}: QuoteNearDclFallbackParams = {} as QuoteNearDclFallbackParams): Promise<NearDexQuote> {
  const inId = refDexChains.normalizeNearRefTokenContract(tokenIn);
  const outId = refDexChains.normalizeNearRefTokenContract(tokenOut);
  const amtStr = String(amountRaw || '0').trim();
  if (!inId || !outId || inId === outId || !/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
    return {
      ok: false, isDcl: true, dclContract: dclContractId, poolIds: [],
      amountOut: null, minAmountOut: '0', error: say(translate, '报价参数无效', 'Invalid quote parameters')
    };
  }
  const poolIdsList = refDexChains.resolveNearDclPoolIds(inId, outId, dclPools);
  if (poolIdsList.length === 0) {
    return {
      ok: false, isDcl: true, dclContract: dclContractId, poolIds: [],
      amountOut: null, minAmountOut: '0', error: say(translate, '未配置该交易对 DCL 池', 'No DCL pool configured for this pair')
    };
  }

  if (intentsRef && typeof intentsRef.quoteNearDclPoolSwap === 'function') {
    const delegated = await intentsRef.quoteNearDclPoolSwap({
      tokenIn: inId, tokenOut: outId, amountRaw: amtStr, slippageBps, signal
    });
    if (delegated && delegated.ok) {
      return {
        ...delegated,
        contractId: dclContractId,
        label: 'Rhea CLMM (dclv2.ref-labs.near)',
        routeSource: 'Ref DCL',
        tokenIn: inId,
        tokenOut: outId,
        amountIn: amtStr
      };
    }
    return delegated || {
      ok: false, isDcl: true, dclContract: dclContractId, poolIds: [poolIdsList[0]],
      amountOut: null, minAmountOut: '0', error: say(translate, '流动池暂无可用报价', 'Liquidity pool returned zero quote')
    };
  }

  return refDexChains.quoteNearDclPoolSwap({
    tokenIn: inId, tokenOut: outId, amountRaw: amtStr, slippageBps, signal, deps
  });
}

/** 构造 Ref/DCL 资金与存储押金准备端口（私钥只保留在签名调用闭包中）。 */
/** `createNearSwapFundingPorts` 入参。 */
interface NearSwapFundingPortsParams {
  accountChains: NearAccountChainsPort;
  resolvedWallet: NearSwapWalletRecord;
  rpcPost?: NearRpcPost;
  signFunctionCall: (params: NearSignFunctionCallParams) => Promise<unknown>;
}

export function createNearSwapFundingPorts({ accountChains, resolvedWallet, rpcPost, signFunctionCall }: NearSwapFundingPortsParams = {} as NearSwapFundingPortsParams): NearSwapFundingPorts {
  return {
    queryStorageBalance: (contractId: string, accountId: string) => accountChains.queryNearStorageBalance({ rpcPost, contractId, accountId }),
    queryStorageMinimum: (contractId: string) => accountChains.queryNearStorageMinimum({ rpcPost, contractId }),
    queryFtBalance: (contractId: string, accountId: string) => accountChains.queryNearFtBalance({ rpcPost, contractId, accountId }),
    sendFunctionCall: (params: { accountId: string; receiverId: string; methodName: string; argsJson: string; gas: string; depositYocto: string }) => signFunctionCall({
      accountId: params.accountId,
      publicKeyStr: resolvedWallet.nearPublicKey,
      privateKeyStr: resolvedWallet.nearPrivateKey,
      receiverId: params.receiverId,
      methodName: params.methodName,
      argsJson: params.argsJson,
      gas: params.gas,
      depositYocto: params.depositYocto
    }) as Promise<unknown>
  };
}

/** 将 wNEAR 解包回原生 NEAR（wrap.near `near_withdraw`）。 */
/** `unwrapNearToNative` 入参。 */
interface NearUnwrapParams {
  resolvedWallet?: NearSwapWalletRecord | null;
  accountId?: unknown;
  amountYocto?: unknown;
  wrapContract?: string;
  signFunctionCall?: (params: NearSignFunctionCallParams) => Promise<unknown>;
}

export async function unwrapNearToNative({
  resolvedWallet,
  accountId,
  amountYocto,
  wrapContract = 'wrap.near',
  signFunctionCall
}: NearUnwrapParams = {}): Promise<unknown> {
  const acct = String(accountId || '').trim();
  const amt = String(amountYocto || '0').trim();
  if (!resolvedWallet || !acct || !/^\d+$/.test(amt) || BigInt(amt) <= 0n) return null;
  return signFunctionCall!({
    accountId: acct,
    publicKeyStr: resolvedWallet.nearPublicKey,
    privateKeyStr: resolvedWallet.nearPrivateKey,
    receiverId: wrapContract,
    methodName: 'near_withdraw',
    argsJson: JSON.stringify({ amount: amt }),
    gas: '30000000000000',
    depositYocto: '1'
  });
}

/** 把 Domain 抛出的稳定 limit/swap 错误码本地化为用户文案。 */
export function localizeLimitSwapError(err: unknown, translate: unknown): unknown {
  if (!err || !(err as { code?: unknown }).code) return err;
  if ((err as { code?: unknown }).code === 'LIMIT_SWAP_AMOUNT_INVALID') return new Error(say(translate, '兑换数量必须大于 0', 'Swap amount must be positive'));
  if ((err as { code?: unknown }).code === 'LIMIT_SWAP_TOKEN_INVALID') return new Error(say(translate, '请选择不同的 NEAR 代币', 'Select distinct NEAR tokens'));
  if ((err as { code?: unknown }).code === 'LIMIT_SWAP_NO_TX_HASH') return new Error(say(translate, 'NEAR 兑换未返回交易哈希', 'NEAR swap returned no transaction hash'));
  return err;
}

/** 构造 Domain `executeNearDclSwap` / `executeNearRefSwap` 所需端口。 */
/** `createNearSwapExecutionPorts` 入参（Domain 用例注入的能力面）。 */
interface NearSwapExecutionPortsParams {
  wallet?: NearSwapWalletRecord | null;
  t?: unknown;
  explorerBase?: unknown;
  validateBalance?: (params: Record<string, unknown>) => Promise<unknown>;
  ensureSigningKeys?: (wallet: unknown) => Promise<NearSwapWalletRecord>;
  resolveChainBalance?: (wallet: unknown, chain: string) => Promise<unknown>;
  quoteDcl?: unknown;
  quoteRef?: unknown;
  viewContractCall?: (contractId: string, methodName: string, args: Record<string, unknown>) => Promise<unknown>;
  wrapContract?: string;
  prepareFunding?: (params: Record<string, unknown>) => Promise<unknown>;
  signFunctionCall?: (params: NearSignFunctionCallParams) => Promise<unknown>;
  unwrap?: (params: Record<string, unknown>) => Promise<unknown>;
}

export function createNearSwapExecutionPorts({
  wallet,
  t,
  explorerBase,
  validateBalance,
  ensureSigningKeys,
  resolveChainBalance,
  quoteDcl,
  quoteRef,
  viewContractCall,
  wrapContract = 'wrap.near',
  prepareFunding,
  signFunctionCall,
  unwrap
}: NearSwapExecutionPortsParams = {}) {
  let resolved: NearSwapWalletRecord | null | undefined = wallet;
  return {
    t,
    explorerBase,
    validateBalance: ({ tokenSymbol, amount, isNative, gasBuffer, tokenBalance, useChainBalance }: Record<string, unknown>) => validateBalance!({
      wallet: resolved,
      chain: 'near',
      tokenSymbol,
      amount,
      isNative,
      gasBuffer,
      tokenBalance: useChainBalance ? resolveChainBalance!(resolved, 'near') : tokenBalance
    }),
    ensureSigningKeys: async () => { resolved = await ensureSigningKeys!(wallet); },
    getSender: () => {
      const sender = resolved!.nearNamedAccount || resolved!.nearAddress;
      if (!sender || !resolved!.nearPublicKey || !resolved!.nearPrivateKey) {
        throw new Error(say(t, '缺少 NEAR 签名凭据', 'Missing NEAR signing credentials'));
      }
      return sender;
    },
    quoteDcl,
    quoteRef,
    readWrapBalance: async (sender: unknown) => {
      const str = await viewContractCall!(wrapContract, 'ft_balance_of', { account_id: sender }).catch(() => null);
      return str !== null && str !== undefined && /^\d+$/.test(String(str).trim()) ? BigInt(String(str).trim()) : null;
    },
    prepareFunding: ({ sender, inId, outId, amountRaw }: Record<string, unknown>) => prepareFunding!({
      resolvedWallet: resolved, sender, inId, outId, amtStr: amountRaw
    }),
    nearCall: ({ receiverId, methodName, argsJson, gas, depositYocto }: Record<string, unknown>) => signFunctionCall!({
      accountId: resolved!.nearNamedAccount || resolved!.nearAddress,
      publicKeyStr: resolved!.nearPublicKey,
      privateKeyStr: resolved!.nearPrivateKey,
      receiverId,
      methodName,
      argsJson,
      gas,
      depositYocto
    }),
    unwrap: ({ sender, amountYocto }: Record<string, unknown>) => unwrap!({
      resolvedWallet: resolved, accountId: sender, amountYocto
    }).catch(() => {})
  };
}

/** 统一执行 NEAR 兑换 Domain 用例并做错误文案本地化。 */
/** `runNearSwapWithDomain` 入参。 */
interface RunNearSwapWithDomainParams {
  domain?: unknown;
  executor?: (domain: unknown, params: { request: unknown; ports: unknown }) => Promise<unknown>;
  request?: unknown;
  ports?: unknown;
  translate?: unknown;
}

export async function runNearSwapWithDomain({ domain, executor, request, ports, translate }: RunNearSwapWithDomainParams = {}): Promise<unknown> {
  try {
    return await executor!(domain, { request, ports });
  } catch (err) {
    throw localizeLimitSwapError(err, translate);
  }
}
