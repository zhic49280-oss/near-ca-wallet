# 分层重构计划与诊断记录

> 本文件记录 2026-11-29 的诊断结论与迁移计划。任何 AI 或开发者在做架构相关改动前必须先读本文件。
> 工作分支：`refactor/layered-architecture`（主线 `main` 不受影响，未经用户确认不得合并或推送）。

## 1. 背景：用户遇到的问题

1. 每次修改后，不是出现全新 bug，就是旧 bug 没有修好。
2. AI 经常把逻辑写进前端，好像是为开发者自己服务，而这是给终端客户用的钱包。
3. 项目开始时没有提到框架，后来只给 UI 加了框架。
4. 测试每次都全部通过，但实际使用中仍有大量问题。

## 2. 目标架构（四层）

| 层 | 目录 | 职责 | 禁止 |
| --- | --- | --- | --- |
| 表现层 UI | `src/app/` | 只负责长什么样：卡片布局、K 线图、动画交互 | 不得接触私钥；不得直接发链上请求；不得直接 import 链适配器或 infra |
| 状态与业务层 Domain | `src/domain/`（待建） | 多链资产聚合、交易生命周期（待签名→签名中→已广播→成功/失败）、把杂乱数据整理成 UI 可直接用的格式 | 不得依赖 UI；不得直接调用具体链 SDK |
| 链抽象适配层 Chain Adapter | `src/chains/`（待建） | 把 NEAR MPC 签名、各链（EVM/Solana/BTC/NEAR）交易构造、Gas Relayer 封装成统一接口 `ChainAdapter`；新增链只需加一个适配器 | 不得依赖 UI 和 domain |
| 基础设施层 Infra | `src/infra/`（待建） | 本地加密存储、多节点 RPC 池（故障自动切换）、行情 WebSocket 断线重连 | 不得依赖其他任何层 |

依赖方向只能是：`UI → Domain → Chains → Infra`，禁止反向和跨层。

## 3. 现状诊断（2026-11-29，已核实）

- 只有表现层是真正的框架（Vite + Preact，位于 `src/app/`）。
- 业务逻辑在 `src/parts/` 的 100+ 分片中，由 `scripts/build-parts.js` 拼成全局脚本：`ui-controller.js` 约 1.2MB、`chain-contracts.js` 约 500KB、`near-intents.js` 约 230KB 等。
  - 名叫 `ui-controller` 的文件同时包含发送、兑换、永续、签名执行、WalletConnect、锁屏，视图、业务、链调用混在一起，没有边界。
  - 依赖全局对象（`NearCAUI`、`NearCAState`、`globalHandlers`），没有类型，也没有模块边界。
- 测试：`test/` 约 354 个用例中，有 1291 处是“读源码文件再检查是否包含某段文字”（`readFileSync` + `includes/match`）。这只能证明“代码里写着这句话”，不能证明“运行结果正确”。另有大量模拟网络响应，因此真实接口变化发现不了。唯一接近真实行为的是 `test/90-browser-e2e.test.js`。
- `AGENTS.md` 只有功能红线，没有分层与依赖规则，AI 因此不知道 UI 不能碰私钥和链请求。
- 基线：`npm test` 274 个用例全部通过（但见上一条，通过不等于正确）。

## 4. 迁移原则

1. **逐步迁移，不推倒重写**：每次只搬一小块，搬完立刻跑测试，钱包始终可用。
2. **一次只改一层**，每个独立步骤本地 `git commit` 一次，便于回退。
3. **修 bug 必须先写一个能复现的失败测试**，再修，修完变绿才算数。
4. **不写“读源码找文字”的测试**；新测试必须调用真实函数并检查结果，关键逻辑用已知正确答案对照。
5. **未经用户确认不得 `git push`，不得合并到 `main`，不得新增框架或依赖**。
6. 保留 `AGENTS.md` 里原有的安全红线与产品定型决定。

## 4.1 已完成的实际修复（记录）

- 2026-11-29 修复 WalletConnect 钱包图标：`icons` 原指向 `near.org/favicon.ico`，DApp 加载失败后显示文字图标；改为本仓库 `assets/nexus-logo-192.png` / `512.png` 的 GitHub raw 公网链接（须保证仓库公开、文件在 `main` 分支上）。缓存版本升至 6.99，并新增 `test/unit/walletconnect-metadata.spec.mjs`。

## 5. 路线图：从现状到终局（完整）

> 终局形态见 `docs/ARCHITECTURE.md` §1。每个阶段都有“出口标准”，没达到不进入下一阶段。顺序固定：先立边界与护栏，再自底向上搬代码，最后换构建、拆掉分片。

### 阶段 0：记录与规则 ✅
- 分支 `refactor/layered-architecture`；计划、AGENTS.md 规则、DEVELOPMENT_GUIDE、DECISIONS。

### 阶段 1：工具与护栏 ✅
- `dependency-cruiser` 边界检查、Vitest、`npm run check`。

### 阶段 2：真实行为测试（持续进行）
- ✅ 助记词校验、EVM/Solana/BTC Taproot 地址派生（公开向量 + ethers 对照）、Ed25519 签名（RFC 8032）、WalletConnect 元数据
- ⬜ EVM / BTC / Solana **交易签名** 已知答案测试
- ⬜ 测试网小额转账冒烟脚本（发版前手动执行）
- ⬜ 旧“读源码找文字”测试逐个替换（保留 `90-browser-e2e` 与构建同步测试直到阶段 4）
- 出口标准：钱包最关键路径（创建/导入、派生、发送、签名、兑换下单）都有真实行为测试。

### 阶段 3：按层迁移（顺序固定）
**3a Infra（进行中）**
- ✅ `requestJson`、`RpcPool`（对冲、冷却、`fatal`、本地代理优先、共享冷却表），经 `src/infra.js` 桥接
- ✅ 5 处重复 `fetchJsonWithTimeout` → `requestJson`；Solana / EVM(2) / NEAR(2) 故障切换循环 → `RpcPool`；20 个特征测试
- ⬜ 剩余节点选择逻辑：`raceSolanaTokenRpc`、`_aggCooldownUntil`、`EVM_LOGS_FALLBACK_RPCS`、`mining-pro` RPC 网关
- ⬜ 统一重复工具：`safeRequire` / `getCryptoEngine` / `getTokenRegistry` / `t()` / `getLang()`
- ⬜ WebSocket 断线重连（`ui-controller/163-perps-trade`）
- ⬜ 本地加密存储（`localStorage` 分散在 20+ 个文件）
- 出口标准：旧分片里不再出现 `for (const url of …RPC…)`、`_xxxCooldownUntil`、`new WebSocket`、直接 `localStorage`。

**3b Chains**
- ⬜ 定义 `ChainAdapter` 接口与注册表
- ⬜ 按序迁移：EVM（`070-evm`、`071-evm-transfers`）→ Solana（`040-solana`）→ BTC（`060-bitcoin`）→ Pearl（`050-pearl`）→ NEAR（`080/090/120/130/135`）→ NEAR MPC 与 Gas Relayer
- 每条链：特征测试 → 适配器 → 薄封装替换 → 删除旧实现
- 出口标准：`chain-contracts` 分片清空；新增链只需新增一个适配器。

**3c Domain**
- ⬜ 交易生命周期状态机（待签名 → 签名中 → 已广播 → 成功/失败），非法转换抛错
- ⬜ 多链资产聚合、钱包管理
- ⬜ 业务服务：兑换（`near-intents`）、限价单（`limit-orders`）、永续（`hyperliquid-perps`）、质押、DApp（`dapp-browser`）、挖矿
- 出口标准：`near-intents`、`limit-orders`、`hyperliquid-perps`、`dapp-browser` 的业务代码迁入 `src/domain/`。

**3d UI**
- ⬜ `src/app/hooks/` 成为唯一取数入口；组件不再调用旧全局 `NearCAUI`
- ⬜ `src/parts/ui-controller/` 的 43 个分片逐个迁成组件 + Domain 调用，迁完一个删一个
- 出口标准：`ui-controller` 分片清空；UI 层不 import chains / infra（依赖检查已强制）。

### 阶段 4：换构建，拆掉分片与全局变量
- ⬜ 全部源码改为 ES 模块，Vite 一次构建，入口 `src/main.ts`
- ⬜ 按需拆分：永续 / 质押 / 挖矿 / DApp 浏览器 / WalletConnect / 二维码扫描懒加载
- ⬜ 删除 `scripts/build-parts.js`、`src/parts/`、`src/infra.js` 桥接、全局 `NearCA*`
- ⬜ 缓存版本改为构建自动生成（不再手工改 6 处）；`sync-assets` 只从 `dist/` 同步
- ⬜ 删除 `08-build-parts` 等只服务于旧构建的测试
- 出口标准：`src/` 内没有生成文件；任何源码文件 ≤ 600 行（脚本强制检查）；首屏 JS 体积低于迁移前并有记录。

### 阶段 5：类型、质量门禁、发布
- ⬜ 按层逐步迁移到 TypeScript（Infra → Chains → Domain → UI）
- ⬜ 加 ESLint 与“文件行数上限”门禁，纳入 `npm run check`
- ⬜ CI（`.github/workflows`）执行 `npm run check`，而不只是 `npm test`
- ⬜ 用户验收后，由用户决定是否合并 `main` 与推送

## 5.1 当前进度（每次完成一步都要更新这里）

- **当前所处阶段**：阶段 3a（Infra）后段（节点池/JSON-RPC executor 已收敛）+ 3b Chains（NEAR/EVM/Pearl/BTC/Solana）+ 3c Domain 指标；A 安全底座 native/dev 接入；阶段 2 并行进行。
- **最近完成（2026-11-30）**：
  - 新增 `src/infra/vault/*`：AES-256-GCM 信封加密、key provider、vault store（初始化/解锁/锁定/读写/销毁）、NativeVault JS 适配器、runtime 组合、旧明文迁移编排。
  - 新增 `src/domain/wallet/wallet-record.mjs`：public/secret 拆分、深度泄漏检查、旧数据迁移计划（纯函数）。
  - **A4 接入完成（native/dev 路径）**：启动检测 NativeVault 或 `near_ca_vault_dev=1`，先迁移旧明文到 vault 再 `initState()`；`NearCAState` 只保留 public，secret 解锁后合并；`010-security` 锁定/解锁走 `vault.lock()/unlock()`；迁移确认成功才删旧明文，失败回滚。
  - 新增 77 个真实行为测试（Vitest 142 全绿；旧 `node --test` 275 全绿）；新增 `scripts/legacy-inventory.js` 与 `docs/LEGACY_INVENTORY.md`（86 分片、49,981 行、1,542 个顶层定义）。
  - 新增护栏：`scripts/check-legacy-freeze.js`（`src/parts` 只减不增）、`scripts/check-ui-globals.js`（UI 对 `window.NearCA*` 的引用只减不增），已接入 `npm run check`。冻结基线独立为 `docs/legacy-freeze-baseline.json`，`npm run inventory` 不再自动改基线。
  - **C1 Contacts/Receive domain 抽取 v0**：`src/domain/contacts/contact-record.mjs`、`src/domain/wallet/receive-addresses.mjs`；旧分片只保留 UI 事件/渲染 glue，单元测试覆盖去重/删除/网络兼容/收款选项。
  - **C2 Send domain 抽取 v0**：`src/domain/send/send-asset.mjs`；资产分类、余额选择、Max sweep、Gas 计划进 Domain，`080-send` 由 1106 行降到 1068 行；签名/广播仍在旧 `082-send-execute`。
  - **C2 ChainAdapter v0**：`src/chains/base/chain-adapter.mjs` + `src/chains/legacy/contracts-adapter.mjs`；`dispatchOnChainSend` 的链路由进 Domain，`082-send-execute` 减少 32 行；适配器暂只暴露 `sendTransfer`，真实 build/sign/broadcast 仍由旧 contracts 执行。
  - **C2/C3 共享 fee-plan v0**：`src/domain/amounts/fee-plan.mjs`；金额截断、精确 raw 单位、Max spendable、Gas 抵扣模式进 Domain，`101-swap-catalog` 减少 152 行；Send/Swap/Limit/Perps 统一走该实现。
  - **C3 Swap domain 抽取 v0**：`src/domain/swap/price-impact.mjs`；5%/15% 阈值与无效输入处理进 Domain，`100-swap-state` 减少 6 行；报价/路由/执行仍在旧层。
  - **C3 Swap 执行计划 v1**：`src/domain/swap/execution.mjs`（目标链 Gas/ATA 预留、净值扣减、NEAR Hub/MPC Gas 前置校验、Gas buffer 计划、订单状态文案、后续交付判定全部进 Domain，状态/合约/i18n 由旧层注入）；旧 `100-swap-state` / `101-swap-catalog` / `130-swap-orders` 只留 delegate，`130-swap-orders` 的两个源码字符串断言改为真实行为断言；新增 29 个 Vitest（零/负余额、净值归零、Gas 不足、状态与后续交付边界）并通过 4 组变异验证测试有效；旧分片总量 49,802 行。
  - **C4 Earn domain 抽取 v0**：`src/domain/earn/pools.mjs`；池筛选/分类/锁仓费率/APY 文案进 Domain，`169-earn-helpers` 减少 35 行；Perps/Limit/DApp/WC 仍在旧层。
  - **C4 Earn 可用余额 v0**：`src/domain/earn/available.mjs`；Burrow/Aave/Token/Native 分支进 Domain，`169-earn-helpers` 再减少 21 行。
  - **C4 Perps domain 抽取 v0**：`src/domain/perps/format.mjs`；周期清洗、价格/USD 格式化、TP/SL 盈亏估算进 Domain，`160-perps-core` 减少 25 行；交易/下单/行情仍在旧层。
  - **C4 Limit domain 抽取 v0**：`src/domain/limit/price.mjs`；价格方向与显示价进 Domain，`150-limit-orders-core` 减少 2 行；DCL/Near 下单仍在旧层。
  - **C2-NEAR-01 NEAR 原生转账进 Chains**：新增 `src/chains/near/transfer.mjs`（Borsh 构建、Ed25519 签名、`broadcast_tx_commit`、超时后按 hash 轮询终态）+ `src/domain/send/near-native.mjs`；`080-near` 的 `signAndSendNearTransfer` 改为薄 delegate 并保留显式旧回退，分片减少 18 行；新增 162 行 Vitest。
  - **C2-EVM-02 EVM 原生/ERC-20 转账进 Chains**：新增 `src/chains/evm/transfer.mjs`（EIP-1559/legacy 字段、gas 决策、ERC-20 `transfer` calldata、本地私钥与 MPC 签名器（含复原地址校验）、广播、回执 revert/超时）+ `src/domain/send/evm-transfer.mjs`（签名方式选择）；`070-evm.executeEvmTransfer` 只保留校验/换算并注入 ethers/RPC/回执依赖，桥接缺失时显式走旧路径；`070-evm` 905 → 889 行；新增 25 个 Vitest、3 个真实 JSON-RPC mock 接线测试、E2E 21。
  - **C2-EVM-FIX-01 补齐 MPC 接线**：REVIEW-02 发现 C2-EVM-02 的 `chainsBridge` 漏注入 `requestMpcSignature`，导致无本地私钥的 MPC 钱包转账抛 `EVM_SIGNER_REQUIRED`；本次补回 `(req) => api.requestNearMpcChainSignature(req)`（参数与旧 `sendEvmMpcSignedTransaction` 一致），`070-evm` 891 行（仍低于基线 905），并新增 1 个真实 MPC 接线测试（真实 ethers 签名 → `big_r/s/recovery_id`，断言 from / txHash / unsignedHash / gas buffer）。
  - **C2-BTC-PRL-01 Pearl/Bitcoin 转账进 Chains**：新增 `src/chains/pearl/transfer.mjs`（P2TR 脚本、BIP-340 key-path 签名、选币/费率收敛、广播、可选轮询核验）、`src/chains/bitcoin/transfer.mjs`（BIP-86 P2TR、P2WPKH/P2PKH/P2SH 收款脚本、本地验签、广播）、`src/chains/utxo/{bytes,fee-plan}.mjs`（共享字节编码与手续费/找零规划）、`src/domain/send/{pearl,bitcoin}-transfer.mjs`（取 UTXO/费率 → 规划 → 构建 → 广播 → 核验）；旧 `050-pearl`/`060-bitcoin` 只保留节点请求、余额查询、钱包校验与 i18n 错误映射（407→208、479→342 行），旧分片总量 49,452 行；新增 3 个真实接线 `node --test`（真实签名 + 广播原始交易解析）、29 个 Vitest 与 E2E 22（真实 bundle namespace 形状 + 前置守卫）；变异验证：伪造签名、写死 hasChange 均使测试变红。
  - **C3-SWAP-EXEC Swap 执行切片（110/120/121/122 → Domain）**：新增 `src/domain/swap/{quote-select,quote-view,preflight,stage-amount,route-plan,recovery,origin-deposit}.mjs`（报价选择与校验、路由比较、跨链执行计划/阶段金额、Gas 与 ATA 预留判定、净值与滑点边界、订单状态/失败恢复载荷、源链转出路径），全部纯函数 + 依赖注入，不 import UI/Chains/Infra，签名私钥不进 Domain；旧分片只留薄 delegate（`getSwapPlanDomain()` 优先 `NearCAFramework`，Node 下 `safeRequire`，缺失时旧实现 + `console.warn` 一次）。`110` 618→597、`120` 1110→1069、`121` 600→546、`122` 867→855（合计 -128 行，legacy 49,455→49,134）；新增 63 个 Vitest（含真实私钥 + mock RPC 的 EIP-1559 swap 端到端：`from`/`to`/`data`/`value`/gas buffer 与签名复原）+ `test/35-swap-exec-delegation.test.js` 真实接线（Domain 优先调用、缺失时回退留痕、在途多段订单零网络请求）；3 组变异（阶段零增量放行、滑点阈值 300→250、净值不扣 Gas 预留）分别 1/1/2 红。
  - **C3-SWAP-EXEC-02 Swap 执行残部（120/121/122 → Domain，2026-12-01，wt/k-swapexec2）**：新增 `src/domain/swap/exec-sequence.mjs`（路由→阶段序列：智能路由固定 `origin_dex→bridge_in→near_swap→bridge_out→dest_dex`，Arc/PRL/中继路由各自有序阶段与依赖；阶段顺序错乱/未知阶段在发网络前抛 `SWAP_STAGE_OUT_OF_ORDER`/`SWAP_STAGE_UNSUPPORTED`；`createSwapExecJournal` 记录 active/done/error，拒绝已完成阶段重放（`SWAP_STAGE_REPLAY`）、跳段（`SWAP_STAGE_OUT_OF_ORDER`）与失败后继续（`SWAP_STAGE_BLOCKED_AFTER_ABORT`）；`planStageSweep` 把阶段增量截断到预期并保证 `发送 + 留存 = 预期`，`reconcileStageConservation` 判超额/无效）与 `src/domain/swap/exec-order.mjs`（pending→sending→done/failed/refund 状态机、非法推进抛 `SWAP_ORDER_ILLEGAL_TRANSITION`、`decideSwapOrderPolling` 终态/无充值地址/后续交付失败停止轮询）。旧分片只留 DOM/stepper/i18n 与实际链上调用：`advanceStep` 先过 Domain 日志，catch 记录中止点，15 处 `startOrderStatusPolling()` 换成 Domain 轮询判定，订单载荷统一走 `buildSwapOrder`/`buildSwapFollowUpFailure`，目标链 DEX 后续载荷去重到 `buildDestDexFollowUp`。`120` 1069→1064、`121` 546→511、`122` 855→832（合计 -63，只减不增），legacy 48,249→48,186；新增 3 个 Vitest 文件 25 例（多段顺序/中止/不重放/终态轮询/金额守恒）+ E2E 24（真实 bundle：`NearCAExecution.swapExec` 取到同一实现并现场验证重放拒绝、终态停轮询）。4 组变异（调换智能路由段序 5 红、去掉重放保护 2 红、放宽终态 5 红、去掉金额守恒上限 1 红）均还原。**发现的既有缺陷（未在本卡修）**：`main.jsx` 的 `...swapPlanDomain` 在打包后未把 Domain 导出挂到 `window.NearCAFramework`（浏览器里 swap 的 `getSwapPlanDomain()` 一直走旧回退并 `console.warn`）；本卡改用 `NearCAExecution.swapExec` 过渡桥接，`src/app/main.jsx` 在禁止触碰清单内，需后续卡修复。
  - **C2-SOL-01 Solana 原生/SPL 转账进 Chains**：新增 `src/chains/solana/transfer.mjs`（base58 / compact-u16 / u32-u64、SystemProgram::Transfer、SPL TransferChecked、ATA CreateIdempotent、`compileSolanaMessage`、ATA PDA 派生、本地 seed 与 NEAR MPC 签名器、`sendSolanaTransaction` 广播+确认）+ `src/domain/send/solana-transfer.mjs`（金额换算、mint 精度/Token Program 解析、ATA 租金与手续费前置校验、签名方式选择、`createSolanaTransferHandlers` 过渡接线）；`040-solana` 两个 execute 函数改为薄 delegate（注入 RPC/签名引擎/MPC/余额校验），contracts-adapter 的 sol 分支优先走 Domain 处理器、缺 `callSolanaRpc` 时显式回退旧函数；`040-solana` 1,184 → 1,025 行，新增 26 个 Vitest + 4 个真实 JSON-RPC mock 接线测试 + E2E 22，3 组变异（opcode 12→11、SOL 精度 9→8、移除 dispatch 接线）均变红。
  - 新增 `NativeVaultPlugin.java` / `NativeVaultPlugin.swift`（Android Keystore + BiometricPrompt.CryptoObject / iOS Keychain + SecAccessControl），`MainActivity` / `MainViewController` 已注册；两个 workflow 已加入原生文件拷贝，并把 CI 测试改为 `npm run check`。
  - **GitHub Actions 编译验证通过**：Android run `46368046108`、iOS run `46368710173`（iOS 首次失败是 feature branch 上 release 脚本 rebase main 的冲突，已修复为先判断 `GITHUB_REF_NAME=main` 再 commit/push）。
  - 安全设计与执行方式：`docs/SECURITY_BASELINE.md`、`docs/EXECUTION_PLAN.md`。
  - **A4b 新用户 onboarding 建 vault（native/dev）**：`vault-runtime.initializeFromState()` + `vault-store.verifyRoundTrip()`；`030-onboarding` 创建/导入钱包后先 `ensureWalletVaultAsync(st)` 再 `saveWallets()`，public 落盘、secret 进 vault、旧明文删除；锁定时拒绝写入。新增 8 个 Vitest 行为测试 + E2E 20（onboarding→reload→public-only→解锁），E2E 20 已做移除 hook 的变异验证（会红）。旧分片净减 1 行（49,971）。浏览器无插件仍明文。
- **C4-EARN-LIMIT-EXEC-01 Earn/Limit 真实执行进 Domain**：新增 `src/domain/earn/execute.mjs`（NEAR 池质押：最低质押量/Gas 0.05·0.12/存储押金前置校验、wrap-supply·token-stake·lock-convert·native 步骤计划、真实 txHash 校验执行，端口 `findPool/readChainBalance/readWrappedRaw/validateBalance/ensureStorage/nearCall` 全注入）、`src/domain/earn/redeem.mjs`（validator unstake_all / withdraw_all（冷却期未到拒绝）、ERC-4626/Aave/Burrow 赎回计划、LST 退出计划，接线目标待 135 卡）、`src/domain/limit/dcl.mjs`（价格方向↔DCL point 换算、tick 对齐/双档拆分、撤单参数与幂等键）、`src/domain/limit/execute.mjs`（DCL/Ref 交换校验、行情补全、`Swap`/`force+actions` 邮箱消息、wrap 快照→预置→发送→失败回滚→收益解包）；`110-staking-execute` 523→520、`130-near-ref-dcl-swap` 317→317（旧实现保留为显式兜底并去重 1 份公共 tail）；legacy 86 分片 / 49,259 行（基线 49,455）。旧分片薄 delegate 经 `globalThis.NearCAExecution.{earn,limit}` 过渡桥接调用 Domain（`src/domain/bridge/legacy-bridge.mjs` 由 Domain 出口 publish，构建产物 `framework-ui.js` 加载即生效，Node 旧单测无桥接时显式回退旧实现并 `console.warn`）；新增 51 个 Vitest（质押余额不足零调用、wrap→storage→supply 顺序、lock tier/最低质押量/Gas 拒绝、点价已知答案 6931.8184↔6932、双档 50+51 守恒、撤单幂等、失败回滚 wrap、无 txHash 不假成功、真实 `chain-contracts.js` 接线与真实 NEAR 调用边界）；4 组变异（禁用 Gas 前置校验 4 红、去掉 DCL 方向反转 2 红、撤单幂等恒真 1 红、110 delegate 绕过 Domain 1 红）均还原。
- **B1/B5 护栏补齐（2026-11-30，含审查收紧）**：`src/parts` 不再被 depcruise exclude，成为显式 legacy 区——新增规则 `new-layers-no-legacy-parts`（`src/{app,domain,chains,infra}` 禁止 import `src/parts/*`）与 `parts-inward-only`（旧分片只能向内引用 chains/domain/infra；按允许目标目录约束所有解析到本地文件的依赖，仓库根或其他目录的相对目标同样禁止，仅显式豁免 src 根 build 拼接产物；bare npm / Node core 与已登记的不可解析拼接产物引用单独处理）。`npm run check:deps` 由 `scripts/check-dep-boundary.js` 执行：历史豁免 `docs/dep-boundary-legacy-baseline.json` 必须是脚本常量 `APPROVED_LEGACY_EDGES`（空集）的子集，新增边/缺行号/规则不符/未登记相对引用一律失败；`src/parts` 的不可解析相对引用只允许两条已登记的拼接产物引用。新增 `scripts/check-file-size.js`（`check:file-size`，已进 `npm run check`）：新分层源码硬上限 600 行/超 300 行警告、`src/parts` 单分片硬上限 60KB，存量 2 个超限文件冻结在 `docs/file-size-baseline.json`，审批集合锁死在常量 `APPROVED_GRANDFATHERED`（禁止新增路径或提高行数）。变异验证：`src/app/main.jsx` 加一行 import 旧分片 → `check:deps` 退出 1；把该违规写进 JSON 基线 → 仍退出 1（`NOT in the approved legacy edge set`）；基线条目缺 line / line=0 → 退出 1；`src/parts` 反引 `../_tmp-guard-probe.mjs` → `[parts-inward-only]` 退出 1，改引 `../chains/base/chain-adapter.mjs` → 退出 0，未登记相对引用 → `[parts-unresolved]` 退出 1；`src/domain/swap/execution.mjs` 撑到 700 行 → `check-file-size` 退出 1，把它写进基线 → 仍退出 1（`NOT an approved grandfathered file`），抬高档位/文件增长 → 退出 1。新增 `test/unit/guard-baselines.spec.mjs`（18 个纯函数行为测试）锁住这些拒绝路径。
  - **C2-EVM-ADAPTER-01 EVM 通用合约调用进 Chains + Domain**：新增 `src/chains/evm/call.mjs`（任意 calldata、approve 计划含 USDT 归零、批量步骤）+ `src/chains/evm/signer.mjs`（本地私钥 vs MPC 签名器，私钥只在 Chains 内读取）+ `src/domain/send/evm-call.mjs`（approve 顺序、allowance 复核、失败 stage、批量、错误文案映射）；`070-evm` 的 `sendEvmSignedTransaction` / `sendEvmMpcSignedTransaction` 变薄 delegate，`071/110/135/230` 统一走 `sendEvmContractCall`；旧实现搬入 `src/chains/legacy/evm-send.mjs`，桥接缺失时显式回退并 `console.warn` 留痕。**复审修正（2026-11-30）**：跨链 batch 的每一步 RPC 执行器/回执查询由 `createChainDeps(resolvedStep)` 绑定其解析后的链（缺工厂时显式拒绝 `EVM_CROSS_CHAIN_BATCH_UNSUPPORTED`）；EVM 私钥读取/签名全部移入 `src/chains/evm/signer.mjs`，MPC 回调只收到 `{ payloadHash32Bytes, path, domainId }`（钱包由旧层绑定）。**第 2 次复审修正**：签名器在 Chains 边界解析为 opaque capability（`createEvmSignerCapability` → `{ mode, signer, fromAddress, bufferBps }`，signer 仅暴露 `address`/`signTransaction`），旧层调用 Domain 时只传这些非敏感能力；`executeEvmContractCallOnChain` / `executeEvmStepsOnChain` / `executeEvmTransferOnChain` 不再接收 `wallet` / `requestMpcSignature` / `mpcPath`，Domain 入参、返回值、错误上下文均不含私钥。`070` 892→721、`071` 580→537、`110` 526→524、`135` 997→993、`230` 796→795，legacy 49,166 行；新增 14 Vitest + 7 个真实 JSON-RPC mock 接线测试 + E2E 21 断言，4 组变异（approve 顺序、MPC 写死本地、跨链复用初始链 RPC、MPC 回传钱包）均变红。**第 3 次复审修正（Contract）**：`executeEvmStepsOnChain` 对显式 step `chainId` 增加 fail-closed——注入 `resolveChain` 时解析不到同一 id 的已知链、或跨链步骤缺少解析器，均在任何 RPC/广播前抛 `EVM_UNSUPPORTED_CHAIN`（带 `stepIndex`），绝不回退初始链 RPC；链解析校验集中在 Domain，`070` 不再加额外守卫（分片行数不增）。删除 `test/27` 中 `readFileSync + includes` 的源码字符串断言，授权额度复核行为由 `test/unit/evm-call.spec.mjs` 的真实调用断言覆盖。全部 `src/parts` 分片行数与上一提交一致（`070` 748、`071` 536、`110` 523、`135` 992、`140` 123、`230` 794），legacy 49,194（基线 49,387）。**第 4 次复审修正（Contract）**：`src/domain/send/evm-call.mjs` 与 `evm-transfer.mjs` 不再 import `src/chains` 具体实现；新增 Chains 层 `src/chains/evm/adapter.mjs` 的 `createEvmCallAdapter`（ChainAdapter 发送扩展端口：`sendCall/sendSteps/sendTransfer/needsApproval/readAllowance/planApproval/validateAddress/isNativeToken/encodeTransferData` + gas buffers），旧层在 Chains 边界创建后注入 Domain；`.dependency-cruiser.cjs` 新增 `domain-evm-use-cases-no-concrete-chains` 规则静态禁止这两个文件依赖 `src/chains`（UI 组合根转发出口 `domain/send/index.mjs` 保留 re-export）。`src/parts` 行数不变（`070` 748、`071` 536、`110` 523、`135` 992、`140` 123、`230` 794）。
  - **C2-EVM-03 EVM 查询/回执/gas/参数归一进 Chains（070/071，2026-12-01，wt/l-evm）**：新增 `src/chains/evm/{chain-config,rpc,multicall,balances,receipt,provider,gas,typed-data,arc-usdc,index}.mjs`——链配置与 RPC 端点选择复用 `infra/rpc-pool.mjs`（`createRpcPool`/`createJsonRpcCaller`，不再手写 `for url of rpcs`）；JSON-RPC 执行器按「只读对冲 1500ms / 写路径不对冲」发包，确定性错误（revert/参数错/余额不足/nonce）返回 `success(null)` 既不冷却也不换节点，网络/5xx/429 才 `retry` 换节点；Multicall3 `aggregate3` 编解码与 `getEthBalance`/`balanceOf` calldata（与 ethers ABI 逐字节对齐）、原生+ERC-20 批量余额三级降级（Multicall3 → JSON-RPC batch → 并发单调用）；代币元数据 `decimals`/`symbol`（string 与 bytes32 双写法）与 allowance 读取整形；回执状态判定 + `Error(string)`/`Panic(uint256)` revert 解码 + 超时轮询与授权 `txResponse.wait` 落地；EIP-1559 vs legacy 费用模式、gas 覆盖值归一（数字/十进制串/0x）、费用上限与余额不足前置预检 `EVM_INSUFFICIENT_FUNDS_FOR_GAS`；EIP-712 本地/MPC 签名（yParity 复原翻转、MPC 只收摘要/path/domainId）；Arc USDC 18/6 位归一。`070-evm` 748→488、`071-evm-transfers` 536→510（合计 -286 行；legacy 48,249→47,963），旧分片只留依赖注入（ethers / `fetchJsonWithTimeout` / 节点池 / `api` / 助记词自愈）与 code→中英文案映射，桥接为 `globalThis.NearCAExecution.evm`（`src/domain/send/index.mjs` 用既有 `publishExecutionBridge` 发布，与 `domain/wallet/index.mjs` 发布 `nearKeys` 同一模式）+ Node `safeRequire('./chains/evm/index.mjs')`；缺桥时读路径返回 null（UI 显示 `--`，不伪造余额/回执）。新增 4 个 Vitest 文件 50 个真实行为测试（revert/参数错零冷却零换节点、网络错换节点、gas 字段与 revert 解码已知答案、Multicall3 与 ethers 编码一致、余额/allowance 整形、Arc 精度、EIP-712 本地与 MPC 复原）；5 组变异均还原（确定性错误改判 retry 2 红、revert 解码忽略 offset 3 红、预检漏算 value 1 红、allowFailure 位写反 1 红、MPC 不翻转 yParity 1 红）。
  - **C5-TOOLS-01 NEAR 存储押金纯逻辑进 Domain**：新增 `src/domain/tools/{near-storage,near-storage-contracts}.mjs`（候选合并、代币元数据解析、空账本/押金分类、排序汇总、回收 Gas 与前置校验、`NEAR_STORAGE_*` 错误码与文案映射；链上 I/O 与 Registry 全部注入，Domain 不碰钱包/私钥/全局）；`135-near-storage-misc` 992→927 行，只保留注入与 i18n；legacy 49,455→49,197；新增 26 个 Vitest，`test/05` 旧特征测试实际走新路径；3 组变异（isEmpty 恒真、排序反转、depositYocto 改 0）均变红。浏览器桥接 `NearCAFramework.nearStorageTools` 与 mining-pro 纯逻辑（`formatHashrate`/`grainsToPrl`/打款进度/状态归一化）留待 main.jsx 线接入后迁移。
  - **C4-EARN-REDEEM-01 135 赎回/退出/持仓整形进 Domain（2026-12-01，wt/m-storage135）**：`redeem.mjs` 增 `planAaveWithdraw` / `planBurrowWithdraw`（extra_decimals→内部精度）/ `planErc4626Redeem`（sUSDe 冷却期→unstake / cooldownShares / redeem 三态决策）/ `assertEarnEvmGas`，`planValidatorUnstake`/`planValidatorWithdraw` 增加 readiness 可选门（有冷却数据必判、无数据不伪造）；新增 `exit.mjs`（NEAR LST 合约白名单+xRHEA claim_unstake/liquid_unstake 报价与 2% 最小输出、`planLiquidStakeExit` 三链路径表、`planJupiterDaoExit` 永久锁仓/冷却/到期、`resolveRheaClaimableIds` 3 尺度时间戳 + `planRheaClaim` claim/batch_claim）与 `positions.mjs`（EVM 持仓阈值/冷却状态/文案整形）；`135-near-storage-misc` 927→796 行，只留 RPC/calldata/指令/签名/i18n + 错误码本地化，桥接缺失一次性 warn 并显式失败；legacy 46,912→46,781。新增 39 个 Vitest（`earn-{redeem,exit,positions}.spec.mjs`，含 1.5e30 wrap.near 内部精度、2% 最小输出 `980000…`、sUSDe 冷却 2h、1e18 ns→ms、JUP 3 天冷却等已知答案），3 组变异（退出路径 evm→near-ref、最小输出去掉滑点、冷却到期改回 cooldownShares）全部变红并还原。`test/28` 把「135 源码含 startMs + lockDays」改为直接调用 `resolveRheaClaimableIds` 的行为断言。
  - **C2-SEND-FORM 发送页表单/余额/执行编排进 Domain（080/081/082，2026-12-01）**：新增 `src/domain/send/{input,preflight,gas-reconcile,execute,route,cross-quote,preview,receipt}.mjs`，全部纯函数 + 依赖注入（地址识别/校验、实时 Gas 估算、基准单位换算、链名与格式化、i18n `t` 都由旧层注入），不 import UI/Chain 具体实现、不碰钱包与私钥：`input`（金额规范化与逐链精度、收款地址错误码 `SEND_RECIPIENT_*`、同链/跨链路由判定、跨链源链可广播判定）、`preflight`（原生币 Gas 抵扣、ERC20 需主链 Gas、Solana 免租预留、Max 扫单提示、精确最大可花金额，全部本地判定零网络）、`gas-reconcile`（签名前实时 Gas 校准：TTL 复用、Max 自动微调 5%/50% 与暴涨 3x+1% 拒绝）、`execute`（单飞+重复提交守卫、多段闪单阻断、签名方式选择 `local/mpc`、阶段计划、失败归因）、`route`/`cross-quote`（1Click 资产 ID 与目标资产解析、报价请求 dry/real 参数、15s 缓存键与 TTL、25bps 兜底）、`preview`/`receipt`（确认弹窗与步骤摘要、回执行与 https 链接放行、提交成功清空清单）。旧分片只留 DOM/事件/i18n 与注入：`080` 1068→1054、`081` 93→90、`082` 219→191（合计 -45 行；legacy 49,066→49,021，冻结基线 49,066 只减不增）；Domain 出口 `src/domain/send/index.mjs` 通过 `publishExecutionBridge('send', …)` 发布到 `globalThis.NearCAExecution.send`，旧分片在浏览器读桥接、Node 单测 `safeRequire('./domain/send/*.mjs')`，两者都缺失时显式回退并 `console.warn` 一次。新增 4 个 Vitest 文件共 60 个真实行为测试（18/6 位精度已知答案、1.0 NEAR − 0.05 Gas = 0.95 可花、0.998→0.9972 自动微调、0.08 Gas 暴涨拒绝、Solana 0.000891 免租线、报价 dry/real 同参数、幂等窗口），另有 `send-execute-wiring.spec.mjs` 加载真实 `src/ui-controller.js`：余额不足/精度超限时断言 **零 fetch、零签名、零报价请求**，并发两次提交只广播一次。5 组变异（余额判定失效 2 红、Gas 微调阈值收紧 1 红 + 旧 `test/30` 1 红、重复窗口 8s→0 1 红、精度校验失效 2 红、实时余额固定 18 位 4 红 + 旧 `test/30` 1 红）均还原。修复的接线缺陷：`resolveOneClickId` 拼写（浏览器 `ReferenceError`，E2E 12 真实暴露）、`buildSendGasFixHint` 返回 `showFix` 与分片字段一致。
  - **C3-WALLET-SESSION 钱包会话/生命周期纯判定进 Domain（020/240，2026-12-01）**：新增 `src/domain/wallet/session.mjs`（`decideWalletSave`：vault 已初始化但 runtime/secret 守卫缺失一律拒绝、锁定时只写 public 不写 secret；`planWalletLoad`：vault public / 主键 / 旧键 / 空的来源选择，`splitAvailable=false` 时直接拒绝而不回退原始 JSON；`classifyWalletLoadError`：错误码→提示类别+状态补丁的已知答案表；`buildWalletStoragePayload`/`compactErc20Balances` 落盘载荷整形；`buildPublicWalletIndex` public 投影/去重/activeWalletId 修正；`checkWalletSecretGuard`/`requireWalletSecretGuard`）与 `src/domain/wallet/lifecycle.mjs`（`decideForegroundResume`、`decideBootSecretAccess`、`shouldPollSwapOrder`、`shouldDeferServiceWorkerReload`、`decideVaultBootstrap`/`decideVaultInitialization`、`bootstrapWalletVault` 编排、`planWalletSwitchCleanup` 清理清单），全部纯判定 + 依赖注入，不 import UI/State/具体链、不碰 DOM/i18n/私钥。旧分片只留 DOM/i18n/事件与薄 delegate：`walletSessionFn`/`lifecycleFn` 先读 `globalThis.NearCAExecution.{walletSession,walletLifecycle}`（`src/domain/wallet/index.mjs` 发布，随 `framework-ui.js` 生效），Node 旧单测用变量参数 `requireDomainModule()` 加载真实模块；缺桥时不回退“宽松旧实现”，而是拒绝写盘/拒绝装配/不恢复不轮询并 `console.warn` 一次（旧逻辑在 vault 分支本身就是 fail-open）。`020` 1105→1084、`240` 1042→1033（legacy 48,433→48,403，冻结基线同步重锚）。新增 4 个 Vitest 文件 66 个真实行为测试（锁定态拒绝写盘、secret 不进 public 索引、扫描/桥接缺失 fail-closed、后台→前台需重新验证、vault 已初始化不得重跑初始化、钱包切换清理清单、错误分类已知答案）+ 2 个真实接线测试（注入 spy 后加载真实 `src/state.js` / `src/ui-controller.js`，断言判定来自 Domain 且 `blockResume` 生效）。5 组变异（vault 缺失不拒绝 2 红、拆分能力缺失放行 1 红、锁定不阻断恢复 1 红、已初始化仍重跑初始化 2 红、旧分片忽略 blockResume 1 红）均还原。
- **C3-WALLET-STORAGE/BOOT-PLAN 本地持久化进 Infra、启动编排进 Domain（020/240，2026-12-01，wt/p1-storage）**：新增 `src/infra/storage/{keys,local-store,wallet-store,caches,swap-orders}.mjs` 与 `src/domain/wallet/boot-plan.mjs`，两片只保留装配。Infra 侧：`STORAGE_KEYS` 是 16 个存储键的唯一来源（值与历史逐字一致），`activeSwapOrderKey` 保持 `near_ca_active_swap_order_v1_<walletId>` 分键规则；`local-store` 提供 `{get,set,remove,keys}` 句柄（内存实现 + 防御式 try/catch，`setItem` 返回 false 时如实透传配额失败）与 JSON 容错；`wallet-store` 负责钱包快照/来源选择/旧明文解析/vault public 拆分/**public+secret 拆分写盘（secret 只经注入函数透传，不做模块级暂存）**/旧块清理，以及联系人与自选表的旧键迁移分支；`caches` 负责 live tokens（24h TTL、裸数组旧形状、去重排序、500 条上限、过期 SVG logo 清洗、DEX 价格回填）、质押指标（24h TTL、只补 null 字段）、币对偏好，`swap-orders` 负责在途订单（分键 + 旧公共键迁移 + 过期删除）。Domain 侧：`BOOT_STEPS` 顺序即旧 `bootstrapApp` 顺序，`nextBootAction` 纯函数按标志返回下一步/是否中止（非法进度 fail-closed），`planBootFlags` 把宿主机与 state 摊平成 secret/锁/联网/订单标志（内部复用 lifecycle 的 `decideBootSecretAccess`/`shouldPollSwapOrder`），另含 `planServiceWorkerMode`/`planDeepLinkBinding`/`planForegroundResumeBinding`/`planDelegatedBinding`/`planIncomingAppUrl`/`planPendingDeepLinkFlush`/`planResumeWork`/`classifyLoadErrorNotice`。旧分片：`020` 1084→897（-187）、`240` 1033→1026（-7），legacy 86 分片 46,912→46,718；DOM/事件/i18n/渲染顺序零改动。桥接：`020` 走 `globalThis.NearCAInfra`（Node 用变量参数 `requireDomainModule('./infra/storage/index.mjs')`），保留 `000-store` 的 `safeStorage*` 以维持配额回收与主题广播；`240` 的 `lifecycleFn` 同时检索 `NearCAExecution.{walletLifecycle,walletBootPlan}`（`domain/wallet/index.mjs` 发布），缺桥时 `bootstrapApp` 不执行（fail-closed）并留痕一次。新增 4 个 Vitest 文件 115 例（键/JSON 容错/TTL 边界/去重截断/价格回填/质押合并/订单分键迁移/启动序列表驱动/绑定与深链闸门 + 真实 `src/state.js` 明文与旧键迁移接线）。4 组变异均还原：键名 v1→v2（2 红）、live tokens TTL 24h→48h（2 红）、`clear_lock` 去掉与 `engage_lock` 的互斥条件（1 红）、联系人迁移标记恒 false（1 红）。
- **C4-EARN-LIMIT-UI Earn 页 / 限价单页纯逻辑进 Domain（2026-12-01，wt/h-earnlimit-ui）**：`domain/earn/pools.mjs` 增池快照合并（只补 null、24h 过期即忽略、不改入参）、兑换率/APY 口径（缺值 `null` → UI `--`，锁仓档位不再出现 `NaN%`）、最低质押量、锁仓提示码、预计获得量、快照构建；`domain/earn/available.mjs` 增仓位金额分区（已质押/解锁中/可提取互斥，冷却未到不算可提取）与 Max 可花上限（逐链 Gas 预留 + 6 位向下取整）；`domain/limit/price.mjs` 增订单状态码→文案、成交进度、历史页分组排序（挂单→未知→已终结，组内稳定）、标签页选表与截断计数、撤单/领取可用性、有效期归一与绝对过期时间、价格偏移幅度与劣于市价百分比；新增 `domain/limit/eligibility.mjs`（下单可用性：115 行 `evaluateLimitOrderState` 的本地前置校验全部下沉，返回 `code/action/params`，文案仍由分片 `t()` 生成，含 NEAR 自动封装缺口、SOL 租金、EVM 授权/Gas 分支）与 `domain/limit/amounts.mjs`（十进制串 + BigInt 精确买入量、价格展示串、科学计数法归一）。旧分片只留 DOM/事件/i18n 与薄 delegate（`NearCAExecution.earnUi|limitUi` → `NearCAFramework` → `safeRequire` → 一次性 `console.warn` + 显式兜底）；`170` 956→952、`150` 768→746、`151` 944→912（legacy 48,433→48,375，只减不增）；新增 3 个 Vitest 41 例（APY/金额分区/Max 上限/状态与进度/排序/撤单领取/有效期/下单可用性已知答案 + 真实 `src/ui-controller.js` 接线 6 例）；3 组变异（排序反转 3 红、APY 缺失回退 0% 1 红、撤单放开历史页 2 红）均还原；`test/11` 两处源码字符串断言改为真实行为断言。
- **C3-INTENTS-PRICES-ONECLICK-RELAY near-intents 三片下沉（2026-12-01，wt/j-intents）**：价格、1Click 报价与跨链中继的纯逻辑分层落地，旧分片只留薄 delegate。
  - Infra：`src/infra/prices.mjs`（服务编排 + 90s 缓存/TTL + fetch 身份隔离 + 来源冷却 + 4.5s 软上限 + 目录基础列表选择）、`prices-catalog.mjs`（目录索引/各源解析器/图标回退链/`hydrateRegistryPrices` 价格回退链）、`prices-arc.mjs`（Arc 缺失价格的 KyberSwap 路由兜底，按真实 `amountInUsd/amountOut` 折算）、`oneclick.mjs`（参数归一 + 请求体、dry 10s 缓存与单飞、错误码分类表、429/5xx 重试与 403/429 端点冷却、状态归一与轮询判定、状态/充值提交 URL 构造）。重试与冷却直接复用 `rpc-pool.mjs` 的 `RETRYABLE_HTTP_STATUSES`/`shouldCooldownHttpError`，没有第二套实现；模块内无任何默认价格，缺失一律 `null`。
  - Domain：`src/domain/swap/relay.mjs`（阶段判定 `classifyRelayStages`、自成交/NEAR Gas 路由判定、报价上下文分析、三候选选择与 0.3% 少一跳容忍、阶段金额与手续费对账、中继状态机与超时/恢复判定表、幂等去重表、订单轮询判定）与 `intent-publish.mjs`（NEP-413 消息体/签名归一、发布决策（403 冷却/回落链上）、带端口的发布编排）。Domain 不 import UI/State/Infra/具体链，签名与 relay HTTP 全部由旧层端口注入。
  - 旧分片（只减不增）：`020-prices` 872→64、`040-oneclick` 718→595、`080-cross-chain-relay` 899→842，legacy 总量 48,249→47,261（冻结基线同步下权重锚）。桥接：`020`/`040` 走 `globalThis.NearCAInfra`（Node 下 `safeRequire('./infra.js')`），`080` 走 `NearCAFramework`（`domain/swap/index.mjs` 已 re-export relay/intent-publish）→ `safeRequire('./domain/swap/relay.mjs')`；缺桥时 `020` 返回 `null`（UI `--`）、`040` 返回明确失败、`080` 报价回落旧直连路径，均 `console.warn` 一次，绝不产出假价格/假报价/假发布结果。
  - 测试：新增 `test/unit/{prices,oneclick,swap-relay}.spec.mjs` 共 104 个真实行为用例（TTL 边界 89_999/90_000、来源冷却按 fetch 隔离、软上限截断、目录索引优先级、PRL/HYPE/CoinGecko/Arc 回退链与「缺失即 null 不是 0」、1Click 参数已知答案与 429 重试/403 不重试、错误码表、NEAR 收款兼容重试、状态轮询、阶段表驱动、候选选择与 0.3% 容忍、金额/费率对账、状态机非法迁移、超时与恢复表、幂等去重、发布决策/回落），并含真实 `src/near-intents.js` 接线断言（Infra 服务被调用、缺桥告警、Domain 决策被采用、重复充值哈希只提交一次）。5 组变异（价格 TTL 90s→180s 2 红、429 分类改 REJECTED 2 红、状态机放行 PENDING→CONFIRMED 1 红、阶段容忍 0.3%→20% 2 红、去重恒放行 2 红）均还原。
  - 仍留旧层：`080` 的 `quoteCrossChainWithDexRelayLegacy`（约 558 行跨链组合路由决策树：PRL/Arc/SOL/EVM/Confidential 分支与 Smart Hub 竞争）尚未下沉，属下一张「中继路由计划」卡；`045-nearcom-confidential`、`070-smart-hub` 的报价拼装仍在旧层；缓存版本 6 处按本卡文件范围留给集成提交。
- **下一步（按 EXECUTION_PLAN）**：
  1. NativeVault 真机验证（生物识别/系统密码/无锁屏/覆盖安装/重签名）；
  2. 补高价值签名二次生物识别、浏览器/无插件路径、B4 运行时 secret 深扫；
  3. B 护栏已齐（B1/B2/B3/B5 已落地，B4 浏览器路径待补）；
  - **B4-SECRET-SCAN-01 运行时 secret 深扫（含复审修复）**：新增 `src/domain/wallet/secret-scan.mjs`（`findSecretLeaks` 键名归一化深扫 + 字符串值里残留的助记词 / `0x`+64 hex / 二次 `JSON.stringify` 内容，只返回路径不返回值；`scrubSecretLeaks` 按路径清空字符串叶子；`assertNoSecretFieldLeaks` 对字段型秘密 fail-closed 并抛带 `code`/`leakPaths` 的错误）；`splitWalletState` 把 `EVM_PRIVATE_KEY` / `sol_private_key` 等变体归入 secret，public 状态键名或值任一命中即抛 `WALLET_PUBLIC_SECRET_LEAK`；浏览器 legacy 读取（`020-i18n-render.loadWallets`）对字段型秘密直接抛 `WALLET_LEGACY_SECRETS_BLOCKED`（不装配、不改写旧明文，留给 vault 迁移重试），`initState` 记录 `state.walletLoadError` 且 `240-lifecycle` 用 `t(zh,en)` toast 告知；normalize 后统一剔除空 secret 键，`NearCAState` 只留 public 字段。新增 `legacy-wallet-load.spec.mjs`（真实生成 `src/state.js`）+ split 变体 / `assertNoSecretFieldLeaks` 断言；三组变异（只认 `mnemonic`、`isSecretField` 退回大小写敏感、删掉 loadWallets 接线）分别 7 / 3 / 3 红。为承载这段 fail-closed 接线显式重锚 legacy 冻结基线：`020-i18n-render` 1047→1063、`240-lifecycle` 1034→1037、全仓 49,387→49,406。
  - **B4-SECRET-SCAN-01 二次复审修复（扫描预算与缺失桥接 fail-closed）**：`findSecretLeaks` 扫描预算（深度 64 / 节点 200,000 / 字符串 1,000,000）耗尽时抛 `WALLET_SECRET_SCAN_INCOMPLETE`（错误只带 code/原因/路径），不再当作无泄漏返回空数组；`loadWallets` 新增 `requireWalletSecretGuard`，Domain 检查器四函数任一缺失即抛 `WALLET_SECRET_SCAN_UNAVAILABLE`（不装配、不改写旧明文），vault public 读取在 `splitWalletState` 不可用时也不再回退原始 JSON；`240-lifecycle` 为两个新 code 增加 `t(zh,en)` toast。新增 5 个预算行为测试 + 5 个真实 `src/state.js` 场景测试（80 层嵌套 / 6,000 节点后私钥 / 2 万+ JSON 字符串 / 无桥接 / initState 记录）；三组变异（只认 `mnemonic` 11 红、预算 fail-closed 改回静默 5 红、删 `requireWalletSecretGuard` 2 红）均还原。真实产物探针：深层/6,000 节点/无桥接 `walletCount=0` 且 state 无 secret。再次显式重锚 legacy 冻结基线：`020-i18n-render` 1063→1090、`240-lifecycle` 1037→1043、全仓 49,406→49,439。
  - **B4-SECRET-SCAN-01 三轮复审修复（保存路径/内存残留/JSON 标量 fail-closed）**：`findSecretLeaks` 的字符串 JSON 解析支持字符串标量（`JSON.stringify(mnemonic)`）与多层编码（`JSON.stringify(JSON.stringify(...))`，`#json` 链统一归并到外层路径），编码链超预算仍抛 `WALLET_SECRET_SCAN_INCOMPLETE`；`saveWallets` 在 vault 模式下先跑 `requireWalletSecretGuard`，guard 不可用或拆分/序列化失败一律返回 `false` 且不写 `near_ca_wallets_v1` / public key（彻底移除明文回退）；`loadWallets` 读取前复位 `state.wallets` / `state.walletSecrets`，`initState` 的 catch 再清空 `wallets` / `walletSecrets` / `activeWalletId`，任何拒绝/不完整/不可用路径都不保留旧 secret。新增 5 个 scanner JSON 标量测试 + 5 个真实 `src/state.js` 测试（无桥接/不完整桥接 saveWallets 不写盘、预置污染 state 后 initState/loadWallets 清空、JSON 标量与双重编码清空后装配）；四组变异（只认 `mnemonic` 7 红、禁用 JSON 标量解析 6 红、还原 saveWallets 明文回退 3 红、删复位/清空 3 红）均还原。再次显式重锚 legacy 冻结基线：`020-i18n-render` 1090→1100、全仓 49,439→49,449。
  - **B4-SECRET-SCAN-01 四轮复审修复（前缀/大小写助记词 + vault runtime 缺失 + 缓存版本）**：`isMnemonicText` 改为在字符串任意位置统计连续 12 个 3–8 字母单词（大小写不敏感，数字/标点/引号/下划线断开序列），`Recovery phrase: …`、全大写/混合大小写、`JSON.stringify` 包裹的前缀文本都能命中并归并到外层路径；`saveWallets` 的分支改为 `if (state.vaultInitialized)`，`vaultInitialized=true` 但 `state.vault` runtime 缺失时直接返回 `false` 且不写任何明文键（任何明文 key 都不落盘）；按 AGENTS §5 把缓存版本 `6.99 → 7.00` 同步到 6 处（`sw.js` 的 CACHE_NAME + CORE_ASSETS、`000-head-shell`、`090-scripts-footer`、`AppShellViews.jsx`、`000-core`、`230-walletconnect`），旧测试的版本下限断言改为跨主版本比较（`>= v6.27 / v6.28 / v6.29 / v6.37` 语义不变）。新增 4 个 scanner 测试（前缀/大小写/JSON 包裹/普通长句不误报）+ 3 个真实 `src/state.js` 测试（前缀与大写助记词清空后装配、`vaultInitialized=true` 且 `vault=null` 时 saveWallets 返回 false 且零明文写盘）；两组变异（还原整串/小写匹配 → 5 红、还原 `state.vaultInitialized && state.vault` → 1 红）均还原。显式重锚 legacy 冻结基线：`020-i18n-render` 1100→1106、全仓 49,449→49,455。
- **C2-SOL-02 / 3a-INFRA-RPC / C4-EARN-METRICS-01（2026-12-01，wt/f-chains）**：Solana 链适配残留、RPC 节点池与失败切换、质押指标、字节编码工具全部下沉，旧分片只留薄 delegate。
  - Chains：新增 `src/chains/solana/{rpc,accounts,sign-raw,pda,index}.mjs` + `src/chains/utils/bytes.mjs`；`rpc.mjs` 持有「读写方法是否对冲 / 本地代理优先 / 确定性错误 vs 换节点的链特有规则 / 签名状态解释」，`accounts.mjs` 持有代币账户整形、ATA 检测、租金回收候选与 Burn+Close 指令、Jupiter escrow（105/121/161）与 locker（73）、原生质押账户解析、质押指令、交易签名位解析，`sign-raw.mjs` 对外部构建交易（Jupiter/Raydium）填签名位，`pda.mjs` 提供 PDA 派生与 Ed25519 曲线判定；`transfer.mjs` 的 base58/base64/compact-u16/u32/u64/SHA-256/PDA 重复实现全部删除，改为 `utils/bytes.mjs`（其中 concatBytes/u32/u64/hex 复用 `utxo/bytes.mjs`）+ `pda.mjs` 的唯一实现并 re-export。
  - Infra：`src/infra/rpc-pool.mjs` 扩展 `createJsonRpcCaller`（JSON-RPC 请求体构建 + 节点池 + 传输层 `shouldCooldownHttpError` + 链侧 `classifyError` → success/retry/fatal）、`shouldCooldownHttpError`、`RETRYABLE_HTTP_STATUSES`、`raceWithGraceWindow`；没有第二套节点池。
  - Domain：新增 `src/domain/earn/metrics.mjs`（奖励率年化、日度序列/比例值 APY、Lido smrApr、Burrow supply_apr、锁仓档位 1e26 换算、DeFiLlama 池筛选与兜底选择、两级精度换算）；桥接命名空间新增 `NearCAExecution.{bytes,solana,earnMetrics}`（在 `src/domain/bridge/legacy-bridge.mjs` 发布，随 `framework-ui.js` 加载生效）。
  - 分片行数（只减不增）：`020-utils-crypto` 749→638、`030-rpc-balances` 615→579、`040-solana` 1095→828、`100-staking-metrics` 911→871；legacy 总量 49,066→48,613（-453）。
  - 薄 delegate 策略：`040` 桥接缺失时 `console.warn` 一次并抛 `SOLANA_CHAINS_UNAVAILABLE`（fail-closed，不伪造链上结果）；`030` 的 Solana 持仓返回空数组；`100` 的 APY 保持 null（UI 显示 `--`），三者都不静默降级成假数据。
  - 测试：新增 6 个 Vitest 文件 117 个真实行为用例（Base58 Bitcoin 公开向量 / compact-u16 边界 / u64·u128 / SHA-256 FIPS 向量、`shouldCooldownHttpError` 与 `createJsonRpcCaller` 的“确定性错误不冷却、网络错误才换节点”、Solana 失败分类与对冲策略、账户整形与指令 opcode、外部交易签名位、Earn 指标已知答案）+ `test/36-solana-chains-delegation.test.js` 4 个真实接线用例（探针断言旧分片确实调用 Chains 并返回正确持仓/余额/确认状态/回收汇总）。
  - 变异验证（均已还原）：M1 `isSolanaDeterministicRpcError` 恒 false → 3 红；M2 `shouldCooldownHttpError` 恒 true → 2 红；M3 escrow amount offset 105→104 → 1 红；M4 奖励年化漏乘 100 → 1 红；M5 旧层绕过 `parseNativeStakeAccounts` → 接线测试 1 红。
- **P2-PERPS-UI 永续首页列表/自选渲染归属 Preact（160，2026-12-01，wt/p2-perpsui）**：新增 `src/domain/perps/favorites.mjs`（自选存储协议：`readPerpFavorites`/`writePerpFavorites`/`togglePerpFavoriteInStorage`/`isPerpFavoriteInList`，storage 端口注入，键沿用 `near_ca_perp_favorites_v1`，损坏/非数组回落默认自选）与 `src/app/store/usePerpFavorites.js`（localStorage 注入 + 变更广播 + `usePerpFavorites()` hook + `perpFavorites` 框架出口）；`PerpOverviewPanel` 的星标状态改由该单源渲染（不再依赖 162 下发的 `rows[].isFav`；`PerpsView` 的 `⭐ 自选 (n)` 数量暂仍由 162 的 textContent 兜底写入，值与单源一致，等 162 解冻后一并改为声明式）。`160-perps-core` 的 `getPerpFavoriteCoins`/`savePerpFavoriteCoins`/`togglePerpFavorite` 改为薄 delegate（浏览器走 Preact/Domain 单源，无框架环境才用等价旧读写），分片 377→377 行（legacy 46,912 不变，只减不增）。**踩到的坑**：`main.jsx` 里 `window.NearCAFramework = NearCAFramework` 会被 bundle 顶层 `var NearCAFramework = (function(){…})()` 覆盖成命名导出集合，所以新能力必须以命名导出暴露（`export { perpFavoritesApi as perpFavorites }`）才能在浏览器取到。新增 8 个 Vitest（存储往返/损坏 JSON/去重置顶/大小写匹配/广播退订）+ E2E 25（真实浏览器：行 class 与唯一 wrapper、44 行无重复、列头与四个分类 pill 文案、favorites 筛选、搜索过滤、点星即时刷新+持久化、点行进 trade 详情、市场弹窗无 `.perp-mkt-row` 旧兜底、零 console 错误）。**未在本卡修（越界）**：`162-perps-orderbook` 仍用 `document.querySelectorAll('#perp-overview-cats …')`/`#perp-sort-ind-*` 直接改 DOM、`163-perps-trade` 的市场弹窗还留着 `.perp-mkt-row` innerHTML 兜底分支，二者均在本卡禁止触碰清单内。
- **下一步（按 EXECUTION_PLAN）**：
  1. NativeVault 真机验证（生物识别/系统密码/无锁屏/覆盖安装/重签名）；
  2. 补高价值签名二次生物识别、浏览器/无插件路径（B4 运行时 secret 深扫已完成，见上）；
  3. 加 B 护栏剩余项（parts 纳入依赖规则、文件大小门禁）；
  4. C1–C4 v0 domain + ChainAdapter v0 已完成；NEAR 原生、EVM 原生/ERC-20 与 Solana 原生/SPL 转账的 build/sign/broadcast 已进 Chains；Swap/Staking/WalletConnect/DApp/Earn 的 EVM 发送已收口到 `src/chains/evm/call.mjs` + `src/domain/send/evm-call.mjs`（C2-EVM-ADAPTER-01 已完成，勿重复迁移）；下一步清理 `src/chains/legacy` 兜底（含 `evm-send.mjs`）、迁移 EIP-712/`eth_sign` 签名与 Swap 报价/路由，并继续 NEAR 层迁移与 C5 工具页。
- **重要状态**：Vault 已接入 native/dev 启动迁移与 onboarding；**浏览器/无插件仍是旧明文**；真机安全行为未验证，不能误报为“全平台已完成”。
- **基线**：`npm run check` 全绿（Vitest 70 文件 / 997 个、旧 `node --test` 311 个含 E2E 1–23、依赖边界 0 违规、legacy 86 分片 / 47,261 行，冻结基线同步 47,261；缓存版本 6 处待集成提交统一递增）。
- **分支**：`refactor/layered-architecture`，已推送；`main` 未改动。最新 fee-plan 提交 `0bde644` 已推送，Android/iOS CI 均 success。
- **不要忘记的约束**：不 push / 不合并；一次只改一层/一个切片；先写特征测试再迁移；不擅自加依赖或换框架；遇到旧缺陷先钉住再单独修。

- **2026-12-01 · 批次汇总（C2–C5 + 护栏 + 终局线首页）**：
  - 迁移完成：NEAR/EVM/Solana/BTC/Pearl 五大链转账与合约调用（`src/chains/*`）；send 表单校验与执行编排、swap 报价/执行序列/订单状态机、跨链中继、earn 质押/赎回/退出/指标、limit DCL 下单撤单、perps 纯计算、near-keys/balance-sync、价格与 1Click（`src/infra/*`）。
  - 护栏：`src/parts` 纳入依赖边界（新层禁止回引）、文件体积门禁、secret 深扫（fail-closed）、冻结基线可收紧不可放宽。
  - 终局线首步：`020-i18n-render` 持久化 → `src/infra/storage/`（16 键 + JSON 容错 + 缓存 TTL + 在途订单分键），`240-lifecycle` 启动编排 → `src/domain/wallet/boot-plan.mjs`；Perps 自选状态单源化（`domain/perps/favorites.mjs` + `app/store/usePerpFavorites.js`），列表星标由 Preact 驱动。
  - **当前基线**：`npm run check` 全绿（Vitest 1349 例 / `node --test` 318 例含 E2E 1–30）；legacy 82 分片 / **43,414 行**（起点 50,292，冻结基线已重锚）；缓存版本 **7.08**。
  - **像素级不变验收方法（新增门禁，端局线每页必做）**：同一 origin、同一 375×812 视口、同一导入钱包，分别用迁移前 commit 与迁移后 HEAD 采集 `#app-root` 下全部可见元素的 `getBoundingClientRect`，逐元素比较 id/class 与 x/y（容差 1px）。首页结果：wallet/swap/earn/hub 各 0 差异（共 2,420 元素），perp 仅 30 处文字宽度漂移（隐藏 sheet 行、y 不变）。
  - **剩余终局线**：`162-perps-orderbook`（57 处 DOM）、`163-perps-trade`、`164-perps-funding` 搬入 Preact；随后 `000/010` 核心壳与其余 ui-controller 分片；最后删除 `src/parts`、`build-parts.js` 与全部 `NearCAExecution`/`NearCAFramework` 过渡桥，切换单次 Vite 构建。

  - **P0-CRYPTO-01 crypto-engine 五片并入四层（2026-12-01，wt/z-crypto）**：2,340 行零依赖密码学整体下沉 `src/infra/crypto/`（`bytes` / `hash` / `bip39` / `encoding` / `secp256k1` / `bip32` / `ed25519` / `near-mpc` 派生内核 / `derive` / `nep413` / `env` / `math` / `i18n`），由冻结的 `crypto` 对象（60 键，与迁移前 `Object.keys(globalThis.NearCACrypto)` 逐字同序）经 `NearCAInfra.crypto` 暴露；NEAR MPC 的**链语义**（网络/signer 合约/domain_id/账户 ID 校验/地址聚合）落在 `src/chains/near/mpc.mjs`，复用同一份派生公式（不写第二套）。旧 5 片 → 1 片 40 行 shim（沿用 `000-core-hash-bip39` 文件名，`globalThis.NearCACrypto = NearCAInfra.crypto` + `module.exports` + `__clearPbkdf2Cache`），legacy 45,719→43,414 行。新层不再读全局：`chains/solana/transfer.mjs` 的本地签名器默认取 `src/infra/crypto`，`domain/send/solana-transfer.mjs` 去掉 `host.NearCACrypto` 兜底（引擎只接受注入，Chains 侧默认 Infra）。等价性证据：① 新旧实现 573 项对拍 0 差异（哈希 12 种长度 ×4、HMAC、PBKDF2、Base58/Bech32/Base64、BIP-39、BIP-32/Ed25519/Schnorr/MPC 全网络·路径·选项、NEP-413 全返回字段、Borsh、键集合与类型）；② 新增 `test/unit/crypto-vectors.spec.mjs` 41 例公开向量（RFC 8032 向量 1/2、BIP-32 官方向量 1 的 m / m/0' / m/0'/1、BIP-39 助记词→seed 含 TREZOR 口令、SLIP-0010 m / m/0'、keccak256 与 SHA-2/SHA3 已知答案、EIP-55 规范 4 例、MPC 历史值、删除全局后仍可签名的行为断言）；③ 旧 `node --test` 318 例（含 E2E 1–30）全绿不变。3 组变异（keccak 轮常量 10 红、Solana 派生路径 1 红、BASE58 字符表 5 红）均还原。

  - **SA-TOKENREG-01 token-registry 六片并入 Infra（2026-12-01，wt/ad-tokenreg）**：2,211 行 / 130KB 的代币与图标注册表整体下沉 `src/infra/token-*.mjs`（8 个新模块，与既有 `token-catalog.mjs` 共 9 个，单个文件 163–405 行，均低于 600 行硬门禁）：`token-icon-map`（内联 SVG/PNG 图标 + 多 CDN 映射）、`token-icon-local-map`（assets/icons 打包映射）、`token-icon-utils`（HTML 转义 / 图标 URL 消毒 / 圆形兜底图标 / 动态图标 localStorage 缓存 / perp 符号归一）、`token-chains`（链别名 + `CHAIN_META` + 14px 角标 SVG + `getSupportedChains`）、`token-icons`（珍珠 SVG / 兜底 SVG / `resolveTokenIcon` 回退顺序 / `renderTokenIconWithBadge`）、`token-catalog-core`（`UNIFIED_CORE_TOKENS`）、`token-catalog-dex`（`DEX_CHAIN_TOKENS`）、`token-catalog-index`（assetId / 链+合约 / 符号索引、静态目录价格回填、目录访问器）。依赖是 DAG（icon-map/local-map → icon-utils → token-chains → token-icons → catalog-*），无环、无第二份数据表。旧 6 片 → 1 片 65 行 shim（沿用 `000-core-icon-data` 文件名，`check-legacy-freeze` 禁止新增分片名），内容只有 `Object.defineProperty` getter 把 `NearCAInfra` 的 18 个同名导出转发到 `globalThis.NearCATokens`；数组/对象返回原引用而非副本，`setLiveDefuseTokens` 原地回价对 17 处旧消费者立即可见。token-registry 目录 2,211→65 行，legacy 总量 40,587 行（冻结基线 42,739，只减不增）。等价性证据：① 从 git HEAD 抽出旧 6 片拼成实现与新实现对拍 208 组图标用例（符号 × 链 × logoURI/内联 data URI/恶意 payload/合约地址）× 43 个链别名 + 价格回填 + 动态图标 + 索引查找，8 张数据表 JSON 逐字节相等，0 差异；② 新增 `test/unit/token-catalog.spec.mjs` 20 例已知答案（USDC/NEAR/BONK/xStocks 精度与合约、EVM 原生哨兵按链解析 ETH/BNB/HYPE、同合约 hype/hood 不混淆、NVDAX→assets/icons 本地优先、显式 logoURI 覆盖、无映射→cryptocurrency-icons→TrustWallet、XSS 转义、价格回填原地生效、兼容层与 Infra 产物同一对象）；③ `npm run build` + `npm run check` 全绿（Vitest 100 文件 1547 例、旧 `node --test` 322 例含 E2E 1–33）。3 组变异（JUP 精度 6→9、打包图标与 CDN 映射顺序对调、arbitrum 别名指向 eth）各 1 红并还原。本卡未动 6 处 `?v=`（`sw.js` / index-html / AppShellViews / 000-core / 230-walletconnect 均在本卡禁改清单内），缓存版本递增留给集成提交。

  - **C4-EARN-METRICS-02 / C5-TOOLS-02 五片下沉：staking 指标 + 池表 + NEAR swap 资金准备 + DCL 执行去重（2026-12-01，wt/subagent-sa-2）**：`100-staking-metrics` 787→156、`010-staking-pools-data` 484→20、`130-near-ref-dcl-swap` 317→112、`135-near-storage-misc` 792→728、`120-near-ref-dex` 278→257（合计 2,658→1,273，-1,385；legacy 39,825→38,441，冻结基线只减不增）。
    - **Infra**：新增 `src/infra/staking-pools.mjs`（21 个池的静态表 + 15 个内联图标 + `STAKING_POOL_ALIASES` + `findStakingPool`/`listStakingPoolIds`），`010` 降为 20 行引用转发 shim（`STAKING_POOLS` 与 `NearCAInfra` 同一数组引用，指标回填对 030/169/170/140 立即可见）；`100` 的 `findStakingPool` 改为 1 行 delegate。
    - **Domain/earn**：`metrics.mjs` 拆成单向 DAG —— `metrics-core.mjs`（原 292 行的纯口径/纯调度逐字下移）、`format-metrics.mjs`（不变）、`metrics-pools.mjs`（39 个上游读取的编排：并发限流 6、DeFiLlama 5500/5800/120ms 竞速与快照回退、早渲染 `onFastUpdate`）、`metrics-pools-near.mjs`（Rhea/Meta Pool/LiNEAR/Stader/Solana LST/Jupiter DAO 整形）、`metrics-pools-evm.mjs`（Lido/Arc/Aave×4/Burrow/sUSDe/kHYPE 整形）；`metrics.mjs` 只留 13 行 barrel，旧分片仍只认 `NearCAExecution.earnMetrics` 一个命名空间。新增 `errors.mjs`（`describeEarnError(code, details, t, ctx)`：把 `135` 的 50 行 code→文案 switch 收成唯一实现，未知 code 返回 null 让调用方保留原错误）。
    - **Chains**：新增 `src/chains/near/swap-funding.mjs`（`planNearSwapFunding` 纯计划 + `resolveStorageDepositYocto` 押金夹取 + `ensureNep141StorageRegistered`/`prepareNearSwapFunding` 注入式执行），`120` 只留端口注入；`domain/swap/near-funding-bridge.mjs` 发布 `NearCAExecution.nearSwapFunding`。
    - **去重**：`130` 的两份 legacy 执行器（`legacyExecuteNearDclPoolSwap`/`legacyExecuteNearRefFinanceSwap`/`legacyRunNearSwapMailbox` 等 ~200 行，与 `domain/limit/execute.mjs` 逐段重复）删除，改为「桥接 → `safeRequire('./domain/limit/execute.mjs')` → 显式失败 `LIMIT_EXECUTION_DOMAIN_UNAVAILABLE`」，并保留钱包/金额的本地守卫与中文文案映射；`135` 的验证人 unstake/withdraw 两个近乎相同的 32 行函数合成一个 `runNearValidatorAction`；`near-storage.mjs` 新增 `NEAR_STORAGE_BYTE_COST_YOCTO`/`storageDepositYoctoForBytes`/`planStorageKeyDeposits`（1 字节 = 1e19 yocto，100 条 key × 64 字节 = 6.4e22 yocto = 0.064 NEAR）。
    - **测试**：新增 5 个 Vitest 文件 42 例真实行为断言（池表 21 项/别名/共享引用、39 任务编排与手算 APY（验证人净值 6.5 / 质押量加权奖励率 0.1% / 两段精度 1.045）、Solana 汇率与 Jupiter 锁仓、Burrow USD 折算与「无价不猜价」、kHYPE 汇率折算、存储押金字节换算、wNEAR 缺口与注册顺序、错误文案表 + 真实 `chain-contracts.js` 接线）；`test/11` 的「源码含 runTasksWithLimit」改为真实并发峰值断言（≤6 且 >1，15 次任务侧调用）；`test/unit/earn-limit-wiring` 的“回退旧执行器”用例改为“桥接缺失仍走同一份 Domain，且不再有 legacy 兜底”。7 组变异（奖励率不除锁仓量 2 红、存储单价 1e19→1e18 3 红、wNEAR 缺口不扣余额 2 红、`near` 别名指向 LiNEAR 1 红、kHYPE 不折汇率 1 红、130 不回退 Domain 1 红、错误表漏 LST 文案 2 红）全部还原。
    - **基线**：`npm run build` + `npm run check` 全绿（Vitest 114 文件 / 1,703 例、`node --test` 327 例含 E2E、依赖边界 315 模块 0 违规、legacy 77 分片 / 38,441 行、缓存版本与 6 处 `?v=` 留给集成提交）。
    - **未做/风险**：① `135` 只剩赎回/退出编排与 RPC/calldata（存储押金逻辑 C5-TOOLS-01 已迁，本卡只补字节换算与去重），再瘦身需动 EVM calldata/EVM 池持仓整形（超出本卡白名单）；② `100` 的 llama 快照仍由旧层写 localStorage（Infra 存储键已存在，迁移会改 E2E 冷启动行为）；③ `120` 的 DCL 报价仍先查 `NearCAIntents.quoteNearDclPoolSwap` 再落 Chains（intents 包未在本卡范围）。

## 5.2 新对话恢复流程（给 AI）

1. 读 `AGENTS.md` → `docs/DEVELOPMENT_GUIDE.md` → `docs/ARCHITECTURE.md` → 本文件 §5.1 → `docs/DECISIONS.md` 最近几条。
2. `git log --oneline -10`、`git status`、`npm run check`，确认与 §5.1 描述一致；不一致先向用户说明。
3. 从“下一步”里挑一项，按 `DEVELOPMENT_GUIDE` §2.4 五步法执行；完成后更新 §5.1 与 `DECISIONS.md`。
## 6. 每次改动的检查清单

- [ ] 这次只改了一层吗？
- [ ] 有没有新增跨层 import？（边界检查必须通过）
- [ ] 有没有对应的真实行为测试？（bug 修复必须先有失败测试）
- [ ] `npm run build` 与 `npm test` 是否全绿？
- [ ] 是否已本地 commit？是否没有 push？

## 7. 给 AI 的提问模板（用户使用）

```
【目标】我要做 ______（一句话，面向终端用户的功能）
【范围】只改 ______ 层 / 这几个文件，其他不要碰
【先做】先给我方案，不要写代码，等我确认
【验收】做完后怎么算成功：______
【禁止】不要换框架、不要新增依赖、不要自动推送
```

新项目开头额外说一句：“先和我讨论技术方案，包括框架、目录结构和分层，确认后再写代码。”

