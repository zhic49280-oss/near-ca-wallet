// Domain 层 · Limit 下单可用性判定（纯函数：只做本地前置校验，绝不发网络请求）
// 依赖规则：不得依赖 UI / Chains / Infra；余额、报价、授权、Gas 均由调用方注入。
// 不伪造数据：返回值只描述「能不能提交 / 下一步动作」，文案由 UI 按 code 映射（中英各自维护）。

const EPS = 1e-9;

/** 下单可用性的本地限额（DCL 存储押金 / Gas 预留 / Solana 最小额与 Gas 预留）。 */
interface LimitSubmitLimits {
  dclStorageDeposit: number;
  dclGasReserve: number;
  solMinUsd: number;
  solGasReserve: number;
}

const DEFAULT_LIMITS: Readonly<LimitSubmitLimits> = Object.freeze({
  dclStorageDeposit: 0.5,
  dclGasReserve: 0.05,
  solMinUsd: 5,
  solGasReserve: 0.005
});

/** EVM 限价单配置（只读取本模块用到的三个字段）。 */
export interface EvmLimitConfig {
  wrappedSymbol?: string;
  minUsd?: unknown;
  gasReserve?: unknown;
  [field: string]: unknown;
}

/** 下单可用性入参（余额/报价/授权均为调用方注入的原始值）。 */
export interface LimitSubmitStateParams {
  chain?: string;
  submitting?: boolean;
  hasWallet?: boolean;
  hasSellToken?: boolean;
  hasBuyToken?: boolean;
  amountIn?: unknown;
  targetRate?: unknown;
  sellBalance?: unknown;
  sellPrice?: unknown;
  sellSymbol?: string;
  sellContract?: string | null;
  nearChainBalance?: unknown;
  nearWrappedBalance?: unknown;
  dclStorageRegistered?: boolean | null;
  nearPoolAvailable?: boolean;
  solUnavailable?: boolean;
  evmAllowanceRaw?: unknown;
  evmAllowanceFailed?: boolean;
  evmSellBaseRaw?: unknown;
  nativeGasBalance?: unknown;
  supportsEvm?: boolean;
  evmConfig?: EvmLimitConfig | null;
  sellIsNative?: boolean;
  limits?: Partial<LimitSubmitLimits> | null;
}

/** 下单可用性结果（action 取值与旧 UI 文案一一对应）。 */
export interface LimitSubmitState {
  code: string;
  disabled: boolean;
  action: string;
  params: Record<string, unknown>;
}

function num(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function result(
  code: string,
  { disabled, action, params = {} }: { disabled?: boolean; action?: string; params?: Record<string, unknown> } = {}
): LimitSubmitState {
  return { code, disabled: Boolean(disabled), action: action || 'submit', params };
}

/**
 * code 取值与旧 UI 文案一一对应：submitting / no_pair / no_pool / need_input / insufficient_sell /
 * need_near_for_wrap / auto_wrap / ready / sol_unavailable / below_min_usd / insufficient_sol /
 * insufficient_sol_rent / wrap_native / checking_allowance / retry_allowance / insufficient_gas /
 * approve / unsupported_chain。
 */
export function evaluateLimitSubmitState({
  chain = 'near',
  submitting = false,
  hasWallet = true,
  hasSellToken = true,
  hasBuyToken = true,
  amountIn,
  targetRate,
  sellBalance = null,
  sellPrice = null,
  sellSymbol = '',
  sellContract = '',
  nearChainBalance = null,
  nearWrappedBalance = null,
  dclStorageRegistered = null,
  nearPoolAvailable = true,
  solUnavailable = false,
  evmAllowanceRaw = null,
  evmAllowanceFailed = false,
  evmSellBaseRaw = null,
  nativeGasBalance = null,
  supportsEvm = false,
  evmConfig = null,
  sellIsNative = false,
  limits = {}
}: LimitSubmitStateParams = {}): LimitSubmitState {
  const cfg: LimitSubmitLimits = { ...DEFAULT_LIMITS, ...(limits || {}) };
  if (submitting) return result('submitting', { disabled: true });
  if (!hasWallet || !hasSellToken || !hasBuyToken) return result('no_pair', { disabled: true });

  const amt = num(amountIn);
  const rate = num(targetRate);
  const amountOk = amt !== null && amt > 0;
  const rateOk = rate !== null && rate > 0;
  const sellBal = num(sellBalance) ?? 0;
  const sellPriceNum = num(sellPrice);
  const sellUsd = amountOk && amt !== null && sellPriceNum ? amt * sellPriceNum : null;

  if (chain === 'near') {
    if (!nearPoolAvailable) return result('no_pool', { disabled: true });
    if (!amountOk || !rateOk) return result('need_input', { disabled: true });
    if (amt !== null && sellBal < amt) return result('insufficient_sell', { disabled: true, params: { symbol: sellSymbol } });
    const nearAvail = num(nearChainBalance) ?? 0;
    const minNear = dclStorageRegistered !== true
      ? (cfg.dclStorageDeposit + cfg.dclGasReserve)
      : cfg.dclGasReserve;
    const wnearOnly = num(nearWrappedBalance) ?? 0;
    const needsAutoWrap = sellContract === 'wrap.near' && amt !== null && amt > wnearOnly + 1e-8;
    const wrapShortfall = needsAutoWrap && amt !== null ? (amt - wnearOnly) : 0;
    if (nearAvail + EPS < minNear + wrapShortfall) {
      return result('need_near_for_wrap', { disabled: true, params: { required: minNear + wrapShortfall } });
    }
    return needsAutoWrap
      ? result('auto_wrap', { disabled: false, params: { wrapShortfall } })
      : result('ready', { disabled: false });
  }

  if (chain === 'sol') {
    if (solUnavailable) return result('sol_unavailable', { disabled: true });
    if (!amountOk || !rateOk) return result('need_input', { disabled: true });
    if (sellUsd !== null && sellUsd < cfg.solMinUsd) {
      return result('below_min_usd', { disabled: true, params: { minUsd: cfg.solMinUsd } });
    }
    const solAvail = num(nativeGasBalance) ?? 0;
    if (sellIsNative) {
      // Solana 原生 SOL 卖出：金额同样占用 Gas 预留，必须一次性覆盖。
      if (amt !== null && solAvail + EPS < amt + cfg.solGasReserve) return result('insufficient_sol', { disabled: true });
      return result('ready', { disabled: false });
    }
    if (amt !== null && sellBal < amt) return result('insufficient_sell', { disabled: true, params: { symbol: sellSymbol } });
    if (solAvail < cfg.solGasReserve) {
      return result('insufficient_sol_rent', { disabled: true, params: { needed: cfg.solGasReserve } });
    }
    return result('ready', { disabled: false });
  }

  if (supportsEvm) {
    if (!evmConfig) return result('unsupported_chain', { disabled: true });
    if (sellIsNative) return result('wrap_native', { disabled: true, params: { wrappedSymbol: evmConfig.wrappedSymbol } });
    if (!amountOk || !rateOk) return result('need_input', { disabled: true });
    if (sellUsd !== null && sellUsd < Number(evmConfig.minUsd)) {
      return result('below_min_usd', { disabled: true, params: { minUsd: Number(evmConfig.minUsd) } });
    }
    if (amt !== null && sellBal < amt) return result('insufficient_sell', { disabled: true, params: { symbol: sellSymbol } });
    if (evmAllowanceFailed) return result('retry_allowance', { disabled: false, action: 'retry_allowance' });
    if (evmAllowanceRaw === null || evmAllowanceRaw === undefined) return result('checking_allowance', { disabled: true });
    let allowanceShort = false;
    try {
      allowanceShort = BigInt(evmAllowanceRaw as string | number | bigint) < BigInt((evmSellBaseRaw || '0') as string | number | bigint);
    } catch (_) {
      allowanceShort = false;
    }
    if (allowanceShort) {
      const gasReserve = Number(evmConfig.gasReserve || 0.0015);
      const nativeBal = num(nativeGasBalance) ?? 0;
      if (nativeBal + 1e-12 < gasReserve) {
        return result('insufficient_gas', { disabled: true, params: { chain, gasReserve } });
      }
      return result('approve', { disabled: false, action: 'approve' });
    }
    return result('ready', { disabled: false });
  }

  return result('unsupported_chain', { disabled: true });
}
