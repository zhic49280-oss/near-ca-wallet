import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · Swap 交易前置校验：余额/Gas 预留、Base 中继 Gas、风险二次确认边界（纯函数）。
// 规则：只做判定，不发起任何 RPC；错误以稳定 code + 参数返回，文案由调用方注入 t 生成。

type TrFn = (zh: string, en: string) => string;

/** 余额校验计划（交给调用方 validateSufficientChainBalance 的入参）。 */
export interface SwapPreflightBalanceCheck {
  required: boolean;
  isNative: boolean;
  gasBuffer: number | null;
}

/** 前置校验错误（稳定 code + 文案参数）。 */
export interface SwapPreflightErrorInfo {
  code: string;
  params: Record<string, string | number>;
  message?: string;
}

/** 前置校验计划（余额/Gas/中继三项）。 */
export interface SwapPreflightPlan {
  balanceCheck: SwapPreflightBalanceCheck;
  requireNativeGasCheck: boolean;
  nativeGasError: SwapPreflightErrorInfo | null;
  relayError: SwapPreflightErrorInfo | null;
  needsBaseRelayGas: boolean;
}

/** 报价里本模块读取的字段（其余透传）。 */
export interface SwapPreflightQuoteLike {
  compositeType?: string;
  stage3Quote?: unknown;
  [field: string]: unknown;
}

/** 价格影响对象（computeSwapPriceImpact 的返回值）。 */
export interface SwapImpactLike {
  level?: string;
  pct?: string | number;
  [field: string]: unknown;
}

/** 风险判定结果。 */
export interface SwapRiskAssessment {
  needsConfirm: boolean;
  criticalImpact: boolean;
  highSlippage: boolean;
  thirdParty: boolean;
  danger: boolean;
}

export const SWAP_BASE_RELAY_MIN_ETH = 0.00005;
export const SWAP_HIGH_SLIPPAGE_BPS = 300;

/**
 * 余额校验计划（严格本地先校验，再发网络请求）。
 * - 原生币且实时 Gas 仍有缓存（max sweep / 同 key 命中）时推迟过期 Gas 检查，只比余额；
 * - 其他情况交给调用方的 validateSufficientChainBalance（isNative / gasBuffer 原样透传）；
 * - 非原生币额外要求主链 Gas 余额不低于链默认预留。
 *
 * 返回：{ balanceCheck: {required, isNative, gasBuffer}, requireNativeGasCheck, nativeGasError, relayError }
 */
export function planSwapPreflight({
  amountIn = 0,
  effectiveAvail = 0,
  isNative = false,
  deferExpiredLiveGasCheck = false,
  gasBuffer = null,
  minNativeGas = 0,
  nativeGasBal = 0,
  chain = '',
  quoteData = null,
  baseEthBal = null
}: {
  amountIn?: string | number;
  effectiveAvail?: string | number;
  isNative?: boolean;
  deferExpiredLiveGasCheck?: boolean;
  gasBuffer?: number | null;
  minNativeGas?: string | number;
  nativeGasBal?: string | number;
  chain?: string;
  quoteData?: SwapPreflightQuoteLike | null;
  baseEthBal?: string | number | null;
} = {}): SwapPreflightPlan {
  const amt = Number(amountIn);
  const avail = Number(effectiveAvail);
  const chainLabel = String(chain || '').toUpperCase();

  let balanceCheck: SwapPreflightBalanceCheck;
  if (deferExpiredLiveGasCheck) {
    // 推迟期只校验“金额不超过余额”，Gas 由签名前的 reconcile 重新校准。
    balanceCheck = {
      required: Number.isFinite(amt) && Number.isFinite(avail) && amt > avail + 1e-12,
      isNative: false,
      gasBuffer: 0
    };
  } else {
    balanceCheck = { required: true, isNative: Boolean(isNative), gasBuffer: isNative ? gasBuffer : null };
  }

  let nativeGasError: SwapPreflightErrorInfo | null = null;
  const minGas = Number(minNativeGas);
  const nativeBal = Number(nativeGasBal);
  if (!isNative && Number.isFinite(minGas) && minGas > 0 && Number.isFinite(nativeBal) && nativeBal + 1e-12 < minGas) {
    nativeGasError = { code: 'SWAP_NATIVE_GAS_INSUFFICIENT', params: { chain: chainLabel, balance: nativeBal, required: minGas } };
  }

  const compType = quoteData && quoteData.compositeType;
  const needsBaseRelayGas =
    compType === 'CROSS_CHAIN_TO_ARC_MAINNET' ||
    (compType === 'ARC_MAINNET_TO_CROSS_CHAIN' && Boolean(quoteData && quoteData.stage3Quote));

  let relayError: SwapPreflightErrorInfo | null = null;
  if (needsBaseRelayGas) {
    const baseBal = Number(baseEthBal);
    if (!Number.isFinite(baseBal) || baseBal < SWAP_BASE_RELAY_MIN_ETH) {
      relayError = {
        code: 'SWAP_BASE_RELAY_GAS_INSUFFICIENT',
        params: { balance: Number.isFinite(baseBal) ? baseBal : 0, required: SWAP_BASE_RELAY_MIN_ETH }
      };
    }
  }

  return {
    balanceCheck,
    requireNativeGasCheck: !isNative,
    nativeGasError,
    relayError,
    needsBaseRelayGas
  };
}

/** 前置校验错误的用户文案（与旧层文案逐字一致，避免行为漂移）。 */
export function describeSwapPreflightError(error: SwapPreflightErrorInfo | null | undefined, t?: TrFn | null): string {
  const tr = typeof t === 'function' ? t : (zh: string) => zh;
  if (!error) return '';
  const params = error.params || {};
  if (error.code === 'SWAP_NATIVE_GAS_INSUFFICIENT') {
    const balance = Number(params.balance || 0);
    const required = Number(params.required || 0);
    return `${params.chain || ''} ${tr('主链 Gas 余额不足', 'native gas insufficient')} (${balance.toFixed(5)} < ${required})`;
  }
  if (error.code === 'SWAP_BASE_RELAY_GAS_INSUFFICIENT') {
    const balance = Number(params.balance || 0);
    const required = Number(params.required || 0);
    return tr(
      `Base 链 ETH Gas 余额不足 (当前: ${balance.toFixed(6)} ETH，中继需要 >= ${required} ETH)`,
      `Insufficient Base ETH for relay gas (${balance.toFixed(6)} < ${required} ETH)`
    );
  }
  return error.message || String(error.code || '');
}

/** 滑点是否进入高风险档（>= 3%）。 */
export function isSwapHighSlippage(slippageBps: string | number | null | undefined): boolean {
  const bps = Number(slippageBps);
  return Number.isFinite(bps) && bps >= SWAP_HIGH_SLIPPAGE_BPS;
}

/**
 * 高风险二次确认判定：价格影响 critical、滑点过高、第三方收款地址任一命中都要确认。
 * impact 为 computeSwapPriceImpact 的返回值。
 */
export function assessSwapRisk({ impact = null, slippageBps = DEFAULT_SLIPPAGE_BPS, isThirdParty = false }: { impact?: SwapImpactLike | null; slippageBps?: string | number; isThirdParty?: boolean } = {}): SwapRiskAssessment {
  const criticalImpact = Boolean(impact && impact.level === 'critical');
  const highSlippage = isSwapHighSlippage(slippageBps);
  return {
    needsConfirm: criticalImpact || highSlippage || Boolean(isThirdParty),
    criticalImpact,
    highSlippage,
    thirdParty: Boolean(isThirdParty),
    danger: criticalImpact || highSlippage
  };
}

/** 二次确认弹窗里的风险明细行（每行均已翻译）。 */
export function describeSwapRiskLines(risk: SwapRiskAssessment | null | undefined, { t, recipient = '', impact = null, slippageBps = DEFAULT_SLIPPAGE_BPS }: { t?: TrFn | null; recipient?: string; impact?: SwapImpactLike | null; slippageBps?: string | number } = {}): string[] {
  const tr = typeof t === 'function' ? t : (zh: string) => zh;
  const lines: string[] = [];
  if (!risk) return lines;
  if (risk.criticalImpact) {
    const pct = impact && Number.isFinite(Number(impact.pct)) ? Number(impact.pct) : 0;
    lines.push(tr(`• 价格影响过高：-${pct.toFixed(1)}%（>= 15%）`, `• Critical price impact: -${pct.toFixed(1)}% (>= 15%)`));
  }
  if (risk.highSlippage) {
    const pct = (Number(slippageBps) || 0) / 100;
    lines.push(tr(`• 滑点设置过高：${pct.toFixed(2)}%（>= 3%）`, `• High slippage tolerance: ${pct.toFixed(2)}% (>= 3%)`));
  }
  if (risk.thirdParty) {
    lines.push(tr(`• 第三方收款地址（非当前钱包）：\n${recipient}`, `• Third-party recipient address:\n${recipient}`));
  }
  return lines;
}

/** 授权弹窗后缀：只有 high/critical 价格影响才追加。 */
export function buildSwapImpactPromptSuffix(impact: SwapImpactLike | null | undefined, t?: TrFn | null): string {
  const tr = typeof t === 'function' ? t : (zh: string) => zh;
  if (!impact || (impact.level !== 'high' && impact.level !== 'critical')) return '';
  const pct = Number(impact.pct);
  if (!Number.isFinite(pct)) return '';
  return ` (⚠️ ${tr('价差', 'Impact')} -${pct.toFixed(1)}%)`;
}
