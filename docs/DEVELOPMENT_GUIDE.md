# Nexus Wallet 开发指南（给 AI 与开发者）

> 目的：让任何新对话里的 AI 在动手前都能知道“项目长什么样、往哪改、怎么改才规范”。
> 先读本文件，再读 `AGENTS.md`（红线）与 `docs/ARCHITECTURE.md`（架构），最后看 `docs/REFACTOR_PLAN.md` 末尾的“当前进度”。

## 0. 开工前必做（每次对话都要）

1. 读 `AGENTS.md`（红线）→ 本文件 → `docs/ARCHITECTURE.md` → `docs/REFACTOR_PLAN.md` 的「当前进度」→ `docs/DECISIONS.md` 最近几条。安全相关改动加读 `docs/SECURITY_BASELINE.md`；执行方式与切片顺序见 `docs/EXECUTION_PLAN.md`；分片耦合见 `docs/LEGACY_INVENTORY.md`。
2. `git status` 确认工作区干净、当前在 `refactor/layered-architecture`（或用户指定分支）。
3. `npm run check` 跑一遍，记录基线（全部应为绿）。基线不绿先报告，不要在红的基础上继续改。
4. 复述需求：这次要改 **哪一层、哪几个文件、做到什么算完成**，让用户确认后再动手。

## 1. 项目一句话与四层架构

自托管多链钱包（NEAR 账户为中心，MPC 签名跨链）。四层，依赖只能向下：

```
UI（src/app/）→ Domain（src/domain/）→ Chains（src/chains/）→ Infra（src/infra/）
```

| 层 | 管什么 | 绝对不能做 |
| --- | --- | --- |
| UI | 长什么样、动画、交互 | 碰私钥/助记词、发链上或 RPC 请求、import chains/infra |
| Domain | 交易生命周期状态机、多链资产聚合、整理成 UI 可直接用的数据 | 依赖 UI、直接依赖具体链 SDK |
| Chains | 每条链一个适配器，统一 `ChainAdapter` 接口 | 依赖 UI/Domain |
| Infra | RPC 节点池、HTTP、加密存储、WebSocket 重连 | 依赖任何上层；做国际化 |

当前状态：只有 UI（Preact）和 Infra（部分）已经落地，Chains/Domain 的代码仍在旧的 `src/parts/` 分片里，迁移进度见 `docs/REFACTOR_PLAN.md`。

## 2. 任务手册（按任务类型查）

### 2.1 修 bug
1. 用一句话写出：现象、期望、在哪一层。
2. **先写一个能复现的失败测试**（`test/unit/*.spec.mjs`，Vitest）。必须调用真实函数、断言运行结果。
3. 确认测试失败，且失败原因就是这个 bug。
4. 做最小修改，使测试变绿。
5. `npm run check` 全绿，本地 `git commit`（一个 bug 一个提交）。
6. 在 `docs/DECISIONS.md` 追加一条（如果这个 bug 暴露了设计问题）。

### 2.2 新增一个功能（新页面/新操作）
1. 先在 `docs/FEATURES_SPEC.md` 写需求（用户视角）。
2. 判断分层：纯展示 → UI；状态流转/聚合 → Domain；链上交互 → Chains；网络/存储 → Infra。
3. 自底向上实现：Infra → Chains → Domain → UI；每一层都带测试。
4. UI 只能通过 Domain 暴露的 hook/函数拿数据，不能直接 import 链或 infra。
5. 所有用户可见文案走 i18n（中英双语，见 AGENTS.md §3）。
6. 更新 `docs/FEATURES_SPEC.md`，`npm run check` 全绿，本地 commit。

### 2.3 接入一条新链
1. 在 `src/chains/<chain>/` 新建适配器，实现 `ChainAdapter`（`buildTx / sign / broadcast / estimateFee / getBalance / validateAddress`）。
2. 链上节点用 `NearCAInfra.createRpcPool`（见 `src/infra/rpc-pool.mjs`），**不要自己写 `for (url of endpoints)` 或 `_xxxCooldownUntil`**。
3. HTTP 请求用 `requestJson`，**不要自己写 `fetchJsonWithTimeout`**。
4. 判断“响应算不算失败”的链特有规则写在适配器里，用 `success()/retry()/fatal()` 告诉节点池。
5. 写契约测试：已知助记词 → 已知地址（用公开测试向量或独立实现对照）；已知交易 → 已知签名；故障切换行为。
6. 在 Domain 的链注册表里登记，UI 无需改动（如果必须改 UI，说明抽象漏了，先停下来讨论）。

### 2.4 迁移一块旧代码到新层（“剥洋葱”五步法，已在 Infra 上验证过）
1. **盘点**：找出旧代码在哪些分片里、有几份重复、行为是否一致。
2. **特征测试**：只通过对外导出的函数 + 模拟网络，把现有行为钉住（包括奇怪的行为），旧代码上必须全绿。
3. **新模块**：在目标层目录新建，带完整测试，不改旧代码。
4. **替换**：旧函数改成调用新模块的薄封装，保留原函数名与返回形状；跑特征测试 + 全量测试。
5. **清理**：确认无引用后删除旧实现；更新 `REFACTOR_PLAN.md` 进度与 `DECISIONS.md`。
- 特征测试里如果发现旧代码的缺陷：先如实标注成“已知缺陷”并钉住，再单独做一次提交修复，并翻转断言。

### 2.5 改 UI
- 只改 `src/app/`。组件放 `components/`，页面放 `views/`，弹窗放 `sheets/`。
- 表单生命周期、移动端 5 项清单、375px 适配：见 AGENTS.md §4。
- 不要在组件里调用 `fetch`、读写 `localStorage`、碰私钥。

## 3. 代码规范

- **文件大小**：新增源码文件目标 ≤ 300 行，硬上限 600 行；超了就拆。旧分片的 50KB/60KB 上限继续有效，直到被迁走。
- **命名**：模块与文件用 kebab-case；类型/接口 PascalCase；函数 camelCase；常量 UPPER_SNAKE。
- **错误处理**：基础设施层抛带 `code` 的错误（`TIMEOUT / ABORTED / NO_FETCH`），不做国际化；文案翻译只在 UI 或最靠近 UI 的一层做。
- **异步**：所有网络请求必须有超时与取消；不允许静默吞错（至少要有用户可见的反馈或日志）。
- **私钥**：只存在于 Chains 的签名流程内，不进入 Domain 的状态对象，不进入 UI。
- **测试**：新增行为必须有测试；金额、地址、签名用已知答案对照；不写“读源码找文字”的测试。
- **依赖**：不得擅自新增运行时依赖；开发依赖也要先问用户。

## 4. 完成的定义（Definition of Done）

- [ ] 有对应的真实行为测试，bug 修复有先失败后通过的复现测试。
- [ ] `npm run check` 全绿（依赖边界 + Vitest + 旧测试）。
- [ ] `npm run build` 成功（涉及运行时代码时）；涉及发布则按 AGENTS.md §5 递增缓存版本。
- [ ] 没有新增跨层 import；没有新增重复实现。
- [ ] 文档同步：`FEATURES_SPEC.md`（功能）、`REFACTOR_PLAN.md`（进度）、`DECISIONS.md`（决策）。
- [ ] 本地 `git commit`，提交信息写清做了什么和为什么；**不 push、不合并**。
- [ ] 用通俗中文向用户汇报：改了哪些文件、怎么验证的、还没做什么。

## 5. 常见陷阱（已踩过的坑）

- 把“确定性错误”（revert、参数无效）和“节点故障”混为一谈：前者应立即抛出且**不冷却节点**，后者才换节点。
- 在同一个 `try` 里 `throw` 又在同一个 `catch` 里吞掉。
- 默认参数写 `now = Date.now` 会固定函数引用，假时钟失效；要写 `now = () => Date.now()`。
- 把“测试全绿”当成“功能正确”：要看测试是否真的在调用代码。
- 一次改多层、多需求，导致无法定位新 bug。

## 6. 禁止事项

- 未经用户确认：`git push`、合并到 `main`、删除分支、更换框架、新增依赖、调整目录结构。
- 直接编辑生成文件：`index.html`、`src/{ui-controller,chain-contracts,near-intents,token-registry,state,crypto-engine}.js`、`src/framework-ui.js`、`src/infra.js`。
- 为让测试通过而修改断言（结构性变化除外，需在提交说明里写明原因）。
