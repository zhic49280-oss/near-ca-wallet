// 旧全局表面 + 3 个手写经典脚本的唯一加载入口（main.jsx 只保留一行 import 以满足 600 行文件门禁）。
// 求值顺序 = 迁移前的 index.html 脚本顺序：先发布旧全局表面，再执行只会在调用期读这些全局的经典脚本。
// mining-pro.js 已迁入四层（Chains + Domain + ESM 组合根），不再从这里 side-effect 加载。
import './ui-surface.mjs';
import '../../dapp-browser.js';
import '../../limit-orders.js';
import '../../hyperliquid-perps.js';
