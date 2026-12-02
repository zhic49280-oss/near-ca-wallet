// 旧全局表面加载入口（F4 终局；src/dapp-browser.js 已拆分进四层并删除）。
// 求值顺序 = 迁移前的 index.html 脚本顺序：先发布旧全局表面，再挂旧全局出口。
// DApp 浏览器已下沉 src/app/store/dapp-browser.mjs + src/domain/dapp/（协议/注入脚本在 Chains/Infra），
// 由 surface/dapp.mjs 静态 import 装配，不再有 legacy 兼容 API 模块与全局桥。
// mining-pro / limit-orders / hyperliquid-perps 已迁入四层，改为各自的 ESM 组合根。
import './ui-surface.mjs';
import { LIMIT_ORDERS_API } from './surface/limit-orders-globals.mjs';
import hyperliquidApi from './surface/hyperliquid.mjs';

const nodeSurface = globalThis.__NEARCA_NODE_SURFACE__;
if (nodeSurface) {
  nodeSurface.limitOrders = LIMIT_ORDERS_API;
  nodeSurface.hyperliquid = hyperliquidApi;
}
