// Domain 层 · Swap 路由比较与执行计划选择（纯函数）：
// 复合路由分类、同链执行分支、第三方收款拦截、收款/退款地址解析、实时 Gas 预取计划。
// 只做决策，不调用任何网络/链适配器。

/** 兑换代币（目录形状；本模块只读这些字段）。 */
export interface RouteTokenLike {
  blockchain?: string;
  contractAddress?: string;
  assetId?: string;
  symbol?: string;
  category?: string;
  [field: string]: unknown;
}

/** 报价（同链 DEX / 复合路由 / 1Click 共用；未知字段透传）。 */
export interface RouteQuoteLike {
  compositeType?: string;
  routeSource?: string;
  bestSource?: string;
  outAmount?: string;
  routeData?: unknown;
  refQuote?: RouteQuoteLike | null;
  actions?: unknown;
  isDcl?: boolean;
  poolIds?: string[];
  intermediaryAssetId?: string;
  [field: string]: unknown;
}

/** 钱包地址面（私钥/助记词永不进入本层）。 */
export interface RouteWalletLike {
  nearNamedAccount?: string;
  nearAddress?: string;
  solAddress?: string;
  btcAddress?: string;
  address?: string;
  [field: string]: unknown;
}

export const SWAP_RELAY_COMPOSITE_TYPES = [
  'SOL_DEX_TO_CROSS_CHAIN',
  'CROSS_CHAIN_TO_SOL_DEX',
  'CROSS_CHAIN_TO_EVM_DEX',
  'EVM_TO_ARC_MAINNET',
  'CROSS_CHAIN_TO_ARC_MAINNET',
  'ARC_MAINNET_TO_CROSS_CHAIN'
];

/** 1Click 直连报价（无 compositeType）。 */
export function isOneClickRoute(quote: RouteQuoteLike | null | undefined): boolean {
  if (!quote || quote.compositeType) return false;
  return quote.routeSource === 'NEAR_INTENTS_1CLICK' || quote.bestSource === '1Click Solver';
}

/**
 * 路由分类：同链 DEX / 复合路由 / 直连 1Click / 跨链 1Click。
 * 与旧层 if-chain 的顺序保持一致，便于两侧比对。
 */
export function classifySwapRoute({ quote = null, fromToken = null, toToken = null }: { quote?: RouteQuoteLike | null; fromToken?: RouteTokenLike | null; toToken?: RouteTokenLike | null } = {}): { kind: string; composite: boolean; relay: boolean } {
  const compType = quote && quote.compositeType ? String(quote.compositeType) : '';
  if (SWAP_RELAY_COMPOSITE_TYPES.includes(compType)) return { kind: compType, composite: true, relay: true };
  if (compType) return { kind: compType, composite: true, relay: false };
  const fromBc = String((fromToken && fromToken.blockchain) || '').toLowerCase();
  const toBc = String((toToken && toToken.blockchain) || '').toLowerCase();
  const bothContracts = Boolean(fromToken && toToken && fromToken.contractAddress && toToken.contractAddress);
  const sameChainDex = fromBc === toBc && bothContracts && ['near', 'sol', 'eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'].includes(fromBc);
  if (sameChainDex) return { kind: 'SAME_CHAIN_DEX', composite: false, relay: false };
  if (isOneClickRoute(quote)) return { kind: 'DIRECT_1CLICK', composite: false, relay: false };
  return { kind: 'CROSS_CHAIN_1CLICK', composite: false, relay: false };
}

/**
 * 同链执行分支计划。
 * - near：优先走 Ref/DCL 单步（除非是 1Click 最优价或第三方收款）；
 *   NEAR_TO_PRL_REF 的报价在 refQuote 里，需要单独取用；
 * - sol：Jupiter；evm：聚合器；两者都不支持第三方收款（fail-closed）。
 */
export function planSameChainSwapExecution({ quote = null, fromToken = null, toToken = null, isThirdParty = false }: { quote?: RouteQuoteLike | null; fromToken?: RouteTokenLike | null; toToken?: RouteTokenLike | null; isThirdParty?: boolean } = {}) {
  const fromBc = String((fromToken && fromToken.blockchain) || '').toLowerCase();
  const oneClickBest = isOneClickRoute(quote);
  if (fromBc === 'near') {
    const isNearToPrlSameChain = Boolean(
      quote && quote.compositeType === 'NEAR_TO_PRL_REF' &&
      String((toToken && toToken.blockchain) || '').toLowerCase() === 'near' &&
      quote.refQuote
    );
    const nearDexQuote = isNearToPrlSameChain ? quote!.refQuote : quote;
    const hasNearDexQuote = Boolean(
      nearDexQuote && (
        (Array.isArray(nearDexQuote.actions) && nearDexQuote.actions.length) ||
        (nearDexQuote.isDcl && Array.isArray(nearDexQuote.poolIds) && nearDexQuote.poolIds.length)
      )
    );
    return {
      branch: 'near',
      blockedCode: null,
      oneClickBest,
      isNearToPrlSameChain,
      nearDexQuote,
      hasNearDexQuote,
      useProvidedQuote: hasNearDexQuote,
      useRefPath: Boolean((!quote || !quote.compositeType || isNearToPrlSameChain) && !oneClickBest && !isThirdParty)
    };
  }
  const branch = fromBc === 'sol' ? 'sol' : 'evm';
  return {
    branch,
    blockedCode: isThirdParty ? 'SWAP_THIRD_PARTY_RECIPIENT_UNSUPPORTED' : null,
    oneClickBest,
    useProvidedQuote: Boolean(quote && (branch === 'sol' ? quote.outAmount : quote.routeData)),
    useRefPath: false
  };
}

/** 第三方收款拦截：同链路由与要求本人收款的路由都不允许第三方地址。 */
export function shouldBlockThirdPartySwap({ sameChainDex = false, fromChain = '', quote = null, selfRequired = false, isThirdParty = false }: { sameChainDex?: boolean; fromChain?: string; quote?: RouteQuoteLike | null; selfRequired?: boolean; isThirdParty?: boolean } = {}): boolean {
  if (!isThirdParty) return false;
  const oneClickBest = isOneClickRoute(quote);
  if (sameChainDex && (fromChain !== 'near' || (!(quote && quote.compositeType) && !oneClickBest))) return true;
  return Boolean(selfRequired);
}

/**
 * 跨链收款/退款地址解析。
 * - 第三方收款：必须用用户填的地址；
 * - 路由要求本人收款：回落到目标链默认地址；
 * - 其余：用户填写优先，其次默认地址，最后 NEAR 账户。
 */
export function resolveCrossChainRecipients({
  nearId = '',
  defaultTo = '',
  defaultFrom = '',
  custom = '',
  isThirdParty = false,
  selfRequired = false
}: {
  nearId?: string;
  defaultTo?: string;
  defaultFrom?: string;
  custom?: string;
  isThirdParty?: boolean;
  selfRequired?: boolean;
} = {}): { recipient: string; refundTo: string } {
  const recipient = isThirdParty
    ? custom
    : (selfRequired ? (defaultTo || nearId) : (custom || defaultTo || nearId));
  return { recipient: recipient || '', refundTo: defaultFrom || nearId || '' };
}

/**
 * 报价返回后的实时 Gas 预取计划：原生币 NEAR/SOL 需要源链 Gas，目标链有选择器时需要目标链 Gas。
 */
export function planSwapLiveGasPrefetch({
  fromToken = null,
  isNative = false,
  hasFreshFromGas = false,
  destShowSelector = false
}: { fromToken?: RouteTokenLike | null; isNative?: boolean; hasFreshFromGas?: boolean; destShowSelector?: boolean } = {}): { fromGas: boolean; destGas: boolean } {
  const fromBc = String((fromToken && fromToken.blockchain) || '').toLowerCase();
  const fromGas = Boolean(isNative && (fromBc === 'near' || fromBc === 'sol') && !hasFreshFromGas);
  return { fromGas, destGas: Boolean(destShowSelector) };
}

const EVM_RECIPIENT_CHAINS = ['eth', 'base', 'arb', 'bsc', 'hype', 'hood', 'arc', 'op', 'pol', 'avax'];

/**
 * 钱包在各目标链的默认收款地址（旧层 if-chain 的唯一实现）。
 * deps: { resolveEvmAddress?: (wallet) => string }，由调用方注入（MPC/本地私钥地址解析在 Chains 侧）。
 */
export function resolveDefaultRecipientForChain(wallet: RouteWalletLike | null | undefined, blockchain: string | null | undefined, deps: { resolveEvmAddress?: (wallet: RouteWalletLike) => string } = {}): string {
  if (!wallet) return '';
  const bc = String(blockchain || '').toLowerCase();
  if (bc === 'near') return wallet.nearNamedAccount || wallet.nearAddress || '';
  if (bc === 'sol') return wallet.solAddress || '';
  if (bc === 'btc' || bc === 'bitcoin') return wallet.btcAddress || '';
  if (bc === 'prl') return wallet.address || '';
  if (EVM_RECIPIENT_CHAINS.includes(bc)) {
    return typeof deps.resolveEvmAddress === 'function' ? (deps.resolveEvmAddress(wallet) || '') : '';
  }
  return '';
}
