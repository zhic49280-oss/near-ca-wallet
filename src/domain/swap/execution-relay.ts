// Domain 层 · Swap NEAR 路由气费、订单状态与中继/后续段校验。
import { fromBaseUnits } from '../amounts/base-units.ts';

/** 双语翻译函数（UI 注入）。 */
type TrFn = (zh: string, en: string) => string;

/** 钱包（只声明本模块读取的地址/余额/密钥存在性字段）。 */
export interface RelayWalletLike {
  id?: string;
  nearNamedAccount?: string;
  nearAddress?: string;
  nearBalance?: number | string;
  nativeBalances?: Record<string, number>;
  solAtaMints?: Record<string, unknown>;
  splBalances?: Record<string, unknown>;
  solPrivateSeedHex?: unknown;
  evmPrivateKey?: unknown;
  [field: string]: unknown;
}

/** 代币（只读路由判定字段）。 */
export interface RelayTokenLike {
  blockchain?: string;
  assetId?: string;
  contractAddress?: string;
  symbol?: string;
  decimals?: number;
  [field: string]: unknown;
}

/** 智能路由阶段（只读 type/chain）。 */
export interface RelayStageLike {
  type?: string;
  chain?: string;
  [field: string]: unknown;
}

/** 报价（只读 compositeType/stages）。 */
export interface RelayQuoteLike {
  compositeType?: string;
  stages?: RelayStageLike[];
  [field: string]: unknown;
}

/** NEAR 路由需求判定结果。 */
export interface SwapNearRouteNeeds {
  isSameChainNear: boolean;
  isDirect1Click: boolean;
  needsNearHub: boolean;
  needsMpcSign: boolean;
  routeSig: string;
}

/** 实时 Gas 缓存条目（只读字段）。 */
export interface RelayLiveGasLike {
  key?: string;
  liveBalanceBaseUnits?: string | number;
  gasReserve?: string | number;
  exactFeeBaseUnits?: string;
  meta?: Record<string, unknown>;
  [field: string]: unknown;
}

/** NEAR Gas 需求计划。 */
export interface SwapNearGasRequirementPlan {
  requiredNear: number;
  exactFeeBaseUnits: string | null;
  availNearForGas: number;
  needsNearHub: boolean;
  needsMpcSign: boolean;
  isSameChainNear: boolean;
  liveGas: RelayLiveGasLike | null;
}

/** NEP-141 转入桥充值前的金额校验结果。 */
export interface Nep141DepositAmountPlan {
  ok: boolean;
  code: string | null;
  amountRaw: string;
  amountHuman: string;
  availableHuman: number | null;
}

export const SWAP_EVM_CHAIN_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];

export const GAS_SYMBOL_BY_CHAIN: Readonly<Record<string, string>> = {
  sol: 'SOL', eth: 'ETH', base: 'ETH', arb: 'ETH', op: 'ETH', hood: 'ETH',
  bsc: 'BNB', pol: 'POL', avax: 'AVAX', hype: 'HYPE', arc: 'USDC',
  near: 'NEAR', prl: 'PRL', btc: 'BTC'
};

/** 链 Gas 符号。 */
export function resolveChainGasSymbol(chain: string | null | undefined): string {
  return GAS_SYMBOL_BY_CHAIN[String(chain || '').toLowerCase()] || 'ETH';
}

/** NEAR 路由需求判定（同链 NEAR / 直连 1Click / 需要 NEAR Hub / 需要 MPC 签名）。 */
export function resolveSwapNearRouteNeeds({ wallet = null, fromToken = null, toToken = null, quoteData = null }: { wallet?: RelayWalletLike | null; fromToken?: RelayTokenLike | null; toToken?: RelayTokenLike | null; quoteData?: RelayQuoteLike | null } = {}, deps: {
  isPrlSwapToken?: (token: RelayTokenLike | null) => boolean;
  isDirectOneClickQuote?: (quote: RelayQuoteLike | null) => boolean;
  evmChainKeys?: string[];
} = {}): SwapNearRouteNeeds {
  const isPrl = typeof deps.isPrlSwapToken === 'function' ? deps.isPrlSwapToken : () => false;
  const isDirect1ClickFn = typeof deps.isDirectOneClickQuote === 'function' ? deps.isDirectOneClickQuote : () => false;
  const evmChainKeys = Array.isArray(deps.evmChainKeys) ? deps.evmChainKeys : SWAP_EVM_CHAIN_KEYS;
  const fromBc = String((fromToken && fromToken.blockchain) || '').toLowerCase();
  const toBc = String((toToken && toToken.blockchain) || '').toLowerCase();
  const isSameChainNear = Boolean(fromToken && toToken && fromBc === 'near' && toBc === 'near');
  const compType = quoteData && quoteData.compositeType ? String(quoteData.compositeType) : '';
  const stages = quoteData && Array.isArray(quoteData.stages) ? quoteData.stages : [];
  const isConfidential = compType === 'NEARCOM_CONFIDENTIAL_SWAP';
  const isDirect1Click = Boolean(isDirect1ClickFn(quoteData));

  const needsNearHub = !isConfidential && !isSameChainNear && Boolean(
    quoteData && (
      (compType === 'SMART_HUB_ROUTE' && stages.some((s) => s && (s.type === 'NEAR_SWAP' || s.type === 'BRIDGE_OUT'))) ||
      ((isPrl(fromToken) !== isPrl(toToken)) && !isDirect1Click) ||
      ['PRL_TO_EXTERNAL', 'EXTERNAL_TO_PRL', 'PRL_TO_NEAR_DCL', 'PRL_TO_NEAR_REF', 'NEAR_TO_PRL_REF'].includes(compType)
    )
  );

  const isEvmChain = (bc: string) => (evmChainKeys || []).includes(bc);
  const originNeedsMpc = Boolean(wallet && (
    (fromBc === 'sol' && !wallet.solPrivateSeedHex) ||
    (isEvmChain(fromBc) && !wallet.evmPrivateKey)
  ));
  const destNeedsMpc = Boolean(wallet && (
    (compType === 'SMART_HUB_ROUTE' && stages.some((s) => s && s.type === 'DEST_DEX' && ((s.chain === 'sol' && !wallet.solPrivateSeedHex) || (s.chain !== 'sol' && !wallet.evmPrivateKey)))) ||
    (compType === 'CROSS_CHAIN_TO_SOL_DEX' && !wallet.solPrivateSeedHex) ||
    (['CROSS_CHAIN_TO_EVM_DEX', 'CROSS_CHAIN_TO_ARC_MAINNET', 'EVM_TO_ARC_MAINNET', 'ARC_MAINNET_TO_CROSS_CHAIN'].includes(compType) && !wallet.evmPrivateKey)
  ));
  const needsMpcSign = Boolean(originNeedsMpc || destNeedsMpc);
  const routeSig = `${isSameChainNear ? 1 : 0}:${needsNearHub ? 1 : 0}:${needsMpcSign ? 1 : 0}:${isDirect1Click ? 1 : 0}`;
  return { isSameChainNear, isDirect1Click, needsNearHub, needsMpcSign, routeSig };
}

/** 实时 Gas 缓存键：钱包 + 链 + 交易类型 + 目标币 + NEAR 路由签名。 */
export function buildSwapLiveGasCacheKey(wallet: RelayWalletLike | null | undefined, chain: string | null | undefined, kind: string, fromToken: RelayTokenLike | null = null, toToken: RelayTokenLike | null = null, quoteData: RelayQuoteLike | null = null, deps: {
  isPrlSwapToken?: (token: RelayTokenLike | null) => boolean;
  isDirectOneClickQuote?: (quote: RelayQuoteLike | null) => boolean;
  evmChainKeys?: string[];
} = {}): string {
  const walletKey = wallet ? (wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default') : 'none';
  const chainKey = String(chain || '').toLowerCase();
  const destKey = (chainKey === 'near' || (chainKey === 'sol' && kind === 'dex_swap')) && toToken
    ? String(toToken.assetId || toToken.contractAddress || toToken.symbol || '').toLowerCase()
    : '';
  const routeSig = chainKey === 'near'
    ? resolveSwapNearRouteNeeds({ wallet, fromToken, toToken, quoteData }, deps).routeSig
    : '';
  return `${walletKey}:${chainKey}:${kind}:${destKey}:${routeSig}`;
}

/** NEAR Gas 需求计划（NEAR Hub 中转 / MPC / 同链 DEX）。 */
export function resolveSwapNearGasRequirementPlan({ wallet = null, fromToken = null, toToken = null, quoteData = null, amountIn = 0 }: { wallet?: RelayWalletLike | null; fromToken?: RelayTokenLike | null; toToken?: RelayTokenLike | null; quoteData?: RelayQuoteLike | null; amountIn?: string | number } = {}, deps: {
  isPrlSwapToken?: (token: RelayTokenLike | null) => boolean;
  isDirectOneClickQuote?: (quote: RelayQuoteLike | null) => boolean;
  evmChainKeys?: string[];
  isSameChainContractSwap?: (fromToken: RelayTokenLike | null, toToken: RelayTokenLike | null) => boolean;
  isNativeSwapToken?: (token: RelayTokenLike | null) => boolean;
  fromBaseUnits?: (raw: string | number, decimals?: number) => string;
  buildLiveGasCacheKey?: (wallet: RelayWalletLike | null, chain: string, kind: string, fromToken: RelayTokenLike | null, toToken: RelayTokenLike | null, quoteData: RelayQuoteLike | null) => string;
  getFreshLiveGas?: (cacheKey: string) => RelayLiveGasLike | null;
} = {}): SwapNearGasRequirementPlan {
  const emptyPlan: SwapNearGasRequirementPlan = {
    requiredNear: 0,
    exactFeeBaseUnits: null,
    availNearForGas: 0,
    needsNearHub: false,
    needsMpcSign: false,
    isSameChainNear: false,
    liveGas: null
  };
  if (!wallet || !fromToken || !toToken) return emptyPlan;
  const fromBc = String(fromToken.blockchain || '').toLowerCase();
  const { isSameChainNear, isDirect1Click, needsNearHub, needsMpcSign } = resolveSwapNearRouteNeeds(
    { wallet, fromToken, toToken, quoteData },
    deps
  );
  const isSameChainContractSwapFn = typeof deps.isSameChainContractSwap === 'function' ? deps.isSameChainContractSwap : () => false;
  const isNativeSwapTokenFn = typeof deps.isNativeSwapToken === 'function' ? deps.isNativeSwapToken : () => false;
  const fromBaseUnitsFn = typeof deps.fromBaseUnits === 'function' ? deps.fromBaseUnits : null;
  const isSameChainNearDex = Boolean(isSameChainNear && !isDirect1Click && isSameChainContractSwapFn(fromToken, toToken));

  const rawNear = wallet.nativeBalances && wallet.nativeBalances.near !== undefined && wallet.nativeBalances.near !== null
    ? wallet.nativeBalances.near
    : wallet.nearBalance;
  let nearBal = Number.isFinite(Number(rawNear)) ? Number(rawNear) : 0;

  const kind = isSameChainContractSwapFn(fromToken, toToken) ? 'dex_swap' : 'transfer';
  let liveGas: RelayLiveGasLike | null = null;
  if (fromBc === 'near') {
    const cacheKey = typeof deps.buildLiveGasCacheKey === 'function'
      ? deps.buildLiveGasCacheKey(wallet, 'near', kind, fromToken, toToken, quoteData)
      : buildSwapLiveGasCacheKey(wallet, 'near', kind, fromToken, toToken, quoteData, deps);
    liveGas = typeof deps.getFreshLiveGas === 'function' ? deps.getFreshLiveGas(cacheKey) : null;
    if (liveGas && liveGas.liveBalanceBaseUnits && fromBaseUnitsFn) {
      const liveNearNum = Number(fromBaseUnitsFn(liveGas.liveBalanceBaseUnits, 24));
      if (Number.isFinite(liveNearNum) && liveNearNum > 0 && liveNearNum <= nearBal + 1e-12) {
        nearBal = liveNearNum;
      }
    }
  }

  const isNativeNearInput = fromBc === 'near' && isNativeSwapTokenFn(fromToken);
  const availNearForGas = isNativeNearInput ? Math.max(0, nearBal - (Number(amountIn) || 0)) : nearBal;

  let requiredNear = 0;
  let exactFeeBaseUnits: string | null = null;
  if (needsNearHub || needsMpcSign || (isSameChainNearDex && fromBc === 'near')) {
    if (liveGas && Number.isFinite(Number(liveGas.gasReserve)) && Number(liveGas.gasReserve) > 0) {
      requiredNear = Number(liveGas.gasReserve);
      exactFeeBaseUnits = liveGas.exactFeeBaseUnits || null;
    } else {
      const baseFallback = needsNearHub ? 0.02 : (isSameChainNearDex ? 0.005 : 0);
      requiredNear = Number((baseFallback + (needsMpcSign ? 0.01 : 0)).toFixed(4));
    }
  }

  return { requiredNear, exactFeeBaseUnits, availNearForGas, needsNearHub, needsMpcSign, isSameChainNear, liveGas };
}

/** 订单状态用户文案。deps 里的 t(zh,en) 由 UI 层注入。 */
export function getSwapOrderStatusLabel(rawStatus: unknown, t?: TrFn | null): string {
  const tr = typeof t === 'function' ? t : (zh: string) => zh;
  const statusMap: Record<string, string> = {
    PENDING_DEPOSIT: tr('等待源链充值', 'Awaiting Deposit'),
    PENDING_ARC_BRIDGE: tr('Arc 跨链桥接中', 'Bridging to Arc'),
    PENDING_BASE_BRIDGE: tr('Base 跨链桥接中', 'Bridging to Base'),
    PROCESSING: tr('跨链处理中', 'Processing'),
    SUCCESS: tr('已完成', 'Completed'),
    COMPLETED: tr('已完成', 'Completed'),
    FAILED: tr('失败', 'Failed'),
    REFUNDED: tr('已退款', 'Refunded')
  };
  const upper = String(rawStatus || 'PENDING').toUpperCase();
  return statusMap[upper] || String(rawStatus || 'PENDING');
}

/** 兑换活动记录载荷。 */
export function buildSwapActivityRecord({
  fromSymbol = '',
  toSymbol = '',
  chain = '',
  amount = null,
  txHash = '',
  stageLabel = ''
}: { fromSymbol?: string; toSymbol?: string; chain?: string; amount?: number | string | null; txHash?: string; stageLabel?: string } = {}): { type: string; symbol: string; toSymbol: string; chain: string; amount: number | null; txHash: string; title: string } {
  const from = String(fromSymbol || '').trim();
  const to = String(toSymbol || '').trim();
  const label = String(stageLabel || '').trim();
  const numeric = amount === null || amount === undefined || amount === '' ? Number.NaN : Number(amount);
  return {
    type: 'swap',
    symbol: from.toUpperCase(),
    toSymbol: to.toUpperCase(),
    chain: String(chain || '').toLowerCase(),
    amount: Number.isFinite(numeric) ? numeric : null,
    txHash: String(txHash || '').trim(),
    title: `${from} ➔ ${to}${label ? ` (${label})` : ''}`
  };
}

/** EVM 原生币哨兵地址。 */
import { EVM_NATIVE_SENTINEL } from '../../shared/assets.ts';
export { EVM_NATIVE_SENTINEL };

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** 是否为合法 EVM 收款地址。 */
export function isEvmRecipientAddress(value: unknown): boolean {
  return EVM_ADDRESS_RE.test(String(value === undefined || value === null ? '' : value).trim());
}

/** Arc 目标代币是否需要链内 DEX 换出。 */
export function planArcDestSwap({ destContract = '', arcUsdcContract = '', nativeSentinel = EVM_NATIVE_SENTINEL }: { destContract?: string; arcUsdcContract?: string; nativeSentinel?: string } = {}): { needsDexSwap: boolean; destContract: string; arcUsdcContract: string } {
  const usdc = String(arcUsdcContract || '').trim().toLowerCase();
  const dest = String(destContract || '').trim().toLowerCase();
  const sentinel = String(nativeSentinel || '').trim().toLowerCase();
  const needsDexSwap = Boolean(dest) && dest !== usdc && dest !== sentinel;
  return { needsDexSwap, destContract: dest || usdc, arcUsdcContract: usdc };
}

/** 中继/桥的收款地址。 */
export function resolveRelayRecipient({ recipient = '', selfAddress = '', needsSelfRecipient = false }: { recipient?: string | null; selfAddress?: string | null; needsSelfRecipient?: boolean } = {}): { recipient: string; selfUsed: boolean; validRecipient: boolean } {
  const candidate = String(recipient === undefined || recipient === null ? '' : recipient).trim();
  const self = String(selfAddress === undefined || selfAddress === null ? '' : selfAddress).trim();
  const validRecipient = isEvmRecipientAddress(candidate);
  if (!needsSelfRecipient && validRecipient) return { recipient: candidate, selfUsed: false, validRecipient };
  return { recipient: self, selfUsed: true, validRecipient };
}

/** NEP-141 转入桥充值地址前的金额校验。 */
export function planNep141DepositAmount({ amountRaw = '', decimals = 8, availableHuman = null }: { amountRaw?: string | number | null; decimals?: number; availableHuman?: string | number | null } = {}): Nep141DepositAmountPlan {
  const raw = String(amountRaw === undefined || amountRaw === null ? '' : amountRaw).trim();
  const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : 0;
  if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) {
    return { ok: false, code: 'SWAP_DEPOSIT_AMOUNT_MISSING', amountRaw: '0', amountHuman: '0', availableHuman: null };
  }
  const amountHuman = fromBaseUnits(raw, dec);
  const available = availableHuman === null || availableHuman === undefined || availableHuman === ''
    ? null
    : Number(availableHuman);
  if (available !== null && Number.isFinite(available) && Number(amountHuman) > available + 1e-12) {
    return { ok: false, code: 'SWAP_DEPOSIT_BALANCE_SHORT', amountRaw: raw, amountHuman, availableHuman: available };
  }
  return { ok: true, code: null, amountRaw: raw, amountHuman, availableHuman: available };
}

/** 是否还有待执行的后续跨链/换币交付。 */
export function hasPendingSwapFollowUp(order: Record<string, unknown> | null | undefined): boolean {
  if (!order || order.followUpExecuted) return false;
  return Boolean(
    order.followUpConfidentialSwap ||
    order.followUpRefSwap ||
    order.followUpDclSwap ||
    order.followUpBridgeOut ||
    order.followUpSolBridgeOut ||
    order.followUpSolDexSwap ||
    order.followUpEvmDexSwap ||
    order.followUpArcRelay ||
    order.followUpArcDexSwap ||
    order.followUpBaseOneClick
  );
}
