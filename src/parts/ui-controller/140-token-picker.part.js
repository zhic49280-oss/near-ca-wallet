  // ==================== Token Picker Modal ====================

  // 这一片只剩「取数注入 + 事件 + 选币动作」：
  // - 搜索/筛选/排序/链胶囊顺序/自选列表 → src/domain/wallet/token-picker.mjs（唯一实现）；
  // - 列表渲染 → src/app/components/TokenPickerPanel.jsx（`#token-picker-list` 是 PanelSlot），
  //   平板/自选/更多网络胶囊 → TokenPickerPillsPanel（`mountTokenPickerPills` 只推 props）；
  //   旧层不再写 innerHTML（禁止双渲染）；
  // - 换币清金额与旧报价 → Domain（swap/form-state.planSwapTokenSelect、limit/token-select.planLimitTokenSelect）。
  const PICKER_CHAIN_STORAGE_KEY = 'near_ca_swap_picker_chain';

  let _pickerDomain = null;
  let _pickerDomainMissing = false;
  let _pickerWarned = false;
  function requirePickerDomain(feature) {
    if (!_pickerDomain && !_pickerDomainMissing) {
      _pickerDomain = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.tokenPicker)
        || safeRequire('./domain/wallet/token-picker.mjs')
        || null;
      if (!_pickerDomain) {
        _pickerDomainMissing = true;
        if (!_pickerWarned) {
          _pickerWarned = true;
          console.warn('[legacy] token-picker domain bridge unavailable (NearCAExecution.tokenPicker / src/domain/wallet/token-picker.mjs); picker will render empty');
        }
      }
    }
    if (_pickerDomain) return _pickerDomain;
    const err = new Error(t('代币选择器模块不可用，请更新应用后重试', 'Token picker module unavailable; please update the app'));
    err.code = 'TOKEN_PICKER_DOMAIN_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  function pickerFramework() {
    return (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
  }

  function mountPickerPills(el, props) {
    const fw = pickerFramework();
    if (!el || !fw || typeof fw.mountTokenPickerPills !== 'function') return false;
    fw.mountTokenPickerPills(el, props);
    return true;
  }

  /** 收起胶囊区：只隐藏并释放 Preact 子树，绝不写 innerHTML。 */
  function hidePickerContainer(el) {
    if (!el) return;
    el.classList.add('hidden');
    const fw = pickerFramework();
    if (fw && typeof fw.render === 'function') {
      try { fw.render(null, el); } catch (_) {}
    }
  }

  function pickerSearchQuery() {
    const el = $('token-picker-search');
    return requirePickerDomain('search').normalizePickerQuery(el ? el.value : '');
  }

  function loadSavedPickerChain() {
    try {
      const v = typeof localStorage !== 'undefined' ? localStorage.getItem(PICKER_CHAIN_STORAGE_KEY) : null;
      return v ? String(v) : 'all';
    } catch (_) {
      return 'all';
    }
  }

  function openTokenPicker(side) {
    const st = getState();
    st.limit.pickerSide = null;
    st.swap.pickerSide = side === 'to' ? 'to' : 'from';
    st.swap.pickerChainFilter = loadSavedPickerChain();
    st.swap.pickerShowMoreChains = false;
    st.swap.pickerSearch = '';
    if ($('token-picker-search')) $('token-picker-search').value = '';
    renderTokenPickerList();
    openSheet('sheet-token-picker');
  }

  function openLimitTokenPicker(side) {
    const st = getState();
    st.limit.pickerSide = side === 'to' ? 'to' : 'from';
    st.swap.pickerSide = st.limit.pickerSide;
    st.swap.pickerShowMoreChains = false;
    st.swap.pickerSearch = '';
    if ($('token-picker-search')) $('token-picker-search').value = '';
    renderTokenPickerList();
    openSheet('sheet-token-picker');
  }

  function setTokenPickerChain(chainKey) {
    const st = getState();
    st.swap.pickerChainFilter = chainKey;
    st.swap.pickerShowMoreChains = false;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(PICKER_CHAIN_STORAGE_KEY, String(chainKey)); } catch (_) {}
    renderTokenPickerList();
  }

  function toggleTokenPickerMoreChains() {
    const st = getState();
    st.swap.pickerShowMoreChains = !Boolean(st.swap.pickerShowMoreChains);
    renderTokenPickerList();
  }

  function toggleFavoriteSwapToken(assetId) {
    const st = getState();
    if (typeof st.toggleFavoriteTokenId === 'function') {
      st.toggleFavoriteTokenId(assetId);
    }
    renderTokenPickerList();
  }

  let _jupSearchTimer = null;
  let _lastJupSearchQuery = '';

  /**
   * 换币/限价选择器渲染：唯一产物是视图模型（Node 旧测试直接断言它），
   * DOM 由 Preact 面板渲染；缺框架挂载能力时只返回模型、保持空白（绝不回退 innerHTML 双渲染）。
   */
  function renderTokenPickerList() {
    const domain = requirePickerDomain('render');
    const st = getState();
    const tokens = getTokens();
    const intents = getIntents();
    const wallet = st.getActiveWallet();
    const fw = pickerFramework();
    const search = pickerSearchQuery();
    const listEl = $('token-picker-list');
    const chainBar = $('token-picker-chains');
    const limitPickerSide = st.limit && st.limit.pickerSide;

    if (limitPickerSide) {
      const catalog = getLimitPickerCatalog(limitPickerSide);
      const rows = domain.buildLimitPickerRows({
        catalog,
        query: search,
        balanceFor: (tok) => (wallet ? getLimitTokenBalance(wallet, tok) : null)
      });
      hidePickerContainer($('token-picker-favorites'));
      hidePickerContainer($('token-picker-more-chains'));
      const meta = tokens.getChainMeta(st.limit.chain);
      mountPickerPills(chainBar, {
        kind: 'single',
        items: [{ chain: st.limit.chain, label: meta.shortName }],
        isEn: st.lang === 'en'
      });
      const emptyText = t('未找到匹配的代币', 'No matching tokens found');
      if (listEl && fw && typeof fw.mountTokenPicker === 'function') {
        fw.mountTokenPicker(listEl, {
          rows,
          emptyText,
          showFavoriteBtn: false,
          useContractAsAssetId: true,
          formatBal,
          formatTokenPrice,
          getSymbolPrice
        });
      }
      return { kind: 'limit', rows, emptyText };
    }

    const isFromPicker = st.swap.pickerSide === 'from';
    const originSupported = (tok) => isSwapOriginSupported(tok);
    const pickerCatalog = domain.buildPickerCatalogForSide({
      catalog: getSwapTokenCatalog(),
      isFromPicker,
      isOriginSupported: originSupported
    });
    const { orderedChains, availableChainSet } = domain.buildPickerChainOrdering({ pickerCatalog, isFromPicker, isOriginSupported: originSupported });
    const { favSet, favTokens } = domain.buildFavoritePickerTokens({
      favoriteTokenIds: st.favoriteTokenIds,
      pickerCatalog
    });

    const favBar = $('token-picker-favorites');
    if (favBar) {
      if (favTokens.length > 0) {
        favBar.classList.remove('hidden');
        mountPickerPills(favBar, { kind: 'favorites', items: favTokens, isEn: st.lang === 'en' });
      } else {
        hidePickerContainer(favBar);
      }
    }

    const activeChain = domain.resolvePickerChainFilter({
      chainFilter: st.swap.pickerChainFilter,
      isFromPicker,
      availableChainSet,
      isOriginSupported: originSupported
    });
    st.swap.pickerChainFilter = activeChain;
    const showMoreChains = Boolean(st.swap.pickerShowMoreChains);
    const { pinnedVisible, tempExtraChain, moreOrder } = domain.buildPickerChainBar({
      activeChain,
      isFromPicker,
      availableChainSet,
      isOriginSupported: originSupported
    });

    if (chainBar) {
      const nextChainSig = `${activeChain}|${isFromPicker ? '1' : '0'}|${showMoreChains ? '1' : '0'}|${pinnedVisible.join(',')}|${tempExtraChain}|${st.lang}`;
      if (!chainBar.dataset || chainBar.dataset.renderedSig !== nextChainSig) {
        if (chainBar.dataset) chainBar.dataset.renderedSig = nextChainSig;
        const chainItems = [
          { chain: 'all', label: t('全部网络', 'All') },
          ...pinnedVisible.map((ck) => ({ chain: ck, label: tokens.getChainMeta(ck).shortName })),
          ...(tempExtraChain ? [{ chain: tempExtraChain, label: tokens.getChainMeta(tempExtraChain).shortName }] : []),
          { isMoreToggle: true }
        ];
        mountPickerPills(chainBar, {
          kind: 'chains',
          items: chainItems,
          activeChain,
          showMoreChains,
          isEn: st.lang === 'en'
        });
      }
    }

    const moreEl = $('token-picker-more-chains');
    if (moreEl) {
      if (showMoreChains) {
        moreEl.classList.remove('hidden');
        mountPickerPills(moreEl, {
          kind: 'chains',
          items: moreOrder.map((ck) => ({ chain: ck, label: tokens.getChainMeta(ck).shortName })),
          activeChain,
          isEn: st.lang === 'en'
        });
      } else {
        hidePickerContainer(moreEl);
      }
    }

    // Solana 搜索联想：只补目录（Domain 去重/截断），渲染仍走同一条 Preact 路径。
    if (domain.shouldSearchDynamicSolTokens({ activeChain, query: search }) && search !== _lastJupSearchQuery && intents && typeof intents.searchJupiterTokensV2 === 'function') {
      if (_jupSearchTimer) clearTimeout(_jupSearchTimer);
      const querySnapshot = search;
      _jupSearchTimer = setTimeout(async () => {
        _lastJupSearchQuery = querySnapshot;
        const hits = await intents.searchJupiterTokensV2(querySnapshot).catch(() => []);
        if (!Array.isArray(hits) || hits.length === 0) return;
        st.dynamicSolTokens = domain.mergeDynamicSolTokens({ current: st.dynamicSolTokens || [], hits });
        if (pickerSearchQuery() === querySnapshot) renderTokenPickerList();
      }, 250);
    }

    const emptyText = t('未找到匹配的代币', 'No matching tokens found');
    const rows = domain.buildPickerRows({
      pickerCatalog,
      query: search,
      chainFilter: activeChain,
      balanceFor: (tok) => (wallet ? getSwapTokenAvailableBalance(tok, st.swap.pickerSide === 'from') : null)
    });
    if (listEl && fw && typeof fw.mountTokenPicker === 'function') {
      fw.mountTokenPicker(listEl, {
        rows,
        emptyText,
        favSet,
        formatBal,
        formatTokenPrice,
        getSymbolPrice
      });
    }
    return {
      kind: 'swap',
      isFromPicker,
      activeChain,
      showMoreChains,
      orderedChains,
      pinnedVisible,
      tempExtraChain,
      moreOrder,
      favTokens,
      rows,
      emptyText
    };
  }

  function limitTokenSelectDomain() {
    return (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.limitUi)
      || safeRequire('./domain/limit/token-select.mjs')
      || null;
  }

  function selectSwapToken(assetId) {
    const st = getState();

    if (st.limit && st.limit.pickerSide) {
      const side = st.limit.pickerSide;
      st.limit.pickerSide = null;
      const limitDomain = limitTokenSelectDomain();
      if (!limitDomain || typeof limitDomain.planLimitTokenSelect !== 'function') {
        console.warn('[legacy] limit token-select domain unavailable; token switch aborted');
        closeAllSheets();
        return;
      }
      const plan = limitDomain.planLimitTokenSelect({ side, assetId, limitState: st.limit });
      if (!plan.ok) {
        closeAllSheets();
        renderLimitOrderView();
        return;
      }
      st.limit.sellContract = plan.sellContract;
      st.limit.buyContract = plan.buyContract;
      resetFormFields(plan.domIds, st.limit, plan.defaults);
      closeAllSheets();
      renderLimitOrderView();
      refreshLimitMarketContextAsync().catch(() => {});
      return;
    }

    if (typeof cancelPendingSwapQuote === 'function') cancelPendingSwapQuote();
    const plan = getSwapDomain().planSwapTokenSelect({ side: st.swap.pickerSide, assetId, swapState: st.swap });
    if (!plan || plan.ok !== true) {
      closeAllSheets();
      return;
    }
    st.swap.fromAssetId = plan.nextFromAssetId;
    st.swap.toAssetId = plan.nextToAssetId;
    Object.assign(st.swap, plan.patch);
    resetFormFields(plan.domIds, st.swap, plan.amountCleared ? { amountIn: '' } : null);
    resetSwapQuoteDisplay();
    if (typeof st.saveSwapPair === 'function') st.saveSwapPair();
    setSwapError('');
    closeAllSheets();
    renderSwapView();
    if (st.swap.amountIn) scheduleSwapQuote();
  }
