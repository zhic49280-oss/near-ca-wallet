// 旧全局表面 + 3 个手写经典脚本的唯一加载入口（main.jsx 只保留一行 import 以满足 600 行文件门禁）。
// 求值顺序 = 迁移前的 index.html 脚本顺序：先发布旧全局表面，再执行 3 个只会在调用期读这些全局的经典脚本。
// 限价单已 ESM 化（src/chains/{near,solana,evm}/limit-orders.mjs），这里只加载组合根并补进 Node 单测表面。
import './ui-surface.mjs';
import { LIMIT_ORDERS_API } from './surface/limit-orders-globals.mjs';
import '../../dapp-browser.js';
import '../../hyperliquid-perps.js';
import '../../mining-pro.js';

const nodeSurface = globalThis.__NEARCA_NODE_SURFACE__;
if (nodeSurface) nodeSurface.limitOrders = LIMIT_ORDERS_API;
