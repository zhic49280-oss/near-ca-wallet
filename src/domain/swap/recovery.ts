import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · Swap 失败恢复与后续交付订单构建（纯函数）：
// 订单终态判定、新单阻断判定、多段路由的 followUp* 载荷、失败订单基底字段。
// 只产出普通对象，写入存储与 UI 渲染由旧层负责。
import { hasPendingSwapFollowUp } from './execution.ts';
import type { TokenMeta } from './catalog.ts';

export const SWAP_TERMINAL_STATUSES = ['SUCCESS', 'COMPLETED', 'FAILED', 'REFUNDED'];

export function isSwapStatusTerminal(status: unknown): boolean {
  return SWAP_TERMINAL_STATUSES.includes(String(status || '').toUpperCase());
}

/**
 * 是否阻止发起新兑换：上一笔多段订单仍在途（未执行后续交付且未终态，或后续交付失败）。
 */
export function shouldBlockNewSwap({ activeOrder = null, walletId = '' }: { activeOrder?: Record<string, unknown> | null; walletId?: unknown } = {}): boolean {
  if (!activeOrder) return false;
  if (walletId && activeOrder.walletId !== walletId) return false;
  if (!hasPendingSwapFollowUp(activeOrder)) return false;
  if (activeOrder.followUpExecuted) return false;
  if (activeOrder.followUpFailed) return true;
  return !isSwapStatusTerminal(activeOrder.status);
}

/** 标准跨链订单基底（等待源链充值）。 */
export function buildSwapOrder({
  walletId = '',
  depositAddress = '',
  memo = null,
  status = 'PENDING_DEPOSIT',
  fromSymbol = '',
  toSymbol = '',
  originTxHash = '',
  followUp = null,
  nowMs = Date.now()
}: { walletId?: unknown; depositAddress?: unknown; memo?: unknown; status?: unknown; fromSymbol?: unknown; toSymbol?: unknown; originTxHash?: unknown; followUp?: Record<string, unknown> | null; nowMs?: unknown } = {}) {
  return {
    walletId,
    depositAddress,
    memo: memo || null,
    status,
    fromSymbol,
    toSymbol,
    originTxHash,
    autoBroadcasted: true,
    createdAt: nowMs,
    ...(followUp || {})
  };
}

/**
 * 后续阶段失败的订单：第一阶段已成交（SUCCESS），但第二步失败，保留可续跑的 followUp 载荷。
 */
export function buildSwapFollowUpFailure({
  walletId = '',
  fromSymbol = '',
  toSymbol = '',
  originTxHash = '',
  fallbackDepositAddress = '',
  followUpError = '',
  followUp = null,
  nowMs = Date.now()
}: { walletId?: unknown; fromSymbol?: unknown; toSymbol?: unknown; originTxHash?: unknown; fallbackDepositAddress?: unknown; followUpError?: unknown; followUp?: Record<string, unknown> | null; nowMs?: unknown } = {}) {
  const hash = originTxHash || '';
  return {
    walletId,
    depositAddress: hash || fallbackDepositAddress,
    status: 'SUCCESS',
    fromSymbol,
    toSymbol,
    originTxHash: hash,
    autoBroadcasted: true,
    createdAt: nowMs,
    followUpFailed: true,
    followUpError,
    ...(followUp || {})
  };
}

/**
 * 目标链 DEX 后续交付（SOL / EVM 二选一）。
 * 只在对应字段有值时写入，保持旧订单载荷形状（undefined 字段不落盘）。
 */
export function buildDestDexFollowUp({
  chain = '',
  toToken = null,
  expectedInRaw = '0',
  reserve = 0,
  preNativeRaw = null,
  preSolLamports = null,
  gasReserveMode = null,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  isNewSolAta = null
}: { chain?: unknown; toToken?: TokenMeta | null; expectedInRaw?: unknown; reserve?: unknown; preNativeRaw?: unknown; preSolLamports?: unknown; gasReserveMode?: unknown; slippageBps?: unknown; isNewSolAta?: unknown } = {}) {
  const key = String(chain || '').toLowerCase();
  const decimalsDefault = key === 'sol' ? 6 : 18;
  const decimals = toToken && typeof toToken.decimals === 'number' ? toToken.decimals : decimalsDefault;
  if (key === 'sol') {
    const payload: Record<string, unknown> = {
      outputMint: (toToken && toToken.contractAddress) || '',
      outputDecimals: decimals,
      toSymbol: (toToken && toToken.symbol) || '',
      expectedSolRaw: String(expectedInRaw === undefined || expectedInRaw === null ? '0' : expectedInRaw),
      reserveSol: reserve,
      slippageBps
    };
    if (preSolLamports !== undefined && preSolLamports !== null) payload.preSolLamports = String(preSolLamports);
    if (gasReserveMode) payload.gasReserveMode = gasReserveMode;
    if (isNewSolAta !== null && isNewSolAta !== undefined) payload.isNewSolAta = Boolean(isNewSolAta);
    return { followUpSolDexSwap: payload };
  }
  const payload: Record<string, unknown> = {
    chainKey: key,
    destToken: (toToken && toToken.contractAddress) || '',
    destDecimals: decimals,
    toSymbol: (toToken && toToken.symbol) || '',
    expectedInRaw: String(expectedInRaw === undefined || expectedInRaw === null ? '0' : expectedInRaw),
    reserveNative: reserve,
    slippageBps
  };
  if (preNativeRaw !== undefined && preNativeRaw !== null) payload.preNativeWei = String(preNativeRaw);
  if (gasReserveMode) payload.gasReserveMode = gasReserveMode;
  return { followUpEvmDexSwap: payload };
}

/** PRL 跨链（NEAR 侧 PRL → Pearl L1）后续交付载荷。 */
export function buildPearlBridgeFollowUp({
  originAsset = '',
  hubContract = '',
  hubDecimals = 8,
  hubSymbol = 'PRL',
  destinationAsset = '',
  recipient = '',
  expectedInRaw = '0',
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  toSymbol = ''
}: { originAsset?: unknown; hubContract?: unknown; hubDecimals?: unknown; hubSymbol?: unknown; destinationAsset?: unknown; recipient?: unknown; expectedInRaw?: unknown; slippageBps?: unknown; toSymbol?: unknown } = {}) {
  return {
    followUpBridgeOut: {
      originAsset,
      hubContract,
      hubDecimals,
      hubSymbol,
      destinationAsset,
      recipient,
      expectedInRaw,
      slippageBps,
      toSymbol
    }
  };
}

/**
 * 跨链 1Click 之后的 PRL 后续交付计划（PRL 源链三种收口）。
 * kind: 'near_ref' | 'near_dcl' | 'external'
 */
export function buildPearlCrossChainFollowUp({
  kind = 'near_ref',
  prlNearContract = '',
  nearUsdcContract = '',
  qtcNearContract = '',
  nearUsdcAssetId = '',
  prlNearAssetId = '',
  toToken = null,
  amountOut = '0',
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  recipient = '',
  solAddress = '',
  evmAddress = '',
  isRelaySolDex = false,
  isRelayEvmDex = false,
  intermediaryAssetId = '',
  reserve = 0,
  preSolLamports = null,
  preNativeWei = null,
  intermediaryRaw = '0'
}: {
  kind?: unknown;
  prlNearContract?: unknown;
  nearUsdcContract?: unknown;
  qtcNearContract?: unknown;
  nearUsdcAssetId?: unknown;
  prlNearAssetId?: unknown;
  toToken?: TokenMeta | null;
  amountOut?: unknown;
  slippageBps?: unknown;
  recipient?: unknown;
  solAddress?: unknown;
  evmAddress?: unknown;
  isRelaySolDex?: unknown;
  isRelayEvmDex?: unknown;
  intermediaryAssetId?: unknown;
  reserve?: unknown;
  preSolLamports?: unknown;
  preNativeWei?: unknown;
  intermediaryRaw?: unknown;
} = {}) {
  const base = {
    tokenIn: prlNearContract,
    tokenOut: kind === 'near_ref' ? (toToken && toToken.contractAddress) || '' : nearUsdcContract,
    amountUsdcRaw: amountOut,
    slippageBps,
    inputDecimals: 8,
    tokenSymbol: 'PRL'
  };
  if (kind === 'near_ref') return base;
  if (kind === 'near_dcl') {
    return {
      ...base,
      followUpDclSwap: {
        tokenIn: nearUsdcContract,
        tokenOut: qtcNearContract,
        toSymbol: 'QTC',
        slippageBps
      }
    };
  }
  const outDestAsset = (isRelaySolDex || isRelayEvmDex)
    ? intermediaryAssetId
    : (toToken && toToken.assetId) || '';
  const outRecip = isRelaySolDex ? solAddress : (isRelayEvmDex ? evmAddress : recipient);
  const destDex = (isRelaySolDex || isRelayEvmDex)
    ? buildDestDexFollowUp({
        chain: isRelaySolDex ? 'sol' : String((toToken && toToken.blockchain) || '').toLowerCase(),
        toToken,
        expectedInRaw: intermediaryRaw,
        reserve,
        preSolLamports: isRelaySolDex ? preSolLamports : null,
        preNativeRaw: isRelayEvmDex ? preNativeWei : null,
        slippageBps
      })
    : {};
  return {
    ...base,
    followUpBridgeOut: {
      originAsset: nearUsdcAssetId,
      destinationAsset: outDestAsset,
      hubContract: nearUsdcContract,
      hubDecimals: 6,
      hubSymbol: 'USDC',
      recipient: outRecip,
      expectedInRaw: String(intermediaryRaw || amountOut || '0'),
      ...destDex
    }
  };
}
