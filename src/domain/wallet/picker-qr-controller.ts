// Domain 层 · 代币选择器（Token Picker）与二维码扫码器（QR Scanner）控制器。
// 零 DOM、零私钥、零 Infra 直接依赖；搜索/筛选/排序复用 ./token-picker.mjs，扫码载荷归一复用 ./wc-pairing.mjs。
//
// 类型口径：控制器只搬运状态与视图模型，金额仍由注入的 getSwapTokenAvailableBalance 返回 number|null，
// 未知余额保持 null（绝不写成 0）；扫码载荷形状保持 { type, value }（wc / address / empty）。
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

export type TimerHandle = ReturnType<typeof setTimeout>;
export type TranslatePairFn = (zh: string, en?: string) => string;

/** 代币目录行（token registry 条目；余额排序用）。 */
export type PickerRow = Record<string, unknown>;

/** 代币链元信息（图标胶囊文案）。 */
export interface PickerChainMeta {
  shortName: string;
  [key: string]: unknown;
}

/** 代币注册表端口（本模块只用 getChainMeta）。 */
export interface PickerTokensPort {
  getChainMeta: (chain: string) => PickerChainMeta;
}

/** Intents 端口（Jupiter 动态搜索）。 */
export interface PickerIntentsPort {
  searchJupiterTokensV2?: (query: string) => Promise<unknown>;
}

/** 钱包视图（只读；Domain 不接触密钥）。 */
export interface PickerWalletView {
  [key: string]: unknown;
}

/** 限价面板瞬时状态（只声明本控制器读写的字段）。 */
export interface PickerLimitState {
  pickerSide: 'from' | 'to' | null;
  chain: string;
  sellContract?: string;
  buyContract?: string;
  [key: string]: unknown;
}

/** 闪兑面板瞬时状态（只声明本控制器读写的字段）。 */
export interface PickerSwapState {
  pickerSide: 'from' | 'to' | null;
  pickerChainFilter: string;
  pickerShowMoreChains: boolean;
  pickerSearch: string;
  fromAssetId?: string;
  toAssetId?: string;
  amountIn?: string;
  [key: string]: unknown;
}

/** 应用状态（本模块读写的子集）。 */
export interface PickerState {
  limit: PickerLimitState;
  swap: PickerSwapState;
  getActiveWallet: () => PickerWalletView | null;
  toggleFavoriteTokenId?: (assetId: string) => void;
  favoriteTokenIds?: string[];
  lang?: string;
  dynamicSolTokens?: unknown[];
  saveSwapPair?: () => void;
  [key: string]: unknown;
}

/** 限价选币计划（domain/limit 侧）。 */
export interface LimitTokenSelectPlan {
  ok: boolean;
  sellContract?: string;
  buyContract?: string;
  domIds?: unknown;
  defaults?: unknown;
}

/** 闪兑换币计划（domain/swap 侧）。 */
export interface SwapTokenSelectPlan {
  ok: boolean;
  nextFromAssetId?: string;
  nextToAssetId?: string;
  patch?: Record<string, unknown>;
  domIds?: unknown;
  amountCleared?: boolean;
}

/** 限价选币领域端口。 */
export interface LimitTokenSelectDomainPort {
  planLimitTokenSelect: (input: { side: 'from' | 'to'; assetId: string; limitState: PickerLimitState }) => LimitTokenSelectPlan;
}

/** 闪兑换币领域端口。 */
export interface SwapDomainPort {
  planSwapTokenSelect: (input: { side: 'from' | 'to' | null; assetId: string; swapState: PickerSwapState }) => SwapTokenSelectPlan;
}

/** 行构建函数（可被 runtime 注入的实现覆盖）。 */
export type PickerRowsFn = (input: {
  pickerCatalog?: readonly PickerRow[];
  query?: string;
  chainFilter?: string;
  balanceFor?: ((tok: PickerRow) => number | null) | null;
  limit?: number;
}) => PickerRow[];

/** 可注入的 token-picker 领域实现（旧分片允许整体替换 buildPickerRows）。 */
export interface TokenPickerDomainPort {
  buildPickerRows?: PickerRowsFn;
}

/** 选择器控制器运行时依赖（全部由 UI 外壳注入）。 */
export interface TokenPickerRuntime {
  getState: () => PickerState;
  getTokens: () => PickerTokensPort;
  getIntents: () => PickerIntentsPort | null;
  getSwapDomain: () => SwapDomainPort;
  getTokenPickerDomain?: () => TokenPickerDomainPort | null;
  getLimitTokenSelectDomain?: () => LimitTokenSelectDomainPort | null;
  t?: TranslatePairFn;
  formatBal?: (value: unknown) => string;
  formatTokenPrice?: (value: unknown) => string;
  getSymbolPrice?: (symbol: string) => number | null;
  readStorage?: (key: string) => string | null;
  writeStorage?: (key: string, value: string) => void;
  readSearchInput?: () => unknown;
  clearSearchInput?: () => void;
  openPickerSheet?: () => void;
  closeSheets?: () => void;
  mountLimitView?: () => void;
  mountSwapView?: () => void;
  hidePickerContainer?: (name: string) => void;
  mountPickerPills?: (name: string, props: Record<string, unknown>, options?: Record<string, unknown>) => boolean;
  mountPickerList?: (props: Record<string, unknown>) => boolean;
  getLimitPickerCatalog?: (side: 'from' | 'to') => PickerRow[];
  getLimitTokenBalance?: (wallet: PickerWalletView, tok: PickerRow) => number | null;
  getSwapTokenCatalog?: () => PickerRow[];
  isSwapOriginSupported?: (tok: PickerRow) => boolean;
  getSwapTokenAvailableBalance?: (tok: PickerRow, isFromPicker: boolean) => number | null;
  resetFormFields?: (domIds: unknown, state: unknown, defaults?: unknown) => void;
  refreshLimitContext?: () => void;
  cancelPendingSwapQuote?: () => void;
  resetSwapQuoteDisplay?: () => void;
  setSwapError?: (message: string) => void;
  renderSwapView?: () => void;
  scheduleSwapQuote?: () => void;
  renderLimitOrderView?: () => void;
  readChainSig?: (() => string) | null;
  writeChainSig?: ((signature: string) => void) | null;
  setTimer?: (fn: () => void, ms: number) => TimerHandle;
  clearTimer?: (id: TimerHandle) => void;
}

/** 选择器视图渲染结果（限价 / 闪兑两条分支）。 */
export type PickerRenderResult =
  | { kind: 'limit'; rows: PickerRow[]; emptyText: string }
  | {
      kind: 'swap';
      isFromPicker: boolean;
      activeChain: string;
      showMoreChains: boolean;
      orderedChains: string[];
      pinnedVisible: string[];
      tempExtraChain: string;
      moreOrder: string[];
      favTokens: PickerRow[];
      rows: PickerRow[];
      emptyText: string;
    };

/** 选择器控制器方法面。 */
export interface TokenPickerController {
  loadSavedChain: () => string;
  openSwapPicker: (side?: string) => void;
  openLimitPicker: (side?: string) => void;
  setChain: (chainKey: string) => void;
  toggleMoreChains: () => void;
  toggleFavorite: (assetId: string) => void;
  renderList: () => PickerRenderResult;
  selectToken: (assetId: string) => boolean;
  resetChainSig: () => void;
  dispose: () => void;
}

/** 扫码载荷归一结果（wc / address / empty）。 */
export interface QrPickResult {
  type: 'empty' | 'wc' | 'address';
  value: string;
}

export type QrScanTarget = 'wc' | 'send';

/** 图片二维码解码结果。 */
export interface QrImageDecodeResult {
  supported?: boolean;
  rawQr?: string;
}

/** 扫码器控制器运行时依赖（摄像头/DOM/解码全部由 UI 外壳注入）。 */
export interface QrScannerRuntime {
  t?: TranslatePairFn;
  parsePayload?: (raw: unknown) => QrPickResult;
  openSheet?: (id: string) => void;
  setStatusText?: (text: string, isError?: boolean) => void;
  hasCameraSupport?: () => boolean;
  isScannerOpen?: () => boolean;
  requestCameraStream?: () => Promise<MediaStream | null>;
  attachStreamAndPlay?: (stream: MediaStream) => Promise<unknown> | unknown;
  stopStreamResources?: () => void;
  bindVisibilityHandler?: () => void;
  startCameraLoop?: (onResult: (raw: string) => Promise<boolean>, isHandling: () => boolean) => Promise<string>;
  decodeImageFile?: (file: File | Blob) => Promise<QrImageDecodeResult | null>;
  fillWcUriAndPair?: (uri: string) => Promise<unknown> | unknown;
  fillSendRecipient?: (value: string) => void;
  triggerFileInput?: () => void;
  showToast?: (message: string) => void;
}

/** 扫码器控制器方法面。 */
export interface QrScannerController {
  getTarget: () => QrScanTarget;
  isHandling: () => boolean;
  stopStream: () => void;
  parsePayload: (raw: unknown) => QrPickResult;
  handleScanResult: (rawText: unknown) => Promise<boolean>;
  openScanner: (target?: QrScanTarget) => Promise<boolean>;
  closeScanner: () => void;
  triggerFileInput: () => void;
  handleFileSelect: (file: File | Blob | null) => Promise<boolean>;
}

/**
 * 同层 .mjs 端口调用点窄接口断言：
 * token-picker / wc-pairing 保持 JS（checkJs:false），默认参数会被推断成 never[]/null，
 * 这里一次性声明真实入参/返回形状。
 */
const normalizeQuery = normalizePickerQuery as (raw: unknown) => string;
const buildLimitRows = buildLimitPickerRows as (input: {
  catalog?: readonly PickerRow[];
  query?: string;
  balanceFor?: ((tok: PickerRow) => number | null) | null;
}) => PickerRow[];
const buildCatalogForSide = buildPickerCatalogForSide as (input: {
  catalog?: readonly PickerRow[];
  isFromPicker?: boolean;
  isOriginSupported?: ((tok: PickerRow) => boolean) | null;
}) => PickerRow[];
const buildChainOrdering = buildPickerChainOrdering as (input: {
  pickerCatalog?: readonly PickerRow[];
  isFromPicker?: boolean;
  isOriginSupported?: ((tok: PickerRow) => boolean) | null;
}) => { uniqueChains: string[]; orderedChains: string[]; availableChainSet: Set<string> };
const buildFavorites = buildFavoritePickerTokens as (input: {
  favoriteTokenIds?: readonly string[];
  pickerCatalog?: readonly PickerRow[];
}) => { favIds: string[]; favSet: Set<string>; catalogById: Map<string, PickerRow>; favTokens: PickerRow[] };
const resolveChainFilter = resolvePickerChainFilter as (input: {
  chainFilter?: string;
  isFromPicker?: boolean;
  availableChainSet?: Set<string>;
  isOriginSupported?: ((tok: PickerRow) => boolean) | null;
}) => string;
const buildChainBar = buildPickerChainBar as (input: {
  activeChain?: string;
  isFromPicker?: boolean;
  availableChainSet?: Set<string>;
  isOriginSupported?: ((tok: PickerRow) => boolean) | null;
}) => { pinnedVisible: string[]; tempExtraChain: string; moreOrder: string[] };
const shouldSearchSol = shouldSearchDynamicSolTokens as (input: { activeChain?: string; query?: string }) => boolean;
const mergeSolTokens = mergeDynamicSolTokens as (input: { current?: readonly unknown[]; hits?: readonly unknown[]; limit?: number }) => unknown[];
const defaultBuildRows = buildPickerRows as PickerRowsFn;
const parseScanned = parseScannedPayload as (rawText: unknown) => QrPickResult;

/** 创建 Swap / Limit 共用代币选择器控制器（状态复位、链筛选记忆、Jupiter 搜索防抖、视图模型组装）。 */
export function createTokenPickerController(runtime: TokenPickerRuntime = {} as unknown as TokenPickerRuntime): TokenPickerController {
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

  let _jupSearchTimer: TimerHandle | null = null;
  let _lastJupSearchQuery = '';
  let _lastChainSig = '';

  function loadSavedChain(): string {
    try {
      const v = readStorage(PICKER_CHAIN_STORAGE_KEY);
      return v ? String(v) : 'all';
    } catch (_) {
      return 'all';
    }
  }

  function pickerSearchQuery(): string {
    return normalizeQuery(readSearchInput());
  }

  function openSwapPicker(side?: string): void {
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

  function openLimitPicker(side?: string): void {
    const st = getState();
    st.limit.pickerSide = side === 'to' ? 'to' : 'from';
    st.swap.pickerSide = st.limit.pickerSide;
    st.swap.pickerShowMoreChains = false;
    st.swap.pickerSearch = '';
    clearSearchInput();
    renderList();
    openPickerSheet();
  }

  function setChain(chainKey: string): void {
    const st = getState();
    st.swap.pickerChainFilter = chainKey;
    st.swap.pickerShowMoreChains = false;
    try { writeStorage(PICKER_CHAIN_STORAGE_KEY, String(chainKey)); } catch (_) {}
    renderList();
  }

  function toggleMoreChains(): void {
    const st = getState();
    st.swap.pickerShowMoreChains = !Boolean(st.swap.pickerShowMoreChains);
    renderList();
  }

  function toggleFavorite(assetId: string): void {
    const st = getState();
    if (typeof st.toggleFavoriteTokenId === 'function') st.toggleFavoriteTokenId(assetId);
    renderList();
  }

  function renderList(): PickerRenderResult {
    const st = getState();
    const tokens = getTokens();
    const intents = getIntents();
    const wallet = st.getActiveWallet();
    const search = pickerSearchQuery();
    const limitPickerSide = st.limit && st.limit.pickerSide;

    if (limitPickerSide) {
      const catalog = getLimitPickerCatalog(limitPickerSide);
      const rows = buildLimitRows({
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
    const originSupported = (tok: PickerRow): boolean => isSwapOriginSupported(tok);
    const pickerCatalog = buildCatalogForSide({
      catalog: getSwapTokenCatalog(),
      isFromPicker,
      isOriginSupported: originSupported
    });
    const { orderedChains, availableChainSet } = buildChainOrdering({
      pickerCatalog,
      isFromPicker,
      isOriginSupported: originSupported
    });
    const { favSet, favTokens } = buildFavorites({
      favoriteTokenIds: st.favoriteTokenIds,
      pickerCatalog
    });

    if (favTokens.length > 0) {
      mountPickerPills('favorites', { kind: 'favorites', items: favTokens, isEn: st.lang === 'en' }, { show: true });
    } else {
      hidePickerContainer('favorites');
    }

    const activeChain = resolveChainFilter({
      chainFilter: st.swap.pickerChainFilter,
      isFromPicker,
      availableChainSet,
      isOriginSupported: originSupported
    });
    st.swap.pickerChainFilter = activeChain;
    const showMoreChains = Boolean(st.swap.pickerShowMoreChains);
    const { pinnedVisible, tempExtraChain, moreOrder } = buildChainBar({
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
      const chainItems: Array<Record<string, unknown>> = [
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

    if (shouldSearchSol({ activeChain, query: search })
      && search !== _lastJupSearchQuery
      && intents
      && typeof intents.searchJupiterTokensV2 === 'function') {
      if (_jupSearchTimer) clearTimer(_jupSearchTimer);
      const querySnapshot = search;
      _jupSearchTimer = setTimer(async () => {
        _lastJupSearchQuery = querySnapshot;
        const hits = await intents.searchJupiterTokensV2!(querySnapshot).catch(() => []);
        if (!Array.isArray(hits) || hits.length === 0) return;
        st.dynamicSolTokens = mergeSolTokens({ current: st.dynamicSolTokens || [], hits });
        if (pickerSearchQuery() === querySnapshot) renderList();
      }, 250);
    }

    const emptyText = t('未找到匹配的代币', 'No matching tokens found');
    const pickerMod = typeof getTokenPickerDomain === 'function' ? getTokenPickerDomain() : null;
    const buildRowsFn: PickerRowsFn = pickerMod && typeof pickerMod.buildPickerRows === 'function'
      ? pickerMod.buildPickerRows
      : defaultBuildRows;
    const rows = buildRowsFn({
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

  function selectToken(assetId: string): boolean {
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
export function createQrScannerController(runtime: QrScannerRuntime = {}): QrScannerController {
  const {
    t = (zh) => zh,
    parsePayload = (raw) => parseScanned(raw),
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

  let _scanTarget: QrScanTarget = 'wc';
  let _scanHandling = false;

  function stopStream(): void {
    stopStreamResources();
  }

  async function handleScanResult(rawText: unknown): Promise<boolean> {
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

  async function openScanner(target: QrScanTarget = 'wc'): Promise<boolean> {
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

  function closeScanner(): void {
    stopStream();
    openSheet(_scanTarget === 'send' ? 'sheet-send' : 'sheet-walletconnect');
  }

  async function handleFileSelect(file: File | Blob | null): Promise<boolean> {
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
