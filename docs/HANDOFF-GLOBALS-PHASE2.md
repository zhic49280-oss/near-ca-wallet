# Nexus Wallet · 旧全局退役与 Loader 消灭阶段交接文档

> 生成时间：2026-12-03 01:02 · 分支：`refactor/layered-architecture`
> 前序交接文档：`docs/HANDOFF-L3-GLOBALS.md`

---

## 1. 当前总体进度

| 阶段 / 任务 | 状态 | 说明（截至 `31d5775`） |
|---|---|---|
| **任务二：消灭两个 loader** | **代码层已完成** | `src/app/store/src-module-loader.mjs`（`12b5eb3`）与 `src/infra/src-loader.mjs`（`ed5f914`）已删除；15 个调用点全部改为端口必填（缺失抛 `*_PORT_REQUIRED`）。仅剩 `src/app/composition/contracts-ports.mjs:3` 注释里有一个 `loadSrcModule` 字样待顺手删去。 |
| **任务一 Step 1：`legacy-globals.mjs` 读端静态化** | **已完成** | `055589e` 已将 `store/{hub-wiring,lifecycle,navigation-host,onboarding-host,earn-wiring,intents}.mjs` 全部改为静态 import 或 `host-ports.mjs` 端口；`src/` 内已无 `legacy-globals.mjs` 调用方（文件本身留待 Step 3 随写端一并删除）。 |
| **任务一 Step 2A：Vitest 单元测试（`test/unit/`）** | **主体完成（56/65 文件清零）** | Batch 1A/1B/1C/1D 已合并（`540fab9`、`7c3b992`、`98a5b9e`、`e7f3116`）；最近一次主仓 `npx vitest run`（`e7f3116` 后）**260 文件 / 3,491 例全部通过**。`test/unit/` 仅剩 9 个文件含少量 `NearCA` 依赖 `src/` 补端口或 Step 3 写端删除。 |
| **任务一 Step 2B：浏览器 E2E（17 文件）** | **14/17 已完成并实测通过** | 新增 `src/app/composition/test-hooks.mjs`（`50c5d42`，暴露 `window.__TEST_HOOKS__`）。Batch 3A（`65ea918`，8 文件 40 例）与 Batch 3B（`0b15e0d`，6 文件 16 例）均已跑通真实 Chrome E2E 并合并。仅剩 3 个需要活 spy 端口的 E2E：`96-swap-orders`、`96-walletconnect`、`97-framework-state-topic`。 |
| **任务一 Step 2C：Node 回归（`test/*.test.js`）** | **未集中迁移** | 仍有 `test/helpers.js`、`test/fixtures/legacy-exports-baseline.json` 与 19 个 `test/*.test.js` 含 `NearCA*`（`test/06`、`27`、`32`、`34`、`37` 已先补入 `installContractsDomainPorts` / `ethers` 端口，但部分仍留有 `NearCA*` spy）。 |
| **任务一 Step 3：`src/` 剩余读端 + 8 处写端退役** | **进行中（未合入）** | `store-ports-wire` 与 `chains-ports-wire` 两个 swarm worker 正在各自 share worktree 处理 `src/` 剩余 `NearCA*` 读端；8 处写端发布尚未删除。 |
| **任务一 Step 4：`ui-globals` 基线清零与全量验收** | **未开始** | 待 Step 2C + 剩余 3 E2E + Step 3 完成后执行。 |

---

## 2. 已合入主仓的关键提交（`refactor/layered-architecture`）

按时间倒序（最新 `31d5775`）：
1. `31d5775` / `65ea918`：E2E Batch 3A（`34-near-keys`、`39-dapp-browser`、`90-browser-e2e`、`91-perps-chart`、`92-limit-orders`、`92-near-storage`、`93-token-detail`、`94-wallet-pages`）迁至 `window.__TEST_HOOKS__`（40/40 通过）。
2. `84309e8` / `0b15e0d`：E2E Batch 3B（`95-i18n-apply`、`95-i18n-dict`、`96-limit-form`、`96-perp-funding-panel`、`96-perps-trade`、`96-send-form`）迁至 `window.__TEST_HOOKS__`（16/16 通过）。
3. `5059db0` / `e7f3116`：Vitest Batch 1D（18 文件，257/257 通过）。
4. `973b630` / `50c5d42`：新增 `src/app/composition/test-hooks.mjs` 并在 `src/app/composition/index.mjs` 挂载 `window.__TEST_HOOKS__`。
5. `9dc45a7` / `98a5b9e`：Vitest Batch 1C（13 文件，92/92 通过）。
6. `540fab9`：Vitest Batch 1A（16 文件，188/188 通过）。
7. `7c3b992`：Vitest Batch 1B（18 文件，366/366 通过）。
8. `ed5f914`：删除 `src/infra/src-loader.mjs`。
9. `12b5eb3`：删除 `src/app/store/src-module-loader.mjs`，`src/app/` 全部改为必填端口（`BALANCE_FANOUT_PORT_REQUIRED` / `NEAR_KEYS_OPS_PORT_REQUIRED` / `SOLANA_RENT_PORT_REQUIRED` / `ETHERS_PORT_REQUIRED`）。
10. `512e423`：`src/chains/` 6 处 `loadSrcModule` / `loadEthersUmd` 改为必填端口（`*_PORT_REQUIRED`），新增 `src/app/composition/contracts-ports.mjs`。
11. `055589e`：`src/app/store/` 6 个调用方移除 `legacy-globals.mjs` 读端，新增 `src/app/composition/platform-ports.mjs` 与 `host-ports.mjs` `mountPanel`。

---

## 3. 挂起分支现场（已安全保存并清理 worktree）

两个并行 worker 的成果已分别保存为本地分支（原 worktree 已停机清理，防止额度耗尽空转）：
1. **分支 `wip/chains-ports-wire`（`dc87abf554437efd95901610fec49bb1a82eab49`）**
   - **已完成并通过校验**：21 个 `src/chains/**` 文件已清零 `NearCA*` 读端（`check:deps`/`check:file-size`/`npm run build` 全过）。之所以暂未合入 `refactor/layered-architecture`，是因为依赖 `contracts-ports.mjs` 补齐 `earn`、`intents`、`send`、`nearStorageTools` 端口（否则 `earn-limit-wiring.spec.mjs` 与 `legacy-shells.spec.mjs` 会报红）。
   - 另提醒：`dapp-browser.mjs` 需向 `ctx` 传递 `recordWalletActivity`（或 `recordActivity`）。
2. **分支 `wip/store-ports-wire`（`7e78aa48dd190feeb5367877b7cf8e48fab677d7`，WIP 快照）**
   - **未验证 WIP 快照**：包含 29 个修改/新增文件（`src/app/{composition,store}/**`、`src/domain/{perps,swap}/**`、`src/infra/{token-icons,walletconnect/module-bridge}.mjs`），覆盖 `contracts-ports.mjs`、`platform-ports.mjs`、`state-core.mjs`、`state-surface.mjs`、`core-host.mjs`、`swap-orders.mjs` 等端口接线。合入前需检视 diff 并跑 `check:deps` + `npm run build` + `npx vitest run` 验证（注意该快照同时包含了 `e2e-hooks` 之后的 `test-hooks.mjs` 与 `contracts-ports.mjs`）。

> **清理提醒（AGENTS §11）**：任何时候删除 worktree 前，必须先 `cmd /c rmdir <worktree>\node_modules` 解除 junction 链接，再清理目录，严禁直接递归删除。

---

## 4. 剩余待办清单（按 `rg -c "NearCA" test/` 实测：33 个测试相关文件）

### 4.1 `src/` 侧仍需补的端口与清理
1. **`src/app/`、`src/domain/`、`src/infra/` 剩余 `NearCA*` 读端**（原由 `store-ports-wire` 负责）：
   - `src/app/store/state-core.mjs`：通过 `registerTopicNotifier` / `legacyHostPort('testHooks.notifyFrameworkState')` / `legacyHostPort('testHooks.topics')` / `useWalletStore` 解析主题广播（支撑 `test/97`、`store-emit-topic`、`state-store-migration`）。
   - `src/app/store/state-surface.mjs`：改用 ESM 导入 + `legacyHostPort('platform.*')`（`platform.tokens`、`platform.contracts`、`platform.intents`、`platform.infra`、`platform.crypto`）。
   - `src/app/store/core-host.mjs`：增加 `setCoreHostPorts` / `platform.tokens` / `platform.contracts` 端口（支撑 `ui-store-globals`）。
   - `src/app/store/swap-orders.mjs`：`fetchSwapOrderStatus` 优先走 `legacyHostPort('testHooks.intents')?.fetchSwapOrderStatus`（支撑 `test/96-swap-orders`）。
   - `src/app/store/lifecycle.mjs`：删除未使用的 `requireDomainModule`。
   - `src/app/composition/contracts-ports.mjs`：补齐 `earn`、`send`、`nearStorageTools`、`infra`、`crypto`、`tokens`、`intents`、`state`、`ui` 端口；删除第 3 行注释里的 `loadSrcModule` 字样（确保 `grep -rn "loadSrcModule\|loadEthersUmd" src` = 0）。
   - `src/infra/token-icons.mjs`、`src/infra/walletconnect/module-bridge.mjs`、`src/domain/swap/{catalog,quote,intents-*}`、`src/domain/perps/hl-service.mjs` 移除 `NearCA*` 读取。
2. **`src/chains/` 剩余 `NearCA*` 读端**（在 `swarm-chains-ports-wire-1c031d2f` 基础上收尾）：
   - 完成 `near/{contracts,refdex-contracts,staking-contracts,storage-contracts}-host.mjs`、`shared/dapp-request-core.mjs`、`evm/dapp-request.mjs`、`hyperliquid/{transport,signing}.mjs`、`pearl/mining-address.mjs`。

### 4.2 剩余测试迁移（共 32 个含 `NearCA` 的 `test/` 文件）
1. **剩余 3 个浏览器 E2E**（在 `state-core` / `swap-orders` / `wc-host` 接好 `testHooks` 活 spy 端口后迁至 `window.__TEST_HOOKS__`）：
   - `test/96-swap-orders-preact-e2e.test.js`（13 行）
   - `test/96-walletconnect-preact-e2e.test.js`（20 行）
   - `test/97-framework-state-topic-e2e.test.js`（10 行）
2. **剩余 9 个 `test/unit/*.spec.mjs` 残留**：
   - `earn-limit-wiring.spec.mjs`（8 行：`earn` 半段需 `staking-contracts-host` 支持 `rt.getDomainPort('earn')`）
   - `state-store-migration.spec.mjs`（24 行）& `store-emit-topic.spec.mjs`（12 行）& `ui-store-globals.spec.mjs`（2 行）
   - `navigation-state.spec.mjs`（2 行）、`security-shell.spec.mjs`（3 行）、`nearca-ui-surface.spec.mjs`（1 行）
   - `infra-crypto-surface.spec.mjs`（5 行，随 `src/infra/crypto/surface.mjs` 退役一并处理）
   - `legacy-shells.spec.mjs`（6 行，消费 `test/fixtures/legacy-exports-baseline.json`，随写端退役一并转换/退场）
   - 另：`test/unit/state-publish.spec.mjs:40` 有一行自等断言 `expect(stateSurface.state).toBe(stateSurface.state)`（verifier 在 `#28` 指出），需替换为真实单例身份断言（如对比两次读取或 `createStatePublish` 绑定对象）。
3. **Node 回归（Group 2，21 文件）**：
   - 共享：`test/helpers.js`（4 行，移除对 `globalThis.NearCAFramework` 的 22 项注入，改导出 ESM/端口夹具）、`test/fixtures/legacy-exports-baseline.json`（2 行）。
   - 19 个 `test/*.test.js`：`07-v6.11-plus`（12）、`09-swap-followup-fix`（3）、`10-dapp-safety-fix`（3）、`10-phase2-swap-recovery`（1）、`12-framework-and-build`（2）、`13-m1-core-send-api`（2）、`15-m3-perps-earn`（1）、`19-framework-core`（13）、`27-deep-audit-fixes`（4）、`28-swarm-audit-fixes`（3）、`30-gas-precision-p2`（4）、`32-evm-transfer-legacy-wiring`（5）、`33-solana-transfer-legacy-wiring`（6）、`33-utxo-transfer-legacy-wiring`（2）、`34-evm-call-legacy-wiring`（3）、`35-swap-exec-delegation`（8）、`36-perps-domain-delegation`（13）、`36-solana-chains-delegation`（3）、`37-rpcgas-delegation`（2）。

### 4.3 Step 3 & Step 4（全局写端彻底退役与收尾验收）
1. 删除 `src/app/store/legacy-globals.mjs`、`src/infra/crypto/surface.mjs`（无测试引用后）以及 8 处写端发布：
   - `src/app/composition/nearca-ui.mjs`（保留 `globalHandlers` / `NearCAUI` 或仅导出给 `index.mjs`、`legacySurface` 去 `NearCA*` 全局读取）
   - `src/app/composition/limit-orders-global.mjs`
   - `src/app/main.jsx`
   - `src/app/store/intents.mjs`
   - `src/app/store/state-surface.mjs`
   - `src/app/store/hyperliquid.mjs`
   - `src/chains/shared/contracts-surface.mjs`
   - `src/chains/shared/contracts-runtime.mjs`
2. 执行 `node scripts/check-ui-globals.js --write-baseline`，确认 `docs/ui-globals-baseline.json` 清零。
3. 修复 `src/app/store/state-publish.spec.mjs:40` 顺带问题；清理活跃/残留 worktree（先拆 `node_modules` junction，再 `npm run clean:dev`）。
4. 跑全量验收（`AGENTS.md` / 交接标准）：
   - `npm run build && npx vitest run && npm test && npm run check` 全绿（注意基线中 `test/34-near-keys-preact-e2e.test.js` 在并发高负载下偶发 3000ms 超时，若遇到先抓栈确认原因再排查）
   - `grep -rn "loadSrcModule\|loadEthersUmd" src` = 0
   - `grep -rn "NearCA" src/app src/domain src/chains src/infra` 接近 0（仅允许类名/规范注释/错误脱敏正则）

---

## 5. 给下一位接手者的提示词（直接复制）

```
你现在接手 Nexus Wallet 仓库 E:\vscode\near-ca-wallet（分支 refactor/layered-architecture）。

先读这三份，按顺序：
1. docs/HANDOFF-GLOBALS-PHASE2.md  ← 当前最新进度与剩余清单（重点看 §1, §3, §4）
2. docs/HANDOFF-L3-GLOBALS.md      ← 原交接约束与踩坑（§5, §6）
3. AGENTS.md                       ← 项目红线（§10 分层、§11 磁盘、§12 当前架构）

先确认当前基线与工作区状态：
  git status -sb
  git worktree list
  npm run build && npx vitest run && npm run check:deps && npm run check:ui-globals

然后按以下顺序收尾（每步独立 worktree + node_modules junction，不 push、不合并 main、不放宽断言）：
1. 检视并合入已保存的两个本地分支（注意先看 diff 并补齐/验证，避免重复劳动）：
   - `wip/chains-ports-wire`（`dc87abf5`：`src/chains/**` 21 文件 `NearCA*` 读端已清零）
   - `wip/store-ports-wire`（`7e78aa48`：`src/app/`+`src/domain/`+`src/infra/` 29 文件 WIP 快照，需检查并跑通 `check:deps` + `npm run build` + `npx vitest run`）
2. 迁移最后 3 个浏览器 E2E（`96-swap-orders`, `96-walletconnect`, `97-framework-state-topic`）到 `window.__TEST_HOOKS__`，并清理剩余 9 个 `test/unit/*.spec.mjs` 残留（含修复 `state-publish.spec.mjs:40` 自等断言）。
3. 迁移 `test/helpers.js` + `test/*.test.js`（Group 2 共 19 个 Node 测试）摆脱 `NearCA*` 全局注入。
4. 删除 `src/app/store/legacy-globals.mjs` 与 8 个写端文件的 `NearCA*` 全局发布，清理 `contracts-ports.mjs:3` 注释的 `loadSrcModule` 字样，运行 `node scripts/check-ui-globals.js --write-baseline` 把 `docs/ui-globals-baseline.json` 清零。
5. 全量验收：`npm run build && npx vitest run && npm test && npm run check` 全绿，`grep -rn "loadSrcModule\|loadEthersUmd" src` 为 0，`grep -rn "NearCA" src/app src/domain src/chains src/infra` 接近 0。
```
