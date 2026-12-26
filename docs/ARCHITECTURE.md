# Nexus Wallet 架构说明

> 本文件描述**当前架构（2026-12-05 核对，与仓库逐项对照）**与分层契约。
> 迁移历史与进度见 `docs/REFACTOR_PLAN.md` §5.1 与 `docs/MIGRATION_FINALE.md`，操作手册见 `docs/DEVELOPMENT_GUIDE.md`，决策原因见 `docs/DECISIONS.md`。

## 1. 技术形态（现状）

- **五层源码**：`src/{app,domain,chains,infra}` + 共享内核 `src/shared/`（只放纯数据/纯常量，零运行时依赖）。`src/parts/`、`scripts/build-parts.js`、`scripts/build-infra.js`、`src/app/legacy/` 均已删除，不再有分片拼接。
- **两次 Vite 构建**：
  - 浏览器/Capacitor：ESM，入口 `src/app/boot.jsx` → `src/app-main.js` + `src/chunks/*.js`（按需动态分包）；
  - Node/测试：IIFE，入口 `src/app/main.node.jsx` → `src/app-bundle.js`（仅本地测试读取，不随发版同步）。
- **按需懒加载**：`ethers`、`qrcode`、`walletconnect`、`jsQR`（`src/jsqr-lazy.js`）由 `scripts/build-jsqr.js` 单独产出，运行期再注入。
- **类型**：`src/domain`、`src/chains`、`src/infra` 已 100% TypeScript（453 个 `.ts`，0 个 `.mjs`，依赖 Node ≥22.18 原生类型擦除 + `tsc` 门禁）；`src/app`（152 文件 / 约 25k 行）按决定保持 `.mjs` / `.jsx`。
- **文件体积**：`src/{app,domain,chains,infra,shared}` 单文件硬上限 1200 行、600 行警告（`scripts/check-file-size.js`）。
- **发布物**：`scripts/sync-assets.js` 把 `index.html`、`style.css`、`manifest.json`、`sw.js`、图标、第三方库、`src/app-main.js`、`src/chunks/`、`src/sw-chunks.json`、`src/jsqr-lazy.js` 同步到 `dist/`、`android/app/src/main/assets/public/`、`ios/App/App/public/`。

## 2. 目录（实际）

```
src/
  app/                    # UI 层（Preact，JS/JSX）
    App.jsx               #   单根应用
    boot.jsx              #   浏览器入口（构建为 app-main.js）
    main.jsx              #   挂载与真 DOM 检测
    main.node.jsx         #   Node/测试入口（构建为 app-bundle.js）
    panel-mounters.jsx    #   面板挂载器
    domain-surface*.mjs   #   Domain 出口面（供组合根/测试）
    composition/          #   唯一组合根：index.mjs、nearca-ui.mjs、features/{swap,limit,perps,earn,hub-tools}.mjs、*-ports.mjs
    store/                #   61 个文件：状态壳、host-ports、各业务 store/wiring、feature-loader
    views/                #   AppShellViews / TradingViews / SwapTabPanel / HubView / EarnView / PerpsView / SwapLimitView / LimitTabPanel
    sheets/               #   9 个底部弹窗组（Core / ToolsAndChain / DAppAndWc / WalletAccount / EarnStake / MiningPro / PerpTools / ChainUtility）
    components/           #   47 个可复用组件（含 ui/ 基础件）
    i18n/                 #   dict.mjs（I18N_PAIRS 唯一词典）+ apply.mjs（DOM 扫描与动态重绘）
    lifecycle/            #   前后台/会话生命周期
  domain/                 # 业务层（TS）
    wallet/ swap/ limit/ perps/ earn/ mining/ dapp/ send/ tools/ tokens/ contacts/ amounts/ ui/ shared/
    index.ts              #   聚合出口
  chains/                 # 链适配层（TS）
    base/chain-adapter.ts #   ChainAdapter 契约
    evm/ solana/ near/ bitcoin/ pearl/ hyperliquid/ utxo/ shared/ gas/ utils/
    index.ts              #   聚合出口
  infra/                  # 基础设施层（TS）
    http.ts rpc-pool.ts cache.ts boot.ts bridges.ts oneclick.ts prices*.ts balance-fanout.ts
    crypto/ storage/ vault/ security/ dapp/ walletconnect/ hyperliquid/ tokens/ qr/
    index.ts              #   聚合出口
test/
  unit/*.spec.mjs         # Vitest 行为测试（262 文件）
  *.test.js               # node --test 契约/产物/E2E（66 文件，含 Chrome E2E）
  helpers.js              # 公共工具（部分用例 require app-bundle.js 产物表面）
```

仓库根其他关键文件：`index.html`（只读外壳，引用 `style.css`、`bip39-wordlist.js`、`src/app-main.js`、`#app-root`）、`sw.js`（PWA 缓存 + chunk 清单）、`server.js`（本地静态服务与代理）、`style.css`、`scripts/`（构建、门禁、清理）、`docs/`。

## 3. 层间契约

- **`ChainAdapter`**：`src/chains/base/chain-adapter.ts`，`getBalance / validateAddress / estimateFee / buildTx / sign / broadcast`；Domain 只依赖该接口。
- **`RpcPool`**（Infra）：`src/infra/rpc-pool.ts`，`run(attempt, {signal, hedgeDelayMs, preferFirstAlone})`，attempt 返回 `success / retry / fatal`。
- **Domain 不直接 import Chains 具体实现**：EVM 发送用例（`domain/send/evm-*.ts`）只接收注入的适配器端口（`createEvmCallAdapter`），由 `.dependency-cruiser.cjs` 规则 `domain-evm-use-cases-no-concrete-chains` 强制。
- **UI 取数**：组件通过 `src/app/store/*` 与组合根 `src/app/composition/index.mjs` 使用 Domain/Chains 的公开出口；`src/app/composition/` 是 UI 层唯一允许触达 Chains/Infra 的例外（只读公开 API、不碰私钥）。
- **UI 永远看不到私钥**：私钥、助记词、签名只存在于 `src/chains/**`、`src/infra/crypto|vault/**`。

### 数据流

```mermaid
flowchart TD
  UI["UI 层（src/app）"] -->|store 命令 / composition| D["Domain 层（src/domain）"]
  D -->|ChainAdapter 接口| C["Chains 层（src/chains）"]
  C -->|RpcPool / requestJson| I["Infra 层（src/infra）"]
  I -->|HTTP / WebSocket / Vault| EXT["节点 · 行情 · 本地加密存储"]
  D -. 状态订阅 .-> UI
```

## 4. 构建与产物

| 步骤 | 命令 | 输入 → 输出 |
| --- | --- | --- |
| 二维码 | `node scripts/build-jsqr.js` | `jsqr` → `src/jsqr-lazy.js` |
| 浏览器包 | `npx vite build` | `src/app/boot.jsx` → `src/app-main.js` + `src/chunks/*.js`（`chunks/` 每次构建清空重建） |
| 测试包 | `npx vite build --config vite.node.config.mjs` | `src/app/main.node.jsx` → `src/app-bundle.js`（IIFE，footer 导出 `__NEARCA_NODE_SURFACE__`） |
| 同步 | `node scripts/sync-assets.js` | esbuild 压缩 `style.css`、写 `src/sw-chunks.json`、sha256 校验后复制到 `dist/` + Android + iOS |

`npm run build` 依次执行以上四步。产物全部在 `.gitignore` 中，改源码后必须重建；`node --test` 依赖 `app-bundle.js`，不重建会测到旧代码。

## 5. 测试分布

- `test/unit/*.spec.mjs`：Vitest，真实行为测试（`npm run test:unit`，当前 262 文件）。
- `test/*.test.js`：`node --test`（`npm test`，当前 66 文件），含产物表面契约（`require('../src/app-bundle.js')`）、分片已退役后的构建同步测试与 Chrome E2E（`90-browser-e2e`、`9x-*-preact-e2e`）。
- `test/helpers.js`：公共加载/断言工具；混用产物表面与直接 `require('.ts')`（Node 原生类型擦除）。
- 一次性全量检查：`npm run check`（7 项：deps / legacy / ui-globals / file-size / tsc / vitest / node test）。

## 6. 依赖规则与门禁

规则写在 `.dependency-cruiser.cjs`，由 `npm run check:deps` 执行（违规即失败）：

| 规则 | 内容 |
| --- | --- |
| `ui-no-chains-or-infra` | `src/app/**` 禁止 import `src/chains` / `src/infra`（例外：`src/app/composition/`） |
| `domain-no-ui-or-infra` | `src/domain/**` 禁止依赖 `src/app` / `src/infra` |
| `domain-evm-use-cases-no-concrete-chains` | `domain/send/evm-{call,transfer}.ts` 禁止 import `src/chains` |
| `chains-no-ui-or-domain` | `src/chains/**` 禁止依赖 `src/app` / `src/domain` |
| `infra-no-upper-layers` | `src/infra/**` 不得依赖其他层 |
| `new-layers-no-legacy-parts` / `parts-inward-only` | 历史兜底：`src/parts/` 已删除，规则保留防回退 |
| `no-circular` | 禁止循环依赖 |

其他门禁：`check:legacy`（`src/parts` 只减不增，目录缺失即通过）、`check:ui-globals`（`src/app` 内 `window/globalThis.NearCA*` 字面引用只减不增，基线为空）、`check:file-size`（1200 硬限 / 600 警告）。

## 7. 当前状态与遗留

| 层 | 状态 |
| --- | --- |
| UI | `src/app/` 为 Preact 单根应用，152 文件；组合根已收敛到 `src/app/composition/`；`globalHandlers` 扁平回调表仍 `Object.assign` 到 `window/globalThis`（见下） |
| Domain | 100% TypeScript；wallet / swap / limit / perps / earn / mining / dapp / send / tools / tokens / contacts / amounts / ui / shared 全部落层 |
| Chains | 100% TypeScript；EVM / Solana / NEAR / Bitcoin / Pearl / Hyperliquid / UTXO 适配与签名广播均在层内 |
| Infra | 100% TypeScript；crypto / vault / storage / rpc-pool / prices / oneclick / dapp / walletconnect / qr 均在层内 |

**已彻底退役**：`src/parts/` 与全部拼接产物、`src/app/legacy/`、`NearCAUI` / `NearCAExecution` / `NearCAState` 等命名空间全局（改为 ESM 导出）、`publishExecutionBridge` 空桩、`src/chains/legacy/`、`src/domain/bridge/`。

**仍存在的兼容尾巴（待删，禁止新增依赖）**：
- `src/app/composition/nearca-ui.mjs` 在模块求值末尾把 `globalHandlers`（数百个扁平回调名）`Object.assign` 到 `globalThis` / `window`；
- `src/app/i18n/dict.mjs` 在求值末尾发布只写不读的宿主桥 `NearCAI18n`（`publishI18nBridge`）。

**已知门禁盲区**：`check:ui-globals` 的正则只匹配 `window.NearCA*` / `globalThis.NearCA*` 字面量，覆盖不到上面两处 `Object.assign` 形式的发布；清理这两处时需人工确认无调用方后再删。

**原生插件（受保护，勿误删）**：Android `android/app/src/main/java/io/nexus/wallet/{MainActivity,NativeSecurityPlugin}.java`；iOS `ios/App/App/{MainViewController,NativeSecurityPlugin}.swift`；CI 在 `.github/workflows/{build-android-apk,build-ios-ipa}.yml`。

**权威功能规范**：`docs/FEATURES_SPEC.md`（功能与交互唯一真相源，改功能必须同步更新）。
