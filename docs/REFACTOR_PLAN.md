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

## 5. 阶段计划

### 阶段 0：记录与规则（不改业务代码）
- [x] 建分支 `refactor/layered-architecture`
- [x] 写本计划文档
- [x] 在 `AGENTS.md` 增加分层与工作流规则

### 阶段 1：工具与护栏
- [x] 加依赖边界检查（`dependency-cruiser`，`.dependency-cruiser.cjs`），违反分层时报错（已用故意违规验证会拦截）
- [x] 加 Vitest（`vitest.config.mjs`，新测试放 `test/unit/*.spec.mjs`，与旧 `node --test` 并存）
- [x] 加 `npm run check`：一次执行边界检查 + Vitest + 旧测试

### 阶段 2：真实行为测试（先护住最关键路径）
- [x] 助记词 → 各链地址派生（EVM/Solana/BTC Taproot 对照公开向量，EVM 另与 ethers 逐项对照）
- [ ] 地址校验、金额与手续费计算
- [~] 签名：Ed25519 已对照 RFC 8032；EVM/BTC/Solana 交易签名待补
- [ ] 发送前余额校验的真实行为
- [ ] 测试网冒烟脚本（发版前手动执行，小额转账）
- [ ] 梳理并标记“读源码找文字”的旧测试，逐步替换（不一次性删除；`08-build-parts` 与 `90-browser-e2e` 保留）

### 阶段 3：按层迁移（顺序固定，每步保持全绿）
- [~] 3a Infra（进行中）
  - [x] `src/infra/http.mjs`（带超时/取消的 JSON 请求）与 `src/infra/rpc-pool.mjs`（多节点故障切换、延迟对冲竞速、冷却、`fatal` 确定性错误直抛、本地代理优先、可共享冷却表），打包为 `src/infra.js`（全局 `NearCAInfra`，由 `scripts/build-infra.js` 生成，在 `index.html` 中先于其他脚本加载）
  - [x] **5 处重复的 `fetchJsonWithTimeout` 全部收敛到 `NearCAInfra.requestJson`**：`chain-contracts`、`near-intents`、`ui-controller/061`、`limit-orders.js`、`hyperliquid-perps.js`
  - [x] **5 处手写的故障切换循环收敛到 `RpcPool`**：Solana `callSolanaRpc`、EVM `callEvmRpc` 与 `withEvmProviderFailover`、NEAR `nearRpcPostAsync` 与 `_execNearRpcQueryWithFallback`。各链仍保留各自的“响应是否算失败”判定（这是链特有业务策略，不属于 infra）
  - [x] 迁移前先写 20 个特征测试钉住旧行为（`test/unit/legacy-rpc-characterization.spec.mjs`），迁移后全部通过
  - [x] 顺带修复的旧缺陷：Solana 发送交易遇到确定性错误（如参数无效）时，原代码的 `throw` 被同一 `try` 的 `catch` 吞掉，导致白白请求备用节点，并把健康的主节点冷却 90 秒；现在只请求一次且不冷却
  - [ ] 仍未迁移的节点选择逻辑（行为各异，需逐处先写特征测试再迁）：`040-solana` 的 `raceSolanaTokenRpc`（`Promise.any` 竞速）、`_aggCooldownUntil`（聚合器冷却）、`ui-controller/061` 的 `EVM_LOGS_FALLBACK_RPCS`、`mining-pro.js` 的 RPC 网关
  - [ ] 重复的工具函数：`safeRequire` / `getCryptoEngine` / `getTokenRegistry` / `t()` / `getLang()` 在多个模块各复制一份，待统一
  - [ ] WebSocket 重连（现仅 `ui-controller/163-perps-trade` 一处 `new WebSocket`）
  - [ ] 本地加密存储（`localStorage` 分散在 20+ 个文件中，需先梳理）
- [ ] 3b Chains：定义 `ChainAdapter` 接口，逐链迁移 EVM → Solana → BTC → NEAR
- [ ] 3c Domain：交易生命周期状态机、资产聚合 Store
- [ ] 3d UI：`src/app/` 只通过 Domain 暴露的接口取数据与触发操作

### 阶段 4：收尾
- [ ] 逐步移除 `src/parts/` 拼接与全局变量
- [ ] 更新 `docs/FEATURES_SPEC.md` 与本计划
- [ ] 用户验收后，由用户决定是否合并 `main` 与推送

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

