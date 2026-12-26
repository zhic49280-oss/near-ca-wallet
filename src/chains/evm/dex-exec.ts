import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
import { LIFI_API_URL, OPENOCEAN_API_URL } from '../../shared/endpoints.ts';
// Chains 层 · EVM DEX 兑换交易构建、授权规划与多步执行。
// 依赖规则：只依赖同层 arc-usdc / erc20 / call / dex-quote，不 import UI / Domain / 旧全局。
//
// 类型说明：四家聚合器的构建响应各有各的形状，这里按「只声明本模块读取的字段」建接口，
// 抓取结果在边界收窄（fetchJson 返回 unknown）。兑换结果回传 sendContractCall 的真实返回值。
import { normalizeArcUsdcParams } from './arc-usdc.ts';
import { isNativeEvmToken, planEvmDexApproval } from './erc20.ts';
import { flattenEvmCallSteps } from './call.ts';
import { markAggCooldown } from './dex-quote.ts';
import type {
  ArcUsdcNormalizeInput,
  ArcUsdcNormalizedParams,
  EvmAggCooldownStore,
  EvmChainConfig,
  EvmChainTable,
  EvmDexRouteData,
  EvmDexRouteSource,
  FetchJson,
  FromBaseUnits,
  Translate
} from './dex-quote.ts';

/** 兑换执行用的钱包视图（只有 evmAddress / 余额与签名能力字段被读取）。 */
export interface EvmDexWallet {
  evmAddress?: string;
  evmPrivateKey?: string | null;
  nearNamedAccount?: string | null;
  nearAddress?: string | null;
  nearPublicKey?: string | null;
  nearPrivateKey?: string | null;
  nativeBalances?: Record<string, number | string> | null;
  erc20Balances?: Record<string, Record<string, unknown>> | null;
  [key: string]: unknown;
}

/** 交易回执响应（sendContractCall / sendEvmSteps 的真实返回值；hash 由链层广播给出）。 */
export interface EvmTxResponse {
  hash?: string;
  txHash?: string;
  [key: string]: unknown;
}

/** 本地余额预校验（domain/amounts 注入；返回校验结果，失败时由实现抛出）。 */
export type ValidateBalance = (opts: {
  wallet: EvmDexWallet;
  chain: string;
  tokenSymbol?: string;
  amount: unknown;
  isNative: boolean;
  gasBuffer?: unknown;
  tokenBalance?: unknown;
}) => unknown;

/** 读取钱包该链原生余额（domain/amounts 注入）。 */
export type ResolveChainBalance = (wallet: EvmDexWallet, chainKey: string) => unknown;

/** 读取链上原生 + ERC-20 余额（chains/evm/balances.mjs 注入）。 */
export type FetchNativeAndErc20Balance = (
  chainKey: string,
  evmAddress: string | undefined,
  tokenContract?: string | null,
  decimals?: number
) => Promise<{ tokenFormatted?: unknown; [key: string]: unknown } | null>;

/** 按助记词补齐派生私钥（domain/send 注入）。 */
export type EnsureWalletSigningKeys = (wallet: EvmDexWallet) => Promise<unknown>;

/** 合约调用出口（contracts-host 的 sendEvmContractCall）。 */
export type SendContractCall = (args: {
  wallet: EvmDexWallet;
  chainKey: string;
  to: string;
  data: string;
  value: string;
  approvalToken?: string | null;
  spender?: string | null;
  approvalAmount?: string | null;
}) => Promise<EvmTxResponse>;

/** 批量链上步骤出口（contracts-host 的 sendEvmStepsOnChains）。 */
export type SendEvmSteps = (args: {
  wallet: EvmDexWallet;
  chainKey: string;
  chainId: number;
  steps: EvmCallStep[];
}) => Promise<EvmTxResponse>;

/** 一步链上调用（可嵌套 items，由 flattenEvmCallSteps 拍平）。 */
export interface EvmCallStep {
  to: string;
  data: string;
  value?: string;
  purpose?: string;
  items?: EvmCallStep[];
  [key: string]: unknown;
}

/** 错误文案整形（chains/shared 注入；返回本地化文案）。 */
export type ToFriendlyError = (err: unknown, fallbackZh: string, fallbackEn: string) => string;

/** 构建完成的兑换交易（dex-exec 交给 sendContractCall 的四个字段）。 */
export interface EvmRouteTransaction {
  toAddr: string;
  txData: string;
  txVal: string;
  spenderAddr: string;
}

/** LI.FI /quote 响应（只声明构建交易读取的字段）。 */
interface LiFiTransactionRequest {
  from?: string;
  to?: string;
  data?: string;
  value?: string;
  [key: string]: unknown;
}

interface LiFiRouteQuote {
  transactionRequest?: LiFiTransactionRequest | null;
  estimate?: { approvalAddress?: string | null; [key: string]: unknown } | null;
  message?: string;
  [key: string]: unknown;
}

/** ParaSwap /transactions 响应（只声明构建交易读取的字段）。 */
interface ParaSwapBuildResponse {
  to?: string;
  data?: string;
  value?: string;
  error?: string;
  [key: string]: unknown;
}

/** OpenOcean /swap 响应（只声明构建交易读取的字段）。 */
interface OpenOceanSwapResponse {
  code?: number;
  message?: string;
  data?: { to?: string; data?: string; value?: string; [key: string]: unknown } | null;
}

/** KyberSwap /route/build 响应（只声明构建交易读取的字段）。 */
interface KyberBuildResponse {
  code?: number;
  message?: string;
  data?: { routerAddress?: string; data?: string; transactionValue?: string | number | null } | null;
}

/** ./arc-usdc.mjs 是 JS 实现（checkJs:false）；入参面在边界收窄一次。 */
const normalizeArcUsdc = normalizeArcUsdcParams as unknown as (params: ArcUsdcNormalizeInput) => ArcUsdcNormalizedParams;

/** 授权计划结果（erc20.mjs planEvmDexApproval 的输出面）。 */
export interface EvmDexApprovalPlan {
  approvalToken: string | null;
  spender: string | null;
  approvalAmount: string;
}

/** ./erc20.mjs 是 JS 实现（checkJs:false），默认值 null 会把入参推成 null|undefined，边界收窄一次。 */
const planDexApproval = planEvmDexApproval as unknown as (params: {
  srcToken?: string;
  isNative?: boolean;
  isArcMainnet?: boolean;
  spender?: string | null;
  to?: string | null;
  amountRaw?: string | number | bigint;
}) => EvmDexApprovalPlan;

interface BuildEvmRouteTransactionParams {
  routeSource: EvmDexRouteSource | null | undefined;
  routeData: EvmDexRouteData;
  cfg: EvmChainConfig;
  wallet: EvmDexWallet;
  srcToken: string;
  destToken: string;
  amountRaw: string | number | bigint;
  srcDecimals: number;
  slippageBps: number;
  feeBps: number | string | null | undefined;
  feeReceiver: string;
  isNative: boolean;
  isArcMainnet: boolean;
  effSrc: string;
  effDest: string;
  effAmt: string;
  aggCooldownStore: EvmAggCooldownStore | null | undefined;
  fetchJson: FetchJson;
  fromBaseUnits: FromBaseUnits;
  toFriendlyError: ToFriendlyError;
  openOceanApiUrl: string;
  lifiApiUrl: string;
  now: () => number;
}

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
}: BuildEvmRouteTransactionParams): Promise<EvmRouteTransaction> {
  // 调用方在进入前已校验 wallet.evmAddress 可用；这里收窄类型，不改变运行期语义。
  const walletAddress = wallet.evmAddress as string;
  if (routeSource === 'lifi') {
    const lifiSlip = ((Number(slippageBps) || 100) / 10000).toFixed(4);
    let lData = routeData as unknown as LiFiRouteQuote;
    if (
      !lData.transactionRequest ||
      String(lData.transactionRequest.from || '').toLowerCase() !== walletAddress.toLowerCase()
    ) {
      lData = (await fetchJson(
        `${lifiApiUrl}/quote?fromChain=${cfg.chainId}&toChain=${cfg.chainId}&fromToken=${encodeURIComponent(effSrc)}&toToken=${encodeURIComponent(effDest)}&fromAmount=${encodeURIComponent(effAmt)}&fromAddress=${encodeURIComponent(walletAddress)}&slippage=${lifiSlip}`,
        {},
        12000
      )) as unknown as LiFiRouteQuote;
    }
    const txReq = lData && lData.transactionRequest;
    if (!txReq || !txReq.to || !txReq.data) {
      throw new Error(
        toFriendlyError(
          lData && lData.message,
          '兑换交易构建失败，请刷新报价后重试',
          'Swap transaction build failed. Please refresh quote and retry.'
        )
      );
    }
    return {
      toAddr: txReq.to,
      txData: txReq.data,
      txVal: txReq.value || '0',
      spenderAddr: (lData.estimate && lData.estimate.approvalAddress) || txReq.to
    };
  }

  if (routeSource === 'paraswap') {
    const bps =
      feeBps !== undefined && feeBps !== null && Number.isFinite(Number(feeBps))
        ? Math.max(0, Math.round(Number(feeBps)))
        : 0;
    const paraPayload: {
      srcToken: string;
      destToken: string;
      srcAmount: string;
      priceRoute: EvmDexRouteData;
      userAddress?: string;
      slippage: number;
      partner?: string;
      partnerAddress?: string;
      partnerFeeBps?: number;
    } = {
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
    const pBuild = (await fetchJson(
      `https://api.paraswap.io/transactions/${cfg.chainId}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-client-id': 'nexus-wallet' },
        body: JSON.stringify(paraPayload)
      },
      12000
    ).catch((err) => {
      throw new Error(toFriendlyError(err, '兑换交易构建失败，请稍后重试', 'Swap transaction build failed. Please try again.'));
    })) as unknown as ParaSwapBuildResponse | null;
    if (!pBuild || !pBuild.to || !pBuild.data) {
      throw new Error(
        toFriendlyError(
          pBuild && pBuild.error,
          '兑换交易构建失败，请刷新报价后重试',
          'Swap transaction build failed. Please refresh quote and retry.'
        )
      );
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
    const ooBuild = (await fetchJson(
      `${openOceanApiUrl}/${cfg.openOcean}/swap?inTokenAddress=${encodeURIComponent(srcToken)}&outTokenAddress=${encodeURIComponent(destToken)}&amount=${encodeURIComponent(ooHuman)}&slippage=${ooSlip}&account=${encodeURIComponent(walletAddress)}`,
      {},
      12000
    ).catch((err) => {
      if (err && (err.status === 403 || err.status === 429 || err.status >= 500)) {
        markAggCooldown(aggCooldownStore, 'openocean', curFetch, err.status === 403 ? 10 * 60_000 : 120_000, now);
      }
      throw new Error(
        toFriendlyError(
          err,
          '兑换路由暂时不可用，请刷新报价后重试',
          'Swap route temporarily unavailable. Please refresh quote and retry.'
        )
      );
    })) as unknown as OpenOceanSwapResponse | null;
    const ooData = ooBuild && Number(ooBuild.code) === 200 ? ooBuild.data : null;
    if (!ooData || !ooData.to || !ooData.data) {
      throw new Error(
        toFriendlyError(
          ooBuild && ooBuild.message,
          '兑换交易构建失败，请刷新报价后重试',
          'Swap transaction build failed. Please refresh quote and retry.'
        )
      );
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
  const buildRes = (await fetchJson(
    `https://aggregator-api.kyberswap.com/${cfg.kyber}/api/v1/route/build`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-client-id': 'nexus-wallet' },
      body: JSON.stringify({
        routeSummary: cleanSummary,
        sender: walletAddress,
        recipient: walletAddress,
        slippageTolerance: Number(slippageBps) || 100
      })
    },
    12000
  ).catch((err) => {
    throw new Error(toFriendlyError(err, '兑换交易构建失败，请稍后重试', 'Swap transaction build failed. Please try again.'));
  })) as unknown as KyberBuildResponse | null;
  const buildData = buildRes && buildRes.code === 0 ? buildRes.data : null;
  if (!buildData || !buildData.routerAddress || !buildData.data) {
    throw new Error(
      toFriendlyError(
        buildRes && buildRes.message,
        '兑换交易构建失败，请刷新报价后重试',
        'Swap transaction build failed. Please refresh quote and retry.'
      )
    );
  }
  return {
    toAddr: buildData.routerAddress,
    txData: buildData.data,
    txVal: isArcMainnet
      ? String(buildData.transactionValue || '0')
      : isNative
        ? String(amountRaw)
        : '0',
    spenderAddr: buildData.routerAddress
  };
}

export interface ExecuteEvmDexSwapFlowParams {
  wallet?: EvmDexWallet | null;
  chainKey?: string;
  routeSource?: EvmDexRouteSource | null;
  routeData?: EvmDexRouteData | null;
  srcToken?: string;
  destToken?: string;
  amountRaw?: string | number | bigint;
  srcDecimals?: number;
  slippageBps?: number;
  tokenBalance?: number | string | null;
  feeBps?: number | string | null;
  feeReceiver?: string;
  gasBuffer?: unknown;
  evmChains: EvmChainTable | null | undefined;
  aggCooldownStore: EvmAggCooldownStore | null | undefined;
  fetchJson: FetchJson;
  fromBaseUnits: FromBaseUnits;
  validateBalance: ValidateBalance;
  resolveChainBalance: ResolveChainBalance;
  fetchNativeAndErc20Balance: FetchNativeAndErc20Balance;
  ensureWalletSigningKeys: EnsureWalletSigningKeys;
  sendContractCall: SendContractCall;
  toFriendlyError: ToFriendlyError;
  openOceanApiUrl?: string;
  lifiApiUrl?: string;
  translate?: Translate | null;
  now?: () => number;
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
  slippageBps = DEFAULT_SLIPPAGE_BPS,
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
  openOceanApiUrl = OPENOCEAN_API_URL,
  lifiApiUrl = LIFI_API_URL,
  translate,
  now = () => Date.now()
}: ExecuteEvmDexSwapFlowParams = {} as unknown as ExecuteEvmDexSwapFlowParams): Promise<EvmTxResponse> {
  const t: Translate = typeof translate === 'function' ? translate : (zh) => zh;
  if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
  const key = String(chainKey || '').toLowerCase();
  const cfg = evmChains && evmChains[key];
  if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));

  const arcNorm = normalizeArcUsdc({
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
        : wallet.erc20Balances &&
            wallet.erc20Balances[key] &&
            wallet.erc20Balances[key][String(srcToken).toLowerCase()] !== undefined
          ? wallet.erc20Balances[key][String(srcToken).toLowerCase()]
          : null;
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
  const hasNearMpc = Boolean(
    (wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey
  );
  if (!wallet.evmAddress || (!wallet.evmPrivateKey && !hasNearMpc)) {
    throw new Error(t('NEAR 主账户或 MPC EVM 地址不可用', 'NEAR Master Account or MPC EVM address unavailable'));
  }

  const { toAddr, txData, txVal, spenderAddr } = await buildEvmRouteTransaction({
    routeSource,
    routeData,
    cfg,
    wallet,
    srcToken: srcToken as string,
    destToken: destToken as string,
    amountRaw: amountRaw as string | number | bigint,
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

  const approval = planDexApproval({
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

export interface ExecuteEvmRawStepsFlowParams {
  wallet?: EvmDexWallet | null;
  chainKey?: string;
  steps?: EvmCallStep[];
  evmChains: EvmChainTable | null | undefined;
  ensureWalletSigningKeys: EnsureWalletSigningKeys;
  sendEvmSteps: SendEvmSteps;
  translate?: Translate | null;
}

export async function executeEvmRawStepsFlow({
  wallet,
  chainKey,
  steps = [],
  evmChains,
  ensureWalletSigningKeys,
  sendEvmSteps,
  translate
}: ExecuteEvmRawStepsFlowParams = {} as unknown as ExecuteEvmRawStepsFlowParams): Promise<EvmTxResponse> {
  const t: Translate = typeof translate === 'function' ? translate : (zh) => zh;
  if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
  const key = String(chainKey || '').toLowerCase();
  const cfg = evmChains && evmChains[key];
  if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));
  if (!Array.isArray(steps) || steps.length === 0) throw new Error(t('缺少链上交易步骤', 'Missing EVM execution steps'));
  await ensureWalletSigningKeys(wallet);
  const execQueue = flattenEvmCallSteps(steps) as unknown as EvmCallStep[];
  if (execQueue.length === 0) throw new Error(t('未执行任何链上交易步骤', 'No executable EVM step found'));
  return sendEvmSteps({ wallet, chainKey: key, chainId: cfg.chainId, steps: execQueue });
}
