# 架构决策记录（ADR）

> 规则：每做一个影响结构、选型、行为的决定，追加一条；写“为什么”，而不只是“做了什么”。新对话的 AI 先读最近几条，避免推翻已有决定或忘记原因。
> 格式：日期 · 标题 / 背景 / 决定 / 后果。

## 2026-11-29 · 采用四层架构，依赖只能向下
- 背景：每次改动不是引入新 bug，就是旧 bug 没修好；AI 常把逻辑写进前端；`ui-controller` 同时包含视图、业务、链调用。
- 决定：UI → Domain → Chains → Infra 四层，依赖方向用 `dependency-cruiser` 强制检查（`npm run check:deps`）。
- 后果：新代码必须放入对应目录；违规时构建失败。

## 2026-11-29 · 逐步迁移，不推倒重写
- 背景：功能多（兑换、永续、限价、质押、WalletConnect、DApp 浏览器），钱包已在手机上运行，重写风险大。
- 决定：用“特征测试 → 新模块 → 薄封装替换 → 清理”的五步法逐块迁移（见 DEVELOPMENT_GUIDE §2.4）。
- 后果：过渡期会同时存在新模块与旧分片；旧分片不得再堆新功能。

## 2026-11-29 · 测试策略：真实行为测试 + 特征测试，淘汰“读源码找文字”
- 背景：旧测试约 1291 处检查是读源码找文字，测试全绿但实际有问题。
- 决定：新测试放 `test/unit/*.spec.mjs`（Vitest）；关键密码学用公开向量/独立实现对照；迁移前先写特征测试；旧测试按“浏览器端到端保留、构建同步测试迁移期保留、读源码测试逐步替换”处理。
- 后果：`npm run check` = 边界检查 + Vitest + 旧测试。

## 2026-11-29 · Infra 以 ES 模块编写，打包成全局脚本 `src/infra.js` 供旧代码使用（过渡桥）
- 背景：旧代码是全局 IIFE 脚本，不能直接 `import`。
- 决定：`src/infra/*.mjs` 为源码，`scripts/build-infra.js`（esbuild）打成 `src/infra.js`（全局 `NearCAInfra`，同时 CommonJS 导出以兼容 Node 测试），在 `index.html`、`sw.js`、`sync-assets.js` 中先于其他脚本加载。
- 后果：`src/infra.js` 是生成文件（已加入 .gitignore）；最终阶段统一 Vite 构建后这座桥会拆除。

## 2026-11-29 · RpcPool 只管“选节点/冷却/对冲”，响应是否失败由各链决定
- 背景：Solana/EVM/NEAR 各写一份故障切换循环，错误分类与冷却时长不同。
- 决定：`createRpcPool({endpoints, cooldownStore, shouldCooldown})`，attempt 返回 `success / retry(cooldownMs) / fatal(error)`；支持延迟对冲（`hedgeDelayMs`）与本地代理优先（`preferFirstAlone`）。
- 后果：新链接入不得再手写 `for (url of endpoints)`。

## 2026-11-29 · 确定性错误不冷却节点，也不换节点
- 背景：发现 Solana 旧代码里确定性错误的 `throw` 被同一 `try` 的 `catch` 吞掉，白白请求备用节点并误冷却健康主节点。
- 决定：用 `fatal(error)` 表达“业务层已确定的错误”，立即抛出；revert/参数无效/余额不足属于此类。
- 后果：已有测试覆盖（`legacy-rpc-characterization.spec.mjs`）。

## 2026-11-29 · WalletConnect 钱包图标使用仓库 Logo 的 GitHub raw 链接
- 背景：`icons` 指向 `near.org/favicon.ico`，DApp 加载失败显示文字图标；钱包是原生应用，没有自己的网站。
- 决定：使用 `raw.githubusercontent.com/zhic49280-oss/near-ca-wallet/main/assets/nexus-logo-{192,512}.png`。
- 后果：仓库必须保持公开，Logo 文件不能删除或改名；将来有自有域名后应改成自有链接。

## 2026-11-29 · 技术选型方向（尚未全部落地）
- 构建：最终统一用 Vite 单次构建（ES 模块 + 按需拆分），拆除 `src/parts/` 拼接与全局变量。
- 语言：新代码目前用 JS + JSDoc（`.mjs`）；计划逐步迁移到 TypeScript，且迁移顺序与分层顺序一致（Infra → Chains → Domain → UI）。
- 理由：先把“边界”立住，再加类型，避免同时做两件大事导致无法定位问题。
