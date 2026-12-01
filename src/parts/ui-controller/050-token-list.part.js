  // ==================== Aggregated Parent-Token List (100% Real On-Chain L1/L2 Balances) ====================

  // 这一片只剩「聚合依赖注入 + 视图模型推送」：
  // - 聚合/可见性过滤/排序/小额拆分/组合总 USD → src/domain/wallet/token-list.mjs（唯一实现）；
  // - 渲染归 src/app/components/TokenListPanel.jsx（`#home-unified-asset-list` 是 PanelSlot，
  //   `NearCAFramework.mountAssetList` 只推 props），旧层不再写 innerHTML（禁止双渲染）；
  // - Hero 组合总 USD 归 070-home → HomePanel（唯一写入者）。
  // 失败/缺桥：金额与价格一律 `--`，绝不写 0 冒充。
  let _tokenListDomain = null;
  let _tokenListDomainMissing = false;
  let _tokenListWarned = false;
  function requireTokenListDomain(feature) {
    if (!_tokenListDomain && !_tokenListDomainMissing) {
      _tokenListDomain = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.tokenList)
        || safeRequire('./domain/wallet/token-list.mjs')
        || null;
      if (!_tokenListDomain) {
        _tokenListDomainMissing = true;
        if (!_tokenListWarned) {
          _tokenListWarned = true;
          console.warn('[legacy] token-list domain bridge unavailable (NearCAExecution.tokenList / src/domain/wallet/token-list.mjs); asset list will fail explicitly');
        }
      }
    }
    if (_tokenListDomain) return _tokenListDomain;
    const err = new Error(t('资产列表模块不可用，请更新应用后重试', 'Asset list module unavailable; please update the app'));
    err.code = 'TOKEN_LIST_DOMAIN_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  // 060-token-detail / 080-send 仍直接引用这两张表（本卡白名单外）：
  // 唯一数据源在 Domain，这里按桥接取同一份引用；桥接缺失时退回同样的值，避免旧分片崩在渲染路径上。
  const _tokenListTablesAtLoad = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.tokenList)
    || safeRequire('./domain/wallet/token-list.mjs')
    || null;
  const DEFAULT_VISIBLE_SYMBOLS = (_tokenListTablesAtLoad && _tokenListTablesAtLoad.DEFAULT_VISIBLE_SYMBOLS) ||
    Object.freeze(['NEAR', 'PRL', 'QTC', 'SOL', 'ETH', 'BNB', 'BTC']);
  const PRIMARY_CHAIN_BY_DEFAULT_SYMBOL = (_tokenListTablesAtLoad && _tokenListTablesAtLoad.PRIMARY_CHAIN_BY_DEFAULT_SYMBOL) ||
    Object.freeze({ NEAR: 'near', PRL: 'prl', QTC: 'near', SOL: 'sol', ETH: 'eth', BNB: 'bsc', BTC: 'btc' });
  const HOME_DUST_USD_THRESHOLD = 0.05;

  // 注入给 Domain 的目录/价格/余额能力（Domain 不 import 旧层、状态或具体链实现）。
  function tokenListDomainDeps() {
    const st = getState();
    const tokens = getTokens();
    return {
      dexChainTokens: (tokens && tokens.DEX_CHAIN_TOKENS) || {},
      unifiedCoreTokens: (tokens && tokens.UNIFIED_CORE_TOKENS) || [],
      liveTokens: Array.isArray(st.liveTokens) ? st.liveTokens : [],
      priceFor: (sym) => getSymbolPrice(sym),
      chainNameFor: (chainKey) => {
        const meta = tokens && typeof tokens.getChainMeta === 'function' ? tokens.getChainMeta(chainKey) : null;
        return meta && meta.name ? meta.name : '';
      },
      erc20BalanceFor: (wallet, chainKey, contractAddress) => st.getWalletErc20Balance(wallet, chainKey, contractAddress)
    };
  }

  function buildAllOnChainAssetGroups(wallet) {
    return requireTokenListDomain('buildAllOnChainAssetGroups').buildAllOnChainAssetGroups(wallet, tokenListDomainDeps());
  }

  function buildAggregatedAssetGroups(wallet) {
    return requireTokenListDomain('buildAggregatedAssetGroups').buildAggregatedAssetGroups(wallet, tokenListDomainDeps());
  }

  function partitionDustAssetGroups(groups, threshold = HOME_DUST_USD_THRESHOLD) {
    return requireTokenListDomain('partitionDustAssetGroups').partitionDustAssetGroups(groups, threshold);
  }

  /**
   * 首页资产列表视图模型（旧层唯一产物）：小额资产拆分与组合总 USD 都在 Domain 内算好。
   * @returns {{mainGroups:Array, dustGroups:Array, dustTotalUsd:number, portfolioUsd:number|null, anyUsd:boolean}|null}
   */
  function buildAssetListViewModel(wallet) {
    const deps = Object.assign(tokenListDomainDeps(), { dustThreshold: HOME_DUST_USD_THRESHOLD });
    return requireTokenListDomain('buildAssetListViewModel').buildAssetListViewModel(wallet, deps);
  }

  function renderUnifiedAssetList() {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return null;

    const vm = buildAssetListViewModel(wallet);

    // Hero 组合总 USD（含小额资产）→ 首页 Hero 面板（唯一写入者）。
    renderHomePortfolioUsd(vm.portfolioUsd !== null ? formatUsd(vm.portfolioUsd) : '--');

    const listEl = $('home-unified-asset-list');
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (listEl && fw && typeof fw.mountAssetList === 'function') {
      fw.mountAssetList(listEl, {
        mainGroups: vm.mainGroups,
        dustGroups: vm.dustGroups,
        dustTotalUsd: vm.dustTotalUsd,
        showDust: Boolean(st.showDustAssets),
        formatBal,
        formatTokenPrice,
        formatUsd,
        isEn: st.lang === 'en'
      });
    }
    return vm;
  }

  function toggleHomeDustAssets() {
    const st = getState();
    st.showDustAssets = !Boolean(st.showDustAssets);
    renderUnifiedAssetList();
  }

  function quickActionSwapFromEntry(assetId, blockchain, contractAddress) {
    const st = getState();
    const catalog = getSwapTokenCatalog();
    const idLower = String(assetId || '').toLowerCase();
    const bcLower = String(blockchain || '').toLowerCase();
    const contractLower = String(contractAddress || '').toLowerCase();
    const matched = catalog.find((x) =>
      String(x.assetId || '').toLowerCase() === idLower ||
      (String(x.blockchain || '').toLowerCase() === bcLower && contractLower && String(x.contractAddress || '').toLowerCase() === contractLower)
    ) || (!contractLower
      ? catalog.find((x) => String(x.blockchain || '').toLowerCase() === bcLower && typeof isSwapTokenNative === 'function' && isSwapTokenNative(x))
      : null);

    st.swap.fromAssetId = matched ? matched.assetId : assetId;
    if (st.swap.toAssetId === st.swap.fromAssetId) {
      st.swap.toAssetId = st.swap.fromAssetId === 'nep141:wrap.near'
        ? 'nep141:sol.omft.near'
        : 'nep141:wrap.near';
    }
    st.swap.recipientAddress = '';
    st.swap.quoteData = null;
    st.swap.amountOut = '';
    switchTab('swap');
  }

  function quickActionSendFromEntry(symbol, blockchain, assetId, contractAddress) {
    openSendSheet({ symbol, chainKey: blockchain, assetId, contractAddress });
  }
