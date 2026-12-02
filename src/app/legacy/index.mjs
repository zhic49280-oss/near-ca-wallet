// 旧分片 ESM 化的统一入口。
// 每个模块求值即把 API 发布到各自的宿主全局桥（键名见各模块 BRIDGE_KEY）；这里的 import 只有一个目的：
// 让模块进入 framework-ui.js 的模块图（旧分片是经典脚本，浏览器里拿不到 ESM，只能走全局桥）。
//
// 加新模块时：新建 modules/<name>.mjs（模块求值即发布桥），在此 import 一行，删掉对应 .part.js。
import './modules/core-helpers.mjs';
import './modules/wc-core.mjs';
import './modules/wc-flow.mjs';
import './modules/dapp-browser.mjs';
//
// near-intents 已下沉到 src/domain/swap（intents-api.mjs + intents-* 宿主），不再有 legacy 模块注册。
// chain-contracts 已下沉到 src/chains/shared/contracts.mjs，由 surface/contracts.mjs 静态 import 装配。
import './modules/send-sheet.mjs';
// 兑换簇：state（100）/ orders（130+131）互相经宿主访问器懒解析（getSwapStateApi 等），求值顺序无关；
// 分片薄桥负责首次调用时绑定宿主。目录（101）与报价（110）已下沉 src/domain/swap/{catalog,quote}.mjs，
// 由 surface/swap.mjs 静态 import 装配。
import './modules/limit-orders-core.mjs';
import './modules/limit-orders-ui.mjs';
import './modules/navigation.mjs';
import './modules/onboarding.mjs';
// balance-sync 已下沉 src/app/store/balance-sync.mjs，由 surface/wallet.mjs 静态 import 装配。
import './modules/swap-exec-core.mjs';
import './modules/perps-orderbook.mjs';
import './modules/perps-trade.mjs';
import './modules/perps-funding.mjs';
import './modules/security.mjs';
import './modules/token-detail.mjs';
// earn 已下沉 src/app/store/earn.mjs，由 surface/earn.mjs 静态 import 装配。

export {};
