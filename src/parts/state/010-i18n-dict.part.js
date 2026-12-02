  // ======================== i18n 词典桥 + 统一 Store 单例（首帧同步） ========================
  // 词典本体唯一实现在 src/app/i18n/dict.mjs（随 framework-ui.js 打包并发布 globalThis.NearCAI18n）。state.js 先于
  // framework-ui.js 执行，所以 i18nDict.zh/en 每次读取都惰性向宿主桥取同一份冻结表；Node 旧单测加载同一个 ESM。
  // 两条路都拿不到就 fail-closed，绝不内置词条、绝不静默返回中文。
  const I18N_BRIDGE_KEY = 'NearCAI18n';
  let _i18nBridge = null;
  const i18nBridgeModule = (specifier) => { try { return require(specifier); } catch (_) { return null; } };
  function requireI18nBridge() {
    if (_i18nBridge) return _i18nBridge;
    const host = typeof globalThis !== 'undefined' ? globalThis[I18N_BRIDGE_KEY] : null;
    if (host && host.dict && typeof host.t === 'function') return (_i18nBridge = host);
    const mod = typeof require === 'function' ? i18nBridgeModule('./app/i18n/dict.mjs') : null;
    const bridge = mod && mod.I18N_BRIDGE;
    if (bridge && bridge.dict && typeof bridge.t === 'function') return (_i18nBridge = bridge);
    throw new Error('[i18n] NearCAI18n bridge unavailable: the dictionary ships in src/app/i18n/dict.mjs and is published by framework-ui.js; refusing to fall back to a built-in copy.');
  }
  const i18nDict = { get zh() { return requireI18nBridge().dict.zh; }, get en() { return requireI18nBridge().dict.en; } };
  const savedLang = String(safeStorageGet(LANG_STORAGE_KEY) || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh';
  const _langListeners = [];
  // 75 个发布键的名称与顺序是冻结契约（test/unit/state-publish.spec.mjs 顺序敏感比对），不要重排。
  const state = {
    wallets: [], activeWalletId: null, activeTab: 'wallet', expandedSymbol: null, showDustAssets: false, lang: savedLang, currentLang: savedLang,
    pricesUpdatedAt: null, liveTokens: [], dynamicSolTokens: [], favoriteTokenIds: [...DEFAULT_FAVORITE_TOKEN_IDS], contacts: [],
    pendingMnemonic: '', vault: null, vaultInitialized: false, walletSecrets: null, walletSecretLeaks: null, walletLoadError: null,
    swap: { panelMode: 'market', routeType: 'auto', fromAssetId: 'nep141:wrap.near', toAssetId: 'nep141:sol.omft.near',
      amountIn: '', amountOut: '', slippageBps: 100, gasReserveMode: 'auto', recipientAddress: '', quoteData: null,
      quoteSource: null, _liveGas: null, rateInverted: false, activeOrder: null, pickerSide: 'from', pickerChainFilter: 'all', pickerSearch: '' },
    limit: { chain: 'near', sellContract: 'token.rhealab.near', buyContract: 'otoken.rhealab.near', amountIn: '', targetRate: '',
      priceInverted: null, snappedPoint: null, splitTwoTicks: false, expiryDays: 7, ordersTab: 'active', pickerSide: null,
      liveMarketRate: null, poolInfo: null, dclStorageRegistered: null, evmAllowanceRaw: null, ordersActive: [], ordersHistory: [],
      ordersLoading: false, rateLimited: false, submitting: false, errorMsg: '' },
    staking: { selectedPoolId: 'rhea_rnear', filter: 'featured', search: '', lockDays: 181, amountIn: '', pools: null,
      updatedAt: null, lastTx: null, loading: false },
    perp: { subView: 'overview', markets: [], selectedCoin: 'BTC', favoriteCoins: ['BTC', 'ETH', 'SOL', 'HYPE', 'xyz:CRCL'],
      overviewCategory: 'crypto', overviewSearch: '', overviewSortKey: 'vol', overviewSortDir: 'desc', account: null,
      orderbook: null, candles: [], chartInterval: '15m', pinnedIntervals: ['5m', '15m', '1h', '4h', '1d'],
      editingIntervals: false, showChart: true, marketFilter: 'hot', side: 'long', marginMode: 'isolated', orderType: 'market',
      tif: 'Gtc', reduceOnly: false, leverage: 5, inputUnit: 'margin', marginInput: '', limitPriceInput: '', tpInput: '',
      slInput: '', editingTpslCoin: '', bottomTab: 'positions', fundingMode: 'deposit', fundingTab: 'oneclick',
      fundingOriginAssetId: '', fundingAmount: '', fundingQuote: null, fundingQuoteError: '', fundingQuoting: false,
      fundingSubmitting: false, marketSearch: '', submitting: false, loading: false, errorMsg: '', lastMarketSyncTs: 0, lastAccountSyncTs: 0 },
    mining: { minerAddress: '', poolKey: 'auto', telemetry: null, networkStats: null, sweepDestAsset: 'PRL', sweepQuote: null, loading: false },
    txModal: { listTitle: '', items: [], sourceSheetId: 'sheet-token-detail', detailBackSheetId: 'sheet-token-detail',
      currentItem: null, detailData: null, detailLoading: false },
    send: { symbol: 'NEAR', chainKey: 'near', assetId: 'nep141:wrap.near', recipient: '', amount: '', detectedNetwork: null, quote: null, _liveGas: null },
    receive: { selectedNetwork: 'near' },
    wc: { projectId: safeStorageGet(WC_PROJECT_ID_STORAGE_KEY) || safeStorageGet(LEGACY_WC_PROJECT_ID_KEY) || DEFAULT_WC_PROJECT_ID,
      client: null, initProjectId: '', pendingProposal: null, pendingRequest: null }
  };
