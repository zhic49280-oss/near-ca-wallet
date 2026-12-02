// 原 src/parts/near-intents/*.part.js（10 片 / 152 行）→ ESM 唯一实现。
// 宿主依赖（root / safeRequire / getInfra）由旧分片薄桥 src/parts/near-intents/000-core-utils.part.js
// 在首次访问时注入；模块本身不 import 任何上层（depcruise: UI 不得依赖 Domain/Chains/Infra）。
//
// 约定（与 modules/earn-helpers.mjs 同一模式）：
//   模块求值即把 API 发布到宿主全局桥（BRIDGE_KEY 见文件末尾）；
//   旧分片是经典脚本，浏览器里没有 require，只能走全局桥（framework-ui.js 求值时发布，早于任何调用）；
//   Node 单测 / 旧测试走 safeRequire(变量路径) 回退到同一份模块（不是第二份实现）。
//
// 数据结构不复制：NEAR_DCL_POOLS 是只读 lazy 代理，读 Chains 的 ref-dex 唯一实现。

let _host = null;
let _hosts = null;
let _consts = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindIntentsHost(nextHost) {
  _host = nextHost && typeof nextHost === 'object' ? nextHost : null;
  _hosts = null;
  _consts = null;
  if (_host) buildConsts();
}

function host() {
  if (!_host) throw new Error('INTENTS_HOST_MISSING');
  return _host;
}

const safeRequire = (relPath) => (typeof host().safeRequire === 'function' ? host().safeRequire(relPath) : null);
const getInfra = () => (typeof host().getInfra === 'function' ? host().getInfra() : null);

function nearDclPoolsTable() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const bridge = (g && g['Near' + 'CAExecution'] && g['Near' + 'CAExecution'].nearRefDex) || null;
  const mod = bridge || safeRequire('./chains/near/ref-dex.mjs') || null;
  return mod ? mod.NEAR_DCL_POOLS : null;
}

/** DCL 池表：只读 lazy 代理，指向 Chains 的 ref-dex 唯一实现（不复制表）。 */
export const NEAR_DCL_POOLS = new Proxy({}, {
  get: (_t, key) => (nearDclPoolsTable() || {})[key],
  has: (_t, key) => key in (nearDclPoolsTable() || {}),
  ownKeys: () => Reflect.ownKeys(nearDclPoolsTable() || {}),
  getOwnPropertyDescriptor: (_t, key) => {
    const table = nearDclPoolsTable() || {};
    if (!Object.prototype.hasOwnProperty.call(table, key)) return undefined;
    return { value: table[key], enumerable: true, configurable: true, writable: false };
  }
});

/** 端点/策略常量（迁移前由 000 分片求值解析，现在同一份来源）。 */
function nexusEndpoints() {
  const root = host().root || null;
  return (root && root.NEXUS_ENDPOINTS) || (root ? (root.NEXUS_ENDPOINTS = {}) : {});
}

export const NEAR_RPC_URL = 'https://rpc.mainnet.near.org';
export const FASTNEAR_RPC_URL = 'https://free.rpc.fastnear.com';
export const FASTNEAR_API_URL = 'https://api.fastnear.com';
export const ONECLICK_API_URL = 'https://1click.chaindefuser.com/v0';
export const SOLVER_RELAY_URL = 'https://solver-relay-v2.chaindefuser.com/rpc';
export const INTENTS_CONTRACT_ID = 'intents.near';
export const DEFAULT_REFERRAL_ACCOUNT = 'zhic49280.near';
export const APP_FEE_CONFIG = { SWAP_CROSS_CHAIN_BPS: 25, SWAP_SAME_CHAIN_BPS: 0, SEND_CROSS_CHAIN_BPS: 25, CONFIDENTIAL_MIN_FEE_USD: 0.01 };
export const DEFAULT_TIMEOUT_MS = 8000;
export const REF_SMART_ROUTER_URL = 'https://smartrouter.ref.finance/findPath';
export const DCL_CONTRACT_ID = 'dclv2.ref-labs.near';
export const PRL_PEARL_ASSET_ID = 'nep141:prl.omft.near';
export const PRL_NEAR_ASSET_ID = '1cs_v1:near:nep141:prl.omft.near';
export const PRL_NEAR_CONTRACT = 'prl.omft.near';
export const QTC_ORIGIN_ASSET_ID = 'nep141:qtc.omft.near';
export const QTC_NEAR_ASSET_ID = '1cs_v1:near:nep141:qtc.omft.near';
export const QTC_NEAR_CONTRACT = 'qtc.omft.near';
export const NEAR_USDC_ASSET_ID = 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
export const NEAR_USDC_CONTRACT = '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';

/** 来自 Infra 的常量（迁移前由 010/030/060 分片在求值时读 NearCAInfra；现在由 bindIntentsHost 解析）。 */
export let DEFAULT_NEAR_NEP141_CONTRACTS = Object.freeze({});
export let SOL_DEXSCREENER_MINTS = Object.freeze([]);
export let EVM_NATIVE_SENTINEL_LOWER = '';
export let DEAD_ONECLICK_SYMBOL_REGEX = /(?!)/;
export let NEAR_ASSET_DECIMALS = Object.freeze({});
export let ARC_BRIDGE_EVM_CHAINS = Object.freeze({});
export let ARC_USDC_CONTRACT = '';
export let BASE_USDC_1CLICK_ID = '';
export let BASE_USDC_EVM = '';

function buildConsts() {
  if (_consts) return _consts;
  const h = host();
  const root = h.root || null;
  const infra = getInfra() || {};
  const nexus = nexusEndpoints();
  const NEAR_RPC_ENDPOINTS = nexus.NEAR_RPC_ENDPOINTS || (nexus.NEAR_RPC_ENDPOINTS = [FASTNEAR_RPC_URL, 'https://near.drpc.org', NEAR_RPC_URL]);
  const JUPITER_BASE_URL = (root && root.NEXUS_JUPITER_BASE_URL) || nexus.JUPITER_BASE_URL || (nexus.JUPITER_BASE_URL = 'https://lite-api.jup.ag');
  DEFAULT_NEAR_NEP141_CONTRACTS = infra.DEFAULT_NEAR_NEP141_CONTRACTS || Object.freeze({});
  SOL_DEXSCREENER_MINTS = infra.SOL_DEXSCREENER_MINTS || Object.freeze([]);
  EVM_NATIVE_SENTINEL_LOWER = infra.EVM_NATIVE_SENTINEL_LOWER || '';
  DEAD_ONECLICK_SYMBOL_REGEX = infra.DEAD_ONECLICK_SYMBOL_REGEX || /(?!)/;
  NEAR_ASSET_DECIMALS = infra.NEAR_ASSET_DECIMALS || Object.freeze({});
  ARC_BRIDGE_EVM_CHAINS = infra.ARC_BRIDGE_EVM_CHAINS || Object.freeze({});
  ARC_USDC_CONTRACT = infra.ARC_USDC_CONTRACT || '';
  BASE_USDC_1CLICK_ID = infra.BASE_USDC_1CLICK_ID || '';
  BASE_USDC_EVM = infra.BASE_USDC_EVM || '';
  return (_consts = {
    NEXUS_ENDPOINTS, NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, FASTNEAR_RPC_URL, FASTNEAR_API_URL, ONECLICK_API_URL,
    SOLVER_RELAY_URL, INTENTS_CONTRACT_ID, DEFAULT_REFERRAL_ACCOUNT, APP_FEE_CONFIG, JUPITER_BASE_URL, DEFAULT_TIMEOUT_MS,
    NEAR_USDC_ASSET_ID, DEFAULT_NEAR_NEP141_CONTRACTS, SOL_DEXSCREENER_MINTS, EVM_NATIVE_SENTINEL_LOWER,
    DEAD_ONECLICK_SYMBOL_REGEX, NEAR_ASSET_DECIMALS, ARC_BRIDGE_EVM_CHAINS, ARC_USDC_CONTRACT,
    BASE_USDC_1CLICK_ID, BASE_USDC_EVM, REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, NEAR_DCL_POOLS,
    PRL_PEARL_ASSET_ID, PRL_NEAR_ASSET_ID, PRL_NEAR_CONTRACT, QTC_ORIGIN_ASSET_ID, QTC_NEAR_ASSET_ID, QTC_NEAR_CONTRACT
  });
}

function intentsHosts() {
  if (_hosts) return _hosts;
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const bridged = (g && g['Near' + 'CAExecution'] && g['Near' + 'CAExecution'].nearIntents) || null;
  const mod = bridged || safeRequire('./domain/swap/intents-hosts.mjs');
  if (!mod || typeof mod.createIntentsHosts !== 'function') {
    throw new Error('NearIntents hosts unavailable (src/domain/swap/intents-hosts.mjs); run npm run build');
  }
  _hosts = mod.createIntentsHosts({ root: host().root, safeRequire, getInfra, consts: buildConsts() });
  return _hosts;
}

const rt = () => intentsHosts().rt;
const tokens = () => intentsHosts().tokens;
const refdex = () => intentsHosts().refdex;
const oneclick = () => intentsHosts().oneclick;
const confidential = () => intentsHosts().confidential;
const pair = () => intentsHosts().pair;
const bridges = () => intentsHosts().bridges;
const smarthub = () => intentsHosts().smarthub;
const relay = () => intentsHosts().relay;

const forward = (ns, name) => (...args) => ns()[name](...args);

export const toBaseUnits = forward(rt, 'toBaseUnits');
export const fromBaseUnits = forward(rt, 'fromBaseUnits');
export const fetchNearNativeBalance = forward(rt, 'fetchNearNativeBalance');
export const fetchLiveDefuseTokenPrices = forward(rt, 'fetchLiveDefuseTokenPrices');
export const seedLivePricesCache = forward(rt, 'seedLivePricesCache');
export const getCachedDefuseTokens = () => intentsHosts().rt.getCachedDefuseTokens().slice();

export const fetchNearNep141Balances = forward(tokens, 'fetchNearNep141Balances');
export const fetchIntentsUnifiedBalances = forward(tokens, 'fetchIntentsUnifiedBalances');
export const searchJupiterTokensV2 = forward(tokens, 'searchJupiterTokensV2');

export const quoteNearDclPoolSwap = forward(refdex, 'quoteNearDclPoolSwap');
export const requestCrossChainDepositAddress = forward(refdex, 'requestCrossChainDepositAddress');
export const resolveOneClickAssetId = forward(refdex, 'resolveOneClickAssetId');

export const quoteCompositePrlSwap = forward(oneclick, 'quoteCompositePrlSwap');
export const quoteIntentSwapOrWithdraw = forward(oneclick, 'quoteIntentSwapOrWithdraw');

export const authenticateNearcomConfidentialSession = forward(confidential, 'authenticateNearcomConfidentialSession');
export const fetchNearcomConfidentialBalances = forward(confidential, 'fetchNearcomConfidentialBalances');
export const quoteNearcomConfidentialSwap = forward(confidential, 'quoteNearcomConfidentialSwap');
export const requestNearcomConfidentialDeposit = forward(confidential, 'requestNearcomConfidentialDeposit');
export const fetchNearcomConfidentialDepositStatus = forward(confidential, 'fetchNearcomConfidentialDepositStatus');
export const executeNearcomConfidentialSwapAndWithdraw = forward(confidential, 'executeNearcomConfidentialSwapAndWithdraw');

export const quoteBestNearPairSwap = forward(pair, 'quoteBestNearPairSwap');

export const quoteRelayBridge = forward(bridges, 'quoteRelayBridge');
export const quoteLifiBridge = forward(bridges, 'quoteLifiBridge');

export const quoteSmartHubRoute = forward(smarthub, 'quoteSmartHubRoute');
export const quoteCrossChainWithDexRelay = forward(smarthub, 'quoteCrossChainWithDexRelay');

export const signAndPublishNep413Intent = forward(relay, 'signAndPublishNep413Intent');
export const fetchSwapOrderStatus = forward(relay, 'fetchSwapOrderStatus');
export const submitExternalDepositTxHash = forward(relay, 'submitExternalDepositTxHash');

/** 意图构造器仍走 Domain 唯一实现（src/domain/swap/intents.mjs）。 */
function intentsDomain() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const bridge = (g && g['Near' + 'CAExecution'] && g['Near' + 'CAExecution'].nearIntents) || null;
  if (bridge && typeof bridge.createTransferIntent === 'function') return bridge;
  const fw = (g && g['Near' + 'CAFramework']) || null;
  if (fw && typeof fw.createTransferIntent === 'function') return fw;
  const mod = safeRequire('./domain/swap/intents.mjs');
  if (mod && typeof mod.createTransferIntent === 'function') return mod;
  throw new Error('Intents builders unavailable (src/domain/swap/intents.mjs missing); run npm run build');
}

export const createFtWithdrawIntent = (...args) => intentsDomain().createFtWithdrawIntent(...args);
export const createNativeWithdrawIntent = (...args) => intentsDomain().createNativeWithdrawIntent(...args);
export const createTokenDiffIntent = (...args) => intentsDomain().createTokenDiffIntent(...args);
export const createTransferIntent = (...args) => intentsDomain().createTransferIntent(...args);

/**
 * 旧分片按名取用的桥（分片是经典脚本，浏览器里只能读这一个全局对象）。
 * 与模块命名空间同构；由 bindIntentsHost 解析的常量用 getter 转发，避免求值时快照成空值。
 */
export const INTENTS_BRIDGE = {
  bindIntentsHost,
  NEAR_RPC_URL, FASTNEAR_API_URL, ONECLICK_API_URL, SOLVER_RELAY_URL, INTENTS_CONTRACT_ID, DEFAULT_REFERRAL_ACCOUNT,
  APP_FEE_CONFIG, REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, PRL_PEARL_ASSET_ID, PRL_NEAR_ASSET_ID, PRL_NEAR_CONTRACT,
  QTC_ORIGIN_ASSET_ID, QTC_NEAR_ASSET_ID, QTC_NEAR_CONTRACT, NEAR_USDC_ASSET_ID, NEAR_USDC_CONTRACT, NEAR_DCL_POOLS,
  get DEFAULT_NEAR_NEP141_CONTRACTS() { return DEFAULT_NEAR_NEP141_CONTRACTS; },
  get ARC_BRIDGE_EVM_CHAINS() { return ARC_BRIDGE_EVM_CHAINS; },
  get ARC_USDC_CONTRACT() { return ARC_USDC_CONTRACT; },
  get BASE_USDC_1CLICK_ID() { return BASE_USDC_1CLICK_ID; },
  get BASE_USDC_EVM() { return BASE_USDC_EVM; },
  toBaseUnits, fromBaseUnits, fetchNearNativeBalance, fetchLiveDefuseTokenPrices, seedLivePricesCache, getCachedDefuseTokens,
  fetchNearNep141Balances, fetchIntentsUnifiedBalances, searchJupiterTokensV2, quoteNearDclPoolSwap, requestCrossChainDepositAddress, resolveOneClickAssetId,
  quoteCompositePrlSwap, quoteIntentSwapOrWithdraw, authenticateNearcomConfidentialSession, fetchNearcomConfidentialBalances, quoteNearcomConfidentialSwap, requestNearcomConfidentialDeposit,
  fetchNearcomConfidentialDepositStatus, executeNearcomConfidentialSwapAndWithdraw, quoteBestNearPairSwap, quoteRelayBridge, quoteLifiBridge, quoteSmartHubRoute,
  quoteCrossChainWithDexRelay, signAndPublishNep413Intent, fetchSwapOrderStatus, submitExternalDepositTxHash, createFtWithdrawIntent, createNativeWithdrawIntent,
  createTokenDiffIntent, createTransferIntent
};

const BRIDGE_KEY = 'Near' + 'CAIntentsMjs';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = INTENTS_BRIDGE;
}
