// Chains 层 · 旧分片 src/parts/chain-contracts/100 + src/parts/chain-contracts/110 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as stakingMetricsModule from './staking-metrics.ts';
import * as stakingExecModule from './staking-exec.ts';
import * as nearKeysModule from './keys.ts';

/** 通用对象形状（宿主注入与模块返回值）。 */
type HostRecord = Record<string, unknown>;

/** 宿主 api 面（签名广播 / Solana 兑换）。 */
interface NearStakingHostApi {
  signAndSendNearFunctionCall: (call: HostRecord) => Promise<unknown>;
  quoteSolanaJupiterSwap: (...args: unknown[]) => Promise<unknown>;
  executeSolanaJupiterSwap: (...args: unknown[]) => Promise<unknown>;
}

/** 宿主运行时注入面（rt）。 */
interface NearStakingHostRt {
  EVM_CHAINS?: HostRecord;
  DEFAULT_GAS_BUFFERS?: HostRecord;
  STAKING_POOLS?: unknown;
  resolveWalletEvmSender?: (...args: unknown[]) => string;
  NEAR_EXPLORER_TX?: string;
  JUPITER_API_URL?: string;
  WSOL_MINT?: string;
  NATIVE_EVM_SENTINEL?: string;
  ZERO_ADDRESS?: string;
  _stakingPoolsInfra?: { findStakingPool: (poolId: unknown) => HostRecord | null };
  getTokenRegistry?: () => HostRecord | null;
  getEthersLib?: () => unknown;
  getConfiguredLang?: () => string;
  t: (zh: string, en: string) => string;
  toBaseUnits?: (...args: unknown[]) => unknown;
  fromBaseUnits?: (...args: unknown[]) => unknown;
  base64ToBytes?: (b64: string) => Uint8Array;
  fetchJsonWithTimeout?: (...args: unknown[]) => Promise<unknown>;
  ensureWalletSigningKeysAsync?: (wallet: unknown) => Promise<HostRecord>;
  resolveWalletChainBalance?: (wallet: unknown, chain: string) => number;
  validateSufficientChainBalance?: (params: HostRecord) => Promise<unknown>;
  getDomainPort?: (name: string) => HostRecord | null;
  api: NearStakingHostApi;
  [field: string]: unknown;
}

/** 同层 peers 注入面。 */
interface NearStakingHostPeers {
  viewNearContractCall: (...args: unknown[]) => Promise<unknown>;
  ensureNearNep141StorageRegistered: (...args: unknown[]) => Promise<unknown>;
  getSolanaChains: (...args: unknown[]) => HostRecord | null;
  callSolanaRpc: (...args: unknown[]) => Promise<unknown>;
  requireSolanaChains: (...args: unknown[]) => HostRecord;
  buildAndBroadcastSolanaInstructionsAsync: (...args: unknown[]) => Promise<unknown>;
  quoteEvmDexSwap: (...args: unknown[]) => Promise<unknown>;
  executeEvmDexSwap: (...args: unknown[]) => Promise<unknown>;
  sendEvmContractCall: (...args: unknown[]) => Promise<unknown>;
  waitForEvmTxConfirmation: (...args: unknown[]) => Promise<unknown>;
  callEvmRpc: (...args: unknown[]) => Promise<unknown>;
  requireNearAccountChains: (feature: string) => { queryNearStorageBalance: (params: HostRecord) => Promise<unknown> };
  nearRpcPostAsync: (...args: unknown[]) => Promise<unknown>;
}

/** 质押指标模块面。 */
interface NearStakingMetricsModule {
  readEvmContractCall: (params: HostRecord) => Promise<string | null>;
  createStakingMetricsCollector: (params: HostRecord) => (opts?: HostRecord) => Promise<unknown>;
  resolveNearPriceFromRegistry: (params: HostRecord) => number | null;
  [field: string]: unknown;
}

/** 质押执行模块面。 */
interface NearStakingExecModule {
  resolveWalletPoolTokenBalance: (wallet: unknown, pool: unknown, resolveChainBalance: unknown) => unknown;
  createEarnExecutionPorts: (params: HostRecord) => HostRecord;
  executeLegacyMultiChainStaking: (params: HostRecord) => Promise<unknown>;
  [field: string]: unknown;
}

/** NEAR 质押会话模块面（keys.ts 的转发出口）。 */
interface NearKeysStakeModule {
  executeNearStakeSession: (params: HostRecord) => Promise<unknown>;
  ensureStorageDeposit: (params: HostRecord) => Promise<unknown>;
  [field: string]: unknown;
}

export function createNearStakingContractsHost(opts: { rt?: NearStakingHostRt; consts?: HostRecord }, peers: NearStakingHostPeers) {
  const { rt } = opts || {};
  const { EVM_CHAINS, DEFAULT_GAS_BUFFERS, STAKING_POOLS, resolveWalletEvmSender, NEAR_EXPLORER_TX, JUPITER_API_URL, WSOL_MINT, NATIVE_EVM_SENTINEL, ZERO_ADDRESS, _stakingPoolsInfra, getTokenRegistry, getEthersLib, getConfiguredLang, t, toBaseUnits, fromBaseUnits, base64ToBytes, fetchJsonWithTimeout, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance } = rt as NearStakingHostRt;
  const viewNearContractCall = (...args: unknown[]) => peers.viewNearContractCall(...args);
  const ensureNearNep141StorageRegistered = (...args: unknown[]) => peers.ensureNearNep141StorageRegistered(...args);
  const getSolanaChains = (...args: unknown[]) => peers.getSolanaChains(...args);
  const callSolanaRpc = (...args: unknown[]) => peers.callSolanaRpc(...args);
  const requireSolanaChains = (...args: unknown[]) => peers.requireSolanaChains(...args);
  const buildAndBroadcastSolanaInstructionsAsync = (...args: unknown[]) => peers.buildAndBroadcastSolanaInstructionsAsync(...args);
  const quoteEvmDexSwap = (...args: unknown[]) => peers.quoteEvmDexSwap(...args);
  const executeEvmDexSwap = (...args: unknown[]) => peers.executeEvmDexSwap(...args);
  const sendEvmContractCall = (...args: unknown[]) => peers.sendEvmContractCall(...args);
  const waitForEvmTxConfirmation = (...args: unknown[]) => peers.waitForEvmTxConfirmation(...args);
  const callEvmRpc = (...args: unknown[]) => peers.callEvmRpc(...args);
  const requireNearAccountChains = (...args: [string]) => peers.requireNearAccountChains(...args);
  const nearRpcPostAsync = (...args: unknown[]) => peers.nearRpcPostAsync(...args);
    // ==================== On-Chain Staking 指标（Meta Pool / Rhea / Jito / Lido / Aave / Burrow …） ====================
    // 唯一实现：Domain src/domain/earn/metrics.ts + Chains src/chains/near/staking-metrics.ts。
    const _earnMetricsWarned = false;
    function requireEarnMetrics(feature: string): HostRecord {
      const mod = typeof rt!.getDomainPort === 'function' ? rt!.getDomainPort('earnMetrics') : null;
      if (mod) return mod;
      const err = new Error('EARN_METRICS_PORT_REQUIRED') as Error & { code?: string; feature?: string };
      err.code = 'EARN_METRICS_PORT_REQUIRED';
      err.feature = feature;
      throw err;
    }

    function requireStakingMetricsChains(): NearStakingMetricsModule {
      const mod = stakingMetricsModule as unknown as NearStakingMetricsModule;
      if (mod) return mod;
      const err = new Error(t('质押指标模块不可用，请更新应用后重试', 'Staking metrics module unavailable; please update the app')) as Error & { code?: string };
      err.code = 'EARN_METRICS_UNAVAILABLE';
      throw err;
    }

    function findStakingPool(poolId: unknown) {
      return _stakingPoolsInfra!.findStakingPool(poolId);
    }

    async function ethReadCall(chainKey: unknown, to: unknown, data: unknown, timeoutMs = 6000): Promise<string | null> {
      return requireStakingMetricsChains().readEvmContractCall({ evmChains: EVM_CHAINS, callEvmRpc, chainKey, to, data, timeoutMs });
    }

    let _stakingMetricsRunner: ((opts?: HostRecord) => Promise<unknown>) | null = null;
    function getStakingMetricsRunner() {
      if (_stakingMetricsRunner) return _stakingMetricsRunner;
      const chains = requireStakingMetricsChains();
      _stakingMetricsRunner = chains.createStakingMetricsCollector({
        getMetricsDomain: requireEarnMetrics,
        getStorage: () => (typeof localStorage !== 'undefined' ? localStorage : null),
        getPorts: () => ({
          pools: STAKING_POOLS,
          findPool: findStakingPool,
          lang: getConfiguredLang!(),
          fetchJson: (url: string, options: unknown, timeoutMs: number) => fetchJsonWithTimeout!(url, options || {}, timeoutMs),
          viewCall: (contractId: unknown, methodName: string, argsObj: HostRecord) => viewNearContractCall(contractId, methodName, argsObj),
          ethCall: (chainKey: unknown, to: unknown, data: unknown, timeoutMs: number) => ethReadCall(chainKey, to, data, timeoutMs),
          solanaCall: (method: string, params: unknown, timeoutMs: number) => callSolanaRpc(method, params, timeoutMs),
          fromBaseUnits,
          readJupiterLockerLocked: (accountDataB64: unknown) => {
            const sol = getSolanaChains();
            return sol && typeof sol.parseJupiterLockerLockedAmount === 'function'
              ? (sol.parseJupiterLockerLockedAmount as (bytes: Uint8Array) => unknown)(base64ToBytes!(String(accountDataB64)))
              : null;
          },
          resolveNearPriceUsd: () => chains.resolveNearPriceFromRegistry({
            getTokenRegistry,
            getGlobalState: () => (typeof rt!.getDomainPort === 'function' ? rt!.getDomainPort('state') : null) || (typeof globalThis !== 'undefined' && (globalThis as unknown as { state?: unknown }).state) || null
          }),
          jupiterApiUrl: JUPITER_API_URL,
          wsolMint: WSOL_MINT
        })
      });
      return _stakingMetricsRunner;
    }

    async function fetchLiveStakingMetrics(opts: HostRecord = {}) {
      return getStakingMetricsRunner()(opts);
    }
    // ==================== Multi-Chain Staking Execution ====================
    // 唯一实现：Domain src/domain/earn/execute.ts + Chains src/chains/near/{staking,staking-exec}.mjs。
    function requireStakingExecChains(): NearStakingExecModule {
      const mod = stakingExecModule as unknown as NearStakingExecModule;
      if (mod) return mod;
      const err = new Error(t('质押执行模块不可用，请更新应用后重试', 'Staking execution module unavailable; please update the app')) as Error & { code?: string };
      err.code = 'EARN_EXEC_CHAINS_UNAVAILABLE';
      throw err;
    }

    function resolveWalletPoolTokenBalance(wallet: unknown, pool: unknown) {
      return requireStakingExecChains().resolveWalletPoolTokenBalance(wallet, pool, resolveWalletChainBalance);
    }

    function getEarnExecutionBridge() {
      const earnPort = typeof rt!.getDomainPort === 'function' ? rt!.getDomainPort('earn') : null;
      return earnPort && typeof earnPort.executeEarnStake === 'function' ? earnPort : null;
    }

    function requireNearStakeChains(feature: string): NearKeysStakeModule {
      const mod = nearKeysModule as unknown as NearKeysStakeModule;
      if (mod && typeof mod.executeNearStakeSession === 'function') return mod;
      const err = new Error(t('NEAR 质押模块不可用，请更新应用后重试', 'NEAR staking module unavailable; please update the app')) as Error & { code?: string; feature?: string };
      err.code = 'NEAR_STAKE_CHAINS_UNAVAILABLE';
      err.feature = feature;
      throw err;
    }

    async function ensureNearStorageIfExplicitlyNull(wallet: HostRecord, acctId: unknown, contractId: unknown, depositYoctoStr: unknown) {
      return requireNearStakeChains('ensureNearStorage').ensureStorageDeposit({
        readStorageState: () => requireNearAccountChains('ensureNearStorage').queryNearStorageBalance({
          rpcPost: nearRpcPostAsync, contractId, accountId: acctId, timeoutMs: 4000
        }),
        viewContractCall: (cid: unknown, method: string, args: HostRecord) => viewNearContractCall(cid, method, args),
        signCall: (call: HostRecord) => rt!.api.signAndSendNearFunctionCall({
          accountId: acctId, publicKeyStr: wallet.nearPublicKey, privateKeyStr: wallet.nearPrivateKey, ...call
        }),
        contractId,
        accountId: acctId,
        depositYocto: depositYoctoStr,
        translate: t
      });
    }

    async function executeOnChainStaking(request: HostRecord = {}) {
      const exec = requireStakingExecChains();
      const bridge = getEarnExecutionBridge();
      const pool = findStakingPool(request && request.poolId);
      if (bridge && pool && pool.chain === 'near') {
        const ports = exec.createEarnExecutionPorts({
          wallet: request.wallet,
          t,
          explorerBase: NEAR_EXPLORER_TX,
          findPool: findStakingPool,
          resolveChainBalance: resolveWalletChainBalance,
          validateBalance: validateSufficientChainBalance,
          ensureSigningKeys: ensureWalletSigningKeysAsync,
          viewContractCall: viewNearContractCall,
          signFunctionCall: (call: HostRecord) => rt!.api.signAndSendNearFunctionCall(call),
          ensureStorage: ensureNearStorageIfExplicitlyNull,
          fromBaseUnits
        });
        return (bridge.executeEarnStake as (params: HostRecord) => Promise<unknown>)({ request, ports });
      }
      if (bridge) {
        console.warn('[earn] Domain bridge covers NEAR pools only; using legacy executor', { poolId: request && request.poolId, chain: pool && pool.chain });
      } else {
        console.warn('[earn] Domain execute bridge unavailable; falling back to legacy staking executor', { poolId: request && request.poolId });
      }
      return exec.executeLegacyMultiChainStaking({
        referral: ZERO_ADDRESS,
        ...request,
        ports: {
          t,
          explorerBase: NEAR_EXPLORER_TX,
          zeroAddress: ZERO_ADDRESS,
          nativeEvmSentinel: NATIVE_EVM_SENTINEL,
          wsolMint: WSOL_MINT,
          defaultGasBuffers: DEFAULT_GAS_BUFFERS,
          findPool: findStakingPool,
          resolveChainBalance: resolveWalletChainBalance,
          validateBalance: validateSufficientChainBalance,
          ensureSigningKeys: ensureWalletSigningKeysAsync,
          toBaseUnits,
          fromBaseUnits,
          viewContractCall: viewNearContractCall,
          signFunctionCall: (call: HostRecord) => rt!.api.signAndSendNearFunctionCall(call),
          ensureStorage: ensureNearStorageIfExplicitlyNull,
          requireNearStakeChains,
          requireSolanaChains,
          callSolanaRpc,
          buildAndBroadcastSolanaInstructions: buildAndBroadcastSolanaInstructionsAsync,
          quoteSolanaJupiterSwap: (...args: unknown[]) => rt!.api.quoteSolanaJupiterSwap(...args),
          executeSolanaJupiterSwap: (...args: unknown[]) => rt!.api.executeSolanaJupiterSwap(...args),
          getEthersLib,
          resolveWalletEvmSender,
          quoteEvmDexSwap,
          executeEvmDexSwap,
          sendEvmContractCall,
          waitForEvmTxConfirmation
        }
      });
    }

    const fetchAllStakingRates = fetchLiveStakingMetrics;
    const executePoolStake = executeOnChainStaking;
  return { _earnMetricsWarned, requireEarnMetrics, requireStakingMetricsChains, findStakingPool, ethReadCall, _stakingMetricsRunner, getStakingMetricsRunner, fetchLiveStakingMetrics, requireStakingExecChains, resolveWalletPoolTokenBalance, getEarnExecutionBridge, requireNearStakeChains, ensureNearStorageIfExplicitlyNull, executeOnChainStaking, fetchAllStakingRates, executePoolStake };
}
