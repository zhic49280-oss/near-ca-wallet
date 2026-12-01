  // ==================== Token Picker Modal (Thin Adapter) ====================
  // 编排逻辑（搜索/筛选/排序/防抖联想/切币复位）已迁至 src/domain/wallet/picker-qr-controller.mjs；
  // 本分片仅保留 DOM 容器挂载、Preact 岛参数推送及旧函数名转发（禁止写 innerHTML）。

  const getPickerFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;

  function resolvePickerQrMod() {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const mod = (host && host.NearCAExecution && host.NearCAExecution.pickerQrController)
      || safeRequire('./domain/wallet/picker-qr-controller.mjs')
      || safeRequire('./domain/wallet/index.mjs')
      || null;
    if (!mod || typeof mod.createTokenPickerController !== 'function') {
      throw Object.assign(new Error(t('代币选择器模块不可用，请更新应用后重试', 'Token picker module unavailable; please update the app')), { code: 'TOKEN_PICKER_DOMAIN_UNAVAILABLE' });
    }
    return mod;
  }

  function hidePickerSlot(el) {
    if (!el) return;
    el.classList.add('hidden');
    const fw = getPickerFw();
    if (fw && typeof fw.render === 'function') {
      try { fw.render(null, el); } catch (_) {}
    }
  }

  function mountPickerPillsSlot(el, props, show = false) {
    if (!el) return false;
    if (show) el.classList.remove('hidden');
    const fw = getPickerFw();
    if (!fw || typeof fw.mountTokenPickerPills !== 'function') return false;
    fw.mountTokenPickerPills(el, props);
    return true;
  }

  let _tokenPickerCtrl = null;
  function getTokenPickerCtrl() {
    if (_tokenPickerCtrl) return _tokenPickerCtrl;
    const slotEl = (kind) => $(kind === 'favorites' ? 'token-picker-favorites' : kind === 'more' ? 'token-picker-more-chains' : 'token-picker-chains');
    _tokenPickerCtrl = resolvePickerQrMod().createTokenPickerController({
      getState,
      getTokens,
      getIntents,
      getSwapDomain,
      getLimitTokenSelectDomain: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution?.limitUi) || safeRequire('./domain/limit/token-select.mjs') || null,
      getTokenPickerDomain: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution?.tokenPicker) || safeRequire('./domain/wallet/token-picker.mjs') || null,
      t,
      formatBal,
      formatTokenPrice,
      getSymbolPrice,
      readStorage: (k) => (typeof localStorage !== 'undefined' ? localStorage.getItem(k) : null),
      writeStorage: (k, v) => { if (typeof localStorage !== 'undefined') localStorage.setItem(k, v); },
      readSearchInput: () => $('token-picker-search')?.value || '',
      clearSearchInput: () => { if ($('token-picker-search')) $('token-picker-search').value = ''; },
      openPickerSheet: () => openSheet('sheet-token-picker'),
      closeSheets: () => closeAllSheets(),
      hidePickerContainer: (kind) => hidePickerSlot(slotEl(kind)),
      mountPickerPills: (kind, props, opts) => mountPickerPillsSlot(slotEl(kind), props, Boolean(opts?.show)),
      mountPickerList: (props) => {
        const listEl = $('token-picker-list');
        const fw = getPickerFw();
        if (listEl && fw && typeof fw.mountTokenPicker === 'function') {
          fw.mountTokenPicker(listEl, props);
          return true;
        }
        return false;
      },
      readChainSig: () => $('token-picker-chains')?.dataset?.renderedSig || '',
      writeChainSig: (sig) => { const el = $('token-picker-chains'); if (el?.dataset) el.dataset.renderedSig = sig; },
      getLimitPickerCatalog,
      getLimitTokenBalance,
      getSwapTokenCatalog,
      isSwapOriginSupported,
      getSwapTokenAvailableBalance,
      resetFormFields,
      refreshLimitContext: () => refreshLimitMarketContextAsync().catch(() => {}),
      cancelPendingSwapQuote: () => { if (typeof cancelPendingSwapQuote === 'function') cancelPendingSwapQuote(); },
      resetSwapQuoteDisplay,
      setSwapError,
      renderSwapView,
      scheduleSwapQuote,
      renderLimitOrderView
    });
    return _tokenPickerCtrl;
  }

  const openTokenPicker = (side) => getTokenPickerCtrl().openSwapPicker(side);
  const openLimitTokenPicker = (side) => getTokenPickerCtrl().openLimitPicker(side);
  const setTokenPickerChain = (chainKey) => getTokenPickerCtrl().setChain(chainKey);
  const toggleTokenPickerMoreChains = () => getTokenPickerCtrl().toggleMoreChains();
  const toggleFavoriteSwapToken = (assetId) => getTokenPickerCtrl().toggleFavorite(assetId);
  const renderTokenPickerList = () => getTokenPickerCtrl().renderList();
  const selectSwapToken = (assetId) => getTokenPickerCtrl().selectToken(assetId);
