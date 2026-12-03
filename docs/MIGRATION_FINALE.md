# 迁移终局方案（删 `src/parts` 前必读）

> 生成时间：2026-12-01 · 基线 `aabe21c`（legacy 82 分片 / 43,013 行）
> 目标：`src/parts` 归零，切单次 Vite 构建，删除全部过渡桥。

## 1. 现在还剩什么

| 目录 | 分片 | 行数 | 性质 | 处置 |
|---|---|---|---|---|
| `ui-controller` | 43 | 25,674 | 页面 DOM 胶水 + 事件绑定（**最大块**） | 逐页搬 Preact，然后整目录删 |
| `chain-contracts` | 18 | 8,490 | 链层残余 + `140-exports` 汇总导出 | 逻辑进 `chains/`，导出改 ESM，最后删 |
| `near-intents` | 11 | 4,353 | 报价路由 / smart-hub / bridges / confidential | 逻辑进 `infra`+`domain/swap`，最后删 |
| `state` | 3 | 2,246 | `000-store`（全局 state）、`010-i18n-dict`（词典）、`020-i18n-render`（持久化已迁，剩渲染） | 词典留到 ESM i18n，其余搬 app |
| `token-registry` | 6 | 2,211 | 代币表 + 图标回退（纯数据为主） | 数据进 `infra/token-catalog`，最后删 |
| `crypto-engine` | 1 | 39 | 只是 `NearCACrypto = NearCAInfra.crypto` 的 shim | **最后一行桥，最后删** |
| `index-html` | — | — | HTML 外壳分片（`000-head-shell`、`090-scripts-footer`） | 合成单个 `index.html`，作为 Vite 入口 |

## 2. 删除顺序（每步都要 build + check 全绿才继续）

**阶段 F1 — 归零目录（按依赖从外到内）**
1. `token-registry` → `infra/token-catalog.mjs`（纯数据，风险最低）
2. `near-intents` 剩余 → `infra/` + `domain/swap/`
3. `crypto-engine` 的 39 行 shim（**必须最后**，17 处旧消费者依赖）

**阶段 F2 — 核心壳（风险最高，单独做）**
4. `state/000-store` → `app/store/`（**注意**：`state` 对象实际定义在 `010-i18n-dict:691`，发布在 `020-i18n-render:877`；`000-store` 只有常量与钱包整形。三者必须一起搬，且需放开 `index-html` 脚本顺序 / `main.jsx`，故与 F4 一起做）
5. `state/010-i18n-dict` → `app/i18n/dict.mjs`（ESM 导出，`data-i18n` 扫描逻辑保留）
6. `state/020-i18n-render` 残余 → `app/`（持久化已在 `infra/storage`，剩下是渲染分发）
7. `ui-controller/000-core`（IIFE 开头）与 `010-security`（安全壳）
8. `ui-controller/240-lifecycle` 残余（启动编排 + 委派事件）

**阶段 F3 — 页面 DOM 收尾**
9. 剩余 `ui-controller` 页面分片逐页搬 Preact：
   - 已完成：Perps(160/161/161b/162/163/164)、Send(080/081/082)、Earn(170)、Limit(150/151)、Storage(210)、NEAR keys(180)、Swap 部分(110/120/121/122)
   - 待做：`020-navigation`、`030-onboarding`、`040-balance-sync` 残余、`050-token-list`、`060/061-token-detail`、`070-home`、`090-receive`、`100/101-swap-state/catalog`、`115-tx-flow-ui`、`130/131-swap-orders`、`140-token-picker`、`190-mining`、`200/220-hub/contacts`、`230-walletconnect`

**阶段 F4 — 拔桥与切构建**
10. 删除 `src/domain/bridge/legacy-bridge.mjs` 与全部 `publishExecutionBridge` 调用（22 个命名空间）
11. 删除 `src/app/main.jsx` 里的 `NearCAFramework` 全局挂载与 `...swapPlanDomain` / `nearStorageTools` 兼容导出
12. 删除 `scripts/build-parts.js`、`scripts/build-infra.js`、`scripts/build-jsqr.js`（若 Vite 能直接打）
13. `index.html` 改为单入口 `<script type="module" src="/src/app/main.jsx">`
14. `package.json` 的 `build` 改为单次 `vite build`
15. 删除 `dist/` 里 24 个拼接产物的同步逻辑（`scripts/sync-assets.js` 精简）

## 3. 随之删除的测试（27 个文件、238 处 `readFileSync`）

这些测试断言的是**分片源码文本**，分片一删就必然失效。处理原则：

- **不要提前删**：它们现在是回归网（防止分片在迁移中被改坏）。
- 每搬走一块实现，就把对应断言改成**真实行为断言**（多数卡已经这么做）；实在无法行为化的（如"某字符串出现在源码里"），随分片一起删。
- 已确认需整文件重写或删除的：`25-wave1-corebugs-apinet`、`16-m4-hub-tools`、`13-m1-core-send-api`、`10-phase2-swap-recovery`、`28-deep-audit-v689`、`09-phase1-security-core`、`28-swarm-audit-fixes`、`17-m5-ux-copy-release`。
- 删除后必须在报告里给出：旧用例数 → 新用例数，以及**哪些行为已由 E2E 覆盖**（不能出现"删了没人管"的空白）。

## 4. 每步的验收门禁（缺一不可）

1. `npm run build` 通过
2. `npm run check` 全绿（含真实浏览器 E2E；测试已串行化，不要并发跑）
3. 像素门禁：同 origin / 375×812 / 同钱包，迁移前后逐元素比 `getBoundingClientRect`（容差 1px），**逐页 0 差异**
4. legacy 行数只减不增；删除阶段后允许基线归零
5. 缓存版本 6 处同步递增

## 5. 回滚

每一步是一个独立 commit，删除阶段按目录分批提交（`remove: token-registry parts` 等）。任一步验证失败：
```
git revert <该步 commit>
```
`src/parts` 删除后如需恢复：`git checkout <删除前 commit> -- src/parts`。

## 6. 不可逆点

**阶段 F4 完成后**：`src/parts` 与拼接产物消失，`git revert` 仍可恢复源码，但**构建方式已换**，CI/打包脚本需同步更新（Android/iOS 的 `sync-assets.js` 路径假设要一起改）。执行前需用户明确确认。
