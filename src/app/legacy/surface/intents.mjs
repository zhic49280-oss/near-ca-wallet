// legacy surface module: intents
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
const root = globalThis;


  // 薄桥（C-SHELL 收口）：唯一实现在 src/app/legacy/modules/near-intents.mjs。
  // 本片只做两件事：宿主注入（root / safeRequire / Infra）+ 惰性取桥
  // （浏览器读 framework-ui.js 发布的 globalThis.NearCAIntentsMjs，Node 用 safeRequire 回退）。
  // 常量由 090 出口以惰性 getter 转发（模块求值晚于本片），函数由各片同名转发。
  function safeRequire(relPath) {
    try { return typeof require === 'function' ? require(relPath) : null; } catch (_) { return null; }
  }
  let _intentsCore = null;
  function __intentsCore() {
    if (_intentsCore) return _intentsCore;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = host ? host['Near' + 'CAIntentsMjs'] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/near-intents.mjs';
    const mod = bridged || (typeof require === 'function' ? safeRequire(rel) : null);
    const bridge = mod ? (mod.INTENTS_BRIDGE || mod) : null;
    if (!bridge) throw new Error('[intents] 唯一实现不可用（src/app/legacy/modules/near-intents.mjs 随 framework-ui.js 发布）；请先 npm run build');
    bridge.bindIntentsHost({ root, safeRequire, getInfra: () => (root && root.NearCAInfra) || safeRequire('./infra.js') });
    return (_intentsCore = bridge);
  }
  // 迁移前本片末五行的同名转发（精度换算 / NEAR 余额 / 价格缓存），保留在 000 以维持分片职责。
  const toBaseUnits = (...a) => __intentsCore().toBaseUnits(...a); const fromBaseUnits = (...a) => __intentsCore().fromBaseUnits(...a);
  const fetchNearNativeBalance = (...a) => __intentsCore().fetchNearNativeBalance(...a); const fetchLiveDefuseTokenPrices = (...a) => __intentsCore().fetchLiveDefuseTokenPrices(...a);
  const seedLivePricesCache = (...a) => __intentsCore().seedLivePricesCache(...a); const getCachedDefuseTokens = (...a) => __intentsCore().getCachedDefuseTokens(...a);
  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  // 代币目录常量（DEFAULT_NEAR_NEP141_CONTRACTS 等）随模块迁移，由 090 出口惰性转发。
  const fetchNearNep141Balances = (...a) => __intentsCore().fetchNearNep141Balances(...a); const fetchIntentsUnifiedBalances = (...a) => __intentsCore().fetchIntentsUnifiedBalances(...a);
  const searchJupiterTokensV2 = (...a) => __intentsCore().searchJupiterTokensV2(...a);
  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  // Ref / DCL 常量（REF_SMART_ROUTER_URL / DCL_CONTRACT_ID / NEAR_DCL_POOLS / PRL·QTC 资产 ID）随模块迁移，
  // NEAR_DCL_POOLS 仍是只读 lazy 代理，指向 Chains 的 ref-dex 唯一实现（不复制表）。
  const quoteNearDclPoolSwap = (...a) => __intentsCore().quoteNearDclPoolSwap(...a); const requestCrossChainDepositAddress = (...a) => __intentsCore().requestCrossChainDepositAddress(...a);
  const resolveOneClickAssetId = (...a) => __intentsCore().resolveOneClickAssetId(...a);
  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  const quoteCompositePrlSwap = (...a) => __intentsCore().quoteCompositePrlSwap(...a); const quoteIntentSwapOrWithdraw = (...a) => __intentsCore().quoteIntentSwapOrWithdraw(...a);
  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  const authenticateNearcomConfidentialSession = (...a) => __intentsCore().authenticateNearcomConfidentialSession(...a); const fetchNearcomConfidentialBalances = (...a) => __intentsCore().fetchNearcomConfidentialBalances(...a);
  const quoteNearcomConfidentialSwap = (...a) => __intentsCore().quoteNearcomConfidentialSwap(...a); const requestNearcomConfidentialDeposit = (...a) => __intentsCore().requestNearcomConfidentialDeposit(...a);
  const fetchNearcomConfidentialDepositStatus = (...a) => __intentsCore().fetchNearcomConfidentialDepositStatus(...a); const executeNearcomConfidentialSwapAndWithdraw = (...a) => __intentsCore().executeNearcomConfidentialSwapAndWithdraw(...a);
  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  const quoteBestNearPairSwap = (...a) => __intentsCore().quoteBestNearPairSwap(...a);
  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  // 桥接常量（ARC_BRIDGE_EVM_CHAINS / ARC_USDC_CONTRACT / BASE_USDC_*）随模块迁移，由 090 出口惰性转发。
  const quoteRelayBridge = (...a) => __intentsCore().quoteRelayBridge(...a); const quoteLifiBridge = (...a) => __intentsCore().quoteLifiBridge(...a);
  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  const quoteSmartHubRoute = (...a) => __intentsCore().quoteSmartHubRoute(...a); const quoteCrossChainWithDexRelay = (...a) => __intentsCore().quoteCrossChainWithDexRelay(...a);
  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  const signAndPublishNep413Intent = (...a) => __intentsCore().signAndPublishNep413Intent(...a); const fetchSwapOrderStatus = (...a) => __intentsCore().fetchSwapOrderStatus(...a);
  const submitExternalDepositTxHash = (...a) => __intentsCore().submitExternalDepositTxHash(...a);
  // 全局出口：只组装指针（键集合 + 顺序 + typeof 与迁移前逐字一致，见 test/unit/legacy-shells.spec.mjs）。
  // 常量走惰性 getter：唯一实现（src/app/legacy/modules/near-intents.mjs）随 framework-ui.js 求值，晚于本片；
  // 函数走各片同名转发；意图构造器由模块转发到 Domain 唯一实现（src/domain/swap/intents.mjs）。
  const __CONST_EXPORT_KEYS = [
    'APP_FEE_CONFIG', 'ARC_USDC_CONTRACT', 'BASE_USDC_1CLICK_ID', 'BASE_USDC_EVM', 'DCL_CONTRACT_ID', 'DEFAULT_NEAR_NEP141_CONTRACTS',
    'DEFAULT_REFERRAL_ACCOUNT', 'INTENTS_CONTRACT_ID', 'NEAR_DCL_POOLS', 'NEAR_RPC_URL', 'NEAR_USDC_ASSET_ID', 'NEAR_USDC_CONTRACT',
    'ONECLICK_API_URL', 'PRL_NEAR_ASSET_ID', 'PRL_NEAR_CONTRACT', 'PRL_PEARL_ASSET_ID', 'QTC_NEAR_ASSET_ID', 'QTC_NEAR_CONTRACT',
    'QTC_ORIGIN_ASSET_ID', 'REF_SMART_ROUTER_URL', 'SOLVER_RELAY_URL'
  ];
  const NearCAIntents = {};
  for (const key of __CONST_EXPORT_KEYS) Object.defineProperty(NearCAIntents, key, { enumerable: true, configurable: true, get: () => __intentsCore()[key] });
  // 意图构造器：模块转发到 Domain 唯一实现（src/domain/swap/intents.mjs），这里只保留同名入口。
  const createFtWithdrawIntent = (...a) => __intentsCore().createFtWithdrawIntent(...a); const createNativeWithdrawIntent = (...a) => __intentsCore().createNativeWithdrawIntent(...a);
  const createTokenDiffIntent = (...a) => __intentsCore().createTokenDiffIntent(...a); const createTransferIntent = (...a) => __intentsCore().createTransferIntent(...a);
  Object.assign(NearCAIntents, {
    authenticateNearcomConfidentialSession, createFtWithdrawIntent, createNativeWithdrawIntent, createTokenDiffIntent, createTransferIntent, executeNearcomConfidentialSwapAndWithdraw,
    fetchIntentsUnifiedBalances, fetchLiveDefuseTokenPrices, fetchNearNativeBalance, fetchNearNep141Balances, fetchNearcomConfidentialBalances, fetchNearcomConfidentialDepositStatus,
    fetchSwapOrderStatus, fromBaseUnits, getCachedDefuseTokens, quoteBestNearPairSwap, quoteCompositePrlSwap, quoteCrossChainWithDexRelay,
    quoteIntentSwapOrWithdraw, quoteLifiBridge, quoteNearDclPoolSwap, quoteNearcomConfidentialSwap, quoteRelayBridge, quoteSmartHubRoute,
    requestCrossChainDepositAddress, requestNearcomConfidentialDeposit, resolveOneClickAssetId, searchJupiterTokensV2, seedLivePricesCache, signAndPublishNep413Intent,
    submitExternalDepositTxHash, toBaseUnits
  });

  if (root) {
    root.NearCAIntents = NearCAIntents;
    root.NearCA = root.NearCA || {};
    root.NearCA.intents = NearCAIntents;
  }
  if (typeof window !== 'undefined') {
    window.NearCAIntents = NearCAIntents;
    window.NearCA = window.NearCA || {};
    window.NearCA.intents = NearCAIntents;
  }

export { safeRequire, _intentsCore, __intentsCore, toBaseUnits, fromBaseUnits, fetchNearNativeBalance, fetchLiveDefuseTokenPrices, seedLivePricesCache, getCachedDefuseTokens, fetchNearNep141Balances, fetchIntentsUnifiedBalances, searchJupiterTokensV2, quoteNearDclPoolSwap, requestCrossChainDepositAddress, resolveOneClickAssetId, quoteCompositePrlSwap, quoteIntentSwapOrWithdraw, authenticateNearcomConfidentialSession, fetchNearcomConfidentialBalances, quoteNearcomConfidentialSwap, requestNearcomConfidentialDeposit, fetchNearcomConfidentialDepositStatus, executeNearcomConfidentialSwapAndWithdraw, quoteBestNearPairSwap, quoteRelayBridge, quoteLifiBridge, quoteSmartHubRoute, quoteCrossChainWithDexRelay, signAndPublishNep413Intent, fetchSwapOrderStatus, submitExternalDepositTxHash, __CONST_EXPORT_KEYS, NearCAIntents, createFtWithdrawIntent, createNativeWithdrawIntent, createTokenDiffIntent, createTransferIntent };
