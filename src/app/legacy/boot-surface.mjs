// 旧全局表面 + 唯一剩下的手写经典脚本（dapp-browser.js）的唯一加载入口。
// 求值顺序 = 迁移前的 index.html 脚本顺序：先发布旧全局表面，再执行只会在调用期读这些全局的经典脚本。
// mining-pro / limit-orders / hyperliquid-perps 已迁入四层，改为各自的 ESM 组合根。
import './ui-surface.mjs';
import { LIMIT_ORDERS_API } from './surface/limit-orders-globals.mjs';
import hyperliquidApi from './surface/hyperliquid.mjs';
import '../../dapp-browser.js';

const nodeSurface = globalThis.__NEARCA_NODE_SURFACE__;
if (nodeSurface) {
  nodeSurface.limitOrders = LIMIT_ORDERS_API;
  nodeSurface.hyperliquid = hyperliquidApi;
}
