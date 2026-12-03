// UI 层 · 按需分包加载器（Single-flight + 面板/视图动态注册表）。
// 依赖规则：零外部依赖，可被 App / store / composition / panel-mounters 安全导入，不引入循环依赖。

export const FEATURE_BY_TAB = Object.freeze({
  swap: 'swap',
  perp: 'perps',
  earn: 'earn',
  hub: 'hub-tools'
});

export const FEATURE_BY_SHEET = Object.freeze({
  'sheet-perp-markets': 'perps',
  'sheet-perp-interval': 'perps',
  'sheet-perp-tpsl': 'perps',
  'sheet-perp-funding': 'perps',
  'sheet-earn-stake': 'earn',
  'sheet-mining-pro': 'hub-tools',
  'sheet-near-account': 'hub-tools',
  'sheet-near-keys': 'hub-tools',
  'sheet-near-storage': 'hub-tools',
  'sheet-sol-rent': 'hub-tools',
  'sheet-dapp-browser': 'hub-tools',
  'sheet-dapp-approve': 'hub-tools',
  'sheet-walletconnect': 'hub-tools',
  'sheet-qr-scanner': 'hub-tools',
  'sheet-token-picker': 'swap'
});

const _loaders = new Map();
const _loaded = new Map();
const _promises = new Map();
const _panels = new Map();
const _views = new Map();
const _sheetGroups = new Map();
const _listeners = new Set();
const _committedTags = new Set();
const _commitWaiters = new Map();
let _onLoadError = null;

export function notifyFeatureDomCommitted(tag) {
  if (!tag) return;
  _committedTags.add(tag);
  const waiters = _commitWaiters.get(tag);
  if (waiters) {
    _commitWaiters.delete(tag);
    for (const resolve of waiters) {
      try { resolve(); } catch (_) { /* ignore */ }
    }
  }
}

export function isFeatureDomCommitted(tag) {
  return Boolean(tag && _committedTags.has(tag));
}

export function whenFeatureDomCommitted(tag) {
  if (!tag || _committedTags.has(tag)) return Promise.resolve();
  return new Promise((resolve) => {
    let set = _commitWaiters.get(tag);
    if (!set) {
      set = new Set();
      _commitWaiters.set(tag, set);
    }
    set.add(resolve);
  });
}

export function setFeatureLoadErrorHandler(fn) {
  _onLoadError = typeof fn === 'function' ? fn : null;
}

export function registerFeatureLoader(name, loaderFn) {
  if (name && typeof loaderFn === 'function') _loaders.set(name, loaderFn);
}

export function registerLoadedFeature(name, exportsMap) {
  if (!name) return exportsMap || null;
  const normalized = exportsMap && typeof exportsMap === 'object' ? exportsMap : {};
  _loaded.set(name, normalized);
  for (const listener of Array.from(_listeners)) {
    try { listener(name, normalized); } catch (_) { /* ignore */ }
  }
  return normalized;
}

export function isFeatureLoaded(name) {
  return _loaded.has(name);
}

export function getLoadedFeature(name) {
  return _loaded.get(name) || null;
}

export function onFeatureLoaded(listener) {
  if (typeof listener !== 'function') return () => {};
  _listeners.add(listener);
  return () => _listeners.delete(listener);
}

export function ensureFeatureLoaded(name) {
  if (!name) return Promise.resolve(null);
  if (_loaded.has(name)) return Promise.resolve(_loaded.get(name));
  if (_promises.has(name)) return _promises.get(name);
  const loader = _loaders.get(name);
  if (typeof loader !== 'function') {
    return Promise.resolve(null);
  }
  const promise = Promise.resolve()
    .then(() => loader())
    .then((mod) => {
      const api = typeof mod?.registerFeature === 'function' ? mod.registerFeature() : (mod?.default || mod || {});
      return registerLoadedFeature(name, api);
    })
    .catch((err) => {
      _promises.delete(name);
      if (typeof _onLoadError === 'function') {
        try { _onLoadError(name, err); } catch (_) { /* ignore */ }
      }
      throw err;
    });
  _promises.set(name, promise);
  return promise;
}

export function ensureTabFeatureLoaded(tab, { swapPanelMode = '' } = {}) {
  const key = FEATURE_BY_TAB[tab];
  if (!key) return Promise.resolve(null);
  if (key === 'swap' && swapPanelMode === 'limit') {
    return Promise.all([ensureFeatureLoaded('swap'), ensureFeatureLoaded('limit')]).then(([s]) => s);
  }
  return ensureFeatureLoaded(key);
}

export function ensureSheetFeatureLoaded(sheetId) {
  const key = FEATURE_BY_SHEET[sheetId];
  if (!key) return Promise.resolve(null);
  return ensureFeatureLoaded(key);
}

export function ensureAllFeaturesLoaded() {
  const keys = Array.from(new Set([..._loaders.keys(), ..._loaded.keys()]));
  return Promise.all(keys.map((k) => ensureFeatureLoaded(k)));
}

export function registerLazyPanel(panelKey, Component) {
  if (panelKey && typeof Component === 'function') _panels.set(panelKey, Component);
}

export function getLazyPanel(panelKey) {
  return _panels.get(panelKey) || null;
}

export function registerLazyView(viewKey, Component) {
  if (viewKey && typeof Component === 'function') _views.set(viewKey, Component);
}

export function getLazyView(viewKey) {
  return _views.get(viewKey) || null;
}

export function registerLazySheetGroup(groupKey, Component) {
  if (groupKey && typeof Component === 'function') _sheetGroups.set(groupKey, Component);
}

export function getLazySheetGroup(groupKey) {
  return _sheetGroups.get(groupKey) || null;
}

/**
 * 延迟功能方法包装：维持同步 `typeof === 'function'` 契约；
 * 功能已加载时同步直调并返回精确返回值，未加载时单飞异步加载后执行。
 */
export function lazyFeatureMethod(featureName, exportName) {
  return function lazyFeatureCall(...args) {
    const mod = getLoadedFeature(featureName);
    const impl = mod && mod[exportName];
    if (typeof impl === 'function') return impl(...args);
    return ensureFeatureLoaded(featureName).then((loaded) => {
      const target = loaded && loaded[exportName];
      return typeof target === 'function' ? target(...args) : undefined;
    });
  };
}
