  // ==================== 永续交易页接线层（薄桥） ====================
  // 实时会话 / 行情装载 / 交易动作编排唯一实现 = src/app/legacy/modules/perps-trade.mjs；
  // 实时传输在 src/infra/hyperliquid/perp-ws-feed.mjs（createPerpLiveController 内部）。本分片只做宿主注入、
  // 会话装配与同名转发，渲染仍是 Preact（PerpOrderTicketColumn / PerpBottomListPanel / PerpTpSlSheetPanel）。
  let __perpTradeApi = null;
  function __perpTrade() {
    if (__perpTradeApi) return __perpTradeApi;
    const api = __perpsClusterApi('Trade', './app/legacy/modules/perps-trade.mjs');
    if (!api) throw new Error('[perps] trade module unavailable (src/app/legacy/modules/perps-trade.mjs)');
    __perpTradeApi = api;
    api.bindPerpsTradeHost(__perpsHostCore());
    return api;
  }
  __perpsTryBind(__perpTrade);
  // 会话装配（语言监听 + 首帧 Preact 刷新信号）只在模块可用时执行；缺失时留待首次调用报错。
  if (__perpTradeApi) __perpTradeApi.initializePerpTradeSession();

  function refreshPerpOrderbookAndCandlesAsync() { return __perpTrade().refreshPerpOrderbookAndCandlesAsync(); }
  function loadOlderPerpCandlesAsync() { return __perpTrade().loadOlderPerpCandlesAsync(); }
  function startPerpLiveFeed() { return __perpTrade().startPerpLiveFeed(); }
  function stopPerpLiveFeed() { return __perpTrade().stopPerpLiveFeed(); }
  function pausePerpRealtime() { return __perpTrade().stopPerpLiveFeed(); }
  function setPerpChartInterval(interval) { return __perpTrade().setPerpChartInterval(interval); }
  function renderPerpMarketsSheet() { return __perpTrade().renderPerpMarketsSheet(); }
  function openPerpMarketsSheet() { return __perpTrade().openPerpMarketsSheet(); }
  function selectPerpMarket(coin) { return __perpTrade().selectPerpMarket(coin); }
  function executePerpOrderUI() { return __perpTrade().executePerpOrderUI(); }
  function submitPerpOrderWithSide(side) { return __perpTrade().submitPerpOrderWithSide(side); }
  function closePerpPositionUI(...args) { return __perpTrade().closePerpPositionUI(...args); }
  function reversePerpPositionUI(...args) { return __perpTrade().reversePerpPositionUI(...args); }
  function cancelPerpOrderUI(...args) { return __perpTrade().cancelPerpOrderUI(...args); }
  function openPerpPositionTpSlSheet(coin) { return __perpTrade().openPerpPositionTpSlSheet(coin); }
  function submitPerpPositionTpSlUI(confirmed) { return __perpTrade().submitPerpPositionTpSlUI(confirmed); }
  function executePerpBatchAction(...args) { return __perpTrade().executePerpBatchAction(...args); }
  function quickTransferSpotToPerpUI(...args) { return __perpTrade().quickTransferSpotToPerpUI(...args); }
  function formatPerpError(err, zh, en) { return __perpTrade().formatPerpError(err, zh, en); }
  function tpslToastText(code) { return __perpTrade().tpslToastText(code); }
