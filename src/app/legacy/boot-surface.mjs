// 旧全局表面加载入口（F4 终局；src/dapp-browser.js 已拆分进四层并删除）。
// 求值顺序 = 迁移前的 index.html 脚本顺序：先发布旧全局表面，再挂旧全局出口。
// DApp 协议 API（catalog/URL 策略/注入脚本/链请求处理）现由 src/app/legacy/modules/dapp-browser-api.mjs
// 组装（Chains/Infra/Domain 实现），随 index.mjs 一起进入 bundle，不再有手写经典脚本。
// mining-pro / limit-orders / hyperliquid-perps 已迁入四层，改为各自的 ESM 组合根。
import './ui-surface.mjs';
import { LIMIT_ORDERS_API } from './surface/limit-orders-globals.mjs';
import hyperliquidApi from './surface/hyperliquid.mjs';

const nodeSurface = globalThis.__NEARCA_NODE_SURFACE__;
if (nodeSurface) {
  nodeSurface.limitOrders = LIMIT_ORDERS_API;
  nodeSurface.hyperliquid = hyperliquidApi;
}
