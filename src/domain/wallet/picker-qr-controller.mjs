// Domain 层 · 代币选择器（Token Picker）与二维码扫码器（QR Scanner）控制器。
// 零 DOM、零私钥、零 Infra 直接依赖；搜索/筛选/排序复用 ./token-picker.mjs，扫码载荷归一复用 ./wc-pairing.mjs。

import {
  normalizePickerQuery,
  buildLimitPickerRows,
  buildPickerCatalogForSide,
  buildPickerChainOrdering,
  buildFavoritePickerTokens,
  resolvePickerChainFilter,
  buildPickerChainBar,
  shouldSearchDynamicSolTokens,
  mergeDynamicSolTokens,
  buildPickerRows
} from './token-picker.mjs';
import { parseScannedPayload } from './wc-pairing.mjs';

export const PICKER_CHAIN_STORAGE_KEY = 'near_ca_swap_picker_chain';

/** 创建 Swap / Limit 共用代币选择器控制器（状态复位、链筛选记忆、Jupiter 搜索防抖、视图模型组装）。 */
export function createTokenPickerController(runtime = {}) {
  const {
    getState,
    getTokens,
    getIntents,
    getSwapDomain,
    getTokenPickerDomain = () => null,
    getLimitTokenSelectDomain = () => null,
    t = (zh) => zh,
    formatBal = (v) => String(v ?? '--'),
    formatTokenPrice = () => '--',
    getSymbolPrice = () => null,
    readStorage = () => null,
    writeStorage = () => {},
    readSearchInput = () => '',
    clearSearchInput = () => {},
    openPickerSheet = () => {},
    closeSheets = () => {},
    mountLimitView = () => {},
    mountSwapView = () => {},
    hidePickerContainer = () => {},
    mountPickerPills = () => false,
    mountPickerList = () => false,
    getLimitPickerCatalog = () => [],
    getLimitTokenBalance = () => null,
    getSwapTokenCatalog = () => [],
    isSwapOriginSupported = () => true,
    getSwapTokenAvailableBalance = () => null,
    resetFormFields = () => {},
    refreshLimitContext = () => {},
    cancelPendingSwapQuote = () => {},
    resetSwapQuoteDisplay = () => {},
    setSwapError = () => {},
    renderSwapView = () => {},
    scheduleSwapQuote = () => {},
    renderLimitOrderView = () => {},
    readChainSig = null,
    writeChainSig = null,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id)
  } = runtime;

  let _jupSearchTimer = null;
  let _lastJupSearchQuery = '';
  let _lastChainSig = '';

  function loadSavedChain() {
    try {
      const v = readStorage(PICKER_CHAIN_STORAGE_KEY);
      return v ? String(v) : 'all';
    } catch (_) {
      return 'all';
    }
  }

  function pickerSearchQuery() {
    return normalizePickerQuery(readSearchInput());
  }

  function openSwapPicker(side) {
    const st = getState();
    st.limit.pickerSide = null;
    st.swap.pickerSide = side === 'to' ? 'to' : 'from';
    st.swap.pickerChainFilter = loadSavedChain();
    st.swap.pickerShowMoreChains = false;
    st.swap.pickerSearch = '';
    clearSearchInput();
    renderList();
    openPickerSheet();
  }

  function openLimitPicker(side) {
    const st = getState();
    st.limit.pickerSide = side === 'to' ? 'to' : 'from';
    st.swap.pickerSide = st.limit.pickerSide;
    st.swap.pickerShowMoreChains = false;
    st.swap.pickerSearch = '';
    clearSearchInput();
    renderList();
    openPickerSheet();
  }

  function setChain(chainKey) {
    const st = getState();
    st.swap.pickerChainFilter = chainKey;
    st.swap.pickerShowMoreChains = false;
    try { writeStorage(PICKER_CHAIN_STORAGE_KEY, String(chainKey)); } catch (_) {}
    renderList();
  }

  function toggleMoreChains() {
    const st = getState();
    st.swap.pickerShowMoreChains = !Boolean(st.swap.pickerShowMoreChains);
    renderList();
  }

  function toggleFavorite(assetId) {
    const st = getState();
    if (typeof st.toggleFavoriteTokenId === 'function') st.toggleFavoriteTokenId(assetId);
    renderList();
  }

  function renderList() {
    const st = getState();
    const tokens = getTokens();
    const intents = getIntents();
    const wallet = st.getActiveWallet();
    const search = pickerSearchQuery();
    const limitPickerSide = st.limit && st.limit.pickerSide;

    if (limitPickerSide) {
      const catalog = getLimitPickerCatalog(limitPickerSide);
      const rows = buildLimitPickerRows({
        catalog,
        query: search,
        balanceFor: (tok) => (wallet ? getLimitTokenBalance(wallet, tok) : null)
      });
      hidePickerContainer('favorites');
      hidePickerContainer('more');
      const meta = tokens.getChainMeta(st.limit.chain);
      mountPickerPills('chains', {
        kind: 'single',
        items: [{ chain: st.limit.chain, label: meta.shortName }],
        isEn: st.lang === 'en'
      });
      const emptyText = t('未找到匹配的代币', 'No matching tokens found');
      mountPickerList({
        rows,
        emptyText,
        showFavoriteBtn: false,
        useContractAsAssetId: true,
        formatBal,
        formatTokenPrice,
        getSymbolPrice
      });
      mountLimitView();
      return { kind: 'limit', rows, emptyText };
    }

    const isFromPicker = st.swap.pickerSide === 'from';
    const originSupported = (tok) => isSwapOriginSupported(tok);
    const pickerCatalog = buildPickerCatalogForSide({
      catalog: getSwapTokenCatalog(),
      isFromPicker,
      isOriginSupported: originSupported
    });
    const { orderedChains, availableChainSet } = buildPickerChainOrdering({
      pickerCatalog,
      isFromPicker,
      isOriginSupported: originSupported
    });
    const { favSet, favTokens } = buildFavoritePickerTokens({
      favoriteTokenIds: st.favoriteTokenIds,
      pickerCatalog
    });

    if (favTokens.length > 0) {
      mountPickerPills('favorites', { kind: 'favorites', items: favTokens, isEn: st.lang === 'en' }, { show: true });
    } else {
      hidePickerContainer('favorites');
    }

    const activeChain = resolvePickerChainFilter({
      chainFilter: st.swap.pickerChainFilter,
      isFromPicker,
      availableChainSet,
      isOriginSupported: originSupported
    });
    st.swap.pickerChainFilter = activeChain;
    const showMoreChains = Boolean(st.swap.pickerShowMoreChains);
    const { pinnedVisible, tempExtraChain, moreOrder } = buildPickerChainBar({
      activeChain,
      isFromPicker,
      availableChainSet,
      isOriginSupported: originSupported
    });

    const nextChainSig = `${activeChain}|${isFromPicker ? '1' : '0'}|${showMoreChains ? '1' : '0'}|${pinnedVisible.join(',')}|${tempExtraChain}|${st.lang}`;
    const prevChainSig = typeof readChainSig === 'function' ? readChainSig() : _lastChainSig;
    if (prevChainSig !== nextChainSig) {
      if (typeof writeChainSig === 'function') writeChainSig(nextChainSig);
      else _lastChainSig = nextChainSig;
      const chainItems = [
        { chain: 'all', label: t('全部网络', 'All') },
        ...pinnedVisible.map((ck) => ({ chain: ck, label: tokens.getChainMeta(ck).shortName })),
        ...(tempExtraChain ? [{ chain: tempExtraChain, label: tokens.getChainMeta(tempExtraChain).shortName }] : []),
        { isMoreToggle: true }
      ];
      mountPickerPills('chains', {
        kind: 'chains',
        items: chainItems,
        activeChain,
        showMoreChains,
        isEn: st.lang === 'en'
      }, { signature: nextChainSig });
    }

    if (showMoreChains) {
      mountPickerPills('more', {
        kind: 'chains',
        items: moreOrder.map((ck) => ({ chain: ck, label: tokens.getChainMeta(ck).shortName })),
        activeChain,
        isEn: st.lang === 'en'
      }, { show: true });
    } else {
      hidePickerContainer('more');
    }

    if (shouldSearchDynamicSolTokens({ activeChain, query: search })
      && search !== _lastJupSearchQuery
      && intents
      && typeof intents.searchJupiterTokensV2 === 'function') {
      if (_jupSearchTimer) clearTimer(_jupSearchTimer);
      const querySnapshot = search;
      _jupSearchTimer = setTimer(async () => {
        _lastJupSearchQuery = querySnapshot;
        const hits = await intents.searchJupiterTokensV2(querySnapshot).catch(() => []);
        if (!Array.isArray(hits) || hits.length === 0) return;
        st.dynamicSolTokens = mergeDynamicSolTokens({ current: st.dynamicSolTokens || [], hits });
        if (pickerSearchQuery() === querySnapshot) renderList();
      }, 250);
    }

    const emptyText = t('未找到匹配的代币', 'No matching tokens found');
    const pickerMod = typeof getTokenPickerDomain === 'function' ? getTokenPickerDomain() : null;
    const rows = (pickerMod && typeof pickerMod.buildPickerRows === 'function' ? pickerMod.buildPickerRows : buildPickerRows)({
      pickerCatalog,
      query: search,
      chainFilter: activeChain,
      balanceFor: (tok) => (wallet ? getSwapTokenAvailableBalance(tok, isFromPicker) : null)
    });
    mountPickerList({ rows, emptyText, favSet, formatBal, formatTokenPrice, getSymbolPrice });
    mountSwapView();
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

  function selectToken(assetId) {
    const st = getState();
    if (st.limit && st.limit.pickerSide) {
      const side = st.limit.pickerSide;
      st.limit.pickerSide = null;
      const limitDomain = getLimitTokenSelectDomain();
      if (!limitDomain || typeof limitDomain.planLimitTokenSelect !== 'function') {
        closeSheets();
        return false;
      }
      const plan = limitDomain.planLimitTokenSelect({ side, assetId, limitState: st.limit });
      if (!plan.ok) {
        closeSheets();
        renderLimitOrderView();
        return false;
      }
      st.limit.sellContract = plan.sellContract;
      st.limit.buyContract = plan.buyContract;
      resetFormFields(plan.domIds, st.limit, plan.defaults);
      closeSheets();
      renderLimitOrderView();
      refreshLimitContext();
      return true;
    }

    cancelPendingSwapQuote();
    const plan = getSwapDomain().planSwapTokenSelect({ side: st.swap.pickerSide, assetId, swapState: st.swap });
    if (!plan || plan.ok !== true) {
      closeSheets();
      return false;
    }
    st.swap.fromAssetId = plan.nextFromAssetId;
    st.swap.toAssetId = plan.nextToAssetId;
    Object.assign(st.swap, plan.patch);
    resetFormFields(plan.domIds, st.swap, plan.amountCleared ? { amountIn: '' } : null);
    resetSwapQuoteDisplay();
    if (typeof st.saveSwapPair === 'function') st.saveSwapPair();
    setSwapError('');
    closeSheets();
    renderSwapView();
    if (st.swap.amountIn) scheduleSwapQuote();
    return true;
  }

  return {
    loadSavedChain,
    openSwapPicker,
    openLimitPicker,
    setChain,
    toggleMoreChains,
    toggleFavorite,
    renderList,
    selectToken,
    resetChainSig: () => { _lastChainSig = ''; },
    dispose: () => { if (_jupSearchTimer) { clearTimer(_jupSearchTimer); _jupSearchTimer = null; } }
  };
}

/** 创建二维码扫码控制器（摄像头会话生命周期、相册图片解码分发、wc: 与收款地址路由）。 */
export function createQrScannerController(runtime = {}) {
  const {
    t = (zh) => zh,
    parsePayload = (raw) => parseScannedPayload(raw),
    openSheet = () => {},
    setStatusText = () => {},
    hasCameraSupport = () => false,
    isScannerOpen = () => false,
    requestCameraStream = async () => null,
    attachStreamAndPlay = async () => {},
    stopStreamResources = () => {},
    bindVisibilityHandler = () => {},
    startCameraLoop = async () => 'unsupported',
    decodeImageFile = async () => ({ supported: false, rawQr: '' }),
    fillWcUriAndPair = async () => {},
    fillSendRecipient = () => {},
    triggerFileInput = () => {},
    showToast = () => {}
  } = runtime;

  let _scanTarget = 'wc';
  let _scanHandling = false;

  function stopStream() {
    stopStreamResources();
  }

  async function handleScanResult(rawText) {
    if (_scanHandling) return false;
    const parsed = parsePayload(rawText);
    if (!parsed || !parsed.value) return false;
    _scanHandling = true;
    try {
      stopStream();
      if (parsed.type === 'wc') {
        openSheet('sheet-walletconnect');
        await fillWcUriAndPair(parsed.value);
        return true;
      }
      if (_scanTarget === 'send') {
        openSheet('sheet-send');
        fillSendRecipient(parsed.value);
        showToast(`✅ ${t('已识别收款地址', 'Address scanned')}`);
        return true;
      }
      openSheet('sheet-walletconnect');
      showToast(t('未检测到 wc: 配对二维码，请扫描 WalletConnect 二维码', 'Not a WalletConnect wc: QR code'));
      return false;
    } finally {
      _scanHandling = false;
    }
  }

  async function openScanner(target = 'wc') {
    _scanTarget = target === 'send' ? 'send' : 'wc';
    _scanHandling = false;
    stopStream();
    openSheet('sheet-qr-scanner');
    setStatusText(t('正在启动摄像头...', 'Starting camera...'), false);

    if (!hasCameraSupport()) {
      setStatusText(t('当前环境不支持摄像头实时扫描，请点击「从相册选图」识别二维码', 'Camera unavailable here. Use "Pick from Album" to scan a QR screenshot.'), false);
      return false;
    }

    try {
      const stream = await requestCameraStream();
      if (!stream || !isScannerOpen()) {
        if (stream && typeof stream.getTracks === 'function') {
          stream.getTracks().forEach((tr) => { try { tr.stop(); } catch (_) {} });
        }
        return false;
      }
      await attachStreamAndPlay(stream);
      bindVisibilityHandler();
      const mode = await startCameraLoop((raw) => handleScanResult(raw), () => _scanHandling);
      if (mode === 'active') {
        setStatusText(t('请将二维码对准取景框内', 'Align the QR code inside the frame'), false);
        return true;
      }
      setStatusText(t('当前设备暂不支持摄像头扫码，请返回直接粘贴地址或链接', 'Camera QR scanner is unsupported on this device; please go back and paste the address or link'), true);
      return false;
    } catch (_) {
      setStatusText(t('无法访问摄像头（请检查相机权限），可点击「从相册选图」识别二维码', 'Camera access denied. Use "Pick from Album" to scan QR image.'), true);
      return false;
    }
  }

  function closeScanner() {
    stopStream();
    openSheet(_scanTarget === 'send' ? 'sheet-send' : 'sheet-walletconnect');
  }

  async function handleFileSelect(file) {
    if (!file) return false;
    try {
      const res = await decodeImageFile(file);
      if (!res || !res.supported) {
        showToast(t('当前设备不支持图片二维码识别，请直接复制 wc: 链接粘贴', 'Image QR decoding is unsupported on this device; paste the wc: link instead'));
        return false;
      }
      if (res.rawQr) return await handleScanResult(res.rawQr);
      showToast(t('未在图片中识别到有效二维码', 'No valid QR code found in image'));
      return false;
    } catch (_) {
      showToast(t('二维码图片识别失败，请重试或直接粘贴链接', 'Failed to decode QR image'));
      return false;
    }
  }

  return {
    getTarget: () => _scanTarget,
    isHandling: () => _scanHandling,
    stopStream,
    parsePayload,
    handleScanResult,
    openScanner,
    closeScanner,
    triggerFileInput,
    handleFileSelect
  };
}
