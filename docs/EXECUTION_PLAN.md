# 执行方式：安全优先的纵向切片（2026-11-30）

> 这份文件回答两个问题：**“怎么一次性把项目迁完”** 和 **“为什么不是一次大爆炸”**。
> 结论：一次性排完计划、连续执行、多次小提交直到完成；**不做一次性重写/一次性大提交**。
> 关联：`docs/SECURITY_BASELINE.md`、`docs/REFACTOR_PLAN.md`、`docs/LEGACY_INVENTORY.md`。

## 1. 为什么不做“一次性大爆炸”

当前真实规模（`docs/LEGACY_INVENTORY.md`）：

- 86 个旧分片、49,981 行；加上 4 个独立模块约 57k 行。
- 43 个 `ui-controller` 分片共享**同一个 IIFE 作用域**，801 个顶层定义，没有模块边界。
- Preact 里有 429 个 `id`，旧控制器有 69 处 `getElementById/querySelector`，DOM 有两个主人。
- 旧测试 41 个文件、35 个含 `readFileSync`、242 个调用点，大量是“读源码找文字”，不能证明行为。
- Domain / Chains 目录刚建立，真正迁走的业务逻辑很少。

在这个基础上“一次性全部重写”= 写一个新钱包，不是重构：

- 无法用现有测试证明行为等价；
- 出问题无法定位是哪个切片、哪条链、哪次改动；
- 长期分支会与现有功能改动冲突；
- 手机钱包最关键路径（签名/广播/余额）没有已知答案测试前，大改风险不可接受。

**所以选择：strangler（绞杀者）+ 安全优先的纵向切片。** 每次只切一个功能，穿透四层，做完删旧代码；整个项目是一条连续的执行线，不是一次提交。

## 2. 执行方式

- 分支：继续在 `refactor/layered-architecture`；不 push、不合并 `main`，除非用户明确指令。
- 每个切片 = 一张卡：`Backlog → Ready → In Progress → Review → Done`。
- 每个切片完成标准（DoD）：
  1. 目标功能只走新层（UI → Domain → Chains → Infra）；
  2. 旧代码引用为 0（grep 证明），同一切片删除旧实现；
  3. 真实行为测试 + 现有 E2E 全绿；
  4. `npm run check` 全绿；
  5. 本地 commit + 更新 `REFACTOR_PLAN` §5.1 / `DECISIONS`；
  6. 不新增跨层 import，不新增全局变量，不让 secret 进入 UI。
- 看板不是装饰：每张卡写清范围、涉及文件、依赖、验收、停止条件；用户只需在 Review 批量看，不需要每步确认。

### 2.1 自主权与停止清单

**可自主执行：**
- 在新层建目录/模块/接口；
- 写测试、迁移代码、删除已迁走的旧代码；
- 本地 commit、更新文档、更新看板/进度。

**必须停下来问：**
- 改产品行为/交互/文案；
- 改 AGENTS 红线（PIN、安全策略、无锁屏回退）；
- 新增运行时/开发依赖；
- 删除用户数据/不可逆迁移；
- `git push`、合并 `main`、删分支；
- 密钥策略变更（生物识别失效、换机恢复、Web 安全预期）。

## 3. 主线与卡片

### 0）决策（必须先定）
- 无锁屏设备：**默认设备绑定密钥 + 提示**（不强制挡人，符合 §9）。
- iOS 生物识别变更：**默认 `.biometryAny` + 系统密码兜底**。
- Web：**先按开发/演示处理**，不作为安全基准。
- 是否需要新增 ESLint：先用无依赖 Node 检查脚本，等边界稳定后再评估。

### A）安全底座（最高优先）
- A1 `src/infra/vault`：信封加密 + key provider + vault store。**已完成 v0**。
- A2 `src/domain/wallet`：public/secret 拆分 + 迁移计划。**已完成 v0**。
- A3 NativeVault 插件：Android Keystore + iOS Keychain，生物识别解锁；真机覆盖安装/重签名/升级测试。
- A4 状态接入：`000-store` / `020-i18n-render` / `010-security` 切到 vault；启动页只读 public/meta。**已完成 native/dev 路径**（2026-11-30）。
- A4b 新用户 onboarding 建 vault：创建/导入钱包时 `initializeFromState()` 加密 secret、只写 public、删旧明文；浏览器无插件仍走明文（明确降级）。**已完成 native/dev 路径**（2026-11-30）。
- A5 自动锁定：退后台清 secret、回前台自动生物识别、高价值签名二次验证。
- A6 旧数据迁移：先加密回读校验，再删明文；失败保留旧数据。**已完成 native/dev 启动路径**。

### B）护栏（与 A 并行）
- B1 dependency-cruiser 把 `src/parts` 作为 legacy 区纳入规则（不能只扫新目录）。**已落地**：`src/parts` 不再被 exclude，新增 `new-layers-no-legacy-parts`（新分层禁止 import 旧分片）与 `parts-inward-only`（旧分片只能向内引用 chains/domain/infra，按允许目标目录约束所有解析到本地文件的依赖——仓库根/其他目录的相对目标也拦，仅显式豁免 src 根 build 拼接产物；bare npm / Node core / 已登记不可解析引用另行放行或锁死）；`npm run check:deps` 改由 `scripts/check-dep-boundary.js` 执行，历史豁免写 `docs/dep-boundary-legacy-baseline.json`（当前 0 条），审批集合锁死在脚本常量 `APPROVED_LEGACY_EDGES`（空集）——JSON 只能是其子集，新增边/缺行号/规则不符/未登记相对引用一律失败，只减不增
- B2 UI 全局耦合基线 + 只减不增（`scripts/check-ui-globals.js`，基线 `docs/ui-globals-baseline.json`）。**已落地**
- B3 legacy freeze：任何 diff 不得增加 `src/parts` 行数/新增分片（`scripts/check-legacy-freeze.js`）。**已落地**；基线已拆到 `docs/legacy-freeze-baseline.json`，`npm run inventory` 不再自动改冻结基线；更新基线必须显式 `node scripts/check-legacy-freeze.js --update-baseline` 并在提交说明写明原因。
- B5 文件大小/单文件职责检查；缓存版本自动生成留到收尾。**已落地（除缓存版本自动生成）**：`scripts/check-file-size.js`（`check:file-size`）——`src/{app,domain,chains,infra}` 源码（`.js/.jsx/.mjs/.cjs/.ts/.tsx/.mts/.cts`）硬上限 600 行/超 300 行警告，扫描逻辑抽成 `scanLayers()`/`scanParts()` 纯函数供真实文件行为测试；`src/parts` 单分片硬上限 60KB；存量超 600 行的 2 个文件冻结在 `docs/file-size-baseline.json`，审批集合锁死在脚本常量 `APPROVED_GRANDFATHERED`（只有这两个文件，禁止新增路径或提高行数，降到上限内必须删条目）
- B4 密钥泄漏检查：UI/state 序列化后深度扫描 secret 字段。**已完成（含四轮复审修复）**：`src/domain/wallet/secret-scan.mjs` 的 `findSecretLeaks` / `scrubSecretLeaks` / `assertNoSecretFieldLeaks` 覆盖键名（驼峰/下划线/大写/kebab）与字符串值里的助记词（任意位置、大小写变体、`Recovery phrase:` 前缀）、`0x`+64 hex、`JSON.stringify` 标量与多层编码残留；扫描预算（深度 64 / 节点 200,000 / 字符串 1,000,000）耗尽时抛 `WALLET_SECRET_SCAN_INCOMPLETE` 而不是当作无泄漏；`splitWalletState` 把 `EVM_PRIVATE_KEY` 等变体归入 secret，public 状态键名/值任一命中即抛 `WALLET_PUBLIC_SECRET_LEAK`；浏览器 legacy 读取路径（`020-i18n-render.loadWallets`）对字段型秘密 fail-closed（`WALLET_LEGACY_SECRETS_BLOCKED`，不装配、不改写旧明文），读取前先复位内存 wallet，Domain 检查器桥接缺失时同样拒绝装配（`WALLET_SECRET_SCAN_UNAVAILABLE`），字符串残留清空后继续；`saveWallets` 在 vault 模式下 guard 不可用或拆分失败一律返回失败、不写任何明文键（`vaultInitialized=true` 但 vault runtime 缺失同样失败）。`state.walletLoadError` + 双语 toast 显式告知。

### C）切片（按风险 × 改动频率）
- C1 Contacts / Receive（简单，验证配方）：**已完成 domain 抽取 v0**（`src/domain/contacts/contact-record.mjs`、`src/domain/wallet/receive-addresses.mjs`）；旧分片只保留 UI 事件/渲染 glue。
- C2 Send（关键：表单、余额校验、Gas、签名、E2E）：**已完成 domain 抽取 v0 + ChainAdapter v0**（`src/domain/send/send-asset.mjs`、`src/chains/base/chain-adapter.mjs`、`src/chains/legacy/contracts-adapter.mjs`）；NEAR 原生、EVM 原生/ERC-20、Solana 原生/SPL、Pearl/Bitcoin 原生转账的 build/sign/broadcast 已进 `src/chains/*` + `src/domain/send/*`，旧 `chain-contracts` 分片只保留节点请求/余额/钱包校验与 i18n 错误映射；`082-send-execute` 仍保留表单/校验 glue。
- C2/C3 共享金额：**已完成 fee-plan v0**（`src/domain/amounts/fee-plan.mjs`）；Send/Swap/Limit/Perps 的 Max/Gas 抵扣统一走 Domain。
- C3 Swap（复杂：报价、路由、执行、跨链）：**已完成 domain 抽取 v1**（`price-impact` / `execution` / `quote-select` / `quote-view` / `preflight` / `stage-amount` / `route-plan` / `recovery` / `origin-deposit`）；`110/120/121/122` 的纯逻辑已迁走并只留薄 delegate + 显式回退，签名/发送仍在 Chains + 旧层编排。
- C4 Perps / Limit / Earn / DApp / WalletConnect（按使用频率排）：**Earn/Perps/Limit domain 抽取 v0 已完成**（`src/domain/earn/pools.mjs`、`src/domain/perps/format.mjs`、`src/domain/limit/price.mjs`）；DApp/WC 仍在旧层。
- C5 剩余工具页

每个 C 切片都必须：新层实现 + 真测试 + 删除对应旧分片代码 + 更新文档。**不允许“先留着旧代码以后再说”。**

### D）测试有效性（贯穿）
- D1 签名已知答案：EVM / Solana / BTC / NEAR。
- D2 金额/手续费/余额校验属性测试。
- D3 mutation 抽检：故意改坏关键逻辑，测试必须红。
- D4 夜间真实只读 RPC 冒烟（余额/报价），避免全 mock。
- D5 旧“读源码”测试随功能切片删除，不单独重写 275 个。

### E）收尾
- E1 单次 Vite 构建，入口 `src/main.ts`（或 `main.jsx`）。
- E2 删除 `src/parts/`、`build-parts.js`、`src/infra.js` 桥接、全局 `NearCA*`。
- E3 TS 迁移（Infra → Chains → Domain → UI，可选但建议）。
- E4 CI 加 `npm run check` + 边界/泄漏/mutation 门禁。

## 4. 并行规则

- A（安全底座）、B（护栏）、D（测试）可以并行。
- C 系列因为共享 IIFE 作用域，**必须串行**；不要让多个 agent 同时改 `ui-controller`。
- 每个切片独立提交；冲突时以“旧代码只减不增”为原则。

## 5. 进度指标（写进 REFACTOR_PLAN §5.1）

- `src/parts` 行数/分片数（只减不增）。
- UI 直接调用 `window.NearCA*` 的数量（目标 0）。
- public 状态中 secret 字段数量（目标 0）。
- 迁移切片的旧代码引用数（目标 0）。
- Vitest 真实行为测试数量；旧 `readFileSync` 测试数量（只减不增）。
- 关键模块 mutation 杀死率；真实 RPC 冒烟通过率。
- 首屏 JS 体积。

## 6. 当前进度（2026-11-30）

- ✅ Vault 信封加密 + key provider + store（`src/infra/vault/*`）+ NativeVault JS 适配器 + runtime 组合。
- ✅ 旧明文迁移编排（plan/migrate/verify/confirm/rollback，`src/infra/vault/legacy-migration.mjs`）。
- ✅ public/secret 拆分 + 迁移计划（`src/domain/wallet/wallet-record.mjs`）。
- ✅ A4 native/dev 接入：启动迁移、public 读取、vault 锁定/解锁、E2E 19。
- ✅ 77 个新真实行为测试；Vitest 142 全绿；旧 `node --test` 275 全绿。
- ✅ Legacy inventory：86 分片、49,981 行、1,542 个顶层定义；冻结基线独立于 inventory，显式更新才允许增长。
- ✅ C1 Contacts/Receive domain 抽取 v0。
- ✅ C2 Send domain 抽取 v0：资产分类/余额选择/Gas 计划；`080-send` 减少 38 行。
- ✅ C2 ChainAdapter v0：`src/chains/base/chain-adapter.mjs` + `src/chains/legacy/contracts-adapter.mjs`；`dispatchOnChainSend` 路由进 Domain，`082-send-execute` 减少 32 行。
- ✅ C2/C3 共享金额/Gas 抵扣计划 v0：`src/domain/amounts/fee-plan.mjs`；`101-swap-catalog` 减少 152 行，Send/Swap/Limit/Perps 共用。
- ✅ C3 Swap domain 抽取 v0：价格影响阈值；`100-swap-state` 减少 6 行。
- ✅ C4 Earn domain 抽取 v0：池筛选/分类/APY；`169-earn-helpers` 减少 35 行。
- ✅ C4 Earn 可用余额 v0：`src/domain/earn/available.mjs`；Burrow/Aave/Token/Native 分支进 Domain，`169-earn-helpers` 再减少 21 行。
- ✅ C4 Perps domain 抽取 v0：周期/价格/USD/TP-SL 估算；`160-perps-core` 减少 25 行。
- ✅ C4 Limit domain 抽取 v0：价格方向/显示价；`150-limit-orders-core` 减少 2 行。
- ✅ C2-NEAR-01：NEAR 原生转账 build/sign/broadcast 进 `src/chains/near/transfer.mjs`，`080-near` 只留薄 delegate + 显式旧回退。
- ✅ C2-EVM-02：EVM 原生/ERC-20 转账进 `src/chains/evm/transfer.mjs` + `src/domain/send/evm-transfer.mjs`；`070-evm` 905 → 889 行；25 个 Vitest、3 个真实 RPC mock 接线测试、E2E 21（bundle namespace 形状 + 守卫）。
- ✅ C2-EVM-FIX-01：补回桥接缺失的 `requestMpcSignature`（REVIEW-02 P1 回归），MPC 钱包（无本地私钥）恢复真实签名广播；新增 1 个真实 MPC 接线测试（真实 ethers 签名复原 `big_r/s/recovery_id`，断言 from/txHash/unsignedHash）。
- ✅ C2-BTC-PRL-01：Pearl / Bitcoin Taproot 转账 build/sign/broadcast 进 `src/chains/{pearl,bitcoin}/transfer.mjs` + `src/domain/send/{pearl,bitcoin}-transfer.mjs`（共享 `src/chains/utxo/{bytes,fee-plan}.mjs`）；`050-pearl` 407→208 行、`060-bitcoin` 479→342 行，旧分片总量 50,292→49,452；新增 3 个真实接线的 `node --test` + 29 个 Vitest（真实 BIP-340 签名、输出/找零守恒、广播失败、费率缺失、适配器 parity），E2E 22 断言真实 bundle namespace；并做 2 组变异验证（伪造签名、写死 hasChange 均变红）。
- ✅ C3-SWAP-EXEC Swap 执行切片：`src/domain/swap/{quote-select,quote-view,preflight,stage-amount,route-plan,recovery,origin-deposit}.mjs`；`110/120/121/122` 只留薄 delegate（Domain 缺失时显式旧回退 + `console.warn`）；63 Vitest + `test/35` 接线 + 3 组变异；legacy 合计 -128 行。
- ✅ 依赖边界 0 违规；Vitest 38 文件 / 433 全绿、旧 `node --test` 303 全绿；legacy 86 分片 / 49,134 行（冻结基线 49,455）。
- ⬜ NativeVault 插件：**已写并通过 GitHub Actions 编译**（Android run 46368046108 / iOS run 46368710173）；尚未真机验证覆盖安装/重签名/升级/生物识别变更。
- ⬜ 新用户 onboarding 自动建 vault；浏览器/无插件仍走旧明文。
- ⬜ 高价值签名二次验证、B 护栏剩余项、C 切片、D 测试有效性、E 收尾。

## 7. 下一步（不需要用户逐卡确认）

1. NativeVault 已写并通过 CI 编译；下一步做真机验证（生物识别/系统密码/无锁屏/覆盖安装/重签名），补 onboarding 自动建 vault。
2. A4 已完成启动迁移/confirm/回滚；补浏览器/无插件的新用户路径与高价值签名二次验证。
3. 接 `010-security` 的高价值操作二次验证；补 B4 运行时 secret 深扫（已有 split 校验）。
4. C1–C4 v0 domain + ChainAdapter v0 已完成；下一步把 `sendTransfer` 里的真实 build/sign/broadcast 从 `NearCAContracts` 搬进 Chains 适配器，再扩展 C5 工具页。
5. 完成 A/B 后再决定是否一次性切构建（E）；不要提前删 `src/parts`。

> 一句话：**一次性是“一条连续的执行线”，不是“一次提交”。** 这样既能不停下来反复问，也不会把钱包一次性赌进去。
