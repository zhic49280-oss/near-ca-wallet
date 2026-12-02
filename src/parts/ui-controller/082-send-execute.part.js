  // ==================== Send 执行/跨链报价（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/send-sheet.mjs；报价的定时器/序号/缓存与路由预览逻辑都已在模块内。
  // 这里只保留 020-navigation 关闭 sheet 时直接清掉的定时器句柄，以及同名转发。
let _sendCrossQuoteTimer = null;

  function scheduleSendCrossQuoteAsync(args) { return __sendSheet().scheduleSendCrossQuoteAsync(args); }
  function updateSendRoutePreview(triggerAsyncQuote = true) { return __sendSheet().updateSendRoutePreview(triggerAsyncQuote); }
  function isOneClickAsset(tok, chain) { return __sendSheet().isOneClickAsset(tok, chain); }
  function resolveDestinationAssetForNetwork(symbol, net, fallbackAssetId, preferredEvmChain = 'eth') { return __sendSheet().resolveDestinationAssetForNetwork(symbol, net, fallbackAssetId, preferredEvmChain); }
  async function dispatchOnChainSend(args) { return __sendSheet().dispatchOnChainSend(args); }
