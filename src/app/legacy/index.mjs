// 旧分片 ESM 化的统一入口。
// 每个模块求值即把 API 发布到各自的宿主全局桥（键名见各模块 BRIDGE_KEY）；这里的 import 只有一个目的：
// 让模块进入 framework-ui.js 的模块图（旧分片是经典脚本，浏览器里拿不到 ESM，只能走全局桥）。
//
// 加新模块时：新建 modules/<name>.mjs（模块求值即发布桥），在此 import 一行，删掉对应 .part.js。
import './modules/near-keys.mjs';
import './modules/core-helpers.mjs';
import './modules/wc-core.mjs';
import './modules/wc-flow.mjs';
import './modules/dapp-browser.mjs';
//
// near-intents 已下沉到 src/domain/swap（intents-api.mjs + intents-* 宿主），不再有 legacy 模块注册。
import './modules/chain-contracts.mjs';
import './modules/send-sheet.mjs';
<<<<<<< HEAD
// 兑换簇：state（100）/ catalog（101）/ quote（110）/ orders（130+131）互相经
// 宿主访问器懒解析（getSwapStateApi 等），求值顺序无关；分片薄桥负责首次调用时绑定宿主。
// state/orders 已下沉：src/app/store/swap-{state,orders}.mjs（由 surface/swap.mjs、surface/swap-exec.mjs 直接构造）。
import './modules/swap-catalog.mjs';
import './modules/swap-quote.mjs';
=======
// 兑换簇：state（100）/ orders（130+131）互相经宿主访问器懒解析（getSwapStateApi 等），求值顺序无关；
// 分片薄桥负责首次调用时绑定宿主。目录（101）与报价（110）已下沉 src/domain/swap/{catalog,quote}.mjs，
// 由 surface/swap.mjs 静态 import 装配。
import './modules/swap-state.mjs';
import './modules/swap-orders.mjs';
>>>>>>> 08544d6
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
import './modules/token-detail.mjs';
import './modules/earn.mjs';

export {};
