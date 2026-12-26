# Nexus Wallet 开发规范与质量红线

任何在本仓库工作的 AI 编程助手与开发者必须严格遵守以下规范：

## 1. 零假数据与真实闭环红线
- **严禁伪造数据**：禁止在 UI 中写入硬编码的假价格、假 APY、假报价、假余额、假手续费或兜底占位地址。外部接口未返回数据时显示 `--`，绝不能用默认值伪装成真实数据。
- **未接通真实签名广播的功能不得上线**：任何交易、兑换、质押入口都必须真实构建交易、使用本地私钥签名并广播至对应链 RPC；若某条链或协议暂未接通，必须明确拦截或不可用，禁止弹出仅提示文案的假执行。

## 2. 交易前置校验规范
- **先校验余额再发网络请求**：在发起任何链上转账、DEX 兑换或合约质押前，必须在本地先校验当前钱包该链可用余额（含 Gas 预留）。余额不足时直接提示 `XXX 余额不足 (当前可用: ...)`，禁止直接打到 RPC/聚合器导致抛出 `HTTP 400/403` 错误。
- **派生私钥按需自愈**：对历史缓存钱包，执行交易或质押前必须自动检查并按助记词补齐 EVM / Solana / NEAR 派生私钥，不允许因旧缓存缺字段而报错阻断。

## 3. 中英双语规范
- **唯一词典**：`src/app/i18n/dict.mjs` 的 `I18N_PAIRS`（每行 `[key, zh, en]`，中英成对存放）。新增词条只加在这里，禁止另建词典或在组件里写单语字符串。
- **静态元素**：`index.html` 等 HTML 元素必须带 `data-i18n`（或 `data-i18n-title` / `data-i18n-placeholder`），由 `src/app/i18n/apply.mjs` 统一扫描写回。
- **动态文案**：Preact 组件与 JS 一律用 `t(zh, en)`（来自 `src/app/i18n/dict.mjs`，`en` 优先、缺省回 `zh`）；切换语言后由 `apply.mjs` 的 `I18N_DYNAMIC_VIEWS` 清单触发动态视图重绘，新增动态视图要登记进去。
- 词典模块求值时仍会发布一个只写不读的宿主桥 `NearCAI18n`（`publishI18nBridge`），属兼容尾巴；新代码禁止读写该全局。

## 4. 界面极简原则与移动端 UX 红线
- **面向终端用户**：钱包界面内禁止出现面向开发者的解释性文字、技术调试术语或冗长段落说明；保持卡片简洁、操作路径直观。
- **表单生命周期双清红线（严禁跨币种/跨弹窗残留）**：
  - 凡切换币种、切换链、翻转币对、提交下单/兑换成功、或关闭弹窗，必须同步清空 State 与 DOM 输入框（使用 `resetFormFields()` / `resetPerpOrderForm()`，或在 Preact 组件中使用 `key` 卸载重建）；
  - 严禁在 `render()` 函数中反向读取 DOM `<input>.value` 覆盖已重置的 State；仅持久化用户偏好（闪兑币对、自选列表、滑点、语言），不持久化交易金额与委托价格。
- **移动端交互 5 项必查清单**：
  1. **按钮即时反馈**：所有异步操作（刷新状态、下单、撤单、质押）点击后必须立即禁用并展示 loading 文案，结束时必须给出明确 toast 反馈，禁止静默吞错；
  2. **零布局跳动（Zero CLS）**：详情栏/提示栏优先采用常驻固定高度设计（如 K 线信息栏常态显示区间高低/最新价，触摸时原地切换），禁止点击后突然插入大块 DOM 导致页面跳动；
  3. **375px 窄屏适配**：列头、买卖盘汇总与标签需控制在单行内（`white-space: nowrap`），不得误导文案（如堆叠盘口列头统一为“价格”）；
  4. **触摸手势死区**：下拉刷新与图表手势必须设置 6~8px 方向死区与轻阻尼，禁止首帧微抖掐死垂直滑动，后台静默同步不得锁死用户手动下拉；
  5. **交易记录页内闭环**：闪兑/限价/合约页均需在当前视图直接可查近期记录与状态，并支持切回前台自动续查未终态订单。

## 5. 发布前验证流程
- 每次修改后必须依次执行：
  1. **统一递增缓存串**：静态资源用同一个 `?v=` 串（当前 `7.31`），出现在 `index.html`、`sw.js`（`CACHE_NAME` / `CORE_ASSETS` / `CHUNKS_MANIFEST_URL`）、`src/app/store/{core-host,legacy-core,wc-host}.mjs`（懒加载库 URL）。发布前用同一新串全量替换这 5 个源文件，禁止只改其中几处。应用版本号另由 `scripts/app-version.mjs` 计算：`package.json` 的 `MAJOR.MINOR` + git 提交数，CI 与本地共用。
  2. 运行 `npm run build`，四步：
     - `node scripts/build-jsqr.js` → `src/jsqr-lazy.js`（懒加载二维码）；
     - `npx vite build`（`vite.config.mjs`）→ 浏览器 ESM：`src/app-main.js` + `src/chunks/*.js`（入口 `src/app/boot.jsx`）；
     - `npx vite build --config vite.node.config.mjs` → Node/测试 IIFE：`src/app-bundle.js`（入口 `src/app/main.node.jsx`，不随发版同步）；
     - `node scripts/sync-assets.js` → esbuild 压缩 `style.css`、重写 `src/sw-chunks.json`，把 14 个文件 + `assets/icons` + `src/chunks` 同步到 `dist/`、`android/app/src/main/assets/public/`、`ios/App/App/public/`（逐文件 sha256 校验）。
  3. 运行 `npm run check`，八项全绿：`check:deps`（dependency-cruiser 分层边界）→ `check:ssot`（共享内核 / 重复常量 / 费率字面量只减不增门禁）→ `check:legacy`（旧分片只减不增）→ `check:ui-globals`（`window/globalThis.NearCA*` 只减不增）→ `check:file-size` → `typecheck`（`tsc -p tsconfig.json`）→ `test:unit`（Vitest，`test/unit/*.spec.mjs`）→ `npm test`（`node --test test/*.test.js`，含 Chrome E2E）。之后才可本地 `git commit`；CI 在 `npm run build` 前先 `npm ci`。
- **改源码后必须先 `npm run build` 再跑 `node --test`**：`test/helpers.js` 等大量用例 `require` 的是 `src/app-bundle.js` 产物表面（`__NEARCA_NODE_SURFACE__`），未重建会测到旧代码。

## 6. Git 提交与推送规范
- **按模块分步本地提交**：每完成一个独立功能模块并严格通过上述验证流程后，仅执行本地 `git commit` 保存版本节点，便于分步回溯与验收。
- **严禁自动推送远端**：未经用户明确确认验收，严禁主动执行 `git push`；必须等待用户明确指令后，再推送至 GitHub 触发 iOS / Android 包编译流程。

## 7. 源码与构建产物边界

- **源码分五层**：`src/app/`（UI）、`src/domain/`、`src/chains/`、`src/infra/`，加最底层共享内核 `src/shared/`（只放跨层共享的纯数据/纯常量：费率数值、资产标识、端点；零运行时依赖）。`src/parts/` 与分片拼接机制**已彻底删除**，禁止再新建 `.part.js` 或任何拼接目录。
- **生成物禁止手改、禁止提交**（均在 `.gitignore`）：`src/app-main.js`、`src/chunks/`、`src/app-bundle.js`、`src/jsqr-lazy.js`、`src/sw-chunks.json`，以及 `dist/`、`android/app/src/main/assets/public/`、`ios/App/App/public/`。改源码 → `npm run build` 重新生成。
- **两个入口**：浏览器/Capacitor 走 `src/app/boot.jsx`（构建为 `src/app-main.js`）；Node 回归与 Vitest 契约测试走 `src/app/main.node.jsx`（构建为 `src/app-bundle.js`，通过 `require('../src/app-bundle.js')` 取 `__NEARCA_NODE_SURFACE__`）。
- **唯一组合根**：`src/app/composition/index.mjs`（装配 + `nearca-ui.mjs` 旧 UI 面 + `features/*` 惰性功能 + `src/app/store/host-ports.mjs` 端口登记）。新增装配只加在这里，组件不得自行拼装链能力。
- **单文件体积**：`src/{app,domain,chains,infra,shared}` 硬上限 **1200 行**、600 行只警告（`scripts/check-file-size.js`）。超过硬限直接失败，禁止靠拆空壳文件绕过。
- **测试分文件**：公共工具在 `test/helpers.js`；行为测试写 `test/unit/*.spec.mjs`（Vitest），需要产物表面/浏览器 E2E 的写 `test/NN-*.test.js`（`node --test`）。禁止堆回单一巨型测试文件。

## 8. 项目地图与搜索防污染规范

### 8.1 搜索范围硬约束（省额度关键）
- **只允许搜索源码目录/文件**：`src/app/`、`src/domain/`、`src/chains/`、`src/infra/`、`style.css`、`sw.js`、`server.js`、`index.html`（只读外壳）、`scripts/`、`test/`、`docs/`。
- **严禁全仓搜索**：`node_modules/`、`dist/`、`android/app/src/main/assets/public/`、`ios/App/App/public/`、构建产物（`src/app-bundle.js`、`src/app-main.js`、`src/chunks/`、`src/jsqr-lazy.js`、`src/sw-chunks.json`），以及第三方单行压缩库（`ethers.umd.min.js`、`walletconnect.umd.min.js`、`qrcode.min.js`、`bip39-wordlist.js`）。

### 8.2 项目架构与目录索引
- 目录地图、分层契约与当前状态：`docs/ARCHITECTURE.md`，需要时按需阅读，不要整读。
- 权威功能规范文档：`docs/FEATURES_SPEC.md`（任何功能与交互修改必须同步更新并清理废弃僵尸代码）。
- 迁移历史与当前进度：`docs/REFACTOR_PLAN.md` §5.1；决策原因：`docs/DECISIONS.md`。

## 9. 产品设计定型防回归红线（严禁审查推翻）
- **严禁自建应用内 PIN / 独立密码弹窗体系**：安全锁屏与敏感操作验证**统一且仅使用设备原生生物识别与系统锁屏密码**（iOS `LocalAuthentication` / Android `BiometricPrompt` + 系统锁屏凭据 / 浏览器 WebAuthn 平台验证器）。当设备未开启系统锁屏或不支持生物识别时，仅提示建议开启系统锁屏并优雅放行，**严禁**任何审查员或修复员自行添加应用内 6 位 PIN 弹窗、应用内密码库或绑定 PIN 的 Vault 强制加密。
- **审查前必核对已定型取舍**：任何全面审查（含红队盲审）在将某项设计判定为 P0/P1 前，必须先核对 `docs/FEATURES_SPEC.md` 与本节红线，禁止把已确认的极简产品取舍当成缺陷反复来回修改。


## 10. 分层架构与 AI 工作流红线（2026-12-05 按现状核对，详见 docs/ARCHITECTURE.md）

### 10.0 开工前必读（每次新对话）
按顺序读：`AGENTS.md`（本文件）→ `docs/DEVELOPMENT_GUIDE.md`（任务手册与完成定义）→ `docs/ARCHITECTURE.md`（架构现状与分层契约）→ `docs/REFACTOR_PLAN.md` §5.1「当前进度」→ `docs/DECISIONS.md`（最近几条决策）。然后 `git status` + `npm run check` 确认基线，再向用户复述“这次改哪一层、哪些文件、怎样算完成”。每完成一步，更新 REFACTOR_PLAN §5.1 与 DECISIONS。

### 10.1 分层依赖方向（只能向下依赖，禁止反向和跨层）
`UI（src/app/）→ Domain（src/domain/）→ Chains（src/chains/）→ Infra（src/infra/）→ Shared（src/shared/，纯数据内核）`
- **Shared**：只放跨层共享的纯数据/纯常量/纯类型（如 `shared/fees.ts`），零运行时依赖，禁止 import 任何上层；所有层都可以引用它。业务策略函数放 Domain（如 `domain/swap/service-fee-policy.ts`），不在调用点写死数值。
- **UI**：只管长什么样，**严禁**接触私钥、助记词，**严禁**直接发链上或 RPC 请求，**严禁**直接 import 链适配器或 infra（唯一例外是 `src/app/composition/` 组合根，它只读公开 API、不碰私钥）。
- **Domain**：交易生命周期（待签名→签名中→已广播→成功/失败）与资产聚合，只通过 `ChainAdapter` 接口调用链；EVM 发送用例（`domain/send/evm-*.ts`）不得 import `src/chains` 具体实现，必须走注入的适配器端口。
- **Chains**：每条链一个适配器，统一接口（`buildTx / sign / broadcast / estimateFee`）；新增链只加适配器，不改其他层。
- **Infra**：加密存储、RPC 池、WebSocket 重连、行情源、Vault，不依赖其他层。
- **语言**：`src/domain`、`src/chains`、`src/infra` 已 100% TypeScript（453 个 `.ts`，Node ≥22.18 原生类型擦除，`tsc` 门禁）；`src/app` 按决定保持 `.mjs` / `.jsx`。新代码按所在层选语言，禁止在 TS 目录新建 `.mjs`。
- 旧分片区已不存在，不存在“往旧分片堆功能”的口子：所有新功能必须落在四层内。

### 10.2 工作方式
- **单源红线**：同一常量/策略/资产 ID/端点只能有一个归属定义（优先 `src/shared/` 或对应 Domain 策略模块）；调用点引用变量，禁止复制字面量。`scripts/check-ssot.js`（`npm run check:ssot`）+ `scripts/ssot-baseline.json` 的重复项基线**只减不增**，新增重复/费率字面量直接失败。
- **一次只改一层、一个需求**；开工前先给出方案并等待用户确认，**未经确认不得选择或更换框架、新增依赖、调整目录结构**。
- **文件体积门禁**：`src/{app,domain,chains,infra,shared}` 单文件硬上限 **1200 行**、600 行只警告（2026-12-03 经确认放宽；原 600 行硬限是「出现 1MB 单文件」后的止血值，TS 类型注解会让同逻辑文件涨 45~60%）。门禁脚本：`scripts/check-file-size.js`；历史 `src/parts` 60KB 上限随目录删除自动失效。
- **修 bug 必须先写一个能复现的失败测试**，再修复，修复后测试变绿并运行 `npm test`；没有复现测试的 bug 修复不算完成。
- **测试质量红线**：新增测试必须调用真实函数并断言运行结果，关键逻辑（地址派生、签名、金额与手续费）使用公开测试向量或已知答案对照；**严禁**新增“读取源码文件再检查是否包含某段文字”的测试来冒充行为验证；严禁为了让测试通过而修改断言。
- 完成后用通俗中文说明：改了哪些文件、为什么、如何验证；发现需要跨层改动或超出范围时先停下来询问。
- 未经用户明确指令，**严禁** `git push`、合并到 `main`、删除分支。

## 11. 开发环境清理红线（磁盘与进程，2026-12-02 新增）

并行子代理工作时极易吃满 C 盘（每个 worktree 各跑 `npm ci` / `vite build` / headless Chrome，一次可叠加 10–20 GB），曾导致磁盘写满、会话无法保存、任务失败。

- **每批并行卡合并完成后必须清理**：`npm run clean:dev`（先 `--dry-run` 看清单）。
- **worktree 删除前必须先解除 `node_modules` 链接**：脚本已处理；手动删除时务必先 `cmd /c rmdir <worktree>\node_modules`，否则递归删除会穿透清空主仓依赖。
- **并行度上限 6**（本机可行）；磁盘爆满的主因是**长跑积存**（worktree 累积 + 各 worktree 的 `dist/`/temp），不是并行数本身。所以关键在**每批必清理**，而非压低并行。
- **不要无意义重复跑全量 `npm run check`**：一次约 90–120s 且会起多个 Chrome；改一个模块先跑对应的 `npx vitest run test/unit/<x>.spec.mjs`，收尾（合入前）必须跑一次全量。
- **worktree 内不要 `npm ci`**：一律建 `node_modules` junction 指向主仓；`check:deps` 需要的 `dependency-cruiser` 也只在主仓装。
- 每批结束顺手删掉 `dist/` 副本与 `$TMPDIR` 下自建的变异备份目录。
- **E2E 的 Chrome profile 是最大磁盘占用源**：每个 E2E 测试文件每次运行都会在 `%TEMP%` 建 `nexus-e2e*` 用户数据目录（单次约 10–15 MB，长跑累积可达数 GB）。测试 `after` 钩子里的删除在 Windows 上常因 Chrome 未完全退出而失败（文件被锁），因此：
  - 测试侧 `fs.rmSync(..., { maxRetries: 8, retryDelay: 150 })`（已全量加上）；
  - 兜底靠 `npm run clean:dev` 清扫 10 分钟前的残留（已内置）。

### 11.1 每轮收尾必做（AI 助手硬性清单，2026-12-03 因反复忘记而固化）

> 背景：多次出现「跑完一批就忘记清，C 盘从 20G 掉到 16G」以及「`clean:dev` 把我正在用的子代理 worktree 一起删」。以下步骤不是建议，是每轮结束的完成定义。

1. **跑 E2E 超过 2 次 → 必须清 Chrome profile**（单个 10–35 MB，250 个就是 3.4 GB）：
   `cd "$LOCALAPPDATA/Temp" && find . -maxdepth 1 -name 'nexus-e2e*' -type d -mmin +3 -print0 | xargs -0 rm -rf`
   （用 `-mmin +3` 而不是 `clean:dev`，避免误删正在运行的测试。）
2. **有子代理在跑时禁止执行 `npm run clean:dev`**：它会把**所有** worktree 一起删（含正在使用的），必须等子代理全部结束后再跑；无子代理时它是首选（会先解 `node_modules` 链接）。
3. **子代理 worktree 建在主仓外**（如 `E:\vscode\near-ca-wallet-wt-<topic>`），不要堆在 `.worktrees/`；结束顺序固定：`node -e "fs.unlinkSync(worktree/node_modules)"` 解链接 → `rm -rf` 目录 → `git worktree prune`。
4. **临时文件只写 `$TMPDIR` 或 `.hermes/`**（已被 gitignore），收尾 `rm -f .hermes/*.log .hermes/*.bak`。
5. **派单必带清理**：给子代理的指令里必须写明「结束前删自己的临时文件 + 不要删 worktree（由派单方清理）」，否则它会把 build 产物留在 worktree 里。
6. **每轮结束自检三条**（都要看到输出）：
   - `ls -d "$LOCALAPPDATA/Temp"/nexus-e2e* 2>/dev/null | wc -l`（应 < 20）
   - `du -sh .hermes`（应 < 5 MB）
   - `df -h /c | tail -1`（可用空间不应比本轮开始时少 1 GB 以上）

## 12. 当前架构速查（2026-12-05 核对）

- **源码**：`src/{app,domain,chains,infra}` 四层 + 最底层共享内核 `src/shared/`，无 `src/parts/`、无拼接脚本、无 `build-infra.js`。
- **构建**：`node scripts/build-jsqr.js` → `npx vite build`（浏览器 ESM，`src/app-main.js` + `src/chunks/*`）→ `npx vite build --config vite.node.config.mjs`（测试 IIFE，`src/app-bundle.js`）→ `node scripts/sync-assets.js`。
- **HTML 外壳**：`index.html` 只引用 `style.css`、`bip39-wordlist.js`、`src/app-main.js` 与 `#app-root`；`ethers/qrcode/walletconnect/jsQR` 按需懒加载。
- **测试面**：`test/unit/*.spec.mjs`（Vitest，262 文件）+ `test/*.test.js`（`node --test`，66 文件，含 Chrome E2E）+ `test/helpers.js`（部分用例 `require('src/app-bundle.js')`）。
- **遗留兼容发布**：`NearCAUI` / `NearCAExecution` / `NearCAState` 等命名空间全局已退役，改为 ESM 导出；但 `src/app/composition/nearca-ui.mjs` 仍把扁平回调表 `globalHandlers` `Object.assign` 到 `window/globalThis`，`src/app/i18n/dict.mjs` 仍发布只写不读的 `NearCAI18n` 桥。二者属待删尾巴，新代码禁止读写；`check:ui-globals` 目前只统计 `window/globalThis.NearCA*` 字面引用（基线为空），覆盖不到 `Object.assign` 形式。
- **门禁脚本**：`check:deps`（`.dependency-cruiser.cjs`，含 `shared-no-upper-layers`，仍保留已失效的 `src/parts` 规则作历史兜底）、`check:ssot`（重复常量/函数/资产 ID/URL 基线只减不增 + 费率字面量零容忍 + shared 边界）、`check:legacy`（`src/parts` 只减不增，目录缺失即通过）、`check:ui-globals`、`check:file-size`、`typecheck`。
- **无 DOM 环境**（Node / 最小桩）**不得触发 Preact 渲染**：挂载入口必须检查真实 DOM，这是 `src/app/boot.jsx` / `main.jsx` 的 `__hasRealDom` 约定。
