# Nexus Wallet 架构迁移 · 交接文档

> 生成时间：2026-12-01 21:40（Asia/Shanghai）
> 仓库：`E:\vscode\near-ca-wallet` · 分支 `refactor/layered-architecture` · HEAD `79428b8` · 工作区**干净**
> 交接原因：子代理池当日额度耗尽（`HTTP 402`，12/2 04:16 UTC / 北京时间 12:16 重置），8 张并行卡在上限前未完成

## 0. 一句话现状

四层架构已成型（`app/domain/chains/infra` 共 32,560 行），旧分片从 **50,292 行降到 33,460 行（−33.5%）**，`npm run build` + `npm run check` 在主线**全绿**；剩余 76 个分片里已有大量实现搬到四层，但**尚未清零**，终局删除动作一个都没做。

接手第一步（确认基线）：

```bash
cd /e/vscode/near-ca-wallet
git log --oneline -1          # 期望 79428b8
git status --short             # 期望空
npm run build                  # 期望成功，同步 24 个资源
npm run check                  # 期望：Vitest 2,645 全过 + node --test 356 全过
```

**如果 `npm run check` 有红，先查是不是环境问题**（见 §7.1）。

---

## 1. 目标与硬约束

### 目标
把 `src/parts/` 的 76 个旧分片（33,460 行）全部迁到四层，删除 `src/parts` 与拼接构建（`scripts/build-parts.js`），改为单次 Vite 构建。

### 四层职责与依赖方向（只能向下）
```
UI (src/app/)  →  Domain (src/domain/)  →  Chains (src/chains/)  →  Infra (src/infra/)
```
- **UI**：只管渲染。**严禁**接触私钥/助记词，**严禁**直接发 RPC 或 import 链适配器
- **Domain**：交易生命周期与资产聚合，只经 `ChainAdapter` 接口调用链。**严禁** import UI/State/具体链实现
- **Chains**：一链一适配器（build/sign/broadcast/estimateFee）。**私钥只允许存在于这里**
- **Infra**：加密存储、RPC 池、WS 重连。**不得** import Chains/Domain

### 项目红线（AGENTS.md，不可违反）
1. **零假数据**：接口没返回就显示 `--`，绝不写 0 冒充
2. **未接通真实签名广播的功能不得上线**
3. **先校验余额再发网络请求**，提示格式 `XXX 余额不足 (当前可用: ...)`
4. **中英双语**：新增 UI 必须带 `data-i18n`，动态文案用 `t(zh,en)`
5. **表单双清**：切币/切链/翻币对/提交成功/关闭弹窗 → 必须清空金额与委托价，render 里禁止反向读 DOM
6. **不改 Hermes 源码**；**不 git push**；**不合并 main**；**不新增依赖**

### 产品阶段（2026-12-01 用户明确）
**仍在开发阶段，不做存量用户兼容。** 行为可以直接收紧（例：WalletConnect 未授权链直接返 4100、换钥同钥本地拒绝），不必写兼容分支或旧数据迁移补丁。但**真实性红线与私钥边界不因此放宽**。

---

## 2. 已验证的基线数据（可直接引用）

| 指标 | 数值 |
|---|---|
| HEAD | `79428b8` |
| `src/parts` | **76 片 / 33,460 行**（冻结基线 33,536） |
| `src/app` | 56 文件 / 10,949 行 |
| `src/domain` | 145 文件 / 25,280 行 |
| `src/chains` | 60 文件 / 10,068 行 |
| `src/infra` | 52 文件 / 10,263 行 |
| 执行桥 `NearCAExecution` | **44 个命名空间**（过渡用，终局要删） |
| Vitest | 2,645 例（`test/unit/*.spec.mjs`） |
| node --test | 356 例（`test/*.test.js`，含真实浏览器 E2E 约 40 条） |
| 缓存版本 | `?v=7.19`（6 个文件共 45 处） |

分片分布：

| 目录 | 行数 | 状态 |
|---|---|---|
| `ui-controller` | 21,990 | 页面胶水，**主战场** |
| `chain-contracts` | 6,032 | 多为薄 delegate，实现已在 `chains/` |
| `near-intents` | 3,740 | 同上，实现在 `domain/swap` + `infra` |
| `state` | 1,595 | 词典已迁，剩 `state` 对象 + 渲染分发 |
| `token-registry` | 64 | 只剩转发 shim |
| `crypto-engine` | 39 | 只剩 `NearCACrypto = NearCAInfra.crypto` shim |

---

## 3. 已完成的工作（54 个迁移切片 + 9 个修复）

### 已完整迁入四层的领域
- **Vault/安全**：AES-256-GCM 信封、IndexedDB key provider、原生 Keystore/Keychain、旧明文迁移 plan/migrate/verify/rollback、secret 深扫（`domain/wallet/secret-scan.mjs`）
- **Crypto 引擎**：13 个 `infra/crypto/*.mjs`，`NearCAInfra.crypto` 60 键，与旧 `NearCACrypto` **同一引用**；573 项新旧对拍 0 差异
- **Send**：`domain/send/*`（submission/errors/activity/route-preview/sheet/preflight/receipt）+ `chains/{near,evm,solana,bitcoin,pearl}/transfer.mjs`
- **Swap**：`domain/swap/*`（smart-hub / confidential / relay-exec / near-pair / near-smart-router / quote-select / order-view / order-followup / exec-guard / exec-sequence / execution / form-state / button-state / catalog / amounts / intents / recovery）
- **Earn**：`domain/earn/*`（metrics*、pools、errors、execute、redeem、actions、position-items）
- **Perps**：`domain/perps/*`（positions、tpsl、funding、orderbook、chart、chart-svg-scene、chart-svg-markup、chart-canvas-scene、chart-interaction、markets、live-feed、market-data、trade-previews、trade-flow、fills）
- **Limit**：`domain/limit/*`（dcl、execute、selection、form-model、token-select）
- **Tools**：`domain/tools/*`（near-storage、mining、solana-rent）
- **WalletConnect**：`domain/wallet/wc-{pairing,session,request}.mjs`（688 行）+ `chains/*/wc-signer.mjs`（247 行）
- **DApp**：`domain/wallet/dapp-{policy,connections,context,results,accounts}.mjs` + `infra/dapp-*.mjs`
- **i18n**：`src/app/i18n/dict.mjs`（327 条词条，与旧词典 **sha256 完全一致**）+ `apply.mjs`

### 已迁进 Preact 的页面
Perps（票面/盘口/持仓/资金费/图表）、Send、Earn、Limit、Storage、NEAR 密钥、代币详情、代币列表、代币选择器、Home、Receive、swap 订单卡、WalletConnect 审批、DApp 浏览器 —— 全部走「旧层推视图模型 + Preact 唯一写入者 + `useLayoutEffect`」模式，并用 E2E 断言 `innerHTML` 写入 0 次。

### 顺带修掉的真实缺陷
1. **DApp 浏览器签名旁路（P0）**：旧 `_processNativeBridgePayload` 把含 `evmPrivateKey` 的 wallet 直接交给 DApp RPC handler，任何内置浏览器页面点一下确认就能签名。现已强制走 WC 授权链
2. **`isDirectHubBridge` 不可达**：同币跨链的直桥组合被错误剪枝，直桥路径永不可达
3. **假市价**：`resolveLimitMarketRate` 把 `poolInfo=null` 当 0 点算出 `1.0` 假价
4. **Domain 文案从未生效**：`describeEarnError` 被以 `(err, ctx)` 错签名调用，第二参本该是 `t`
5. **原型污染**：`applyLanguage` 用 `dict[key]` 取值，`key='toString'` 会取到原型方法
6. **重复实现**：删掉 `030-ref-dex` 与 `chains/near/ref-dex.mjs` 的 DCL 报价 + 池表、`EVM_CHAINS` 副本、三处 ethers `Interface` 编码等 20+ 处

---

## 4. 未完成的工作与分配建议

### 4.1 最重要：8 个未提交的 worktree（半成品）

额度耗尽时 8 张卡全在写盘中途，**下面这些改动都没提交、都没验证完成**：

| worktree | 目标 | 改动规模 | 我实测状态 |
|---|---|---|---|
| `.worktrees/subagent-sa-0-f64531c4` | 163 降到 <250 行 | 7 文件 +319/−978 | 未验证 |
| `.worktrees/subagent-sa-1-01f5d7b7` | 162 降到 <350 行（**已删整个 162 分片**） | 3 文件 +8/−914 | **`build` 通过，`check` 有 8 例红** |
| `.worktrees/subagent-sa-2-1cae07e5` | 080 降到 <500 行 | 6 文件 +379/−647 | **`build` 失败**（重复声明报错） |
| `.worktrees/subagent-sa-3-c533f4c7` | 164 降到 <400 行 | 3 文件 +223/−610 | 未验证 |
| `.worktrees/subagent-sa-4-6e80b5db` | WC 229/230 降到 <600 行 + 修私钥透传 | 8 文件 +406/−725 | 未验证 |
| `.worktrees/subagent-sa-5-73bceae9` | 限价单降到 <800 行 | 4 文件 +541/−731 | 未验证 |
| `.worktrees/subagent-sa-6-56d11c04` | 131 降到 <200 行 | 3 文件 +136/−570 | 未验证（日志见 `test/28` 有红） |
| `.worktrees/subagent-sa-7-982540f9` | 修 `notifyFrameworkState` | 4 个新测试文件，无 src 改动 | 未验证 |

**处置建议（按性价比）**：
1. **先救 `sa-1`（162）**：它已经删掉了整个 `162-perps-orderbook.part.js`，只剩 8 例测试红。这是唯一一个「分片数真的能减 1」的半成品，修完立竿见影
2. **再救 `sa-4`（WC）**：含安全修复（`privateKeyStr` 不再透传给旧 `contracts` 层）
3. **`sa-2` 的 build 错误**是重复声明，通常 5 分钟能定位；但工作量最大，可放最后
4. **`sa-7`（notify 修复）**：只有测试文件没有源码改动，说明它做到一半。这个 P2 本身值得修（见 §5.3）
5. **其余按需**：不要盲目 `git merge`，先 `git -C <worktree> diff` 审一遍再决定

> 每个 worktree 的 `node_modules` 是 junction 指向主仓，已被 gitignore，不要提交。

### 4.2 主线剩余工作（按风险排序）

| 块 | 行数 | 说明 |
|---|---|---|
| `ui-controller` 其余分片 | ~14,000 | 逐片搬 Preact / Domain，见 §4.3 |
| `state/010-i18n-dict`(210) + `020-i18n-render`(890) + `000-store`(495) | 1,595 | **必须与 F4 一起做**，见 §5.1 |
| `ui-controller/000-core`(535) + `010-security`(709) + `240-lifecycle`(1,026) | 2,270 | IIFE 的头和尾，**必须最后一起删** |
| `chain-contracts` 残余 | 6,032 | 多为薄 delegate |
| `near-intents` 残余 | 3,740 | 同上 |
| `token-registry`(64) + `crypto-engine`(39) | 103 | 纯 shim |

### 4.3 我犯过的一个错误：白名单给窄了

上一批 8 卡**全部没达标**，5 个分片的子代理给出同一个理由：**我把 `src/app/main.jsx` 和 `src/app/views/PerpsView.jsx` 列进了禁改清单**。

Vite 只有一个入口 `src/app/main.jsx`。新写的 `PerpOrderbookPanel.jsx` **没有合法 import 路径就进不了 bundle**，`#perp-ob-mid-badge` 这类节点也没有可挂的 PanelSlot。结果就是「面板写了，挂不上去」。

**派卡时务必放开**：
- `src/app/main.jsx`（新增 mount 导出）
- `src/app/views/PerpsView.jsx`（把节点改成 PanelSlot）
- 对应的 `src/domain/<层>/*.mjs`（否则编排无法下沉）

### 4.4 建议的下一批卡片（可直接派）

1. `163-perps-trade`（现 567）→ <250：票面节点改 PanelSlot、余额不足真禁用、`trade-flow.mjs` 拆分
2. `162-perps-orderbook`（现 913）→ <350：中间价/倒计时改 PanelSlot、handler 变 Domain reducer
3. `080-send`（现 922）→ <500：`executeUnifiedSend` 286 行进 Domain、输入框改受控
4. `164-perps-funding`（现 800）→ <400：报价/轮询进 `domain/perps/funding-transfer.mjs`
5. `229/230`（现 1,072）→ <600：SDK 生命周期进 `infra/walletconnect/`、`buildWcPorts` 进 `chains/*/wc-ports.mjs`、**修 `230:493` 私钥透传**
6. `150/151`（现 1,312）→ <800：视图模型进 `domain/limit/form-model.mjs`
7. `131`（现 625）→ <200：变 Domain 动作描述符表（参考 `domain/earn/actions.mjs`）
8. `161-perps-chart`（现 1,106）→ <400：手势/惯性时序进 Domain
9. `235-dapp-browser`（现 679）→ <400：安全关键编排进 `domain/wallet/dapp-*`（**不得把签名移进 UI**）
10. `040-balance-sync`（现 792）→ <500：FastNear/质押扇出编排进 Domain

---

## 5. 三个必须与终局一起处理的结构性问题

### 5.1 `state` 三片是耦合的，不能单独搬

我有一张卡试图搬 `000-store`，被子代理正确驳回。核实后的真实情况：

- **`state` 对象定义在 `010-i18n-dict.part.js:691`**，不在 `000-store`
- **全局发布在 `020-i18n-render.part.js:877`**（`root.NearCAState = state`）
- `000-store` 只有存储键常量 + 钱包整形函数

**为什么不能单独搬**：`src/state.js` 是 index.html 第 9 个 `defer` 脚本，`framework-ui.js` 是第 11 个。`010` 在**模块求值阶段**就要用 `safeStorageGet` 和存储键常量。而依赖门禁双向禁止 `src/parts ↔ src/app` 互相 import。

**结论**：`state` 三片必须在 F4 阶段和「改 index.html 脚本顺序 + 单模块入口」一起做。

### 5.2 `ui-controller` 是一整个 IIFE，删不了一片一片删

`src/ui-controller.js` 由 `build-parts.js` 把 43 个分片拼成**一个立即执行函数**：

```
(function (root) { 'use strict';   ← 000-core 开头
  ...010-security / 020-navigation / 080-send / 120-swap / ...
})(...);                           ← 140-exports 收尾
```

所以：**`000-core` 和 `240-lifecycle` 不是「两个文件」，是 IIFE 的头和尾**。只要还有任何一个分片没搬走，它们就不能删。行数会稳步下降，但**片数长期停在 76，然后在 F4 附近一次性归零**。这是正常现象，不是卡住。

### 5.3 `notifyFrameworkState` 恒为 undefined（P2，未修）

浏览器里 `window.NearCAFramework` 被 vite IIFE 覆盖成**导出命名空间集合**，而 `main.jsx` 没导出 `notifyFrameworkState`。后果：

- `000-store.emitStateTopic` 的 `typeof` 守卫**一直是静默 no-op**
- 所有主题订阅**从来没生效过**
- Preact 视图一直靠 `renderAll()` 硬刷才更新
- 同一个根因早年也坑过 `nearStorageTools` 与 `__preactOwnsPerpTicket`

修法：`main.jsx` 显式导出该函数（或发布独立全局键），`emitStateTopic` 改为缺键时打**带主题名**的 warn 而不是静默。

---

## 6. 终局 F4 步骤（不可逆，动手前先备份 + 跑全量）

详见 `docs/MIGRATION_FINALE.md`（我已按实际结构修正过）。要点：

1. 删 `src/parts/ui-controller/`（需所有分片已搬完）
2. 删 `src/parts/state/` + `index.html` 里的 `src/state.js` 脚本标签；state 库改由 app bundle 发布
3. 删 `chain-contracts` / `near-intents` / `token-registry` / `crypto-engine` 残余
4. 删 **44 个** `publishExecutionBridge` 调用与 `domain/bridge/legacy-bridge.mjs`
5. 删 `scripts/build-parts.js` / `build-infra.js` / `build-jsqr.js`
6. `index.html` 改单入口 `<script type="module" src="/src/app/main.jsx">`
7. `package.json` 的 `build` 改单次 `vite build`
8. 精简 `scripts/sync-assets.js`（Android/iOS 的路径假设要一起改）
9. 处理 27 个 `test/*.test.js` 里 238 处 `readFileSync` 源码字符串断言（多数已随卡片改成行为断言，剩余随分片删除）

---

## 7. 实战踩坑清单（血泪，务必先看）

### 7.1 环境
1. **`npm test` 已串行化**（`node --test --test-concurrency=1`）。别改回并行：三个 E2E 套件并发各起一个 headless Chrome，CPU 竞争会出假红
2. **8 个以上子代理并行时 E2E 会偶发超时**（`MISSING #onboard-choice-panel` / `receive QR canvas`）。**重试一次即可，绝不允许放宽断言或跳过测试**
3. **worktree 没有 `node_modules`** 时要建 junction：`New-Item -ItemType Junction -Path <wt>\node_modules -Target E:\vscode\near-ca-wallet\node_modules`（gitignore 内，不要提交）
4. `check:deps` 依赖 `dependency-cruiser`，只在主仓 node_modules 里

### 7.2 测试陷阱
5. **接线测试读的是生成产物** `src/ui-controller.js`。**改了分片必须先 `npm run build` 再跑测试**，否则测的是旧代码
6. **警惕「自洽比对」**：拿新实现和旧实现互相比，两边一起错就一起对。已知答案必须用**绝对常量表**（例：强平价 `60000*(1-1/10+1/(2*50))=54600`、盘口 0.5 tick 累计 `[3,6]`、存储 1 字节 = 1e19 yocto）
7. **测试不够锐利杀不死变异**：Perps 图表的 `floor→ceil` 变异首次存活，因为用例全是整数像素。补「非整数落点 100px、宿主 left=60」才杀死
8. **禁止新增「读源码找字符串」的测试**冒充行为验证（AGENTS §10.2）。已有的要逐步改成真实调用断言

### 7.3 迁移陷阱
9. **`window.NearCAFramework` 只有 `main.jsx` 裁剪过的旧命名导出**。新增的 Domain 符号**不会自动出现**，Node 单测因 `safeRequire` 全绿但**浏览器抛 TypeError**。必须经 `publishExecutionBridge(name, api)` 发布，并加「同一函数引用」测试
10. **`120/121/122` 是同一个 `executeActiveSwap` 函数体按行切成的三片**。120 会调用 121 里声明的函数但早于声明执行 → 共享缓存必须用 `var`，用 `let` 会 TDZ 报错
11. **删除分片时注意跨分片共享函数**：`requireNearStakeChains`（定义在 110）、`nearSignCall`（定义在 135）是同一 IIFE 作用域里的共享 helper，删分片时要一起迁
12. **像素验收用几何比对而非肉眼**：采 `getBoundingClientRect` + computed style 逐元素比，容差 1px；SVG/Canvas 用**逐字节 diff**（Perps 图表 23 组 SVG sha256 一致、514KB 0 差异）

### 7.4 文档冲突
13. 8 卡并行时 `docs/DECISIONS.md`、`docs/REFACTOR_PLAN.md` 必冲突。解决策略：**两侧内容顺序拼接**（HEAD 在前、分支在后），保留原 CRLF/LF 风格。仓库里有现成脚本 `.hermes/resolve_docs.py` 可用

### 7.5 每批合入后的必做动作
```bash
npm run build                      # 先 build
npm run check                      # 全绿才算通过
# 然后 bump 缓存 6 处文件（sw.js / 000-head-shell / 090-scripts-footer /
#   AppShellViews.jsx / 000-core / 230-walletconnect，共 45 处 ?v=）
node scripts/check-legacy-freeze.js --update-baseline
git add -A && git commit -m "chore(release): cache 7.2x, legacy baseline xx,xxx"
```

---

## 8. 关键文件索引

| 用途 | 路径 |
|---|---|
| 规范总纲 | `AGENTS.md` |
| 任务手册 | `docs/DEVELOPMENT_GUIDE.md` |
| 终局架构 | `docs/ARCHITECTURE.md` |
| 迁移计划与进度 | `docs/REFACTOR_PLAN.md`（§5.1 当前进度） |
| 决策记录 | `docs/DECISIONS.md`（读最近 10 条） |
| 删除清单 | `docs/MIGRATION_FINALE.md` |
| 冻结基线 | `docs/legacy-freeze-baseline.json` |
| 拆片构建 | `scripts/build-parts.js`（终局删除） |
| 门禁脚本 | `scripts/check-{legacy-freeze,dep-boundary,file-size,ui-globals}.js` |
| 过渡桥 | `src/domain/bridge/legacy-bridge.mjs`（终局删除） |
| 文档冲突解决 | `.hermes/resolve_docs.py` |

---

## 9. 不要做的事

1. **不要 `git push`、不要合并 `main`、不要新增依赖**（`@preact/preset-vite` 已在 devDependencies，不是新增）
2. **不要把私钥/助记词搬进 Domain 或 UI**。签名只能发生在 `src/chains/*/signer` 或 `wc-signer`
3. **不要为「跑得通」而放宽断言、跳过测试、写假数据**
4. **不要在 UI 里直接发 RPC**，也不要让 Domain import Chains 的具体实现
5. **不要盲目 merge 那 8 个未提交的 worktree**——先 `git diff` 审，再决定救还是弃
6. **不要把行数目标当成唯一指标**：有 5 张卡「达标失败但质量正确」（拒绝把网络请求塞进 UI），这种要肯定而不是强行压行数
7. **不要用片数判断进度**：76 片会长期不动，然后在 F4 一次性归零
