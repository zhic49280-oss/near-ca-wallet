// Domain 层 · Swap 主按钮状态机（纯决策）：前置余额/Gas 校验顺序、报价/执行/价差分支。
// 依赖规则：不得依赖 UI / Chains / Infra；余额、合约校验、Gas 计划、金额换算全部由 deps 注入。
// 顺序红线（先本地校验再发请求）：执行中 → 源链支持 → 空金额 → 余额/Gas → 报价中 → 报价错误 → 价差确认。
//
// 类型口径：deps 是注入面（全部为可选函数，运行期缺一即抛既有文案的错误）；金额/计划结构按真实字段收窄。

import { SWAP_EVM_CHAIN_KEYS, resolveChainGasSymbol } from './execution.mjs';
import { isSwapOriginSupported, isSwapTokenNative } from './catalog.ts';
import { describeInsufficientTokenBalance } from './form-state.ts';
import type { TokenMeta } from './catalog.ts';
import type { SwapTokenLike } from './client-types.ts';
import type { SwapImpactLike } from './price-impact.ts';

/** 按钮态视图（字段集合与迁移前完全一致，未知扩展字段原样透传）。 */
export interface SwapButtonState {
  disabled: boolean;
  isError: boolean;
  isWarning: boolean;
  text: string;
  reason: string;
  maxSpendable?: number;
  maxSpendableStr?: string;
  gasReserve?: number;
  gasSymbol?: string;
  tokenSymbol?: string;
  [field: string]: unknown;
}

/** 报价结果形状（只读 amountOutFormatted）。 */
interface SwapQuoteLike {
  amountOutFormatted?: unknown;
  [field: string]: unknown;
}

/** Gas 计划形状（gasBuffer / exactFeeBaseUnits 由国家链计划提供）。 */
interface SwapGasPlanLike {
  gasBuffer?: unknown;
  exactFeeBaseUnits?: unknown;
  [field: string]: unknown;
}

/** 手续费计划形状（resolveFeePlan 的真实输出）。 */
interface SwapFeePlanLike {
  mode?: string;
  maxSpendable?: number;
  maxSpendableStr?: string;
  gasReserve?: number;
  [field: string]: unknown;
}

/** 实时余额解析结果形状。 */
interface SwapLiveBalanceLike {
  available?: unknown;
  rawBaseUnits?: unknown;
  feeBaseUnits?: unknown;
  [field: string]: unknown;
}

/** Gas 预留信息形状（getGasReserveInfo 输出）。 */
interface SwapGasReserveInfoLike {
  selectedReserve: number;
  [field: string]: unknown;
}

/** 按钮态入参。 */
export interface SwapButtonStateInput {
  wallet?: unknown;
  fromToken?: TokenMeta | null;
  toToken?: TokenMeta | null;
  amountIn?: unknown;
  quoteData?: SwapQuoteLike | null;
  quoteError?: unknown;
  isQuoting?: boolean;
  isExecuting?: boolean;
  gasReserveMode?: unknown;
  priceImpact?: unknown;
}

/** 按钮态注入面（缺项在命中时抛既有错误）。 */
export interface SwapButtonStateDeps {
  t?: (zh: string, en: string) => string;
  getAvailable?: (token: TokenMeta, wallet: unknown) => unknown;
  resolveGasPlan?: (args: {
    wallet: unknown;
    fromToken: TokenMeta;
    toToken: TokenMeta;
    gasReserveMode: unknown;
    quoteData: SwapQuoteLike | null;
  }) => SwapGasPlanLike;
  resolveFeePlan?: (args: {
    amount: number;
    avail: number;
    isNative: boolean;
    gasBuffer: unknown;
    decimals: number;
    rawBaseUnits: unknown;
    exactFeeBaseUnits: unknown;
  }) => SwapFeePlanLike;
  resolveLiveBalance?: (args: {
    wallet: unknown;
    fromToken: TokenMeta;
    gasPlan: SwapGasPlanLike;
    isNative: boolean;
    avail: unknown;
  }) => SwapLiveBalanceLike;
  formatAmount?: (value: unknown, decimals?: number) => string;
  validateChainBalance?: (args: Record<string, unknown>) => unknown;
  getMinNativeGas?: (chain: string) => unknown;
  getNativeBalance?: (wallet: unknown, chain: string) => unknown;
  validateNearGas?: (args: Record<string, unknown>) => unknown;
  getGasReserveInfo?: (
    wallet: unknown,
    fromToken: TokenMeta,
    toToken: TokenMeta,
    mode: unknown,
    quoteData: SwapQuoteLike
  ) => SwapGasReserveInfoLike | null;
  computeNetOut?: (
    quoteData: SwapQuoteLike,
    toToken: TokenMeta,
    gInfo: SwapGasReserveInfoLike,
    grossOverride: number
  ) => { netOutNum: number };
  evmChainKeys?: string[];
  [field: string]: unknown;
}

function requireFn<T extends (...args: never[]) => unknown>(deps: SwapButtonStateDeps | null | undefined, name: string): T {
  const candidate = deps ? deps[name] : undefined;
  if (!deps || typeof candidate !== 'function') {
    throw new Error(`evaluateSwapButtonState requires deps.${name}`);
  }
  return candidate as unknown as T;
}

/**
 * @param input { wallet, fromToken, toToken, amountIn, quoteData, quoteError, isQuoting, isExecuting, gasReserveMode, priceImpact }
 * @param deps {
 *   t, getAvailable(token), resolveGasPlan({wallet,fromToken,toToken,gasReserveMode,quoteData}),
 *   getRawBaseUnits(token, gasPlan, isNative), fromBaseUnits(raw, decimals),
 *   resolveFeePlan({amount, avail, isNative, gasBuffer, decimals, rawBaseUnits, exactFeeBaseUnits}),
 *   getMinNativeGas(chain), getNativeBalance(chain), validateChainBalance(args),
 *   validateNearGas(args), getGasReserveInfo(wallet,fromToken,toToken,mode,quote), computeNetOut(quote,toToken,info,grossOverride),
 *   formatAmount(value, decimals)
 * }
 */
export function evaluateSwapButtonState({
  wallet = null,
  fromToken = null,
  toToken = null,
  amountIn = '',
  quoteData = null,
  quoteError = '',
  isQuoting = false,
  isExecuting = false,
  gasReserveMode = 'auto',
  priceImpact = null
}: SwapButtonStateInput = {}, deps: SwapButtonStateDeps = {}): SwapButtonState {
  const tr: (zh: string, en: string) => string = typeof deps.t === 'function' ? deps.t : (zh: string) => zh;
  if (isExecuting) {
    return { disabled: true, isError: false, isWarning: false, text: tr('执行中...', 'Executing...'), reason: 'executing' };
  }
  if (fromToken && !isSwapOriginSupported(fromToken, deps.evmChainKeys || SWAP_EVM_CHAIN_KEYS)) {
    return {
      disabled: true,
      isError: true,
      isWarning: false,
      text: tr(
        `暂不支持从 ${String(fromToken.blockchain || '').toUpperCase()} 发起闪兑`,
        `Swaps from ${String(fromToken.blockchain || '').toUpperCase()} are not supported yet`
      ),
      reason: 'unsupported_origin'
    };
  }
  const amt = Number(amountIn);
  if (!Number.isFinite(amt) || amt <= 0) {
    return { disabled: false, isError: false, isWarning: false, text: tr('确认闪兑', 'Execute Swap'), reason: 'empty' };
  }

  if (wallet && fromToken && toToken) {
    const getAvailable = requireFn<(token: TokenMeta, wallet: unknown) => unknown>(deps, 'getAvailable');
    const resolveGasPlan = requireFn<(args: {
      wallet: unknown;
      fromToken: TokenMeta;
      toToken: TokenMeta;
      gasReserveMode: unknown;
      quoteData: SwapQuoteLike | null;
    }) => SwapGasPlanLike>(deps, 'resolveGasPlan');
    const resolveFeePlan = requireFn<(args: {
      amount: number;
      avail: number;
      isNative: boolean;
      gasBuffer: unknown;
      decimals: number;
      rawBaseUnits: unknown;
      exactFeeBaseUnits: unknown;
    }) => SwapFeePlanLike>(deps, 'resolveFeePlan');

    const avail = getAvailable(fromToken, wallet);
    const isNative = isSwapTokenNative(fromToken);
    const gasPlan = resolveGasPlan({ wallet, fromToken, toToken, gasReserveMode: gasReserveMode || 'auto', quoteData });
    const customGasBuf = isNative ? gasPlan.gasBuffer : null;
    const live = typeof deps.resolveLiveBalance === 'function'
      ? deps.resolveLiveBalance({ wallet, fromToken, gasPlan, isNative, avail })
      : { available: avail, rawBaseUnits: null };
    const effectiveAvail = live && Number.isFinite(Number(live.available)) ? Number(live.available) : 0;
    const rawUnits = live ? live.rawBaseUnits : null;
    const exactFeeBaseUnits = isNative
      ? (live && live.feeBaseUnits !== undefined ? live.feeBaseUnits : gasPlan.exactFeeBaseUnits)
      : null;
    const activeFeePlan = resolveFeePlan({
      amount: amt,
      avail: effectiveAvail,
      isNative,
      gasBuffer: customGasBuf,
      decimals: fromToken.decimals || 6,
      rawBaseUnits: rawUnits,
      exactFeeBaseUnits
    });
    const gasSym = resolveChainGasSymbol(fromToken.blockchain);
    const insufficientBalance = (available: unknown): SwapButtonState => ({
      disabled: true,
      isError: true,
      isWarning: false,
      text: describeInsufficientTokenBalance({
        symbol: fromToken.symbol,
        available,
        t: tr,
        formatAmount: deps.formatAmount
      }),
      reason: 'insufficient_balance'
    });
    const gasShortView = (plan: SwapFeePlanLike): SwapButtonState => ({
      disabled: true,
      isError: true,
      isWarning: false,
      text: tr(`${gasSym} Gas 余额不足`, `Insufficient ${gasSym} for gas`),
      reason: 'insufficient_gas',
      maxSpendable: plan.maxSpendable,
      maxSpendableStr: plan.maxSpendableStr,
      gasReserve: plan.gasReserve,
      gasSymbol: gasSym,
      tokenSymbol: fromToken.symbol
    });

    if (activeFeePlan.mode === 'insufficient_balance') return insufficientBalance(effectiveAvail);
    if (activeFeePlan.mode === 'insufficient_gas') return gasShortView(activeFeePlan);

    if (typeof deps.validateChainBalance === 'function') {
      try {
        deps.validateChainBalance({
          wallet,
          chain: fromToken.blockchain,
          tokenSymbol: fromToken.symbol,
          amount: amt,
          isNative,
          tokenBalance: effectiveAvail,
          gasBuffer: customGasBuf
        });
      } catch (_) {
        return amt > effectiveAvail ? insufficientBalance(effectiveAvail) : gasShortView(activeFeePlan);
      }
    }

    if (!isNative && typeof deps.getMinNativeGas === 'function') {
      const ck = String(fromToken.blockchain || '').toLowerCase();
      const minNative = Number(deps.getMinNativeGas(ck) || 0);
      const nativeBal = Number(
        typeof deps.getNativeBalance === 'function' ? (deps.getNativeBalance(wallet, ck) ?? 0) : 0
      );
      if (minNative > 0 && nativeBal + 1e-12 < minNative) {
        return gasShortView(activeFeePlan);
      }
    }

    if ((!isQuoting || quoteData) && typeof deps.validateNearGas === 'function') {
      try {
        deps.validateNearGas({ wallet, fromToken, toToken, quoteData, amountIn: amt });
      } catch (_) {
        return {
          disabled: true,
          isError: true,
          isWarning: false,
          text: tr('NEAR Gas 余额不足', 'Insufficient NEAR for gas'),
          reason: 'insufficient_near_gas'
        };
      }
    }

    if (quoteData && !isQuoting && typeof deps.getGasReserveInfo === 'function' && typeof deps.computeNetOut === 'function') {
      const gInfo = deps.getGasReserveInfo(wallet, fromToken, toToken, gasReserveMode || 'auto', quoteData);
      if (gInfo && gInfo.selectedReserve > 0) {
        const { netOutNum } = deps.computeNetOut(
          quoteData,
          toToken,
          gInfo,
          Number(quoteData.amountOutFormatted || 0)
        );
        if (Number.isFinite(netOutNum) && netOutNum <= 0) {
          return {
            disabled: true,
            isError: true,
            isWarning: false,
            text: tr('兑换金额过小（扣除目标链 Gas 预留后为 0）', 'Amount too small after target gas reserve'),
            reason: 'net_out_zero'
          };
        }
      }
    }
  }

  if (isQuoting) {
    return { disabled: true, isError: false, isWarning: false, text: tr('报价获取中...', 'Fetching quote...'), reason: 'quoting' };
  }
  if (quoteError) {
    return { disabled: true, isError: true, isWarning: false, text: String(quoteError), reason: 'quote_error' };
  }
  const impact = (priceImpact || null) as SwapImpactLike | null;
  if (impact && impact.level === 'critical' && Number.isFinite(impact.pct)) {
    return {
      disabled: false,
      isError: false,
      isWarning: true,
      text: tr(`高价差 (-${(impact.pct as number).toFixed(1)}%) · 仍要闪兑`, `High Impact (-${(impact.pct as number).toFixed(1)}%) · Swap Anyway`),
      reason: 'ready_high_impact'
    };
  }
  return { disabled: false, isError: false, isWarning: false, text: tr('确认闪兑', 'Execute Swap'), reason: 'ready' };
}
