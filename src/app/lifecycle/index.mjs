// UI 层 · 生命周期模块出口（进入 bundle 的唯一入口，由 src/app/App.jsx 求值导入）。
//
// 浏览器里经典脚本（旧分片）不能 import ESM，因此这里在模块求值时发布两处桥：
// - `globalThis.__NEARCA_LIFECYCLE__`：事件委派路由表 + 执行器 + Service Worker 注册执行器；
// - `NearCAExecution.walletAppBootstrap`：Domain 的启动清单/驱动器（与 domain index 的发布同构）。
// 只发布函数与纯数据引用，不发布钱包、私钥或状态。
import { publishExecutionBridge } from '../../domain/bridge/legacy-bridge.mjs';
import * as appBootstrap from '../../domain/wallet/app-bootstrap.mjs';
import { CLICK_ROUTES, CHANGE_ROUTES, LEGACY_ONLY_ACTIONS, resolveRoute, readArgs } from './route-table.mjs';
import { attachDelegatedEvents, dispatchClick, dispatchChange, handleTokenImageError, runRoute } from './delegated-events.mjs';
import { registerServiceWorker, unregisterServiceWorker } from './service-worker.mjs';

publishExecutionBridge('walletAppBootstrap', appBootstrap);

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
