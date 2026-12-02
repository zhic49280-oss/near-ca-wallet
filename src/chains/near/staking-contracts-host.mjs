// Chains 层 · 旧分片 src/parts/chain-contracts/100 + src/parts/chain-contracts/110 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as stakingMetricsModule from './staking-metrics.mjs';
import * as stakingExecModule from './staking-exec.mjs';
import * as nearKeysModule from './keys.mjs';
import { loadSrcModule } from '../../infra/src-loader.mjs';

export function createNearStakingContractsHost(opts, peers) {
  const { rt } = opts || {};
  const { EVM_CHAINS, DEFAULT_GAS_BUFFERS, STAKING_POOLS, resolveWalletEvmSender, NEAR_EXPLORER_TX, JUPITER_API_URL, WSOL_MINT, NATIVE_EVM_SENTINEL, ZERO_ADDRESS, _stakingPoolsInfra, getTokenRegistry, getEthersLib, getConfiguredLang, t, toBaseUnits, fromBaseUnits, base64ToBytes, fetchJsonWithTimeout, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance } = rt;
  const viewNearContractCall = (...args) => peers.viewNearContractCall(...args);
  const ensureNearNep141StorageRegistered = (...args) => peers.ensureNearNep141StorageRegistered(...args);
  const getSolanaChains = (...args) => peers.getSolanaChains(...args);
  const callSolanaRpc = (...args) => peers.callSolanaRpc(...args);
  const requireSolanaChains = (...args) => peers.requireSolanaChains(...args);
  const buildAndBroadcastSolanaInstructionsAsync = (...args) => peers.buildAndBroadcastSolanaInstructionsAsync(...args);
  const quoteEvmDexSwap = (...args) => peers.quoteEvmDexSwap(...args);
  const executeEvmDexSwap = (...args) => peers.executeEvmDexSwap(...args);
  const sendEvmContractCall = (...args) => peers.sendEvmContractCall(...args);
  const waitForEvmTxConfirmation = (...args) => peers.waitForEvmTxConfirmation(...args);
  const callEvmRpc = (...args) => peers.callEvmRpc(...args);
  const requireNearAccountChains = (...args) => peers.requireNearAccountChains(...args);
  const nearRpcPostAsync = (...args) => peers.nearRpcPostAsync(...args);
    // ==================== On-Chain Staking 指标（Meta Pool / Rhea / Jito / Lido / Aave / Burrow …） ====================
    // 唯一实现：Domain src/domain/earn/metrics.mjs + Chains src/chains/near/staking-metrics.mjs。
    let _earnMetricsWarned = false;
    function requireEarnMetrics(feature) {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.earnMetrics) || null;
      const mod = bridge || loadSrcModule('./domain/earn/metrics.mjs');
      if (mod) return mod;
      if (!_earnMetricsWarned) {
        _earnMetricsWarned = true;
        console.warn('[legacy] Earn metrics domain bridge unavailable; APY metrics stay empty (no fake values)');
      }
      const err = new Error(t('质押指标模块不可用，请更新应用后重试', 'Staking metrics module unavailable; please update the app'));
      err.code = 'EARN_METRICS_UNAVAILABLE';
      err.feature = feature;
      throw err;
    }

    function requireStakingMetricsChains() {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearStakingMetrics) || null;
      const mod = bridge || stakingMetricsModule;
      if (mod) return mod;
      const err = new Error(t('质押指标模块不可用，请更新应用后重试', 'Staking metrics module unavailable; please update the app'));
      err.code = 'EARN_METRICS_UNAVAILABLE';
      throw err;
    }

    function findStakingPool(poolId) {
      return _stakingPoolsInfra.findStakingPool(poolId);
    }

    async function ethReadCall(chainKey, to, data, timeoutMs = 6000) {
      return requireStakingMetricsChains().readEvmContractCall({ evmChains: EVM_CHAINS, callEvmRpc, chainKey, to, data, timeoutMs });
    }

    let _stakingMetricsRunner = null;
    function getStakingMetricsRunner() {
      if (_stakingMetricsRunner) return _stakingMetricsRunner;
      const chains = requireStakingMetricsChains();
      _stakingMetricsRunner = chains.createStakingMetricsCollector({
        getMetricsDomain: requireEarnMetrics,
        getStorage: () => (typeof localStorage !== 'undefined' ? localStorage : null),
        getPorts: () => ({
          pools: STAKING_POOLS,
          findPool: findStakingPool,
          lang: getConfiguredLang(),
          fetchJson: (url, options, timeoutMs) => fetchJsonWithTimeout(url, options || {}, timeoutMs),
          viewCall: (contractId, methodName, argsObj) => viewNearContractCall(contractId, methodName, argsObj),
          ethCall: (chainKey, to, data, timeoutMs) => ethReadCall(chainKey, to, data, timeoutMs),
          solanaCall: (method, params, timeoutMs) => callSolanaRpc(method, params, timeoutMs),
          fromBaseUnits,
          readJupiterLockerLocked: (accountDataB64) => {
            const sol = getSolanaChains();
            return sol && typeof sol.parseJupiterLockerLockedAmount === 'function'
              ? sol.parseJupiterLockerLockedAmount(base64ToBytes(String(accountDataB64)))
              : null;
          },
          resolveNearPriceUsd: () => chains.resolveNearPriceFromRegistry({
            getTokenRegistry,
            getGlobalState: () => (typeof globalThis !== 'undefined' && (globalThis.NearCAState || globalThis.state)) || null
          }),
          jupiterApiUrl: JUPITER_API_URL,
          wsolMint: WSOL_MINT
        })
      });
      return _stakingMetricsRunner;
    }

    async function fetchLiveStakingMetrics(opts = {}) {
      return getStakingMetricsRunner()(opts);
    }
    // ==================== Multi-Chain Staking Execution ====================
    // 唯一实现：Domain src/domain/earn/execute.mjs + Chains src/chains/near/{staking,staking-exec}.mjs。
    function requireStakingExecChains() {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearStakingExec) || null;
      const mod = bridge || stakingExecModule;
      if (mod) return mod;
      const err = new Error(t('质押执行模块不可用，请更新应用后重试', 'Staking execution module unavailable; please update the app'));
      err.code = 'EARN_EXEC_CHAINS_UNAVAILABLE';
      throw err;
    }

    function resolveWalletPoolTokenBalance(wallet, pool) {
      return requireStakingExecChains().resolveWalletPoolTokenBalance(wallet, pool, resolveWalletChainBalance);
    }

    function getEarnExecutionBridge() {
      const bridge = typeof globalThis !== 'undefined' ? globalThis.NearCAExecution : null;
      return bridge && bridge.earn && typeof bridge.earn.executeEarnStake === 'function' ? bridge.earn : null;
    }

    function requireNearStakeChains(feature) {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearKeys) || null;
      const mod = bridge || nearKeysModule;
      if (mod && typeof mod.executeNearStakeSession === 'function') return mod;
      const err = new Error(t('NEAR 质押模块不可用，请更新应用后重试', 'NEAR staking module unavailable; please update the app'));
      err.code = 'NEAR_STAKE_CHAINS_UNAVAILABLE';
      err.feature = feature;
      throw err;
    }

    async function ensureNearStorageIfExplicitlyNull(wallet, acctId, contractId, depositYoctoStr) {
      return requireNearStakeChains('ensureNearStorage').ensureStorageDeposit({
        readStorageState: () => requireNearAccountChains('ensureNearStorage').queryNearStorageBalance({
          rpcPost: nearRpcPostAsync, contractId, accountId: acctId, timeoutMs: 4000
        }),
        viewContractCall: (cid, method, args) => viewNearContractCall(cid, method, args),
        signCall: (call) => rt.api.signAndSendNearFunctionCall({
          accountId: acctId, publicKeyStr: wallet.nearPublicKey, privateKeyStr: wallet.nearPrivateKey, ...call
        }),
        contractId,
        accountId: acctId,
        depositYocto: depositYoctoStr,
        translate: t
      });
    }

    async function executeOnChainStaking(request = {}) {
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
          signFunctionCall: (call) => rt.api.signAndSendNearFunctionCall(call),
          ensureStorage: ensureNearStorageIfExplicitlyNull,
          fromBaseUnits
        });
        return bridge.executeEarnStake({ request, ports });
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
          signFunctionCall: (call) => rt.api.signAndSendNearFunctionCall(call),
          ensureStorage: ensureNearStorageIfExplicitlyNull,
          requireNearStakeChains,
          requireSolanaChains,
          callSolanaRpc,
          buildAndBroadcastSolanaInstructions: buildAndBroadcastSolanaInstructionsAsync,
          quoteSolanaJupiterSwap: (...args) => rt.api.quoteSolanaJupiterSwap(...args),
          executeSolanaJupiterSwap: (...args) => rt.api.executeSolanaJupiterSwap(...args),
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
