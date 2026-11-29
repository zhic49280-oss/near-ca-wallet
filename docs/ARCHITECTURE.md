# Nexus Wallet 架构与源码地图

> 本文件由 AGENTS.md 第 8.2 节迁出（2026-11-29）。AGENTS.md 只保留红线与工作流，目录索引放这里。分层目标与迁移计划见 `docs/REFACTOR_PLAN.md`。
> 注意：下方“分片索引”描述的是迁移前的旧结构，会随迁移逐步删除；新增代码请按 `docs/REFACTOR_PLAN.md` 的四层目录放置。

## 目标分层（新代码必须遵守）

| 层 | 目录 | 说明 |
| --- | --- | --- |
| UI | `src/app/` | 只管长什么样 |
| Domain | `src/domain/` | 交易生命周期、资产聚合 |
| Chains | `src/chains/` | 每条链一个适配器，统一 `ChainAdapter` 接口 |
| Infra | `src/infra/` | 加密存储、RPC 池、WebSocket 重连 |

依赖只能向下：UI → Domain → Chains → Infra。检查命令：`npm run check:deps`。

## 测试分布

- 新增真实行为测试：`test/unit/*.spec.mjs`（Vitest，`npm run test:unit`）。
- 旧测试：`test/*.test.js`（`node --test`，逐步替换）。
- 一次性全量检查：`npm run check`。

## 旧结构分片索引（迁移前，逐步删除）

- **权威功能规范文档**：`docs/FEATURES_SPEC.md`（全功能与交互逻辑唯一真相源，任何功能与交互修改必须同步更新此文档并清理废弃僵尸代码）。
- **运行入口与构建**：`index.html` 按序加载全局 IIFE 脚本与 `src/framework-ui.js`；`scripts/build-parts.js` 拼接分片，`vite.config.mjs` 编译 Preact 组件，`scripts/sync-assets.js` 使用 `esbuild` 压缩并同步 23 个资源到 `dist/`、`android/`、`ios/`；`server.js` 提供本地静态服务与 `/pearl-proxy`、`/kryptex-proxy`；`sw.js` 管理 PWA 离线缓存；`style.css` 存放全局样式。
- **Preact 框架目录（`src/app/` -> `src/framework-ui.js`）**：`App.jsx`（单根应用外壳，使用 `memo` 稳定结构保护输入焦点，组合 `views/{AppShellViews,TradingViews}.jsx` 与 `sheets/{CoreSheets,ToolsAndChainSheets}.jsx`）、`main.jsx`（导出 `App` 与 `mountAppRoot`，在浏览器加载时同步挂载 `#app-root`，并暴露全局桥接 `window.NearCAFramework`，含挂载入口与共享组件）、`store/useWalletStore.js`（微任务合并响应式状态订阅、`useLang` / `useActiveWallet`）、`components/ui/`（`ActionButton`、`EmptyState`、`StatusBadge`、`ToastBanner`）及业务面板组件；`jsQR` 由 `scripts/build-jsqr.js` 单独打包为 `src/jsqr-lazy.js` 按需懒加载。
- **原生插件（受保护，勿误删）**：Android (`android/app/src/main/{AndroidManifest.xml,java/io/nexus/wallet/{MainActivity,NativeSecurityPlugin}.java}`)；iOS (`ios/App/App/{Info.plist,MainViewController,NativeSecurityPlugin}.swift`)。CI 编译流在 `.github/workflows/{build-android-apk,build-ios-ipa}.yml`。
- **`src/parts/index-html/`（2 个单根外壳 HTML 片段 -> `index.html`）**：
  - `000-head-shell` `<!DOCTYPE html>`、`<head>`（含同步锁屏检测脚本与 `style.css?v=...`）与 `<body><div id="app-root"></div>`；`090-scripts-footer` 按序加载脚本（`src/framework-ui.js` 在 `src/ui-controller.js` 之前）。
- **`src/parts/crypto-engine/`（5 个分片 -> `src/crypto-engine.js`）**：
  - `000-core-hash-bip39` 编码/Borsh/SHA/Keccak/PBKDF2/BIP39；`010-address-encoding` Base58/Bech32m/EIP55/各链地址校验；`020-secp256k1-bip32` Secp256k1/BIP32/BIP340 Schnorr；`030-ed25519-derivation` Ed25519/SLIP10/多链助记词派生；`040-intents-mpc-vault` NEP-413 签名/MPC 地址派生/Vault 加密。
- **`src/parts/token-registry/`（5 个分片 -> `src/token-registry.js`）**：
  - `000-core-icon-data`、`010-icon-map-resolvers`（内联/动态图标解析）；`020-chain-meta-render`（链元数据与角标渲染）；`030-core-tokens`（核心代币）；`040-dex-tokens-indexes`（DEX/xStocks/Arc/Rhea 索引）。
- **`src/parts/near-intents/`（10 个分片 -> `src/near-intents.js`）**：
  - `000-core-utils`、`010-near-tokens`、`020-prices`（1Click/Defuse/DexScreener 实时价）；`030-ref-dex`（Ref/Rhea）；`040-oneclick`（1Click 报价/执行/状态）；`050-near-pair-swap`、`060-bridges`、`070-smart-hub`、`080-cross-chain-relay`（SOL/EVM/Arc 跨链中继）；`090-intents-exports`。
- **`src/parts/chain-contracts/`（15 个分片 -> `src/chain-contracts.js`）**：
  - `000-config-evm-chains`、`010-staking-pools-data`、`020-utils-crypto`、`030-rpc-balances`；按链签名广播：`040-solana`、`050-pearl`、`060-bitcoin`、`070-evm`、`080-near`、`090-near-keys`；质押与扩展：`100-staking-metrics`、`110-staking-execute`、`120-near-ref-dex`、`130-near-storage-misc`、`140-exports`。
- **`src/parts/state/`（3 个分片 -> `src/state.js`）**：
  - `000-store`（钱包存储/迁移/全局状态）；`010-i18n-dict`（`i18nDict` 中英词典）；`020-i18n-render`（`t()` / `applyLanguage()`）。
- **`src/parts/ui-controller/`（32 个分片 -> `src/ui-controller.js`）**：
  - `000-core`、`010-security`（锁屏/PIN/生物识别）、`020-navigation`、`030-onboarding`、`040-balance-sync`、`050-token-list`、`060-token-detail-core` / `061-token-detail-ui`、`070-home`、`080-send`、`090-receive`；
  - 闪兑模块：`100-swap-state`、`110-swap-quote`、`120-swap-execute-core`（校验/同链DEX/SmartHub）、`121-swap-execute-prl`（PRL/QTC 组合路由）、`122-swap-execute-relay`（SOL/EVM/Arc 超级聚合与直连 1Click）、`130-swap-orders`、`140-token-picker`；
  - 业务视图与工具：`150-limit-orders-core` / `151-limit-orders-ui`、`160-perps-core` / `161-perps-chart` / `162-perps-orderbook` / `163-perps-trade` / `164-perps-funding`、`170-earn`、`180-near-keys`、`190-mining`、`200-solana-rent`、`210-near-storage`、`220-contacts`、`230-walletconnect`、`240-lifecycle`。
- **独立模块（未分片，直接编辑）**：`src/limit-orders.js`（NEAR DCL / Jupiter Trigger / CoW 限价单）、`src/hyperliquid-perps.js`（Hyperliquid 永续协议）、`src/mining-pro.js`（Pearl 矿机遥测与扫币，按需懒加载）。
- **测试文件（`test/`）**：`helpers.js` + `01-core-modules` / `02-v1-v2.0` / `03-v2.1-v3.3` / `04-v4-v5` / `05-v6.0-v6.4` / `06-v6.7-v6.10` / `07-v6.11-plus` / `08-build-parts.test.js`。

