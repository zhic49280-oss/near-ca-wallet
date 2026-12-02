// 旧分片 ESM 化的统一入口。
// 每个模块求值即把 API 发布到各自的宿主全局桥（键名见各模块 BRIDGE_KEY）；这里的 import 只有一个目的：
// 让模块进入 bundle 的模块图（旧分片是经典脚本，浏览器里拿不到 ESM，只能走全局桥）。
//
// 加新模块时：新建 modules/<name>.mjs（模块求值即发布桥），在此 import 一行。
// WalletConnect（wc-core / wc-flow）与 security 已下沉（domain/wallet + app/store + infra/security），
// 由 surface/{wc,security}.mjs 静态 import 装配，不再有 legacy 模块注册与全局桥。
// DApp 浏览器已下沉 src/app/store/dapp-browser.mjs + src/domain/dapp/，由 surface/dapp.mjs 静态 import 装配。
// chain-contracts 已下沉到 src/chains/shared/contracts.mjs，由 src/chains/shared/contracts-surface.mjs 装配（ui-surface 组合根 import）。
// 兑换簇：state（100）/ orders（130+131）互相经宿主访问器懒解析（getSwapStateApi 等），求值顺序无关；
// 分片薄桥负责首次调用时绑定宿主。目录（101）与报价（110）已下沉 src/domain/swap/{catalog,quote}.mjs，
// 由 surface/swap.mjs 静态 import 装配。
// navigation 已下沉 src/app/store/navigation.mjs，由 surface/navigation.mjs 静态 import 装配。
// balance-sync 已下沉 src/app/store/balance-sync.mjs，由 surface/wallet.mjs 静态 import 装配。
// earn 已下沉 src/app/store/earn.mjs，由 src/app/store/earn-wiring.mjs 装配（ui-surface 组合根注入端口）。

export {};
