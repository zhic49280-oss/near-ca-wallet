  // ======================== Bilingual i18n Dictionary (bridge client) ========================
  //
  // 词典本体只有一份：src/app/i18n/dict.mjs（ESM，随 framework-ui.js 打包并发布到 globalThis.NearCAI18n）。
  // 拼接后的 state.js 先于 framework-ui.js 执行，所以这里只能惰性解析：
  //   i18nDict.zh / i18nDict.en 每次读取都向宿主桥取同一份冻结表（不是第二份副本）；
  //   Node 旧单测没有宿主全局时，直接加载同一个 ESM 模块。
  // 两条路都拿不到就抛可读错误（fail-closed），绝不静默返回中文、绝不内置任何词条。
  const I18N_BRIDGE_KEY = 'NearCAI18n';
  let _i18nBridge = null;

  // 变量参数：分片单独被依赖巡航时 './app/i18n/dict.mjs' 不存在，只能在拼接产物里按运行位置解析。
  function loadI18nModule(specifier) {
    try { return require(specifier); } catch (_) { return null; }
  }

  function requireI18nBridge() {
    if (_i18nBridge) return _i18nBridge;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const hostBridge = host && host[I18N_BRIDGE_KEY];
    if (hostBridge && hostBridge.dict && typeof hostBridge.t === 'function') {
      _i18nBridge = hostBridge;
      return _i18nBridge;
    }
    if (typeof require === 'function') {
      const mod = loadI18nModule('./app/i18n/dict.mjs');
      if (mod && mod.I18N_BRIDGE && mod.I18N_BRIDGE.dict && typeof mod.I18N_BRIDGE.t === 'function') {
        _i18nBridge = mod.I18N_BRIDGE;
        return _i18nBridge;
      }
    }
    throw new Error(
      '[i18n] NearCAI18n bridge unavailable: the dictionary ships in src/app/i18n/dict.mjs and is published by framework-ui.js; refusing to fall back to a built-in copy.'
    );
  }

  // 只代理 zh / en 两张语言表：旧分片与 Preact 都按 i18nDict[lang][key] 读取。
  const i18nDict = {
    get zh() { return requireI18nBridge().dict.zh; },
    get en() { return requireI18nBridge().dict.en; }
  };

  // ======================== Unified Store Object ========================

  const savedLang = String(safeStorageGet(LANG_STORAGE_KEY) || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh';
  const _langListeners = [];

  const state = {
    wallets: [],
    activeWalletId: null,
    activeTab: 'wallet',
    expandedSymbol: null,
    showDustAssets: false,
    lang: savedLang,
    currentLang: savedLang,
    pricesUpdatedAt: null,
    liveTokens: [],
    dynamicSolTokens: [],
    favoriteTokenIds: [...DEFAULT_FAVORITE_TOKEN_IDS],
    contacts: [],
    pendingMnemonic: '',
    vault: null,
    vaultInitialized: false,
    walletSecrets: null, walletSecretLeaks: null, walletLoadError: null,

    swap: {
      panelMode: 'market', // 'market' | 'limit'
      routeType: 'auto', // 'same_chain_dex' | 'cross_chain' | 'auto'
      fromAssetId: 'nep141:wrap.near',
      toAssetId: 'nep141:sol.omft.near',
      amountIn: '',
      amountOut: '',
      slippageBps: 100,
      gasReserveMode: 'auto',
      recipientAddress: '',
      quoteData: null,
      quoteSource: null,
      _liveGas: null,
      rateInverted: false,
      activeOrder: null,
      pickerSide: 'from',
      pickerChainFilter: 'all',
      pickerSearch: ''
    },

    limit: {
      chain: 'near',
      sellContract: 'token.rhealab.near',
      buyContract: 'otoken.rhealab.near',
      amountIn: '',
      targetRate: '',
      priceInverted: null,
      snappedPoint: null,
      splitTwoTicks: false,
      expiryDays: 7,
      ordersTab: 'active',
      pickerSide: null,
      liveMarketRate: null,
      poolInfo: null,
      dclStorageRegistered: null,
      evmAllowanceRaw: null,
      ordersActive: [],
      ordersHistory: [],
      ordersLoading: false,
      rateLimited: false,
      submitting: false,
      errorMsg: ''
    },

    staking: {
      selectedPoolId: 'rhea_rnear',
      filter: 'featured', // 'featured' | 'all' | 'lending' | 'near' | 'sol' | 'evm'
      search: '',
      lockDays: 181,
      amountIn: '',
      pools: null,
      updatedAt: null,
      lastTx: null,
      loading: false
    },

    perp: {
      subView: 'overview', // 'overview' | 'trade'
      markets: [],
      selectedCoin: 'BTC',
      favoriteCoins: ['BTC', 'ETH', 'SOL', 'HYPE', 'xyz:CRCL'],
      overviewCategory: 'crypto', // 'favorites' | 'crypto' | 'stocks' | 'all'
      overviewSearch: '',
      overviewSortKey: 'vol', // 'vol' | 'px' | 'chg'
      overviewSortDir: 'desc',
      account: null,
      orderbook: null,
      candles: [],
      chartInterval: '15m',
      pinnedIntervals: ['5m', '15m', '1h', '4h', '1d'],
      editingIntervals: false,
      showChart: true,
      marketFilter: 'hot',
      side: 'long',
      marginMode: 'isolated',
      orderType: 'market', // 'market' | 'limit' | 'post_only'
      tif: 'Gtc',
      reduceOnly: false,
      leverage: 5,
      inputUnit: 'margin', // 'margin' | 'coin'
      marginInput: '',
      limitPriceInput: '',
      tpInput: '',
      slInput: '',
      editingTpslCoin: '',
      bottomTab: 'positions',
      fundingMode: 'deposit',
      fundingTab: 'oneclick',
      fundingOriginAssetId: '',
      fundingAmount: '',
      fundingQuote: null,
      fundingQuoteError: '',
      fundingQuoting: false,
      fundingSubmitting: false,
      marketSearch: '',
      submitting: false,
      loading: false,
      errorMsg: '',
      lastMarketSyncTs: 0,
      lastAccountSyncTs: 0
    },

    mining: {
      minerAddress: '',
      poolKey: 'auto', // 'auto' | 'kryptex' | 'herominers' | 'onchain'
      telemetry: null,
      networkStats: null,
      sweepDestAsset: 'PRL',
      sweepQuote: null,
      loading: false
    },

    txModal: {
      listTitle: '',
      items: [],
      sourceSheetId: 'sheet-token-detail',
      detailBackSheetId: 'sheet-token-detail',
      currentItem: null,
      detailData: null,
      detailLoading: false
    },

    send: {
      symbol: 'NEAR',
      chainKey: 'near',
      assetId: 'nep141:wrap.near',
      recipient: '',
      amount: '',
      detectedNetwork: null,
      quote: null,
      _liveGas: null
    },

    receive: {
      selectedNetwork: 'near'
    },

    wc: {
      projectId: safeStorageGet(WC_PROJECT_ID_STORAGE_KEY) || safeStorageGet(LEGACY_WC_PROJECT_ID_KEY) || DEFAULT_WC_PROJECT_ID,
      client: null,
      initProjectId: '',
      pendingProposal: null,
      pendingRequest: null
    }
  };

