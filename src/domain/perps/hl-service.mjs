// Domain 层 · Hyperliquid 服务装配：把 Chains 适配器 + 行情/交易/资金 Domain 模块组装成旧调用面。
// 依赖规则：只依赖 Chains 适配器与 Domain 纯模块；状态/合约/意图端口由组合根（legacy surface）注入。
import { createHyperliquidChainAdapter } from '../../chains/hyperliquid/index.mjs';
import * as hlConstants from '../../chains/hyperliquid/index.mjs';
import { estimatePerpLiqPrice } from './positions.mjs';
import { formatHlPrice, formatHlSize, formatHlUsdcAmount } from './hl-format.mjs';
import { createHlMarketData } from './hl-market-data.mjs';
import { createHlTrading } from './hl-trading.mjs';
import { createHlFundingApi } from './hl-funding-api.mjs';

function readGlobal(name) {
  try {
    if (typeof globalThis !== 'undefined' && globalThis[name]) return globalThis[name];
    if (typeof window !== 'undefined' && window[name]) return window[name];
  } catch (_) {}
  return null;
}

export function createHyperliquidApi({
  chain = createHyperliquidChainAdapter(),
  getState = () => readGlobal('NearCAState'),
  getContracts = () => readGlobal('NearCAContracts'),
  getIntents = () => readGlobal('NearCAIntents')
} = {}) {
  const tr = (zh, en) => {
    const st = getState();
    const lang = (st && (st.lang || st.currentLang)) || 'zh';
    return lang === 'en' ? en : zh;
  };

  const marketData = createHlMarketData({ chain, tr });
  const trading = createHlTrading({ chain, tr, getContracts, marketData });
  const funding = createHlFundingApi({ chain, tr, getContracts, getState, getIntents });
  const postHlInfo = (body, timeoutMs, signal) => chain.postHlInfo(body, timeoutMs, signal, tr);

  return {
    HL_API_URL: hlConstants.HL_API_URL,
    HL_MIN_ORDER_USD: hlConstants.HL_MIN_ORDER_USD,
    HL_ARB_BRIDGE2_ADDRESS: hlConstants.HL_ARB_BRIDGE2_ADDRESS,
    HL_ARB_USDC_ADDRESS: hlConstants.HL_ARB_USDC_ADDRESS,
    HL_ARB_BRIDGE_MIN_USDC: hlConstants.HL_ARB_BRIDGE_MIN_USDC,
    HL_ARB_MIN_ETH_GAS: hlConstants.HL_ARB_MIN_ETH_GAS,
    HL_WITHDRAW_MIN_USDC: hlConstants.HL_WITHDRAW_MIN_USDC,
    HL_WITHDRAW_FEE_USDC: hlConstants.HL_WITHDRAW_FEE_USDC,
    HL_ONECLICK_SPOT_USDC_ASSET_ID: hlConstants.HL_ONECLICK_SPOT_USDC_ASSET_ID,
    HL_EIP712_L1_DOMAIN: hlConstants.HL_EIP712_L1_DOMAIN,
    HL_EIP712_USER_DOMAIN: hlConstants.HL_EIP712_USER_DOMAIN,
    HL_AGENT_EIP712_TYPES: hlConstants.HL_AGENT_EIP712_TYPES,
    HL_USD_CLASS_TRANSFER_TYPES: hlConstants.HL_USD_CLASS_TRANSFER_TYPES,
    HL_WITHDRAW_TYPES: hlConstants.HL_WITHDRAW_TYPES,
    HL_SPOT_SEND_TYPES: hlConstants.HL_SPOT_SEND_TYPES,
    PINNED_COINS: hlConstants.PINNED_COINS,
    msgpackEncode: hlConstants.msgpackEncode,
    formatHlPrice,
    formatHlSize,
    formatHlUsdcAmount,
    extractPerpDexTag: marketData.extractPerpDexTag,
    extractPerpBaseSymbol: marketData.extractPerpBaseSymbol,
    formatPerpPairName: marketData.formatPerpPairName,
    computeEstimatedLiqPrice: estimatePerpLiqPrice,
    nextHlNonce: chain.nextHlNonce,
    computeHlActionHash: chain.computeHlActionHash,
    signHlL1Action: chain.signHlL1Action,
    signHlUserSignedAction: chain.signHlUserSignedAction,
    postHlInfo,
    fetchHlMarkets: marketData.fetchHlMarkets,
    attachTpslOrdersToPositions: marketData.attachTpslOrdersToPositions,
    parseHlClearinghouseState: marketData.parseHlClearinghouseState,
    fetchHlOpenOrders: marketData.fetchHlOpenOrders,
    fetchHlAccountState: marketData.fetchHlAccountState,
    fetchHlOrderbook: marketData.fetchHlOrderbook,
    HL_CANDLE_INTERVALS: marketData.HL_CANDLE_INTERVALS,
    HL_CANDLE_INTERVAL_MS: marketData.HL_CANDLE_INTERVAL_MS,
    isSupportedHlCandleInterval: marketData.isSupportedHlCandleInterval,
    fetchHlCandles: marketData.fetchHlCandles,
    fetchHlCandlesRange: marketData.fetchHlCandlesRange,
    getHlCandleIntervalMs: marketData.getHlCandleIntervalMs,
    updateHlLeverage: trading.updateHlLeverage,
    placeHlPerpOrder: trading.placeHlPerpOrder,
    cancelHlOrder: trading.cancelHlOrder,
    cancelHlOrdersBatch: trading.cancelHlOrdersBatch,
    cancelAllHlOrders: trading.cancelAllHlOrders,
    updateHlPositionTpSl: trading.updateHlPositionTpSl,
    closeHlPositionMarket: trading.closeHlPositionMarket,
    reverseHlPositionMarket: trading.reverseHlPositionMarket,
    transferHlUsdClass: funding.transferHlUsdClass,
    withdrawHlToArbitrum: funding.withdrawHlToArbitrum,
    depositArbUsdcToHlBridge: funding.depositArbUsdcToHlBridge,
    isDirectOneClickOriginForHl: funding.isDirectOneClickOriginForHl,
    quoteOneClickDepositToHlSpot: funding.quoteOneClickDepositToHlSpot
  };
}
