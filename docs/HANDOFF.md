# Nexus Wallet · Swarm Batch 5 完成后给 Hermes 的继续接力手册

> 编写时间：2026-12-02
> 当前分支：`refactor/layered-architecture`（在 Batch 5 联调通过并本地提交后暂停；**严禁主动 push 或合并 `main`**）
> 接手原因：Antigravity Swarm 已高质量完成 Batch 1–5（旧半成品全数抢救 + `ui-controller`/`chain-contracts`/`near-intents` 主干全量下沉），因 Swarm 配额耗尽按用户要求暂停，由 **Hermes** 接手完成最后两阶段 **F2（核心壳与 State ESM 化）** 与 **F4（彻底拆除 `src/parts/`、62 处桥与旧构建）**。
> 必读顺序：`AGENTS.md` → `docs/DEVELOPMENT_GUIDE.md` → `docs/ARCHITECTURE.md` → `docs/REFACTOR_PLAN.md` §5.1 → `docs/MIGRATION_FINALE.md` → **本文档**。

---

## 1. 当前基线与门禁状态（100% 绿灯交接）

在 `E:\vscode\near-ca-wallet` 执行完整 `npm run build` 与 `npm run check`（序列化 `node --test`）**全量通过（0 失败 / 0 跳过 / 0 取消）**：

| 检查项 | 当前状态 | 实测指标 |
|---|---|---|
| 缓存版本（`?v=`） | 已同步 | **`7.24`**（7 处引用一致：`sw.js`、`000-head-shell`、`090-scripts-footer`、`AppShellViews.jsx`、`000-core`、`229-walletconnect-core`、`230-walletconnect`） |
| `npm run check:deps` | **PASS** | `491 modules cruised` · `0/0` approved legacy edge · `1/1` approved unresolved (`jsqr-lazy`) |
| `npm run check:legacy` | **PASS** | **`76` 个 `.part.js` 分片 / `15,062` 行**（含 2 个 `.part.html` 56 行合计 78 文件 / 15,118 行；较重构起点 `50,292` 净减 **35,230 行 / −70.1%**，较接手前 `33,536` 净减 **18,474 行 / −55.1%**） |
| `npm run check:ui-globals` | **PASS** | `11 files, 24 references` |
| `npm run check:file-size` | **PASS** | 4 层硬上限 600 行 / 软提醒 300 行、`1/2` 特批豁免（`ToolsAndChainSheets.jsx` 645L / 上限 665L）、100 warnings |
| `npm run test:unit` (Vitest) | **PASS** | **204/204 files, 2860/2860 tests** |
| `npm test` (`node --test --test-concurrency=1 test/*.test.js`) | **PASS** | **363/363 tests across 17 suites（含全部 375px Chrome E2E）** |

---

## 2. Antigravity Swarm 已完成批次总览（Batch 1 – Batch 5）

| 批次 | 提交节点 / 缓存 | Legacy 行数变化 | 主要成果 |
|---|---|---|---|
| **Batch 1** | `93ccae3` (`v7.20`) | `33,536 → 32,132` (`−1,404`) | 修复 `notifyFrameworkState` 命名导出与双源话题桥（`fix-notify`）；抢救 `164` 资金划转、`229/230` WalletConnect（清除跨层 `privateKeyStr` 泄露）与 `162` 盘口/仓位薄壳适配 |
| **Batch 2** | `e248342` (`v7.21`) | `32,132 → 30,531` (`−1,601`) | 收口交接期全部 8 个半成品 worktree：`131` 闪兑动作描述符（`rescue-131`）、`150/151` 限价单与 DCL 调参（`rescue-limit`）、`080` 发送主流程与重复声明清理（`rescue-080`）、`163` 永续实时控制与票面 Preact 接线（`rescue-163`） |
| **Batch 3** | `7e79d41` (`v7.22`) | `30,531 → 27,827` (`−2,704`) | 下沉 4 大核心业务片：`161/161b` 永续 K 线画布/视口状态机、`235` DApp 浏览器流、`040` 多链余额同步流、`180` NEAR 访问密钥流（密钥派生独立落盘 `chains/near/keys-ops.mjs`） |
| **Batch 4** | `8717fee` (`v7.23`) | `27,827 → 23,044` (`−4,783`) | 下沉全链路闪兑与核心钱包流程：`120/121/122` 六段式闪兑执行器、`100/101/110/130` 闪兑目录/报价/订单控制器、`060/061` 代币详情、`020/030` 引导与导航流 |
| **Batch 5** | `95b3ecf`、`f01925b`、`8e151aa`、`72f7db5` + 收口提交 (`v7.24`) | `23,044 → 15,062` (`−7,982`) | `chain-contracts` NEAR 7 片迁 `chains/near/*`、EVM/Solana/RPC/Gas 7 片迁 `chains/{evm,solana,shared}/*`；`near-intents` 9 片拆为 12 个 `domain/swap/intents-*.mjs`；`ui-controller` 尾片 `170/169/160/140/231/200/190/115` 迁 Domain 控制器；同步修复浏览器加载时序、Perps spy 动态桥接、Mining `ensureMiningProLoaded` 与 Token Picker 桥 |

---

## 3. 四层当前规模与近红线文件清单

### 3.1 四层体量分布（截至 Batch 5 收口）

| 目录 | 文件数 | 总行数 | 说明 |
|---|---:|---:|---|
| `src/app/` | 58 | 11,230 | UI / Preact 组件、视图、弹窗、i18n 词典与主框架入口 |
| `src/domain/` | 203 | 43,121 | 全部业务编排、交易状态机、报价/限价/永续/质押/DApp/WC/Intents 控制器 |
| `src/chains/` | 85 | 15,253 | NEAR / EVM / Solana / Pearl / Bitcoin 链适配器与唯一私钥签名边界 |
| `src/infra/` | 60 | 10,977 | BIP39/Crypto、RPC 池、价格与代币目录、Hyperliquid WS、WalletConnect SDK、安全存储 |
| `src/parts/` | 78 (76 `.part.js` + 2 `.part.html`) | 15,118 (15,062 + 56) | **仅剩薄 IIFE 适配壳、全局状态/i18n DOM 扫描器、入口装配与桥接出口** |

> 临时 `publishExecutionBridge(...)` 调用总数当前为 **62 处**，这是 F4 阶段拆 IIFE 后统一删除的对象。

### 3.2 近 600 行硬上限文件（Hermes 新增逻辑时严禁直接追加，必须拆新文件）

- `src/app/sheets/ToolsAndChainSheets.jsx`：**645 行**（特批豁免，上限 665，建议在 F4 前顺手拆分）
- `src/app/main.jsx`：**599 行**（硬上限 600！只剩 1 行余量；F2/F4 给 `main` 挂载新桥或重构时务必抽模块）
- `src/domain/swap/confidential.mjs`：**598 行**（硬上限 600）
- `src/chains/near/keys.mjs`：**593 行**（硬上限 600；此前 Batch 3 已将新增 NEAR 密钥操作拆到 `keys-ops.mjs`）
- `src/infra/prices.mjs`：**574 行** / `src/chains/near/ref-dex.mjs`：**570 行**

---

## 4. `src/parts/` 剩余清单（15,062 行 `.part.js`）

大部分业务与链逻辑已在 Batch 1–5 迁空，剩余分片结构如下：

1. **`state/`（3 片 / 1,595 行）— F2 核心迁出目标**：
   - `000-store.part.js` (493L)：全局 `NearCAState` 对象、`initState`、持久化迁移、钱包增删改查状态同步、主题发布
   - `010-i18n-dict.part.js` (211L)：桥接 `src/app/i18n/dict.mjs`（词典主数据已在 UI 层）
   - `020-i18n-render.part.js` (891L)：`applyLanguage()` 全局 `[data-i18n]` DOM 扫描器与语言回调队列
2. **`ui-controller/`（43 片 / 10,003 行）**：
   - 重型核心壳：`240-lifecycle.part.js` (1,021L，事件绑定/初始化/`window.NearCAUI` 出口)、`010-security.part.js` (710L，Vault 锁屏/生物识别/导出密钥弹窗)、`000-core.part.js` (536L，DOM helper/sheet 管理/懒加载器)
   - 中等残留粘合层：`080-send.part.js` (552L)、`150-limit-orders-core.part.js` (473L)、`164-perps-funding.part.js` (396L)、`162-perps-orderbook.part.js` (393L)、`151-limit-orders-ui.part.js` (380L)、`180-near-keys.part.js` (348L)、`230-walletconnect.part.js` (325L)、`040-balance-sync.part.js` (308L)、`235-dapp-browser.part.js` (279L)、`229-walletconnect-core.part.js` (274L)、`120-swap-execute-core.part.js` (321L) 等
   - 其余 29 片均在 19~236 行，基本已是纯 `get*Domain()` / `NearCAFramework` 薄转发壳。
3. **`chain-contracts/`（18 片 / 2,502 行）**：绝大多数函数已转发到 `src/chains/*`，只保留同作用域跨函数互调与 `NearCAContracts` IIFE 出口（`040-solana` 328L、`060-bitcoin` 296L、`070-evm` 217L、`050-pearl` 206L 等）。
4. **`near-intents/`（10 片 / 857 行）**：纯 `NearCAIntents` 薄代理，可随 F4 直接用 ESM import 替代。
5. **`crypto-engine/`（1 片 / 40 行）** & **`token-registry/`（1 片 / 65 行）**：纯转发壳，F4 直接淘汰。
6. **`index-html/`（2 片 / 56 行）**：HTML 壳 `<div id="app-root"></div>` 与 12 个 `<script defer>` 清单；F4 时转为单一 Vite 入口 `index.html`。

---

## 5. 给 Hermes 的剩余两阶段施工路线（F2 → F4）

> 建议按 `docs/MIGRATION_FINALE.md` 与 `docs/REFACTOR_PLAN.md` §5 顺序推进，**每一步保持独立验证通过 + 本地 commit**。

### Phase F2 · 核心壳、`state/` 与安全会话收口（预计 2–3 批）
1. **迁移 `src/parts/state/`（3 片 / 1,595 行）**：
   - 将状态 store（`000-store`）拆入 `src/domain/wallet/store.mjs`（持久化、`localStorage`/`Storage` 适配端口注入）与 `src/app/store/`；
   - 将 `applyLanguage`（`020-i18n-render`）收口到 `src/app/i18n/` 并由 Preact 响应 `lang` 主题，逐步清理静态 HTML 依赖（注意 `test/95-i18n-apply-e2e.test.js` 对 `[data-i18n]` 属性与动态视图回调的契约）；
   - **`t_d812516d` 参考提示**：`.worktrees/t_d812516d` 里有一个早于 Batch 1（落后 165 个 commit）的未合入实验文件 `src/domain/wallet/secret-session.mjs`（为浏览器/PWA 回退模式隔离助记词/私钥内存闭包）。**切勿直接 merge 该旧分支**；在重构 `010-security.part.js` 与 `000-store.part.js` 时可按需读取其设计思路重新实现并补全真实单测。
2. **迁出剩余薄壳中的残留逻辑**：
   - 重头戏是 `010-security.part.js` (710L)、`080-send.part.js` (552L)、`150/151` 限价剩余粘合层、`162/164` 永续适配器与 `240-lifecycle.part.js` (1,021L) 中的应用初始化/事件委派（`src/app/lifecycle/` + `src/domain/wallet/app-bootstrap.mjs`）。
   - 注意 `010-security` **严禁自建 6 位 PIN/密码弹窗**（`AGENTS.md §9` 红线：仅使用设备原生生物识别/系统锁屏 + Vault 加密）。

### Phase F4 · 拆除 `src/parts/`、62 处桥与旧构建（终局切换，见 `docs/MIGRATION_FINALE.md`）
1. **去掉 `src/parts/*.js` 与 IIFE 桥接**：
   - 将 `NearCACrypto` / `NearCATokens` / `NearCAIntents` / `NearCAContracts` / `NearCAState` / `NearCAUI` 与 62 处 `publishExecutionBridge(...)` 全部替换为标准 ESM `import`。
   - 统一 `dapp-browser`、`limit-orders`、`hyperliquid-perps`（若尚未并入 ESM 图谱）也接入单一模块图，注意保留按需动态 `import()` 懒加载（Perps / Staking / Mining / DApp / WalletConnect / QR）。
2. **改写单一 Vite 构建**：
   - 根 `index.html` 直接由 Vite 托管唯一入口 `src/app/main.jsx`（或按 `REFACTOR_PLAN` 转 TypeScript 后 `src/main.ts`）；
   - 淘汰 `scripts/build-parts.js`、`scripts/build-infra.js`、`scripts/build-jsqr.js` 及旧拼装产物（`src/{crypto-engine,token-registry,near-intents,chain-contracts,state,ui-controller,infra,framework-ui,jsqr-lazy}.js`）。
   - 更新 `scripts/sync-assets.js`：从单一 Vite `dist/` 输出同步到 `android/app/src/main/assets/public/` 与 `ios/App/App/public/`，并自动生成 SW 缓存版本（不再手工改 7 处 `?v=`）。
3. **清理与重接测试**：
   - 调整 `test/helpers.js` 从 `vm` 加载旧拼接 JS 改为直接 import 真实模块；
   - 替换/删除只验证旧拼接机制的测试（如 `test/08-build-parts.test.js` 等，保持等价行为测试覆盖不变）；
   - 更新 `docs/ARCHITECTURE.md`、`docs/REFACTOR_PLAN.md`、`docs/DECISIONS.md` 与 `AGENTS.md`。

---

## 6. Hermes 必知踩坑与环境红线

1. **Windows `node_modules` Junction 陷阱（极高危！）**：
   - 使用 worktree / share 工作区时，先确认 worktree 内的 `node_modules` 是否为目录联接点（Junction）。删除任何 worktree 目录前，**务必先执行 `cmd /c rmdir "<worktree>\node_modules"`** 解除联接，再用 `git worktree remove --force` 或删除目录，**否则递归删除会穿透把主仓库 `E:\vscode\near-ca-wallet\node_modules` 清空！**
2. **现存 Worktree 处理清单**：
   - `.worktrees/subagent-sa-0-*` .. `subagent-sa-7-*` 全部 8 个遗留交接 worktree 已在 Batch 1–2 完成抢救合入；`.worktrees/` 下还有若干未注销旧目录与 `t_6b6ab064` / `t_d812516d` / `t_dbc3819f`。Hermes 如需清理，先按第 1 条检查 `node_modules` junction，再清理（`t_d812516d` 若还没参照其 `secret-session.mjs` 设计，可先留到 F2）。
3. **浏览器脚本顺序与惰性桥**：
   - 在 F4 拆掉多 `<script defer>` 之前，`src/chain-contracts.js` 与 `src/state.js` 都会**先于** `src/framework-ui.js` 执行；任何顶层立即求值代码都不得假设 `globalThis.NearCAExecution.*` / `NearCAFramework` 在文件加载瞬间已经就绪（Batch 5 收口已修好 `000-config-evm-chains.part.js`）。
4. **`test/28-swarm-audit-fixes.test.js` 与测试红线**：
   - `src/parts/ui-controller/` 与 `src/app/` 内**严禁出现 `广播` 或 `上链` 字样（连注释也不行）**；
   - 保持 `check:ui-globals` 只减不增（当前 `11` 文件 / `24` 引用）；
   - 严禁修改 `package.json` 依赖或使用非授权测试断言退让；
   - Windows PowerShell 5.1 不支持 `&&`，串联命令用 `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`。
5. **Git 纪律**：
   - 仅做本地 `git commit` 留存节点；**严禁主动执行 `git push`、合并到 `main` 或删除主分支**，等待用户明确验收指令。
