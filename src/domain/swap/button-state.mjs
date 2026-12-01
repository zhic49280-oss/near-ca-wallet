// Domain 层 · Swap 主按钮状态机（纯决策）：前置余额/Gas 校验顺序、报价/执行/价差分支。
// 依赖规则：不得依赖 UI / Chains / Infra；余额、合约校验、Gas 计划、金额换算全部由 deps 注入。
// 顺序红线（先本地校验再发请求）：执行中 → 源链支持 → 空金额 → 余额/Gas → 报价中 → 报价错误 → 价差确认。

import { SWAP_EVM_CHAIN_KEYS, resolveChainGasSymbol } from './execution.mjs';
import { isSwapOriginSupported, isSwapTokenNative } from './catalog.mjs';
import { describeInsufficientTokenBalance } from './form-state.mjs';

function requireFn(deps, name) {
  if (!deps || typeof deps[name] !== 'function') {
    throw new Error(`evaluateSwapButtonState requires deps.${name}`);
  }
  return deps[name];
}

/**
 * @param {object} input { wallet, fromToken, toToken, amountIn, quoteData, quoteError, isQuoting, isExecuting, gasReserveMode, priceImpact }
 * @param {object} deps {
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
} = {}, deps = {}) {
  const tr = typeof deps.t === 'function' ? deps.t : (zh) => zh;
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
    const getAvailable = requireFn(deps, 'getAvailable');
    const resolveGasPlan = requireFn(deps, 'resolveGasPlan');
    const resolveFeePlan = requireFn(deps, 'resolveFeePlan');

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
    const insufficientBalance = (available) => ({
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
    const gasShortView = (plan) => ({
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
  if (priceImpact && priceImpact.level === 'critical' && Number.isFinite(priceImpact.pct)) {
    return {
      disabled: false,
      isError: false,
      isWarning: true,
      text: tr(`高价差 (-${priceImpact.pct.toFixed(1)}%) · 仍要闪兑`, `High Impact (-${priceImpact.pct.toFixed(1)}%) · Swap Anyway`),
      reason: 'ready_high_impact'
    };
  }
  return { disabled: false, isError: false, isWarning: false, text: tr('确认闪兑', 'Execute Swap'), reason: 'ready' };
}
