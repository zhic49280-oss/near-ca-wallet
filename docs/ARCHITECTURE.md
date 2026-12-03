# Nexus Wallet 架构说明

> 本文件描述 **终局架构（目标）**、**当前过渡状态** 与 **旧结构索引**。迁移路线与进度见 `docs/REFACTOR_PLAN.md`，操作手册见 `docs/DEVELOPMENT_GUIDE.md`，决策原因见 `docs/DECISIONS.md`。

## 1. 终局目标（迁移完成后的样子）

### 1.1 技术形态
- **一次 Vite 构建**：全部源码是标准 ES 模块（`import/export`），没有全局变量、没有 `src/parts/` 拼接、没有“生成到 `src/` 里的巨型脚本”。
- **按需拆分**：首屏只加载钱包核心；永续、质押、挖矿、DApp 浏览器、WalletConnect、二维码扫描等按需懒加载。
- **源码文件小**：每个文件目标 ≤ 300 行（硬上限 600 行），一个文件一个职责。
- **类型**：新代码逐步使用 TypeScript，顺序与分层一致（Infra → Chains → Domain → UI）。
- **产物只在 `dist/`**：Android / iOS 从 `dist/` 同步；缓存版本由构建自动生成，不再手工改 6 处。

### 1.2 目标目录
```
src/
  app/                 # UI 层（Preact）：只管长什么样
    views/             #   页面
    sheets/            #   底部弹窗
    components/        #   可复用组件
    hooks/             #   订阅 Domain 的 hook（唯一取数入口）
    i18n/              #   中英词典与 t()
  domain/              # 状态与业务层：钱包大脑
    wallet/            #   钱包创建/导入/多钱包管理
    assets/            #   多链资产聚合视图
    tx/                #   交易生命周期状态机：待签名 → 签名中 → 已广播 → 成功/失败
    swap/ limit/ perps/ earn/ dapp/   # 各业务服务
  chains/              # 链抽象适配层：核心护城河
    adapter.ts         #   ChainAdapter 统一接口
    registry.ts        #   链注册表：新增链只加一个“插头”
    evm/ solana/ btc/ near/ pearl/    # 各链适配器（交易构造、签名、广播）
    near-mpc/          #   NEAR MPC（v1.signer）签名与 Gas Relayer
  infra/               # 基础设施层：最底层的脏活
    http.ts rpc-pool.ts websocket.ts storage.ts  # 请求、节点池、断线重连、本地加密存储
  main.ts              # 入口：装配四层并挂载 UI
test/
  unit/                # Vitest 真实行为测试（按层组织）
  e2e/                 # 真实浏览器端到端
```

### 1.3 层间契约（接口先行）
- `ChainAdapter`：`getBalance / validateAddress / estimateFee / buildTx / sign / broadcast`，每条链各自实现；Domain 只依赖这个接口。
- `RpcPool`（Infra）：`run(attempt, {signal, hedgeDelayMs, preferFirstAlone})`，attempt 返回 `success / retry / fatal`。
- `TxMachine`（Domain）：状态只能按合法路径转换，非法转换直接抛错并被测试覆盖。
- UI 只能通过 `hooks/` 读取 Domain 的数据；**永远不会看到私钥**，也不会发链上请求。

### 1.4 数据流
```mermaid
flowchart TD
  UI["UI 层（src/app）"] -->|hooks / 命令| D["Domain 层"]
  D -->|ChainAdapter 接口| C["Chains 层"]
  C -->|RpcPool / requestJson| I["Infra 层"]
  I -->|HTTP / WebSocket / 本地加密存储| EXT["节点 · 行情 · 存储"]
  D -. 状态订阅 .-> UI
```

## 2. 当前过渡状态（2026-11-30）

| 层 | 状态 |
| --- | --- |
| UI | `src/app/` 已是 Preact；但大量交互逻辑仍在 `src/parts/ui-controller/`（43 个分片拼成约 1.2MB 的全局脚本） |
| Domain | v0 已建立：wallet public/secret 与钱包会话/生命周期判定（`wallet/session.mjs`、`wallet/lifecycle.mjs`）、contacts、receive、send（资产/余额/Gas/链上路由）；swap（价格影响、目标链 Gas/ATA 预留与净值、NEAR Gas 校验、订单状态、报价选择/缓存/过期、路由比较与同链分支、阶段金额增量、失败恢复载荷、多段执行序列/中止点/订单状态机（`exec-sequence.mjs`、`exec-order.mjs`）、源链转出路径）；earn 池/可用余额 + NEAR 质押执行编排（最低质押量/Gas/存储押金前置校验、wrap→storage→ft_transfer_call 步骤计划，`earn/execute.mjs`；赎回/解质押计划 `redeem.mjs` 待 135 接线）；limit 价格方向 + DCL point/档位/撤单幂等（`dcl.mjs`）；swap 跨链中继阶段/候选选择/金额对账/状态机/超时恢复/幂等去重（`swap/relay.mjs`）与 NEP-413 发布决策（`swap/intent-publish.mjs`）与 NEAR DCL/Ref 交换执行编排（`execute.mjs`）；perps/limit 格式化、amounts fee-plan、tools（NEAR 存储押金扫描/回收计划）、earn 指标（`earn/metrics.mjs`：APY/年化/奖励率/锁仓档位/DeFiLlama 兜底选择）；交易生命周期/资产聚合仍部分在旧层；旧分片经 `NearCAFramework` / `globalThis.NearCAExecution` 过渡桥接消费 Domain 用例 |
| Chains | v0 已建立：`src/chains/base/chain-adapter.mjs`（最小 `sendTransfer` 契约）+ `src/chains/legacy/contracts-adapter.mjs`；NEAR / EVM / Pearl / Bitcoin 原生转账的 build/sign/broadcast 已进 `src/chains/{near,evm,pearl,bitcoin}/transfer.mjs`（UTXO 链共享 `src/chains/utxo/*`）；Swap/Staking/WalletConnect/DApp/Earn 的 EVM 发送已进 `src/chains/evm/call.mjs`（任意 calldata/approve/批量）+ `src/chains/evm/signer.mjs`（本地私钥/MPC，在 Chains 边界解析为 opaque signer capability）+ `src/chains/evm/adapter.mjs`（`createEvmCallAdapter`：把真实发送/allowance/approve 计划封装成可注入 ChainAdapter 端口），查询侧另有 `src/chains/evm/{chain-config,rpc,multicall,balances,receipt,provider,gas,typed-data,arc-usdc}.mjs`（链配置与端点选择、只读对冲/写路径不对冲与确定性错误不冷却、Multicall3 与批量余额三级降级、代币元数据/allowance 整形、回执与 revert 解码、EIP-1559/legacy 费用与余额前置预检、EIP-712 本地/MPC 签名、Arc USDC 精度归一），旧分片 070/071 已改为薄 delegate（`NearCAExecution.evm` 桥接），Domain 编排在 `src/domain/send/evm-call.mjs`（不 import `src/chains`，只接收旧层在 Chains 边界创建的适配器，不含 wallet/私钥/ethers/signer）；Solana 适配已补齐 `src/chains/solana/{rpc,accounts,sign-raw,pda,index}.mjs`（节点池接线与失败分类、代币账户整形/ATA/租金回收/Jupiter escrow·locker/原生质押解析、外部构建交易签名位填充、PDA 派生），跨链字节工具统一在 `src/chains/utils/bytes.mjs`（复用 `utxo/bytes.mjs`），`transfer.mjs` 只保留指令/消息/签名器/广播；剩余旧路径：EIP-712 `signEvmTypedDataUnified`、WalletConnect `eth_sign/eth_signTypedData`、Swap 报价/路由构建、`src/chains/legacy/evm-send.mjs` 兜底（待删） |
| Infra | 已建立：`src/infra/http.mjs`（`requestJson`）、`src/infra/prices.mjs` + `prices-catalog.mjs` + `prices-arc.mjs`（行情源编排/缓存 TTL/来源冷却/价格回退链，缺值一律 null）、`src/infra/oneclick.mjs`（1Click 报价参数归一/dry 缓存/错误码分类/重试与端点冷却/轮询判定）、`src/infra/rpc-pool.mjs`（`createRpcPool` 冷却/对冲 + `createJsonRpcCaller` 节点池 executor + `shouldCooldownHttpError` 传输层判定 + `raceWithGraceWindow`）、`src/infra/crypto/*`（零依赖密码学：bytes/hash/bip39/encoding/secp256k1/bip32/ed25519/near-mpc 派生内核/derive/nep413，统一由 `crypto` 对象（60 键）暴露，旧 `src/crypto-engine.js` 只剩 40 行兼容 shim）与 `src/infra/vault/*`（信封加密/密钥提供者/锁定生命周期）；通过 `src/infra.js`（全局 `NearCAInfra`）供旧脚本使用；WebSocket 与存储未迁 |
| Chains | v0 已建立：`src/chains/base/chain-adapter.mjs`（最小 `sendTransfer` 契约）+ `src/chains/legacy/contracts-adapter.mjs`；NEAR / EVM / Pearl / Bitcoin 原生转账的 build/sign/broadcast 已进 `src/chains/{near,evm,pearl,bitcoin}/transfer.mjs`（UTXO 链共享 `src/chains/utxo/*`）；Swap/Staking/WalletConnect/DApp/Earn 的 EVM 发送已进 `src/chains/evm/call.mjs`（任意 calldata/approve/批量）+ `src/chains/evm/signer.mjs`（本地私钥/MPC，在 Chains 边界解析为 opaque signer capability）+ `src/chains/evm/adapter.mjs`（`createEvmCallAdapter`：把真实发送/allowance/approve 计划封装成可注入 ChainAdapter 端口），Domain 编排在 `src/domain/send/evm-call.mjs`（不 import `src/chains`，只接收旧层在 Chains 边界创建的适配器，不含 wallet/私钥/ethers/signer）；Solana 适配已补齐 `src/chains/solana/{rpc,accounts,sign-raw,pda,index}.mjs`（节点池接线与失败分类、代币账户整形/ATA/租金回收/Jupiter escrow·locker/原生质押解析、外部构建交易签名位填充、PDA 派生），跨链字节工具统一在 `src/chains/utils/bytes.mjs`（复用 `utxo/bytes.mjs`），`transfer.mjs` 只保留指令/消息/签名器/广播；剩余旧路径：EIP-712 `signEvmTypedDataUnified`、WalletConnect `eth_sign/eth_signTypedData`、Swap 报价/路由构建、`src/chains/legacy/evm-send.mjs` 兜底（待删） |

### 为什么现在还有“分片文件”和 1.2MB 的大文件
- `src/parts/` 是**真正的源码**（单片 ≤ 57KB），`scripts/build-parts.js` 把它们**按文件名顺序拼成一个全局脚本**，所以 `src/ui-controller.js` 约 1.2MB 是**生成物**，不是手写的单个文件。
- 难点在于：这 43 个分片共享**同一个函数作用域**里的局部变量与函数，不能直接各自拆成模块，必须先理清依赖、再一块块搬走。这就是要逐步迁移、而不是“一刀切拆文件”的原因。
- 终局里这些分片与拼接机制会全部消失（见 REFACTOR_PLAN 的阶段 4）。

### 体积参考（2026-11-29 实测）
- 生成脚本：`ui-controller` 1,227KB、`chain-contracts` 485KB、`framework-ui` 241KB、`near-intents` 228KB、`token-registry` 158KB、`state` 98KB 等。
- 第三方库：`walletconnect` 1,004KB、`ethers` 514KB（均已按需加载）。
- 目标：首屏 JS（不含懒加载库）拆分后显著小于现状；以 `npm run build` 的体积报告为准，并在迁移中持续记录。

## 3. 依赖规则与检查
- 规则写在 `.dependency-cruiser.cjs`，命令 `npm run check:deps`；违规构建失败。
- 方向：UI → Domain → Chains → Infra；禁止反向、跨层、循环依赖。

## 4. 测试分布
- 新增真实行为测试：`test/unit/*.spec.mjs`（Vitest，`npm run test:unit`）。
- 旧测试：`test/*.test.js`（`node --test`，逐步替换；`90-browser-e2e` 与构建同步测试迁移期保留）。
- 一次性全量检查：`npm run check`。
## 旧结构分片索引（迁移前，逐步删除）

- **权威功能规范文档**：`docs/FEATURES_SPEC.md`（全功能与交互逻辑唯一真相源，任何功能与交互修改必须同步更新此文档并清理废弃僵尸代码）。
- **运行入口与构建**：`index.html` 按序加载全局 IIFE 脚本与 `src/framework-ui.js`；`scripts/build-parts.js` 拼接分片，`vite.config.mjs` 编译 Preact 组件，`scripts/sync-assets.js` 使用 `esbuild` 压缩并同步 23 个资源到 `dist/`、`android/`、`ios/`；`server.js` 提供本地静态服务与 `/pearl-proxy`、`/kryptex-proxy`；`sw.js` 管理 PWA 离线缓存；`style.css` 存放全局样式。
- **Preact 框架目录（`src/app/` -> `src/framework-ui.js`）**：`App.jsx`（单根应用外壳，使用 `memo` 稳定结构保护输入焦点，组合 `views/{AppShellViews,TradingViews}.jsx` 与 `sheets/{CoreSheets,ToolsAndChainSheets}.jsx`）、`main.jsx`（导出 `App` 与 `mountAppRoot`，在浏览器加载时同步挂载 `#app-root`，并暴露全局桥接 `window.NearCAFramework`，含挂载入口与共享组件）、`store/useWalletStore.js`（微任务合并响应式状态订阅、`useLang` / `useActiveWallet`）、`components/ui/`（`ActionButton`、`EmptyState`、`StatusBadge`、`ToastBanner`）及业务面板组件；`jsQR` 由 `scripts/build-jsqr.js` 单独打包为 `src/jsqr-lazy.js` 按需懒加载。
- **原生插件（受保护，勿误删）**：Android (`android/app/src/main/{AndroidManifest.xml,java/io/nexus/wallet/{MainActivity,NativeSecurityPlugin}.java}`)；iOS (`ios/App/App/{Info.plist,MainViewController,NativeSecurityPlugin}.swift`)。CI 编译流在 `.github/workflows/{build-android-apk,build-ios-ipa}.yml`。
- **`src/parts/index-html/`（2 个单根外壳 HTML 片段 -> `index.html`）**：
  - `000-head-shell` `<!DOCTYPE html>`、`<head>`（含同步锁屏检测脚本与 `style.css?v=...`）与 `<body><div id="app-root"></div>`；`090-scripts-footer` 按序加载脚本（`src/framework-ui.js` 在 `src/ui-controller.js` 之前）。
- **`src/parts/crypto-engine/`（1 个兼容 shim -> `src/crypto-engine.js`，≤ 40 行）**：
  - `000-core-hash-bip39`（沿用历史文件名，内容已无实现）：只把 `globalThis.NearCAInfra.crypto` 挂回旧全局 `NearCACrypto` 并导出 `module.exports`，供仍读该全局的旧分片使用。实现见下方 Infra 的 `src/infra/crypto/`；NEAR MPC 的**链语义**适配器见 `src/chains/near/mpc.mjs`。
- **`src/parts/token-registry/`（6 个分片 -> `src/token-registry.js`）**：
  - `000-core-icon-data`、`010-icon-map-resolvers`（内联/动态图标解析）；`020-chain-meta-render`（链元数据与角标渲染）；`030-core-tokens`（核心代币）；`040-dex-tokens-indexes`（DEX/xStocks/Arc/Rhea 索引）。
- **`src/parts/near-intents/`（11 个分片 -> `src/near-intents.js`）**：
  - `000-core-utils`、`010-near-tokens`、`020-prices`（1Click/Defuse/DexScreener 实时价）；`030-ref-dex`（Ref/Rhea）；`040-oneclick`（1Click 报价/执行/状态）；`050-near-pair-swap`、`060-bridges`、`070-smart-hub`、`080-cross-chain-relay`（SOL/EVM/Arc 跨链中继）；`090-intents-exports`。
- **`src/parts/chain-contracts/`（18 个分片 -> `src/chain-contracts.js`）**：
  - `000-config-evm-chains`、`010-staking-pools-data`、`020-utils-crypto`、`030-rpc-balances`；按链签名广播：`040-solana`、`050-pearl`、`060-bitcoin`、`070-evm`、`080-near`、`090-near-keys`；质押与扩展：`100-staking-metrics`、`110-staking-execute`、`120-near-ref-dex`、`130-near-storage-misc`、`140-exports`。
- **`src/parts/state/`（3 个分片 -> `src/state.js`）**：
  - `000-store`（钱包存储/迁移/全局状态）；`010-i18n-dict`（`i18nDict` 中英词典）；`020-i18n-render`（`t()` / `applyLanguage()`）。
- **`src/parts/ui-controller/`（43 个分片 -> `src/ui-controller.js`）**：
  - 完整分片清单与耦合矩阵见 `docs/LEGACY_INVENTORY.md`（静态盘点）；下方只列主要分组：
  - `000-core`、`010-security`（锁屏/PIN/生物识别）、`020-navigation`、`030-onboarding`、`040-balance-sync`、`050-token-list`、`060-token-detail-core` / `061-token-detail-ui`、`070-home`、`080-send`、`090-receive`；
  - 闪兑模块：`100-swap-state`、`110-swap-quote`、`120-swap-execute-core`（校验/同链DEX/SmartHub）、`121-swap-execute-prl`（PRL/QTC 组合路由）、`122-swap-execute-relay`（SOL/EVM/Arc 超级聚合与直连 1Click）、`130-swap-orders`、`140-token-picker`；
  - 业务视图与工具：`150-limit-orders-core` / `151-limit-orders-ui`、`160-perps-core` / `161-perps-chart` / `162-perps-orderbook` / `163-perps-trade` / `164-perps-funding`、`170-earn`、`180-near-keys`、`190-mining`、`200-solana-rent`、`210-near-storage`、`220-contacts`、`230-walletconnect`、`240-lifecycle`。
- **独立模块（未分片，直接编辑）**：`src/limit-orders.js`（NEAR DCL / Jupiter Trigger / CoW 限价单）、`src/hyperliquid-perps.js`（Hyperliquid 永续协议）。Pearl 挖矿遥测已迁入四层：`src/chains/pearl/mining-{address,api}.mjs` + `src/domain/mining/*.mjs`，UI 组合根为 `src/app/composition/index.mjs`（`core-host.getMining()` 装配 `domain/mining` 的 `createMiningProApi`）。
- **独立模块（未分片，直接编辑）**：`src/hyperliquid-perps.js`（Hyperliquid 永续协议）、`src/mining-pro.js`（Pearl 矿机遥测与扫币，按需懒加载）。`src/limit-orders.js` 已于 2026-12-02 ESM 化：链上构造/签名在 `src/chains/{near,solana,evm}/limit-orders.mjs`，纯逻辑在 `src/domain/limit/`，旧全局由 `src/app/composition/limit-orders-global.mjs`（UI 组合根）发布。
- **测试文件（`test/`）**：`helpers.js` + `01-core-modules` / `02-v1-v2.0` / `03-v2.1-v3.3` / `04-v4-v5` / `05-v6.0-v6.4` / `06-v6.7-v6.10` / `07-v6.11-plus` / `08-build-parts.test.js`。

