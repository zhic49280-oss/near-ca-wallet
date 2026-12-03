# Nexus Wallet · 四层迁移交接（剩余：旧全局退役）

> 生成：2026-12-02 深夜 · 分支 `refactor/layered-architecture`
> 接手者需要知道：**架构迁移已完成**，剩余工作只有一件事 —— 把 `NearCA*` 旧全局彻底退役，并迁移 85 个测试文件的注入方式。

---

## 1. 已完成的部分（不需要重做）

| 指标 | 起点 | 现在 |
|---|---|---|
| `src/parts/` 拼接分片 | 86 片 / 50,292 行 | **0** |
| `src/*.js` 手写经典脚本 | 4 个 / 7,011 行 | **0** |
| `src/app/legacy/`（modules + surface） | 39 模块 + 22 表面 / 14,118 行 | **目录已删除** |
| 旧拼接产物（framework-ui.js 等 8 个） | 8 个 / ~2.9 MB | **已删并 gitignore** |
| UI（components/views/sheets）读旧全局 | 17 处 | **0** |
| `safeRequire` 死回退（指向已删产物） | 11 处 | **已删** |
| `safeRequire` 运行时桥 | 48 处 / 39 文件 | **0**（见 §1.1） |
| 构建方式 | 分片拼接 + 双产物 | **单入口单次 `vite build`** |

当前结构：

```
src/app/           116 文件 / 23,317 行   UI（Preact）+ store + composition 组合根
src/domain/        250 文件 / 51,652 行   业务编排、纯函数、状态机
src/chains/        114 文件 / 21,466 行   链适配器、签名（唯一私钥边界）
src/infra/          71 文件 / 12,584 行   加密、RPC、存储、WS、SDK
```

唯一组合根：`src/app/composition/`
- `index.mjs` —— 求值顺序、端口注入、DOMContentLoaded 启动、Node 表面
- `nearca-ui.mjs` —— 发布 `NearCAUI` 与 `globalHandlers`（旧 UI 处理器表）
- `limit-orders-global.mjs` —— 三链限价单装配

### 1.1 safeRequire 已清零，但保留 2 个受架构约束的 loader

`safeRequire(...)` 调用已全部改为静态 import（`grep -rn safeRequire src` = 0）。只有两类**不能**静态化的运行期加载，被收进两个 6 行入口：

| 文件 | 内容 | 为什么保留 |
|---|---|---|
| `src/infra/src-loader.mjs` | Chains→Domain 7 处、组合根 ethers 1 处 | depcruise `chains-no-ui-or-domain` 禁止反向依赖，只能运行期取 |
| `src/app/store/src-module-loader.mjs` | UI→Chains 3 处、UI→Infra 1 处、ethers 1 处 | `ui-no-chains-or-infra` 禁止 UI 直接 import 下层 |
| （ethers 共 4 处） | `ethers.umd.min.js` | 经典 UMD 脚本，静态 import 会二次求值且 bundle 涨 500 KB+ |

后续若把这些用例上提为端口注入，这两个 loader 可一并删除。**新增代码不要用它们。**

依赖方向（`npm run check:deps` 强制，0 违规）：
```
UI (src/app) → Domain (src/domain) → Chains (src/chains) → Infra (src/infra)
```
注意例外：`src/app/composition/**` 允许 import Infra/Chains（组合根职责），规则在 `.dependency-cruiser.cjs` 的 `ui-no-chains-or-infra` 例外里显式列出。

---

## 2. 剩余工作：旧全局退役（两段）

### 现状数字（2026-12-02 23:5x）

```
生产代码写端（发布 NearCA*）   ~21 处 / 6 个文件
测试注入/读取                 532 处 / 85 个文件
UI 全局门禁                   4 files / 21 references（check:ui-globals）
```

### 2.1 写端清单（要删的目标）

| 文件 | 发布内容 | 行 |
|---|---|---|
| `src/app/composition/nearca-ui.mjs` | `NearCAUI`、`NearCAInfra`、`NearCATokens`、`NearCA.infra` | 68–141 |
| `src/app/composition/limit-orders-global.mjs` | `NearCALimitOrders`、`NearCA.limitOrders` | 90–96 |
| `src/app/main.jsx` | `NearCAFramework`（globalThis + window） | 498–501 |
| `src/app/store/intents.mjs` | `NearCAIntents`、`NearCA.intents` | 81–87 |
| `src/app/store/state-surface.mjs` | `NearCAState`、`NearCA.state` | 202–203 |
| `src/app/store/hyperliquid.mjs` | `NearCAHyperliquid` | 9–10 |
| `src/chains/shared/contracts-surface.mjs` | `NearCAContracts` | 138 |
| `src/chains/shared/contracts-runtime.mjs` | `NearCAInfra`（惰性补写） | 119 |

### 2.2 读端（只剩一个边界文件）

`src/app/store/legacy-globals.mjs` 提供 4 个读取函数：
```js
export function legacyExecution()  // NearCAExecution
export function legacyFramework()  // NearCAFramework
export function legacyUI()         // NearCAUI
export function legacyInfra()      // NearCAInfra
```
调用方：`store/{hub-wiring,lifecycle,navigation-host,onboarding-host,earn-wiring,intents}.mjs`。
**删写端之后，这个文件必须一起删除，调用方改静态 import。**

### 2.3 测试为什么依赖全局（关键）

85 个测试文件通过「往全局塞 spy」来验证调用，例如：
```js
globalThis.NearCAExecution = { toolsUi: { openMiningProSheet: vi.fn() } };
window.NearCAState = { ... };
globalThis.NearCAFramework = { mountTxFlowModal: vi.fn() };
```
注入键分布（实测）：
```
189  window.NearCAState
138  globalThis.NearCAFramework
 95  globalThis.NearCAExecution
 31  window.NearCAFramework
 27  globalThis.NearCAInfra
 25  window.NearCAUI
 24  globalThis.NearCACrypto
```
重灾区文件（按引用数）：
```
test/90-browser-e2e.test.js                 69
test/unit/state-store-migration.spec.mjs    32
test/96-walletconnect-preact-e2e.test.js    20
test/96-limit-form-preact-e2e.test.js       16
test/96-perps-trade-preact-e2e.test.js      15
test/95-i18n-apply-e2e.test.js              15
test/unit/ui-store-globals.spec.mjs         13
test/unit/wallet-pages-wiring.spec.mjs      11
test/unit/legacy-wallet-load.spec.mjs       11
test/unit/earn-limit-wiring.spec.mjs        11
```

### 2.4 迁移模式（已验证可行的两种）

**A. ESM 模块 spy（Vitest，推荐）**
```js
import * as toolsUi from '../../src/domain/tools/tools-ui-controller.mjs';
vi.spyOn(toolsUi, 'openMiningProSheet').mockImplementation(() => {...});
```
前提：生产代码改为**静态 import**（不是从 `legacyExecution()` 取）。所以 2.2 的读端必须先改成静态 import。

**B. 端口注入（组合根）**
组合根已经用这套：`registerLegacyHostPorts({...})` / `hostDeps()`。
测试可以直接构造依赖对象调用工厂函数，无需任何全局。

**E2E（真实浏览器）怎么办**：`test/90`、`test/95`、`test/96-*` 走真实页面，它们注入全局是为了让页面里的代码拿到 spy。这类应改为：
- 通过 `window.__TEST_HOOKS__`（自定义、单一、可选）暴露测试钩子，**不要**继续用生产全局键；
- 或在页面加载前 `page.evaluate` 注入模块级 hook。

> 建议先做 `test/unit/*.spec.mjs`（Node 侧，好改），最后处理 5 个 `test/96-*` E2E。

---

## 3. 执行顺序建议

```
Step 1  store 读端静态化
        store/{hub-wiring,lifecycle,navigation-host,onboarding-host,earn-wiring,intents}.mjs
        把 legacyExecution()/legacyFramework()/legacyUI()/legacyInfra() 换成静态 import
        → 跑 npx vitest run test/unit/*    （应该会有不少红，因为测试还在注入全局）

Step 2  逐个测试文件改注入方式（每次改 5–10 个，跑一次 vitest）
        顺序：test/unit/* → test/07 等回归 → test/90/95/96 E2E

Step 3  删除写端（8 个文件）与 src/app/store/legacy-globals.mjs

Step 4  check:ui-globals 基线清零（node scripts/check-ui-globals.js --write-baseline），
        并在 AGENTS.md §12 删除"旧全局仍由组合根发布"一句

Step 5  全量验收（见 §4）
```

---

## 4. 验收命令与当前基线

```bash
npm run build          # 单入口 vite build + sync-assets
npx vitest run         # 当前 260 文件 / 3,490 例
npm test               # 当前 357 例（含真实 Chrome E2E）
npm run check          # deps / legacy / ui-globals / file-size + 两套测试
```
当前四门禁：
```
check:deps       0 violations，556 modules
check:legacy     0 fragments, 0 lines
check:ui-globals 4 files / 21 references（目标 0）
check:file-size  4 层 600 行上限，0 违规（136 warnings）
```

**改完必须同时满足**：
- `npm run check` 全绿
- `grep -rn "NearCA" src/app src/domain src/chains src/infra | grep -v "NearCAWallet\|NearCAContracts\b(命名空间)" | wc -l` 接近 0（允许类名/文档注释）
- 真实浏览器 E2E 全绿（`test/90`、`test/95`、`test/96-*`）

---

## 5. 踩过的坑（务必先读，能省几小时）

1. **CRLF 陷阱**：仓库文件是 CRLF。用 Python 做精确字符串替换时，`old` 里写 `\n` 匹配不上 `\r\n`；用 `newline=''` 读取 + 按行处理更稳。多次出现"替换成功但文件没变"。
2. **V8 TDZ 循环依赖**：拆 surface 时出现过 `closeTxFlowModal is not defined`（bundle 在模块求值期报 ReferenceError）。根因是 A 模块 import B、B 又在求值期用了 A 还没初始化的 `const`。修法是惰性函数包一层或端口表断环，**不要**加 depcruise 豁免。
3. **并行卡改同一文件会互相抹掉**：4 张卡同时改 `ui-surface.mjs`，其中有卡把它删了改名 `composition/`，合并时另外 3 张的修改全部丢失。合并后**必须跑全量测试**，不能只看冲突标记。
4. **`clean:dev` 会误删活跃 worktree**：它只清理 git 注册过的；刚建但未注册的目录会被漏掉，反过来注册过的会被删。跑之前先确认没有 agent 在用。
5. **E2E 临时目录**：每次 `npm test` 起 headless Chrome，`%TEMP%\nexus-e2e*` 单次 10–15 MB。测试侧已加 `fs.rmSync(..., { maxRetries: 8, retryDelay: 150 })`，跑完会自动清。**别连续跑十几次全量**，会吃满 C 盘。
6. **Windows junction**：worktree 的 `node_modules` 是指向主仓的 junction。删 worktree 前必须 `cmd /c rmdir <worktree>\node_modules`，否则递归删除会清空主仓依赖。
7. **测试必须读构建产物**：Node 测试 `require('../../src/app-bundle.js')`，**改源码后必须先 `npm run build` 再跑 node 测试**，否则测的是旧产物。
8. **`NearCAInfra.requestJson` 是只读 getter**：测试里想拦截网络，用 `globalThis.fetch` 或对 Domain 注入假链适配器，不要 `infra.requestJson = ...`（会抛 `Cannot redefine property`）。

---

## 6. 红线（不要违反）

- 不 `git push`、不合并 `main`、不新增依赖、不改 `AGENTS.md` 的红线条款。
- 私钥只能在 `src/chains/` 内；Domain 不得 import UI/State；UI 不得直接 import Chains/Infra（组合根例外除外）。
- 严禁自建应用内 PIN / 密码体系（AGENTS §9），只能用设备原生生物识别 + 系统锁屏。
- 产品文案/像素零变化。改测试不许放宽断言、不许 `skip`、不许 `assert.ok(true)`。
- 每完成一步：`npm run build` + 相关测试绿 → 本地 commit（信息写清改了什么）。

---

## 7. 关键文件索引

```
src/app/composition/index.mjs        组合根：装配、端口注入、启动
src/app/composition/nearca-ui.mjs    发布 NearCAUI（写端，待删）
src/app/store/legacy-globals.mjs     唯一旧全局读取边界（待删）
src/app/store/host-ports.mjs         端口表（可复用为测试注入点）
src/app/store/legacy-peers.mjs       迁移期 peer 转发（可随全局一起删）
src/app/main.jsx                     发布 NearCAFramework（写端，待删）
docs/ui-globals-baseline.json        门禁基线（目标清零）
AGENTS.md §12                        当前架构说明
```

---

## 8. 两个 `src-loader` 是什么？会不会破坏架构？

### 8.1 它们做什么

| 文件 | 内容 | 调用点 |
|---|---|---|
| `src/infra/src-loader.mjs` | `loadSrcModule(relPath)` / `loadEthersUmd()` 两个函数，共 20 行 | `chains/**` 里 8 处（Chains→Domain、ethers） |
| `src/app/store/src-module-loader.mjs` | 同名两个函数（UI 层不能 import Infra，所以复制一份） | `app/store/**` 里 7 处（UI→Chains/Infra、ethers） |

行为：**只在 Node 下有效**（`typeof require === 'function'`），浏览器里恒返回 `null`。

### 8.2 为什么会有它们

迁移后有 15 个调用点长这样：

```js
const mod = (ports && ports.nearKeysOps) || loadSrcModule('./chains/near/keys-ops.mjs') || null;
```

- **浏览器/App**：走前半段（组合根注入的端口），loader 永远不被执行。
- **Node 单测**：有些测试直接 import store 模块、没有经过组合根，端口是空的，就需要兜底拿到同一份实现，否则测试直接 null 崩。

它们服务的三类边，都是 **depcruise 明令禁止静态 import** 的：
1. `Chains → Domain`（`chains-no-ui-or-domain`）
2. `UI → Chains` / `UI → Infra`（`ui-no-chains-or-infra`）
3. `ethers.umd.min.js` 经典 UMD（静态 import 会二次求值、bundle 涨 500 KB+）

### 8.3 对架构的影响（实话）

**不影响分层判定，但确实是 15 个"依赖图看不见的边"。**

| 风险 | 实际影响 |
|---|---|
| 绕过依赖门禁？ | **不会**。边是运行期字符串，但被集中在 2 个文件里，`check:deps` 依然 0 违规；新增的静态 import 仍然会被拦。 |
| 生产会偷偷降级？ | **不会**。浏览器没有 `require`，loader 恒 null → 端口缺失时按 fail-closed 处理（抛错或返回 null），不会静默跑通。 |
| 会掩盖"端口没接"的 bug？ | **会**——这是唯一真实风险：Node 测试里 loader 兜底成功，浏览器里端口没接就 null。**所以新增端口必须同时有浏览器路径的 E2E 覆盖。** |
| 它是架构的一部分吗？ | 不是。它是**测试基建**，不是业务分层。删除后架构更干净，业务行为不变。 |

### 8.4 怎么彻底消灭（建议做，但不阻塞交付）

把 15 个调用点的兜底段删掉，改为「端口必填，缺失时显式抛错」：

```js
// 现在
const mod = (ports && ports.nearKeysOps) || loadSrcModule('./chains/near/keys-ops.mjs') || null;
// 目标
const mod = ports && ports.nearKeysOps;
if (!mod) throw new Error('NEAR_KEYS_OPS_PORT_REQUIRED');
```

然后：
1. 单测改为**构造端口对象**再调用（不依赖 loader）；
2. 浏览器 E2E 必须覆盖该路径（保证端口真的接上）；
3. 两个 loader 文件删除，`grep -rn "loadSrcModule\|loadEthersUmd" src` = 0。

工作量约 1 张卡（15 个调用点 + 相关单测），风险中等（测试要改注入方式）。

---

## 9. 给接手 AI 的提示词（直接复制）

```
你现在接手 Nexus Wallet 仓库 E:\vscode\near-ca-wallet（分支 refactor/layered-architecture）。

先读这三份，按顺序：
1. docs/HANDOFF-L3-GLOBALS.md   ← 主要交接文档，看 §1 现状、§2 剩余、§5 踩坑、§8 loader
2. AGENTS.md                    ← 项目红线（§10 分层、§11 磁盘、§12 当前架构）
3. docs/ARCHITECTURE.md         ← 四层职责

基线（必须先自己复跑一遍确认，不许相信文档里的数字）：
  npm run build && npx vitest run && npm test && npm run check
预期：Vitest 260 文件/3490 例、node 357 例、四门禁全绿。

本次任务（按顺序做，每步做完跑测试再继续）：

第一步：旧全局退役
  - 把 src/app/store/legacy-globals.mjs 的 4 个读取函数，换成静态 import
    调用方：store/{hub-wiring,lifecycle,navigation-host,onboarding-host,earn-wiring,intents}.mjs
  - 迁移 85 个测试文件里 532 处全局注入（先 test/unit/*，最后 test/90|95|96-* E2E）
    Node 侧用 vi.spyOn(模块命名空间) 或构造端口对象；E2E 用单一 window.__TEST_HOOKS__
  - 删除 8 个写端文件的 NearCA* 发布（清单见 §2.1）与 legacy-globals.mjs 本身
  - 更新 docs/ui-globals-baseline.json 到 0

第二步：消灭两个 loader（见 §8）
  - 15 个调用点改成「端口必填，缺失抛错」
  - 删除 src/infra/src-loader.mjs 与 src/app/store/src-module-loader.mjs
  - grep -rn "loadSrcModule\|loadEthersUmd" src 必须为 0

硬约束：
  - 不 git push、不合并 main、不新增依赖、不改 AGENTS 红线
  - 私钥只能在 src/chains/；Domain 不 import UI/State
  - 改测试不许放宽断言/不许 skip；产品文案与像素零变化
  - 工作用独立 worktree，node_modules 用 junction 指向主仓（禁止 npm ci）
  - 每完成一步：npm run build → 相关测试绿 → 本地 commit

验收（缺一不可）：
  npm run build && npx vitest run && npm test && npm run check 全绿
  grep -rn "NearCA" src/app src/domain src/chains src/infra | wc -l   接近 0（只剩注释/命名空间说明）
  真实浏览器 E2E 全绿（test/90 首页五 Tab、test/95 i18n、test/96-* 各面板）

遇到卡点先抓栈定位，不要用「重启/加豁免/放宽断言」当答案。
做不到就停下说明卡在哪一步，不要造假。
```
