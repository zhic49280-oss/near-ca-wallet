// Domain 层 · near-intents 对外 API 装配（原 legacy/modules/near-intents.mjs 的唯一实现落点）。
//
// 职责边界：
// - 这里只做「宿主常量装配 + 同名转发」，真正的报价/订单/桥接实现在同目录 intents-*.mjs；
// - 依赖方向：Domain → Chains 允许（NEAR_DCL_POOLS 直接读 Chains 的 ref-dex 唯一实现，不复制表）；
// - Infra 常量（代币目录 / 桥接地址 / 精度表）经注入的 getInfra 读取，Domain 不 import src/infra；
// - 不读 UI 全局桥、不持有钱包/私钥；宿主能力全部来自 opts。
import { createIntentsHosts } from './intents-hosts.mjs';
import * as intentsBuilders from './intents.mjs';
import { NEAR_DCL_POOLS as CHAINS_NEAR_DCL_POOLS } from '../../chains/near/ref-dex.mjs';

/** 端点/策略常量（与 intents-constants.mjs 同值；保持旧出口的字段名与大小写）。 */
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

/** DCL 池表：只读 lazy 代理，指向 Chains 的 ref-dex 唯一实现（不复制表）。 */
export const NEAR_DCL_POOLS = new Proxy({}, {
  get: (_t, key) => (CHAINS_NEAR_DCL_POOLS || {})[key],
  has: (_t, key) => key in (CHAINS_NEAR_DCL_POOLS || {}),
  ownKeys: () => Reflect.ownKeys(CHAINS_NEAR_DCL_POOLS || {}),
  getOwnPropertyDescriptor: (_t, key) => {
    const table = CHAINS_NEAR_DCL_POOLS || {};
    if (!Object.prototype.hasOwnProperty.call(table, key)) return undefined;
    return { value: table[key], enumerable: true, configurable: true, writable: false };
  }
});

/**
 * 组装 near-intents API（常量 + 转发函数）。
 * @param {object} opts
 * @param {object} opts.root       宿主全局（NEXUS_ENDPOINTS / NEXUS_JUPITER_BASE_URL）
 * @param {Function} [opts.getInfra]  读 Infra 公开常量（代币目录/桥接地址/精度表）
 */
export function createIntentsApi(opts = {}) {
  const root = opts.root || null;
  const getInfra = () => (typeof opts.getInfra === 'function' ? opts.getInfra() : null);
  const getCrypto = typeof opts.getCrypto === 'function' ? opts.getCrypto : null;
  const getTokens = typeof opts.getTokens === 'function' ? opts.getTokens : null;
  const getContracts = typeof opts.getContracts === 'function' ? opts.getContracts : null;
  const getState = typeof opts.getState === 'function' ? opts.getState : null;
  const getLang = typeof opts.getLang === 'function' ? opts.getLang : null;

  let _hosts = null;
  let _consts = null;

  function nexusEndpoints() {
    if (!root) return {};
    return root.NEXUS_ENDPOINTS || (root.NEXUS_ENDPOINTS = {});
  }

  function buildConsts() {
    if (_consts) return _consts;
    const infra = getInfra() || {};
    const nexus = nexusEndpoints();
    const NEAR_RPC_ENDPOINTS = nexus.NEAR_RPC_ENDPOINTS || (nexus.NEAR_RPC_ENDPOINTS = [FASTNEAR_RPC_URL, 'https://near.drpc.org', NEAR_RPC_URL]);
    const JUPITER_BASE_URL = (root && root.NEXUS_JUPITER_BASE_URL) || nexus.JUPITER_BASE_URL || (nexus.JUPITER_BASE_URL = 'https://lite-api.jup.ag');
    return (_consts = {
      NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, FASTNEAR_RPC_URL, FASTNEAR_API_URL, ONECLICK_API_URL,
      SOLVER_RELAY_URL, INTENTS_CONTRACT_ID, DEFAULT_REFERRAL_ACCOUNT, APP_FEE_CONFIG, JUPITER_BASE_URL, DEFAULT_TIMEOUT_MS,
      NEAR_USDC_ASSET_ID,
      DEFAULT_NEAR_NEP141_CONTRACTS: infra.DEFAULT_NEAR_NEP141_CONTRACTS || Object.freeze({}),
      SOL_DEXSCREENER_MINTS: infra.SOL_DEXSCREENER_MINTS || Object.freeze([]),
      EVM_NATIVE_SENTINEL_LOWER: infra.EVM_NATIVE_SENTINEL_LOWER || '',
      DEAD_ONECLICK_SYMBOL_REGEX: infra.DEAD_ONECLICK_SYMBOL_REGEX || /(?!)/,
      NEAR_ASSET_DECIMALS: infra.NEAR_ASSET_DECIMALS || Object.freeze({}),
      ARC_BRIDGE_EVM_CHAINS: infra.ARC_BRIDGE_EVM_CHAINS || Object.freeze({}),
      ARC_USDC_CONTRACT: infra.ARC_USDC_CONTRACT || '',
      BASE_USDC_1CLICK_ID: infra.BASE_USDC_1CLICK_ID || '',
      BASE_USDC_EVM: infra.BASE_USDC_EVM || '',
      REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, NEAR_DCL_POOLS,
      PRL_PEARL_ASSET_ID, PRL_NEAR_ASSET_ID, PRL_NEAR_CONTRACT, QTC_ORIGIN_ASSET_ID, QTC_NEAR_ASSET_ID, QTC_NEAR_CONTRACT
    });
  }

  function intentsHosts() {
    if (_hosts) return _hosts;
    if (!root) throw new Error('INTENTS_HOST_MISSING');
    _hosts = createIntentsHosts({ root, getInfra, getCrypto, getTokens, getContracts, getState, getLang, consts: buildConsts() });
    return _hosts;
  }

  const ns = (name) => intentsHosts()[name];
  const forward = (name, fnName) => (...args) => ns(name)[fnName](...args);

  const api = {
    NEAR_RPC_URL, FASTNEAR_RPC_URL, FASTNEAR_API_URL, ONECLICK_API_URL, SOLVER_RELAY_URL,
    INTENTS_CONTRACT_ID, DEFAULT_REFERRAL_ACCOUNT, APP_FEE_CONFIG, DEFAULT_TIMEOUT_MS,
    REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, PRL_PEARL_ASSET_ID, PRL_NEAR_ASSET_ID, PRL_NEAR_CONTRACT,
    QTC_ORIGIN_ASSET_ID, QTC_NEAR_ASSET_ID, QTC_NEAR_CONTRACT, NEAR_USDC_ASSET_ID, NEAR_USDC_CONTRACT,
    NEAR_DCL_POOLS,
    toBaseUnits: forward('rt', 'toBaseUnits'),
    fromBaseUnits: forward('rt', 'fromBaseUnits'),
    fetchNearNativeBalance: forward('rt', 'fetchNearNativeBalance'),
    fetchLiveDefuseTokenPrices: forward('rt', 'fetchLiveDefuseTokenPrices'),
    seedLivePricesCache: forward('rt', 'seedLivePricesCache'),
    getCachedDefuseTokens: () => intentsHosts().rt.getCachedDefuseTokens().slice(),
    fetchNearNep141Balances: forward('tokens', 'fetchNearNep141Balances'),
    fetchIntentsUnifiedBalances: forward('tokens', 'fetchIntentsUnifiedBalances'),
    searchJupiterTokensV2: forward('tokens', 'searchJupiterTokensV2'),
    quoteNearDclPoolSwap: forward('refdex', 'quoteNearDclPoolSwap'),
    requestCrossChainDepositAddress: forward('refdex', 'requestCrossChainDepositAddress'),
    resolveOneClickAssetId: forward('refdex', 'resolveOneClickAssetId'),
    quoteCompositePrlSwap: forward('oneclick', 'quoteCompositePrlSwap'),
    quoteIntentSwapOrWithdraw: forward('oneclick', 'quoteIntentSwapOrWithdraw'),
    authenticateNearcomConfidentialSession: forward('confidential', 'authenticateNearcomConfidentialSession'),
    fetchNearcomConfidentialBalances: forward('confidential', 'fetchNearcomConfidentialBalances'),
    quoteNearcomConfidentialSwap: forward('confidential', 'quoteNearcomConfidentialSwap'),
    requestNearcomConfidentialDeposit: forward('confidential', 'requestNearcomConfidentialDeposit'),
    fetchNearcomConfidentialDepositStatus: forward('confidential', 'fetchNearcomConfidentialDepositStatus'),
    executeNearcomConfidentialSwapAndWithdraw: forward('confidential', 'executeNearcomConfidentialSwapAndWithdraw'),
    quoteBestNearPairSwap: forward('pair', 'quoteBestNearPairSwap'),
    quoteRelayBridge: forward('bridges', 'quoteRelayBridge'),
    quoteLifiBridge: forward('bridges', 'quoteLifiBridge'),
    quoteSmartHubRoute: forward('smarthub', 'quoteSmartHubRoute'),
    quoteCrossChainWithDexRelay: forward('smarthub', 'quoteCrossChainWithDexRelay'),
    signAndPublishNep413Intent: forward('relay', 'signAndPublishNep413Intent'),
    fetchSwapOrderStatus: forward('relay', 'fetchSwapOrderStatus'),
    submitExternalDepositTxHash: forward('relay', 'submitExternalDepositTxHash'),
    createFtWithdrawIntent: (...args) => intentsBuilders.createFtWithdrawIntent(...args),
    createNativeWithdrawIntent: (...args) => intentsBuilders.createNativeWithdrawIntent(...args),
    createTokenDiffIntent: (...args) => intentsBuilders.createTokenDiffIntent(...args),
    createTransferIntent: (...args) => intentsBuilders.createTransferIntent(...args)
  };

  // 来自 Infra 的常量：getter 转发，避免求值时快照成空值（与迁移前一致）。
  for (const key of ['DEFAULT_NEAR_NEP141_CONTRACTS', 'SOL_DEXSCREENER_MINTS', 'EVM_NATIVE_SENTINEL_LOWER',
    'DEAD_ONECLICK_SYMBOL_REGEX', 'NEAR_ASSET_DECIMALS', 'ARC_BRIDGE_EVM_CHAINS', 'ARC_USDC_CONTRACT',
    'BASE_USDC_1CLICK_ID', 'BASE_USDC_EVM']) {
    Object.defineProperty(api, key, { enumerable: true, configurable: true, get: () => buildConsts()[key] });
  }

  return api;
}
