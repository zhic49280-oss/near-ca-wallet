// UI 层 · 生命周期模块出口（进入 bundle 的唯一入口，由 src/app/App.jsx 求值导入）。
//
// 浏览器侧在模块求值时挂两处只读面：
// - `globalThis.__NEARCA_LIFECYCLE__`：事件委派路由表 + 执行器 + Service Worker 注册执行器；
// - `lifecycleSurface.appBootstrap`：Domain 的启动清单/驱动器。
// 只暴露函数与纯数据引用，不暴露钱包、私钥或状态。
import * as appBootstrap from '../../domain/wallet/app-bootstrap.ts';
import { CLICK_ROUTES, CHANGE_ROUTES, LEGACY_ONLY_ACTIONS, resolveRoute, readArgs } from './route-table.mjs';
import { attachDelegatedEvents, dispatchClick, dispatchChange, handleTokenImageError, runRoute } from './delegated-events.mjs';
import { registerServiceWorker, unregisterServiceWorker } from './service-worker.mjs';

export const LIFECYCLE_BRIDGE_KEY = '__NEARCA_LIFECYCLE__';

export const lifecycleSurface = Object.freeze({
  appBootstrap,
  CLICK_ROUTES,
  CHANGE_ROUTES,
  LEGACY_ONLY_ACTIONS,
  resolveRoute,
  readArgs,
  attachDelegatedEvents,
  dispatchClick,
  dispatchChange,
  handleTokenImageError,
  runRoute,
  registerServiceWorker,
  unregisterServiceWorker
});

if (typeof globalThis !== 'undefined') {
  globalThis[LIFECYCLE_BRIDGE_KEY] = lifecycleSurface;
}

export default lifecycleSurface;
