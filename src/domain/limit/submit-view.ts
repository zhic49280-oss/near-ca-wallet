// Domain 层 · 限价单「提交按钮读面」编排：把取到的钱包/代币/授权事实喂给本地闸门，
// 再把 code 翻成中英文案。原来的 60 行 if/else 取数 + 20 行 switch 文案都产自旧分片 150。
//
// 端口（ports）：
// - supportsEvm: boolean —— 该链是否走 CoW/EVM 分支
// - toBaseUnits(amountText, decimals) => string
// - tokenBalance(wallet, token) => number|null —— 可卖余额（NEAR 含 wrap 口径）
// - tokenPrice(token) => number|null
// - chainBalance(wallet, chainKey) => number|null —— 原生 Gas 余额
// - resolvePoolId(sellContract, buyContract) => string
// - evmConfig: object|null —— 该链 CoW 配置（minUsd/wrappedSymbol/gasReserve）
// - isEvmNativeSentinel(addr) => boolean
// - solNativeMint: string
// - limits: { dclStorageDeposit, dclGasReserve, solMinUsd, solGasReserve }
// - formatBal(value, maxDec) => string
import { evaluateLimitSubmitState } from './eligibility.ts';
import type { EvmLimitConfig } from './eligibility.ts';
import { describeLimitSubmitCode } from './form-model.ts';
import type { LimitSubmitView, SubmitTextPair } from './form-view.ts';
import type { LimitTokenLike } from './selection.ts';

/** 钱包记录（只读取 wrap.near 余额缓存）。 */
export interface LimitSubmitWallet {
  nearNep141Balances?: Record<string, unknown> | null;
  [field: string]: unknown;
}

/** 提交读面端口（链适配器 + UI 格式化注入）。 */
export interface LimitSubmitPorts {
  supportsEvm?: boolean;
  toBaseUnits?: (amountText: string, decimals: unknown) => string;
  tokenBalance?: (wallet: LimitSubmitWallet | null, token: LimitTokenLike) => unknown;
  tokenPrice?: (token: LimitTokenLike | null) => unknown;
  chainBalance?: (wallet: LimitSubmitWallet | null, chainKey: string) => unknown;
  resolvePoolId?: (sellContract: unknown, buyContract: unknown) => unknown;
  evmConfig?: EvmLimitConfig | null;
  isEvmNativeSentinel?: (address: unknown) => unknown;
  solNativeMint?: unknown;
  limits?: Record<string, unknown> | null;
  formatBal?: (value: unknown, maxDecimals?: number) => string;
  [field: string]: unknown;
}

/** 提交按钮兜底读面（端口缺失时不放行提交）。 */
export interface LimitSubmitViewFallback {
  disabled: boolean;
  action: string;
  text: SubmitTextPair | null;
}

/**
 * 把钱包/代币/授权事实 → 本地闸门 code → 成对文案。
 */
export function buildLimitSubmitView({
  chain = 'near',
  wallet = null,
  sellToken = null,
  buyToken = null,
  amountIn = '',
  targetRate = '',
  submitting = false,
  dclStorageRegistered = null,
  solUnavailable = false,
  evmAllowanceRaw = null,
  evmAllowanceFailed = false,
  ports = {}
}: {
  chain?: string;
  wallet?: LimitSubmitWallet | null;
  sellToken?: LimitTokenLike | null;
  buyToken?: LimitTokenLike | null;
  amountIn?: unknown;
  targetRate?: unknown;
  submitting?: boolean;
  dclStorageRegistered?: boolean | null;
  solUnavailable?: boolean;
  evmAllowanceRaw?: unknown;
  evmAllowanceFailed?: boolean;
  ports?: LimitSubmitPorts | null;
} = {}): LimitSubmitView | LimitSubmitViewFallback {
  const p: LimitSubmitPorts = ports || {};
  const chainKey = String(chain || 'near').toLowerCase();
  const hasSell = Boolean(sellToken);
  const hasBuy = Boolean(buyToken);

  let evmSellBaseRaw: unknown = null;
  if (p.supportsEvm && hasSell && typeof p.toBaseUnits === 'function' && sellToken) {
    try { evmSellBaseRaw = p.toBaseUnits(String(amountIn || '0').trim(), sellToken.decimals); } catch (_) { /* 非法数量按缺失 */ }
  }
  const wnearEntry = wallet && wallet.nearNep141Balances && wallet.nearNep141Balances['wrap.near'];
  const resolved = evaluateLimitSubmitState({
    chain: chainKey,
    submitting: Boolean(submitting),
    hasWallet: Boolean(wallet),
    hasSellToken: hasSell,
    hasBuyToken: hasBuy,
    amountIn,
    targetRate,
    sellBalance: wallet && hasSell && sellToken && typeof p.tokenBalance === 'function' ? p.tokenBalance(wallet, sellToken) : null,
    sellPrice: hasSell && sellToken && typeof p.tokenPrice === 'function' ? p.tokenPrice(sellToken) : null,
    sellSymbol: hasSell && sellToken ? sellToken.symbol : '',
    sellContract: hasSell && sellToken ? sellToken.contractAddress : '',
    nearChainBalance: wallet && typeof p.chainBalance === 'function' ? p.chainBalance(wallet, 'near') : null,
    nearWrappedBalance: Number((wnearEntry && typeof wnearEntry === 'object') ? ((wnearEntry as Record<string, unknown>).formatted ?? 0) : (wnearEntry || 0)),
    dclStorageRegistered,
    nearPoolAvailable: !(hasSell && hasBuy) || Boolean(typeof p.resolvePoolId === 'function' && sellToken && buyToken && p.resolvePoolId(sellToken.contractAddress, buyToken.contractAddress)),
    solUnavailable: Boolean(solUnavailable),
    evmAllowanceRaw,
    evmAllowanceFailed: Boolean(evmAllowanceFailed),
    evmSellBaseRaw,
    nativeGasBalance: wallet && typeof p.chainBalance === 'function' ? p.chainBalance(wallet, chainKey) : null,
    supportsEvm: Boolean(p.supportsEvm),
    evmConfig: p.evmConfig || null,
    sellIsNative: Boolean(hasSell && sellToken && (chainKey === 'sol'
      ? sellToken.contractAddress === p.solNativeMint
      : typeof p.isEvmNativeSentinel === 'function' && p.isEvmNativeSentinel(sellToken.contractAddress))),
    limits: p.limits || {}
  });
  return describeLimitSubmitCode({
    code: resolved.code,
    params: resolved.params || {},
    symbol: hasSell && sellToken ? String(sellToken.symbol || '') : '',
    chain: chainKey,
    formatBal: typeof p.formatBal === 'function' ? p.formatBal : undefined
  });
}
