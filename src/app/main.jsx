// 唯一组合根：首屏核心装配 + 延迟特征按需分包 + Preact 单根挂载。
import { startAppBootstrap } from './composition/index.mjs';
import { h, render } from 'preact';
import { App } from './App.jsx';
import { perpFavoritesApi } from './store/usePerpFavorites.js';
import * as walletStore from './store/useWalletStore.js';
import * as panelMounters from './panel-mounters.jsx';
import * as domainSurface from './domain-surface.mjs';

export * from './panel-mounters.jsx';
export * from './domain-surface.mjs';

const {
  useWalletState,
  notifyFrameworkState,
  useLang,
  useActiveWallet,
  registerPanelSlot,
  isPanelSlotRegistered,
  setPanelProps,
  clearPanelProps,
  usePanelProps
} = walletStore;

const { frameworkRender, ...mountHelpers } = panelMounters;

export {
  App,
  registerPanelSlot,
  isPanelSlotRegistered,
  setPanelProps,
  clearPanelProps,
  usePanelProps
};

export function mountAppRoot(rootEl) {
  if (!rootEl) return false;
  render(h(App, null), rootEl);
  return true;
}

// 运行时标记：Perps 下单票面/盘口已由 Preact 独占，旧分片不得再直写同一批 DOM。
globalThis.__NEARCA_PREACT_PERP_TICKET__ = true;

const NearCAFramework = {
  h,
  render: frameworkRender,
  App,
  mountAppRoot,
  perpFavorites: perpFavoritesApi,
  useWalletState,
  notifyFrameworkState,
  useLang,
  useActiveWallet,
  registerPanelSlot,
  isPanelSlotRegistered,
  setPanelProps,
  clearPanelProps,
  usePanelProps,
  ...domainSurface,
  ...mountHelpers
};

// 只在真实浏览器 DOM 下自动挂载：Node 单测注入最小 document 桩时不触发 Preact 挂载。
const __canAutoMount = typeof document !== 'undefined'
  && typeof document.createElementNS === 'function'
  && typeof document.addEventListener === 'function';
if (__canAutoMount) {
  const __startApp = () => {
    const appRoot = document.getElementById('app-root');
    if (appRoot && !appRoot.__nearcaMounted) {
      appRoot.__nearcaMounted = true;
      mountAppRoot(appRoot);
      startAppBootstrap();
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', __startApp);
  else __startApp();
}

export default NearCAFramework;
export { perpFavoritesApi as perpFavorites, notifyFrameworkState };
