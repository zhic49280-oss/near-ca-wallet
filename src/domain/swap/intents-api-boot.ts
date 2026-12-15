// Domain 层 · near-intents 首屏最小 API 装配（仅包含 tokens / refdex 存款 / oneclick，Swap 宿主按需并入）。
import { createBootIntentsHosts } from './intents-hosts-boot.ts';
import * as intentsBuilders from './intents.ts';
import { NEAR_DCL_POOLS as CHAINS_NEAR_DCL_POOLS } from '../../chains/near/ref-dex-quotes.ts';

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

/** 宿主集合（hostFactory 装配出的命名空间映射）。 */
interface IntentsHostsMap {
  rt: { getCachedDefuseTokens(): unknown[]; [field: string]: unknown };
  [key: string]: unknown;
}

/** 宿主命名空间（方法名动态，由宿主模块保证）。 */
type IntentsHostNamespace = Record<string, (...args: unknown[]) => unknown>;

/** 状态根（端点表按需懒建）。 */
export interface IntentsApiRoot {
  NEXUS_ENDPOINTS?: Record<string, unknown>;
  NEXUS_JUPITER_BASE_URL?: string;
  [field: string]: unknown;
}

/** 装配入参（root 状态根与各层取用端口）。 */
export interface IntentsApiBootOpts {
  root?: IntentsApiRoot | null;
  getInfra?: () => Record<string, unknown> | null;
  getCrypto?: () => unknown;
  getTokens?: () => unknown;
  getContracts?: () => unknown;
  getState?: () => unknown;
  getLang?: () => unknown;
  [field: string]: unknown;
}

export const NEAR_DCL_POOLS = new Proxy({} as Record<string, unknown>, {
  get: (_t, key: string) => (CHAINS_NEAR_DCL_POOLS as unknown as Record<string, unknown> || {})[key],
  has: (_t, key: string) => key in (CHAINS_NEAR_DCL_POOLS as unknown as Record<string, unknown> || {}),
  ownKeys: () => Reflect.ownKeys(CHAINS_NEAR_DCL_POOLS as unknown as Record<string, unknown> || {}),
  getOwnPropertyDescriptor: (_t, key: string) => {
    const table = CHAINS_NEAR_DCL_POOLS as unknown as Record<string, unknown> || {};
    if (!Object.prototype.hasOwnProperty.call(table, key)) return undefined;
    return { value: table[key], enumerable: true, configurable: true, writable: false };
  }
});

export function createIntentsApiWithHostFactory(
  opts: IntentsApiBootOpts = {},
  hostFactory: (args: { consts?: Record<string, unknown>; [field: string]: unknown }) => Record<string, unknown> = createBootIntentsHosts
) {
  const root = opts.root || null;
  const getInfra = () => (typeof opts.getInfra === 'function' ? opts.getInfra() : null);
  const getCrypto = typeof opts.getCrypto === 'function' ? opts.getCrypto : null;
  const getTokens = typeof opts.getTokens === 'function' ? opts.getTokens : null;
  const getContracts = typeof opts.getContracts === 'function' ? opts.getContracts : null;
  const getState = typeof opts.getState === 'function' ? opts.getState : null;
  const getLang = typeof opts.getLang === 'function' ? opts.getLang : null;

  let _hosts: IntentsHostsMap | null = null;
  let _consts: Record<string, unknown> | null = null;
  let _swapInstaller: ((hosts: IntentsHostsMap, consts: Record<string, unknown>) => void) | null = null;

  function nexusEndpoints(): Record<string, unknown> {
    if (!root) return {};
    return root.NEXUS_ENDPOINTS || (root.NEXUS_ENDPOINTS = {});
  }

  function buildConsts(): Record<string, unknown> {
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

  function intentsHosts(): IntentsHostsMap {
    if (_hosts) return _hosts;
    if (!root) throw new Error('INTENTS_HOST_MISSING');
    _hosts = hostFactory({ root, getInfra, getCrypto, getTokens, getContracts, getState, getLang, consts: buildConsts() }) as unknown as IntentsHostsMap;
    if (typeof _swapInstaller === 'function') _swapInstaller(_hosts, buildConsts());
    return _hosts;
  }

  function __attachSwapHosts(installer: unknown) {
    if (typeof installer !== 'function') return;
    _swapInstaller = installer as (hosts: IntentsHostsMap, consts: Record<string, unknown>) => void;
    if (_hosts) installer(_hosts, buildConsts());
  }

  const ns = (name: string): IntentsHostNamespace => {
    const hMap = intentsHosts();
    if (!hMap[name] && typeof _swapInstaller === 'function') _swapInstaller(hMap, buildConsts());
    return hMap[name] as unknown as IntentsHostNamespace;
  };
  const forward = (name: string, fnName: string) => (...args: unknown[]) => ns(name)[fnName](...args);

  const api = {
    NEAR_RPC_URL, FASTNEAR_RPC_URL, FASTNEAR_API_URL, ONECLICK_API_URL, SOLVER_RELAY_URL,
    INTENTS_CONTRACT_ID, DEFAULT_REFERRAL_ACCOUNT, APP_FEE_CONFIG, DEFAULT_TIMEOUT_MS,
    REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, PRL_PEARL_ASSET_ID, PRL_NEAR_ASSET_ID, PRL_NEAR_CONTRACT,
    QTC_ORIGIN_ASSET_ID, QTC_NEAR_ASSET_ID, QTC_NEAR_CONTRACT, NEAR_USDC_ASSET_ID, NEAR_USDC_CONTRACT,
    NEAR_DCL_POOLS,
    __attachSwapHosts,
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
    fetchSwapOrderStatus: forward('oneclick', 'fetchSwapOrderStatus'),
    submitExternalDepositTxHash: forward('oneclick', 'submitExternalDepositTxHash'),
    createFtWithdrawIntent: (...args: Parameters<typeof intentsBuilders.createFtWithdrawIntent>) => intentsBuilders.createFtWithdrawIntent(...args),
    createNativeWithdrawIntent: (...args: Parameters<typeof intentsBuilders.createNativeWithdrawIntent>) => intentsBuilders.createNativeWithdrawIntent(...args),
    createTokenDiffIntent: (...args: Parameters<typeof intentsBuilders.createTokenDiffIntent>) => intentsBuilders.createTokenDiffIntent(...args),
    createTransferIntent: (...args: Parameters<typeof intentsBuilders.createTransferIntent>) => intentsBuilders.createTransferIntent(...args)
  };

  for (const key of ['DEFAULT_NEAR_NEP141_CONTRACTS', 'SOL_DEXSCREENER_MINTS', 'EVM_NATIVE_SENTINEL_LOWER',
    'DEAD_ONECLICK_SYMBOL_REGEX', 'NEAR_ASSET_DECIMALS', 'ARC_BRIDGE_EVM_CHAINS', 'ARC_USDC_CONTRACT',
    'BASE_USDC_1CLICK_ID', 'BASE_USDC_EVM']) {
    Object.defineProperty(api, key, { enumerable: true, configurable: true, get: () => buildConsts()[key as string] });
  }

  return api;
}
