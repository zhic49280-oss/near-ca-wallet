// 旧分片 ESM 化的统一入口。
// 每个模块求值即把 API 发布到各自的宿主全局桥（键名见各模块 BRIDGE_KEY）；这里的 import 只有一个目的：
// 让模块进入 framework-ui.js 的模块图（旧分片是经典脚本，浏览器里拿不到 ESM，只能走全局桥）。
//
// 加新模块时：新建 modules/<name>.mjs（模块求值即发布桥），在此 import 一行，删掉对应 .part.js。
import './modules/near-keys.mjs';
import './modules/core-helpers.mjs';
import './modules/wc-core.mjs';
import './modules/wc-flow.mjs';
import './modules/qr-scanner.mjs';
import './modules/dapp-browser.mjs';
//
// 顺序说明：chain-contracts 的 Ref/DCL 常量以 near-intents 的导出为首选来源（迁移前 120 分片读
// near-intents 的全局出口），所以先求值 near-intents，保证 chain-contracts 求值时该出口已就位。
import './modules/near-intents.mjs';
import './modules/chain-contracts.mjs';
import './modules/earn-helpers.mjs';
import './modules/send-sheet.mjs';
import './modules/send-receipt.mjs';
import './modules/home-shell.mjs';
import './modules/tx-flow-ui.mjs';
import './modules/token-picker.mjs';
// 兑换簇：state（100）/ catalog（101）/ quote（110）/ orders（130+131）/ exec adapters（121+122）互相经
// 宿主访问器懒解析（getSwapStateApi 等），求值顺序无关；分片薄桥负责首次调用时绑定宿主。
import './modules/swap-state.mjs';
import './modules/swap-catalog.mjs';
import './modules/swap-quote.mjs';
import './modules/swap-orders.mjs';
import './modules/swap-exec-adapters.mjs';
import './modules/perps-core.mjs';
import './modules/limit-orders-core.mjs';
import './modules/limit-orders-ui.mjs';
import './modules/navigation.mjs';
import './modules/onboarding.mjs';
import './modules/balance-sync.mjs';
import './modules/swap-exec-core.mjs';
import './modules/perps-chart.mjs';
import './modules/perps-chart-canvas.mjs';
import './modules/perps-orderbook.mjs';
import './modules/perps-trade.mjs';
import './modules/perps-funding.mjs';
import './modules/security.mjs';
import './modules/crypto-engine.mjs';
import './modules/token-registry.mjs';
import './modules/state-shell.mjs';
import './modules/token-detail.mjs';
import './modules/receive.mjs';
import './modules/near-storage.mjs';
import './modules/earn.mjs';

export {};
