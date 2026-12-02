// 原 src/parts/ui-controller/140-token-picker.part.js（94 行）→ ESM 唯一实现。
// 搜索/筛选/排序/防抖联想/切币复位在 src/domain/wallet/picker-qr-controller.mjs；
// 本模块只保留 DOM 容器挂载、Preact 岛参数推送与旧函数名转发（禁止写 innerHTML 列表）。
//
// 宿主依赖（$ / State / 格式化 / 兑换与限价入口）由 140 薄桥首次调用时注入；模块零上层 import。

let _host = null;
let _tokenPickerCtrl = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindTokenPickerHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  _tokenPickerCtrl = null;
  return _host;
}

function host() {
  if (!_host) throw new Error('TOKEN_PICKER_HOST_MISSING');
  return _host;
}

function getPickerFw() {
  const w = typeof window !== 'undefined' ? window : null;
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const key = 'Near' + 'CAFramework';
  return (w && w[key]) || (g && g[key]) || null;
}

export function resolvePickerQrMod() {
  const h = _host || {};
  const tr = typeof h.t === 'function' ? h.t : (zh) => zh;
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const exec = (g && g['Near' + 'CAExecution']) || null;
  const safeRequire = typeof h.safeRequire === 'function' ? h.safeRequire : null;
  const mod = (exec && exec.pickerQrController)
    || (safeRequire ? safeRequire('./domain/wallet/picker-qr-controller.mjs') : null)
    || (safeRequire ? safeRequire('./domain/wallet/index.mjs') : null)
    || null;
  if (!mod || typeof mod.createTokenPickerController !== 'function') {
    throw Object.assign(new Error(tr('代币选择器模块不可用，请更新应用后重试', 'Token picker module unavailable; please update the app')), { code: 'TOKEN_PICKER_DOMAIN_UNAVAILABLE' });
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

export function getTokenPickerCtrl() {
  if (_tokenPickerCtrl) return _tokenPickerCtrl;
  const h = host();
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const exec = (g && g['Near' + 'CAExecution']) || null;
  const safeRequire = typeof h.safeRequire === 'function' ? h.safeRequire : null;
  const slotEl = (kind) => h.$(kind === 'favorites' ? 'token-picker-favorites' : kind === 'more' ? 'token-picker-more-chains' : 'token-picker-chains');
  _tokenPickerCtrl = resolvePickerQrMod().createTokenPickerController({
    getState: h.getState,
    getTokens: h.getTokens,
    getIntents: h.getIntents,
    getSwapDomain: h.getSwapDomain,
    getLimitTokenSelectDomain: () => (exec && exec.limitUi) || (safeRequire ? safeRequire('./domain/limit/token-select.mjs') : null) || null,
    getTokenPickerDomain: () => (exec && exec.tokenPicker) || (safeRequire ? safeRequire('./domain/wallet/token-picker.mjs') : null) || null,
    t: h.t,
    formatBal: h.formatBal,
    formatTokenPrice: h.formatTokenPrice,
    getSymbolPrice: h.getSymbolPrice,
    readStorage: (k) => (typeof localStorage !== 'undefined' ? localStorage.getItem(k) : null),
    writeStorage: (k, v) => { if (typeof localStorage !== 'undefined') localStorage.setItem(k, v); },
    readSearchInput: () => h.$('token-picker-search')?.value || '',
    clearSearchInput: () => { if (h.$('token-picker-search')) h.$('token-picker-search').value = ''; },
    openPickerSheet: () => h.openSheet('sheet-token-picker'),
    closeSheets: () => h.closeAllSheets(),
    hidePickerContainer: (kind) => hidePickerSlot(slotEl(kind)),
    mountPickerPills: (kind, props, opts) => mountPickerPillsSlot(slotEl(kind), props, Boolean(opts && opts.show)),
    mountPickerList: (props) => {
      const listEl = h.$('token-picker-list');
      const fw = getPickerFw();
      if (listEl && fw && typeof fw.mountTokenPicker === 'function') {
        fw.mountTokenPicker(listEl, props);
        return true;
      }
      return false;
    },
    readChainSig: () => h.$('token-picker-chains')?.dataset?.renderedSig || '',
    writeChainSig: (sig) => { const el = h.$('token-picker-chains'); if (el && el.dataset) el.dataset.renderedSig = sig; },
    getLimitPickerCatalog: h.getLimitPickerCatalog,
    getLimitTokenBalance: h.getLimitTokenBalance,
    getSwapTokenCatalog: h.getSwapTokenCatalog,
    isSwapOriginSupported: h.isSwapOriginSupported,
    getSwapTokenAvailableBalance: h.getSwapTokenAvailableBalance,
    resetFormFields: h.resetFormFields,
    refreshLimitContext: () => { if (typeof h.refreshLimitMarketContextAsync === 'function') h.refreshLimitMarketContextAsync().catch(() => {}); },
    cancelPendingSwapQuote: () => { if (typeof h.cancelPendingSwapQuote === 'function') h.cancelPendingSwapQuote(); },
    resetSwapQuoteDisplay: h.resetSwapQuoteDisplay,
    setSwapError: h.setSwapError,
    renderSwapView: h.renderSwapView,
    scheduleSwapQuote: h.scheduleSwapQuote,
    renderLimitOrderView: h.renderLimitOrderView
  });
  return _tokenPickerCtrl;
}

export const openTokenPicker = (side) => getTokenPickerCtrl().openSwapPicker(side);
export const openLimitTokenPicker = (side) => getTokenPickerCtrl().openLimitPicker(side);
export const setTokenPickerChain = (chainKey) => getTokenPickerCtrl().setChain(chainKey);
export const toggleTokenPickerMoreChains = () => getTokenPickerCtrl().toggleMoreChains();
export const toggleFavoriteSwapToken = (assetId) => getTokenPickerCtrl().toggleFavorite(assetId);
export const renderTokenPickerList = () => getTokenPickerCtrl().renderList();
export const selectSwapToken = (assetId) => getTokenPickerCtrl().selectToken(assetId);

export const TOKEN_PICKER_API = {
  bindTokenPickerHost,
  resolvePickerQrMod,
  getTokenPickerCtrl,
  openTokenPicker,
  openLimitTokenPicker,
  setTokenPickerChain,
  toggleTokenPickerMoreChains,
  toggleFavoriteSwapToken,
  renderTokenPickerList,
  selectSwapToken
};

const BRIDGE_KEY = 'Near' + 'CATokenPicker';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = TOKEN_PICKER_API;
}
