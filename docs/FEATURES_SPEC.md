# Nexus Wallet 全功能与交互逻辑权威说明书 (FEATURES_SPEC.md)

> **唯一真相源（Single Source of Truth）**：本文档完整定义 Nexus Wallet 所有业务视图、弹窗（Bottom Sheets）、Preact 框架组件、状态流转以及已废弃历史设计的边界。任何功能迭代必须同步更新本文档，严禁保留无入口的僵尸代码。

---

## 一、 核心架构与多链身份模型

### 1.1 账户派生与多链地址体系
1. **NEAR 主身份**：
   - 助记词按 `m/44'/397'/0'` (SLIP-10 Ed25519) 派生 64 位隐式账户 (`nearAddress`) 及密钥对；
   - 支持链上自动发现或注册 `.near` 命名账户 (`nearNamedAccount`)，一旦存在命名账户，所有 NEAR 交易、NEP-141 资产与 MPC 派生均以 `nearNamedAccount` 为主身份。
2. **NEAR MPC (`v1.signer`) 链抽象与本地自愈派生**：
   - **EVM 10 链** (`eth`, `base`, `arb`, `bsc`, `op`, `pol`, `avax`, `hype`, `hood`, `arc`)：统一通过 `resolveWalletEvmSender` 解析活跃地址（存在本地 `evmPrivateKey` 时优先使用对应私钥地址，否则使用 `mpcEvmAddress || evmAddress`）；
   - **Solana (`sol`)**：使用 `solAddress`；
   - **Pearl (`prl`)**：BIP-86 Taproot (`m/86'/808276'/0'/0/0`) 派生 `prl1p...` 地址，支持在【多链收款地址】弹窗单独绑定/更换独立挖矿助记词 (`prlMnemonic`) 或一键恢复默认派生；
   - **Bitcoin (`btc`)**：BIP-86 Taproot (`m/86'/0'/0'/0/0`) 派生 `bc1p...` 地址。

### 1.2 单根 Preact 应用架构 (`src/app/` -> `src/framework-ui.js`)
- **设计定位**：全应用采用单根 Preact 外壳架构，`index.html` 仅保留 `<div id="app-root"></div>` 挂载点；`src/app/App.jsx` 通过 `memo` 稳定组合全部主视图（`views/AppShellViews.jsx`、`views/TradingViews.jsx`）与底部弹窗（`sheets/CoreSheets.jsx`、`sheets/ToolsAndChainSheets.jsx`），并在视图与弹窗中注册 42 个 `PanelSlot`；`src/app/main.jsx` 在 `src/ui-controller.js` 启动前同步调用 `mountAppRoot(document.getElementById('app-root'))` 完成外壳 DOM 挂载；同时通过 `NearCAFramework.mount*` 入口提供命令式桥接兼容，并在 Node 单测无 DOM 环境下平滑降级。
- **挂载点与组件职责（严禁在同一容器上混用 `Preact.render` 与 `innerHTML`）**：
  1. `mountAssetList` (`#home-unified-asset-list`)：渲染首页聚合资产卡片与小额资产 (`< $0.05`) 折叠抽屉；
  2. `mountTokenPicker` (`#token-picker-list`)：**统一**渲染闪兑选币与限价单选币列表；
  3. `mountSwapHistory` (`#swap-history-list`)：响应式订阅 `['swap', 'lang']`，渲染近期闪兑记录；
  4. `mountPerpOverview` (`#perp-overview-list`)：渲染永续合约行情列表；
  5. `#perp-ob-bids` / `#perp-ob-asks` (`updateOrderbookSidePool` / `mountPerpOrderbookSide`)：保留 120Hz 原生 DOM 节点池复用（无 `PanelSlot` 包裹）渲染买卖盘 8 档深度；
  6. `mountPerpBottomList` (`#perp-bottom-list`)：渲染永续合约底部 6 宫格持仓、当前委托（含止盈止损触发单）与历史成交（含方向、盈亏与手续费）；
  7. `mountLimitOrdersPanel` (`#limit-orders-list`)：响应式订阅 `['limit', 'lang']`，渲染限价单活跃挂单与历史记录；
  8. `mountEarnPoolsPanel` (`#staking-pools-list`)：响应式订阅 `['earn', 'lang']`，渲染质押池卡片与实时 APY（未返回时显示 `--`）；
  9. `TokenDetailPanel`（`applyTokenDetailSheet`，`#sheet-token-detail` 全动态区域）：代币详情弹窗的图标/标题/链胶囊/余额/USD/收款地址行/分链明细/赚币卡/最近交易/价格栏唯一实现；`mountTokenHistoryPanel` (`#token-detail-history-list`) 与 `mountTokenBreakdownPanel` 作为该弹窗的两个 PanelSlot 分支承载交易历史与分链明细；
  10. `mountContactsPanel` (`#contacts-list`)：渲染地址簿联系人列表；
  11. `mountNearKeysPanel` / `mountSolRentPanel` / `mountNearStoragePanel`：渲染 NEAR 密钥管理、Solana 租金回收与 NEAR 存储退押金面板；
  12. `mountWalletListPanel` / `mountBackupSecretsPanel` / `mountWalletAddressesPanel`：渲染多钱包切换列表、助记词/私钥安全备份与全链地址列表；
  13. `mountSendFeeSummaryPanel` / `mountReceiveAddressListPanel`：渲染跨链发送路由费用预览与收款网络/QTC 充值地址状态；
  14. `mountTokenBreakdownPanel` / `mountTxDetailPanel` / `mountTxHistorySheetPanel`：渲染代币多链分布、交易详情弹窗与完整交易记录列表；
  15. `SwapOrdersPanel`（`#swap-order-card`，`SwapLimitView` 直接渲染）是闪兑进行中订单卡的唯一写入者：整卡（状态/阶段进度/交易哈希/手动充值盒/二维码容器/继续按钮/刷新按钮/关闭二次确认提示）按 State → Domain `buildSwapActiveOrderView` 渲染，无订单时不渲染；`mountSwapRouteInfoPanel` 仍渲染路由/报价提示；`mountSwapActiveOrderPanel` 为历史兼容导出（视图已不使用）；
  16. `mountPerpMarketsSheetPanel` (`#perp-market-list`) / `mountPerpFundingInfoPanel` / `mountPerpChartHudPanel`：渲染永续选币弹窗、资金费率说明与 K 线交互 HUD；
  17. `mountEarnStakeSheetPanel` / `mountEarnValidatorsPanel`：渲染质押锁仓档位/回执与验证节点列表；
  18. `mountMiningTelemetryPanel` / `mountMiningWorkersPanel` / `mountWcSessionsPanel` / `mountWcProposalPanel` / `mountDAppBookmarksPanel` / `mountDAppApprovePanel`：渲染 Pearl 矿机遥测与矿工、WalletConnect 会话与审批、DApp 浏览器书签与签名审批；
  19. `TokenIconBadge` 与 `components/ui/`（`ActionButton`、`EmptyState`、`StatusBadge`、`ToastBanner`）：共享 UI 原语与图标徽章（覆盖全部视图与弹窗；`showToast` 通过 `mountToastBanner` 挂载至 `#toast-host` 并渲染 `#toast`）；
  20. `PerpTpSlSheetPanel`（`src/app/components/PerpTradePanel.jsx`，`#sheet-perp-tpsl` 弹窗体）：持仓卡片止盈止损弹窗的合约/强平价行、TP/SL 草稿输入与「清除/确认提交」按钮的唯一渲染实现；草稿单向写 `state.perp.tpDraft|slDraft`，提交由旧层从 state 读取（不再反读 DOM），打开时按仓位真实触发价重置、成功提交后清空草稿。
  21. `useWalletStore.js`：微任务合并通知（`notifyFrameworkState`）与按 topic 订阅（`wallet`, `nav`, `contacts`, `balances`, `earn`, `perp`, `swap`, `limit`, `receive`, `lang`，语言切换仅通过 `lang` topic 触发单次重绘），以及 `useLang` / `useActiveWallet` hooks；`jsQR` 通过 `src/jsqr-lazy.js` 按需懒加载。

---

## 二、 五大主视图（Tabs）功能与交互逻辑

### 2.1 资产首页 (`view-wallet`)
1. **顶部栏与总资产 Hero 区**：
   - 左上角切换/管理多钱包（`sheet-wallets`），右上角 WalletConnect v2（`sheet-walletconnect`）与语言切换（中/英）；DApp 浏览器（`sheet-dapp-browser`）位于枢纽页（`view-hub`）；
   - 显示总资产 USD 估值（所有已加载链上资产实时汇总，未返回价格时显示 `--`）、当前 NEAR 账户 ID（一键复制，未注册 `.near` 时显示注册入口）；
   - 四个快捷金刚区按钮：**发送** (`openSendSheet`)、**收款** (`openReceiveSheet`)、**闪兑** (`switchTab('swap')`)、**赚币** (`switchTab('earn')`)。
2. **下拉刷新 (`initHomePullToRefresh`)**：
   - 8px 横向判向死区 + 6px 向下触发死区 + 指数阻尼 (`computePtrPullDistance`)，下拉超过阈值释放触发 `refreshAllBalancesAsync(true)` 并发同步 14 条链原生币、NEP-141、SPL、ERC-20 及质押仓位。
3. **聚合资产列表 (`buildAggregatedAssetGroups`)**：
   - 按币种 Symbol 聚合多链余额（如 `USDC` 聚合 NEAR、Solana、Ethereum、Arbitrum、Base、Arc 等链上余额）；
   - 默认核心币种 (`NEAR`, `PRL`, `QTC`, `SOL`, `ETH`, `BNB`, `BTC`) 常驻展示，其余非核心代币在余额 `> 0` 时自动展示；
   - 非核心且总价值 `< $0.05` 的有余额代币自动归入底部【小额资产】折叠抽屉；
   - **交互规范（已废弃首页内联展开子链抽屉）**：点击任意资产行，**直接打开 OKX 风格代币详情弹窗 (`openTokenDetailSheet(symbolKey)`)**。
   - **实现归属（2026-12-01）**：聚合/可见性/排序/小额拆分在 `src/domain/wallet/token-list.mjs`（静态表在 `token-list-tables.mjs`），列表渲染唯一实现是 `src/app/components/TokenListPanel.jsx`（`#home-unified-asset-list` 为 PanelSlot），Hero（账户短地址/总资产 USD/注册入口/WC 角标）唯一写入者是 `src/app/components/HomePanel.jsx`；旧分片 `050/070` 只推视图模型，不再直写 DOM。

### 2.2 代币详情弹窗 (`sheet-token-detail`) 与 OKX Web3 风格交易记录
1. **多链网络筛选胶囊 (`#token-detail-chains`)**：
   - 顶部提供 `全部网络` 与各持仓子链筛选胶囊（如 `NEAR · 12.5`、`ARB · 50.0`）；
   - 选中具体单链时显示该链专属收款地址与区块浏览器地址跳转按钮。
2. **多链资产分布卡片 (`#token-detail-breakdown-card`)**：
   - 在 `全部网络` 视图下展示该币种在各条链上的明细行，每行右侧提供快捷 **【闪兑】** 与 **【转账】** 按钮（点击直达对应链与资产的闪兑/发送页面）。
3. **关联赚币入口 (`#token-detail-earn-card`)**：
   - 自动匹配支持该代币的链上质押 (`Staking`) 或借贷金库 (`Lending & Earn`) 池，显示实时 APY，点击直达对应质押弹窗。
4. **OKX Web3 风格交易记录与交易详情 (`sheet-tx-history` / `sheet-tx-detail`)**：
   - **列表项四要素**：
     1. 动作方向圆标（`↑ 发送`、`↓ 接收`、`⇄ 闪兑`、`⚡ 质押`、`🔓 解质押`、`⛏ 挖矿收款`）；
     2. **交易动作主标题**（如 `发送 NEAR`、`接收 USDC`、`闪兑 NEAR ➔ USDC`）；
     3. **时间与网络副标题**（`刚刚 / X分钟前 / MM-DD HH:mm` · `NEAR / SOL / ARB`）；
     4. **交易数额与状态**（流入绿色 `+Amount Symbol`，流出白色 `-Amount Symbol`，附状态标签 `已确认 / 确认中 / 失败`）。
   - **OKX Web3 风格交易详情弹窗 (`sheet-tx-detail`)**（已废弃旧版冗长的 PRL UTXO 输入/输出表格）：
     - 顶部核心区：方向大图标 + 交易动作标题 + 大号净变动数额 + 状态胶囊；
     - 极简元数据卡片：**交易类型（动作）**、**所属网络**、**交易时间**、**对方地址/路由（如有）**、**网络手续费（如有）**、**交易哈希 (TxHash + 一键复制)**；
     - 底部主操作按钮：**`↗ 在区块浏览器中查看`**（覆盖全部 14 条链的官方浏览器链接）。

### 2.3 发送 / 跨链直转弹窗 (`sheet-send`)
1. **选币与源链选择**：支持选择任意币种及具体持仓源链，通过实时精准 Gas 估算 (`estimateLiveNativeGasAsync`，15s TTL) 按链动态预留原生 Gas（当输入金额导致剩余原生币不足 Gas 时弹出黄色智能修正条，一键填入最大可转金额；`Max` 模式下临签若遇 Gas 小幅上涨会自动微调重算，大幅暴涨则拦截提示）。
2. **智能地址识别与跨链直转预询价**：
   - 输入或扫码粘贴收款地址后，自动识别目标网络（`NEAR` / `Solana` / `EVM 10 链选择胶囊` / `Pearl` / `Bitcoin`）并校验 Checksum；
   - **同链转账**：直接构建对应链原生或代币转账交易签名广播；
   - **跨链直转（源链 != 目标链）**：输入地址与金额后，**350ms 防抖自动在后台发起 `dry: true` 1Click 跨链预询价**，在路由预览栏实时显示精确预估到账金额；点击【确认发送】时复用预询价结果立即调起生物识别/PIN，验证通过后请求正式充值地址并签名广播。
3. **本地前置校验与多收款人保护**：收款地址 → 金额精度 → 余额/Gas 预留 → 跨链能力全部在本地完成，任一步失败都不会发起 RPC/聚合器请求；余额不足提示统一为 `XXX 余额不足 (当前可用: ...)`。一次粘贴多个收款人时先去重，去重后仍多于一个则明确拒绝；切换币种/来源链无条件清空金额与 Max/旧报价，避免跨币种残留。
4. **平台服务费为 0**：跨链发送调用 1Click 时不再附带 `appFees`，路由预览显示 `0.00%`（仅链上 Gas 与 1Click 协议自身费用照常）。

### 2.4 闪兑 (`view-swap` - Market Mode)
1. **超级聚合询价 (`fetchLiveSwapQuoteAsync`)**：
   - 同链 DEX：NEAR (Ref V2 + Rhea DCL 多池比价)、Solana (Jupiter V1)、EVM/Arc (链上 V2/V3 路由 + ParaSwap/0x 聚合)；
   - 跨链与组合路由：1Click 跨链意图、PRL/QTC 组合桥接、以及 `源链 -> NEAR/Base/Solana 中转 -> 目标链 DEX` 的两阶段/三阶段超级聚合路由；
   - **实时精准 Gas 与近零残留预留**：
     - 源链 Gas 采用 15s TTL 实时预估 (`estimateLiveNativeGasAsync`)，与 Max 计算及执行前校验完全同源：NEAR 按路由查询 `view_account(storage_usage)` 与合约 `storage_balance_of`（未注册才计入 `storage_balance_bounds.min`），Solana 结合 `getRecentPrioritizationFees` 实时优先费及新 SPL ATA 租金 (`0.00203928 SOL`)；
     - 跨链二段 `DEST_DEX` 支持 **Auto（实时动态扣留，实现近零残留）** 与 **Extra（额外预留）** 两档模式 (`estimateDestDexGasAsync`)；
     - 执行预览与生物识别前后 (`reconcileSwapLiveGasBeforeSignAsync`) 若 15s Gas 缓存过期会自动复核，Max 模式下小幅涨价自动微调金额并刷新报价，暴涨则中断提示。
2. **多阶段跨链订单追踪与续签 (`SwapOrdersPanel` + 旧层 `renderSwapOrderCard`)**：
   - 卡片内容全部由 Preact 面板按 State 渲染（旧层只推 State，零 `innerHTML`/`textContent`/`classList`）；刷新按钮 loading、提交凭证 loading 与关闭二次确认提示都是 `st.swap` 上的瞬时 UI 状态，由面板渲染，不落盘；
   - 「完成」关闭订单时，若仍有未完成的后续步骤，第一次点击只在卡片内给出提示（`该订单仍有后续步骤未完成，再次点击“完成”将放弃自动跟进`），6 秒内再次点击才真正关闭；第二阶段正在执行时一律拦截；
   - 订单卡片实时轮询状态；订单进入终态（成功/失败/已退款）或没有充值地址时自动停止轮询，后续交付失败则停止自动轮询、交给用户手动续跑；
   - 多段路由的阶段划分固定（源链出金 → 跨链入金 → NEAR 兑换 → 跨链出金 → 目标链 DEX，或 Arc 的 源链出金 → Base 中继 → Arc 兑换），已完成的阶段不会重放，任一阶段失败后不再继续后续阶段；
   - 对包含第二/第三阶段自动跟单 (`hasPendingSwapFollowUp`) 的跨链订单，醒目提示当前所处阶段（如 `阶段 1/2：跨链桥接中，到账后自动执行阶段 2 兑换`）；
   - 若因切后台/锁屏或网络抖动导致后续阶段未自动完成，高亮展示 **【继续完成第二阶段兑换】** 按钮与提示说明。
3. **多段执行的前置准入（无假执行）**：
   - 任何"已广播"判定只认真实 `txHash`：源链转出、SOL/Arc 第一段、Arc 中继、PRL 桥出各段缺 `txHash` 一律按失败中止，不再把空结果当成功推进下一段；失败段之后的所有阶段永久阻断；
   - 桥订单（1Click/Relay）必须同时满足"有充值地址 + 上游未判失败"，否则在发源链交易前停下；
   - PRL / NEAR USDC 转入充值地址前先本地核对转出金额与已知余额（余额未知时交给链层校验），余额不足直接提示"余额不足 (当前可用: …)"，不打到 RPC；
   - 中继/桥收款地址：需要在本链继续做 DEX 后续段时必须收进本人地址，只有一步直达才允许第三方地址。
4. **平台手续费为 0**：1Click `appFees`、near.com 机密（1CS）、Smart Hub 与 PRL 组合路由的平台服务费均为 0 bps（报价与服务费展示为 `0%`/`0.00%`），不再从用户输入或结算输出中抽取平台费；仅链上 Gas 与协议/桥端费用照常。

### 2.5 限价单 (`view-swap` - Limit Mode)
1. **多链限价协议**：
   - **NEAR (`dclv2.ref-labs.near`)**：链上 DCL 离散流动性限价单，支持 Tick 步进微调（`-1 Tick / +1 Tick`）、双 Tick 50%/50% 拆分挂单、已成交领取 (`Claim`) 与撤单；
   - **NEAR 原生币自动封装**：当卖出 `wNEAR` 且 `wNEAR` 余额不足但 `wNEAR + NEAR` 总可用余额充足时，主按钮直接允许点击 **【自动封装并提交限价单】**，在 `placeNearDclLimitOrder` 内部自动补齐差额 `near_deposit` 并挂单，同时保留手动封装入口；
   - **Solana (`Jupiter Trigger V1`)**：链上托管限价单，撤单自动退回账户租金；
   - **EVM 6 链 (`ETH`, `Base`, `Arbitrum`, `BSC`, `Polygon`, `Avalanche` - `CoW Protocol`)**：0 Gas 离线 EIP-712 签名限价单与 0 Gas 撤单。

### 2.6 永续合约 (`view-perp` - Hyperliquid L1)
1. **合约行情概览页 (`#perp-overview-panel`)**：
   - 展示账户总权益、可用保证金、未实现盈亏及入金/划转按钮（支持一键跨链闪兑入金、Arbitrum USDC 桥接、Spot<->Perp 互转及提现）；
   - 支持 **⭐ 自选 / 加密合约 / 美股与商品 (`xyz:` 等 HIP-3 市场) / 全部** 分类筛选、搜索及按成交量/最新价/24h涨跌幅排序；
   - 点击任意合约星标 `★` 实时收藏/取消收藏（精确匹配含大小写前缀的 `m.name` 如 `xyz:CRCL`），点击行进入合约交易页。
   - **自选与筛选的渲染归属（Preact 单源）**：列表行、星标状态、`⭐ 自选 (n)` 数量均由 Preact（`PerpOverviewPanel` + `PerpsView`）按状态渲染，自选读写协议在 Domain（`src/domain/perps/favorites.mjs`，持久化键 `near_ca_perp_favorites_v1`），前端单源为 `src/app/store/usePerpFavorites.js`；旧分片 `160-perps-core` 只保留无框架环境（Node 单测/降级）的等价读写并委托到该单源，不再各自维护一份自选状态，也不会重复插入列表 DOM。
2. **OKX 风格专业交易页 (`#perp-trade-panel`，3 卡片极简布局)**：
   - **卡片 1：头部行情条 + 常驻 Canvas/SVG K 线图 (`161-perps-chart.part.js` + `161b-perps-chart-canvas.part.js`)**：头部支持长合约名省略号截断与 375px 窄屏零溢出（保留返回、币对、24h 涨跌与自选星标）；周期栏支持 5 个常用快捷周期 + `更多 ▾` 按钮（`#sheet-perp-intervals` 弹窗覆盖 Hyperliquid 全部 14 个真实周期 `1m/3m/5m/15m/30m/1h/2h/4h/8h/12h/1d/3d/1w/1M`，支持编辑固定 1~5 个常用周期与 `localStorage` 持久化偏好，选中非快捷周期时按钮高亮展示当前周期）；浏览器端采用常驻 `<canvas class="perp-chart-canvas">` 与离屏 `baseCanvas` 底图缓存实现 60fps 平滑单指平移（`6px` 死区）及双指缩放（`touch-action: pan-y` 保障页面纵向滑动），Node 单测与无 Canvas 环境自动降级为 SVG (`renderPerpCandleSvg`)；采用 L1 内存 LRU 与 L2 独立持久化键 (`near_ca_perp_candles_v1`) 增量拉取历史 K 线并结合 WS `candle` 实时更新尾柱；移除遮挡最新 K 线的右侧绿框价格/倒计时胶囊（仅保留 `#00ec97` 轻量水平虚线），点按/长按 K 线时自动避让当前柱体左右停靠带 4 位年份的 **10 项浮窗 HUD**（日内 `YYYY/MM/DD HH:mm`、日线及以上 `YYYY/MM/DD`，X 轴在日线及以上或跨年/历史窗口自动补齐年份，Zero CLS），点击 K 线图之外任意区域立刻关闭详情并清除十字线；Arbitrum 充值页保持极简（移除常态 ETH 行与底部黄色提示框，仅在本地校验 ETH 手续费不足时拦截提示，精确 `estimateGas * 1.2` 与 `maxPriorityFeePerGas === 0n` 兼容，未同步 USDC 余额显示 `--`，无 `Gas` 技术术语）；
   - **卡片 2：左 57% 下单区 + 右 43% 实时盘口 (`PerpOrderbookSidePanel`)**：
     - 盘口顶部展示 1h 资金费率与结算倒计时，WebSocket `l2Book`（含 3s 无推送自动 HTTP 回退兜底）实时驱动买卖 8 档深度（左价格 / 右数量）与底部 `B xx% / S xx%` 买卖力量比例条，点击档位价格自动填入限价框；
     - 下单面板支持逐仓/全仓切换、内联杠杆滑块 (`#perp-leverage-slider`，`1x ~ Max`)、市价/限价/只做Maker (Post-Only)、0%/25%/50%/75%/100% 保证金快捷圆点、只减仓 (`Reduce-Only`)、附带止盈/止损 (`TP/SL`) 及垂直堆叠双色操作按钮（`买入(做多)` / `卖出(做空)`）；
     - **下单前置校验顺序（全本地，任何交易所请求之前）**：TP/SL 触发价的语法/范围/方向错误（非数字、`<= 0`、多空方向错）只依赖用户输入与参考价，**先于**「缺少限价价格 / 可用保证金不足 / 最小名义不足」等账户或参数依赖类阻断原因上报（`162` 计算并与 `163` 的提交校验共用同一参考价口径）；保证金校验本身不被弱化，TP/SL 合法时余额不足仍在本地拦截且零请求；
   - **底部仓位与委托管理 (`PerpBottomListPanel`)**：
     - **当前持仓**：完整 6 宫格展示持仓数量、保证金、预估强平价、开仓均价、实时标记价、收益率 ROE% 与已设止盈止损价，支持【反手】、【止盈/止损设置弹窗】（完整中英双语标签与留空清除提示）、【市价平仓】及【一键全平】；
     - **当前委托**：区分普通限价单与条件止盈止损单（显示触发价 `Trigger` 并支持点击【修改】），支持单笔撤单与【全部撤单】；
     - **历史成交**：展示币对、买入/卖出方向、成交均价与数量、已实现盈亏 (`Closed PnL`) 与手续费 (`Fee`)。

### 2.7 质押理财 (`view-earn`)
1. **多链真实生息协议**：
   - **NEAR**：Rhea `rNEAR`、`xRHEA`、`oRHEA` 锁仓转换（支持 15~181 天锁仓周期提示）、Meta Pool `stNEAR`、LiNEAR、Stader `NearX`、Burrow 活期存款、以及原生 Validator 节点质押；
   - **Solana**：Jito (`JitoSOL`)、Jupiter (`jupSOL`)、Marinade (`mSOL`)、Sanctum (`INF`)、Jupiter DAO (`JUP` 锁仓) 及 Solana 原生节点质押；
   - **EVM / Arc / HyperEVM**：Lido (`stETH`)、Ethena (`sUSDe`)、Aave V3 (`ETH / Base / Arbitrum`)、Morpho Steakhouse (`Arc USDC`)、Kinetiq (`kHYPE`)。
2. **我的持仓与赎回操作 (`#earn-my-positions-card`)**：
   - 自动汇总展示所有链上生息持仓、冷却期状态；
   - 支持点击【提取 / 解质押 / 赎回 / 换回】，对支持自定义赎回数量的池子（如 Aave V3、Burrow、ERC-4626 金库、流动性质押 LST）允许确认或输入部分赎回数量。

### 2.8 枢纽与安全中心 (`view-hub`)
1. **NEAR 账户与链上访问密钥管理 (`sheet-near-account`)**：
   - 注册新 `.near` 域名（自动无损归集原隐式账户余额）或绑定已有 `.near` 账号；
   - 查看链上 `FullAccess` 与 `FunctionCall` 密钥列表，支持删除多余密钥、添加新助记词密钥或一键轮换主控制助记词（自动保留有余额的旧链私钥并采用应用内二次点击确认，不弹出突兀的浏览器原生 `window.confirm`）。
2. **存储押金与租金回收**：
   - **Solana 租金回收 (`sheet-sol-rent`)**：扫描 0 余额闲置 SPL 代币账户 (ATA)，勾选一键关闭并退回 `~0.00204 SOL/个`；
   - **NEAR 存储押金回收 (`sheet-near-storage`)**：扫描 0 余额且无 DCL 挂单的 NEP-141 合约，一键注销退回存储 NEAR。
3. **矿机遥测 (`sheet-mining-pro`)、DApp 浏览器 (`sheet-dapp-browser`)、联系人地址簿 (`sheet-contacts`) 与设备原生生物识别安全锁 (`010-security.part.js`)**：
   - **设备原生安全验证**：统一调用设备原生能力（iOS `LocalAuthentication` / Android `BiometricPrompt` + 系统锁屏凭据 / 浏览器 WebAuthn 平台验证器）进行敏感操作校验与锁屏解锁；当设备不支持或未开启任何系统锁屏/生物识别时，提示建议开启系统锁屏并优雅放行，不阻断用户使用；
   - **内置 DApp 浏览器与 WalletConnect v2 移动端闭环**：连接授权与 WalletConnect 会话按 `wallet.id` 严格隔离，切/删钱包不暴露旧授权并持久化已断连 origin；原生桥接仅绑定主 Frame 真实 `nativeOrigin`，iOS/Android `decidePolicyFor` / `shouldOverrideUrlLoading` 仅对子帧额外放行 `about:`/`blob:`/`data:`（支撑 NEAR Connect 沙盒钱包 iframe，主帧与原生桥接安全边界不变）；生态白名单 (`DAPP_CATALOG`) 统一为单一 `Rhea Finance` (`https://app.rhea.finance`) 入口（零重复 origin 与历史括号备注），仅在确认 `.near` 命名账户后才免弹窗预授权，启动及 `near:signIn` 前自动水合 `.near` 命名账户；未授权或已断连域名不注入真实地址与自动连接标记（并清理未授权 `'selected-wallet'`）；接入 `@hot-labs/near-connect` (`near-selector-ready` 同步响应 `near-wallet-injected`、`getAccounts`/`signIn`/`signInAndSignMessage`/`signOut` 数组规范) 与 `raw.githubusercontent.com/hot-dao/near-selector/.../manifest.json` 4s 超时回退保护；NEAR 返回规范 `FinalExecutionOutcome` 并支持 `BigInt`/`Uint8Array` 桥接序列化；Solana Wallet Standard 支持变长入参与 `'change'` 事件，并在 `signSolanaBase64Tx` 按签名账户匹配真实签名槽位；EVM/Solana/限价单交易广播后强制校验终态回执；交易审批自动解码 ERC-20 `approve` 与 NFT `setApprovalForAll` 授权对象及额度，并对 `eth_sign` 原始高危盲签触发强制二次确认；iOS (`NativeDAppBrowserPlugin.swift` / `Info.plist`) 与 Android (`NativeDAppBrowserPlugin.java` / `AndroidManifest.xml`) 拦截 `wc:`/`wc://`/`nexuswallet:`/`?uri=wc:...` 并支持系统 Deep Link (`appUrlOpen` / `getLaunchUrl`，锁屏态延后至解锁后自动配对)；WalletConnect (`229/230/231` 分片) 配备脚本与初始化/配对/审批 12s 超时、18s Proposal 等待提示、`metadata.url` 公网 HTTPS 规范化、Relayer 断连检测与回前台重连、Solana/NEAR 多链命名空间签名及 375px 两行窄屏布局；
   - **全局错误清洗与终端用户文案规范**：所有链上/网络异常均通过 `toUserFriendlyError` 转换为自然友好的中英文提示，剔除底层 HTTP 状态码、RPC、WebView、CORS、合约协议名等开发者术语。


### 2.9 密钥存储与解锁（Vault）

- **加密落盘**：助记词 / 私钥只以 AES-GCM 信封形式保存（WebCrypto `subtle.encrypt`，随机 IV + AAD）；信封密钥是不可导出的 `CryptoKey`，浏览器端存 IndexedDB（同源脚本在解锁态可用，但不可导出密钥字节）。
- **平台密钥库**：原生端 `NativeVaultPlugin` 把 master key 交给 Android Keystore（`BiometricPrompt.CryptoObject` 绑定认证与解密）与 iOS Keychain（`SecAccessControl(.userPresence)`，读取时弹 Face ID / Touch ID）。
- **secret 不再明文落盘**：Vault 不可用（迁移失败 / 安全存储缺失）时，Domain 的 `decideWalletSave` 返回 `public_only`——只写地址/名称等公开投影；载荷里只要含助记词/私钥就拒绝保存（`WALLET_SAVE_BLOCKED_VAULT_NOT_READY`）。创建 / 导入在保险柜建立失败时回滚刚加入的钱包并报错，**绝不回落到 localStorage 明文**。
- **浏览器默认加密**：无原生插件但 WebCrypto + IndexedDB 可用时，自动启用 web vault（不可导出 CryptoKey），不再需要 `near_ca_vault_dev` 开关。
- **旧数据只读**：历史明文块仍可被读取（供 Vault 迁移），迁移成功后删除旧键；迁移未完成时只允许写 secret-free 的公开投影，旧块原样保留。
- **UI 边界**：`src/app/**` 不得 import `src/infra/**`（depcruise `ui-no-chains-or-infra`，实测 0 违规）；解锁后的 secret 只存在于内存状态用于触发签名，落盘前另经 `findSecretLeaks` / `scrubSecretLeaks` 守卫清洗。
- **已知取舍（非缺陷）**：解锁依赖设备原生生物识别/系统锁屏（无应用内 PIN、无用户口令 KDF）；单私钥模型，无 MPC / 多签；浏览器端非硬件隔离；尚未做第三方审计。
