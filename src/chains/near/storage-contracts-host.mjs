// Chains 层 · 旧分片 src/parts/chain-contracts/135-near-storage-misc 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as nearStorageMiscModule from './storage-misc.mjs';
import * as earnMultichainExitModule from './earn-multichain-exit.mjs';
import { loadSrcModule } from '../../infra/src-loader.mjs';

export function createNearStorageContractsHost(opts, peers) {
  const { rt } = opts || {};
  const { requireLegacyModule, DEFAULT_GAS_BUFFERS, MULTICALL3_ADDRESS, resolveWalletEvmSender, NEAR_EXPLORER_TX, SPL_TOKEN_PROGRAM_ID, WSOL_MINT, NATIVE_EVM_SENTINEL, getEthersLib, t, fromBaseUnits, base58Decode, base64ToBytes, hexToBytes, fetchFastNearAccountFt, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance } = rt;
  const requireNearStakeChains = (...args) => peers.requireNearStakeChains(...args);
  const findStakingPool = (...args) => peers.findStakingPool(...args);
  const ethReadCall = (...args) => peers.ethReadCall(...args);
  const ensureNearNep141StorageRegistered = (...args) => peers.ensureNearNep141StorageRegistered(...args);
  const quoteNearRefFinanceSwap = (...args) => peers.quoteNearRefFinanceSwap(...args);
  const executeNearRefFinanceSwap = (...args) => peers.executeNearRefFinanceSwap(...args);
  const viewNearContractCall = (...args) => peers.viewNearContractCall(...args);
  const callSolanaRpc = (...args) => peers.callSolanaRpc(...args);
  const quoteSolanaJupiterSwap = (...args) => peers.quoteSolanaJupiterSwap(...args);
  const executeSolanaJupiterSwap = (...args) => peers.executeSolanaJupiterSwap(...args);
  const findSolanaPdaAsync = (...args) => peers.findSolanaPdaAsync(...args);
  const buildAndBroadcastSolanaInstructionsAsync = (...args) => peers.buildAndBroadcastSolanaInstructionsAsync(...args);
  const sendEvmContractCall = (...args) => peers.sendEvmContractCall(...args);
  const sliceEvmUint256WordHex = (...args) => peers.sliceEvmUint256WordHex(...args);
  const encodeMulticall3Aggregate3 = (...args) => peers.encodeMulticall3Aggregate3(...args);
  const decodeMulticall3Aggregate3Result = (...args) => peers.decodeMulticall3Aggregate3Result(...args);
  const callEvmRpc = (...args) => peers.callEvmRpc(...args);
  const quoteEvmDexSwap = (...args) => peers.quoteEvmDexSwap(...args);
  const executeEvmDexSwap = (...args) => peers.executeEvmDexSwap(...args);
    // NEAR NEP-145 存储押金扫描/回收 + 多链 Earn 退出/持仓薄 delegate。
    // 唯一实现：Domain (tools / earn) + Chains src/chains/near/{storage-misc,earn-multichain-exit}.mjs。
    function requireNearStorageTools() {
      const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
      if (fw && fw.nearStorageTools && typeof fw.nearStorageTools.scanNearStorageDeposits === 'function') return fw.nearStorageTools;
      const bridged = (typeof globalThis !== 'undefined' && globalThis.__NEARCA_NEAR_STORAGE_TOOLS__) || null;
      if (bridged && typeof bridged.scanNearStorageDeposits === 'function') return bridged;
      if (typeof requireLegacyModule === 'function') {
        const mod = requireLegacyModule(['domain', 'tools', 'near-storage.mjs']);
        if (mod) return mod;
      }
      const err = new Error(t('工具模块暂不可用，请刷新页面后重试', 'Tools module unavailable, please refresh and retry'));
      err.code = 'NEAR_TOOLS_BRIDGE_UNAVAILABLE';
      throw err;
    }

    const EARN_DOMAIN_PATHS = {
      earnRedeem: './domain/earn/redeem.mjs',
      earnExit: './domain/earn/exit.mjs',
      earnPositions: './domain/earn/positions.mjs',
      earnErrors: './domain/earn/errors.mjs'
    };
    let _earnDomainWarned = false;
    function requireEarnDomain(name) {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution[name]) || null;
      const mod = bridge || (EARN_DOMAIN_PATHS[name] ? loadSrcModule(EARN_DOMAIN_PATHS[name]) : null);
      if (mod) return mod;
      if (!_earnDomainWarned) {
        _earnDomainWarned = true;
        console.warn('[legacy] Earn redeem/exit/positions domain bridge unavailable; these flows will fail explicitly');
      }
      const err = new Error(t('工具模块暂不可用，请刷新页面后重试', 'Tools module unavailable, please refresh and retry'));
      err.code = 'EARN_DOMAIN_UNAVAILABLE';
      throw err;
    }

    function requireStorageMiscChains() {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearStorageMisc) || null;
      const mod = bridge || nearStorageMiscModule;
      if (mod) return mod;
      const err = new Error(t('工具模块暂不可用，请刷新页面后重试', 'Tools module unavailable, please refresh and retry'));
      err.code = 'NEAR_STORAGE_MISC_UNAVAILABLE';
      throw err;
    }

    function requireEarnMultichainExitChains() {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearEarnMultichainExit) || null;
      const mod = bridge || earnMultichainExitModule;
      if (mod) return mod;
      const err = new Error(t('工具模块暂不可用，请刷新页面后重试', 'Tools module unavailable, please refresh and retry'));
      err.code = 'EARN_MULTICHAIN_EXIT_UNAVAILABLE';
      throw err;
    }

    async function scanNearReclaimableStorageAsync(nearAccountId) {
      const registry = (typeof globalThis !== 'undefined' && globalThis.NearCATokens) || (typeof window !== 'undefined' && window.NearCATokens) || null;
      return requireStorageMiscChains().executeNearStorageScan({
        tools: requireNearStorageTools(),
        nearAccountId,
        fetchAccountFt: fetchFastNearAccountFt,
        viewContractCall: viewNearContractCall,
        registry,
        fromBaseUnits,
        translate: t
      });
    }

    async function executeNearStorageReclaim({ wallet, contracts = [] } = {}) {
      return requireStorageMiscChains().executeNearStorageReclaimFlow({
        tools: requireNearStorageTools(),
        storageChains: requireNearStakeChains('executeNearStorageReclaim'),
        wallet, contracts,
        ensureSigningKeys: ensureWalletSigningKeysAsync,
        resolveChainBalance: resolveWalletChainBalance,
        validateBalance: validateSufficientChainBalance,
        viewContractCall: viewNearContractCall,
        signFunctionCall: (call) => rt.api.signAndSendNearFunctionCall(call),
        translate: t
      });
    }

    function _nearMiscPorts() {
      return {
        earnErrors: requireEarnDomain('earnErrors'),
        ensureSigningKeys: ensureWalletSigningKeysAsync,
        resolveChainBalance: resolveWalletChainBalance,
        viewContractCall: viewNearContractCall,
        signFunctionCall: (call) => rt.api.signAndSendNearFunctionCall(call),
        explorerBase: NEAR_EXPLORER_TX,
        translate: t
      };
    }

    async function unstakeFromNearValidator({ wallet, validatorId } = {}) {
      return requireStorageMiscChains().executeNearValidatorAction({
        planFn: 'planValidatorUnstake', wallet, validatorId,
        earnRedeem: requireEarnDomain('earnRedeem'), stakeChains: requireNearStakeChains('runValidatorAction'),
        ..._nearMiscPorts()
      });
    }

    async function withdrawFromNearValidator({ wallet, validatorId } = {}) {
      return requireStorageMiscChains().executeNearValidatorAction({
        planFn: 'planValidatorWithdraw', wallet, validatorId,
        earnRedeem: requireEarnDomain('earnRedeem'), stakeChains: requireNearStakeChains('runValidatorAction'),
        ..._nearMiscPorts()
      });
    }

    async function withdrawFromBurrow({ wallet, tokenContract, amount, decimals = 24 } = {}) {
      return requireStorageMiscChains().executeWithdrawFromBurrow({
        wallet, tokenContract, amount, decimals, earnRedeem: requireEarnDomain('earnRedeem'), ..._nearMiscPorts()
      });
    }

    async function unstakeFromNearLst({ wallet, contractId, amount = null, action = 'unstake_all', requestId = null } = {}) {
      return requireStorageMiscChains().executeUnstakeFromNearLst({
        wallet, contractId, amount, action, requestId, earnExit: requireEarnDomain('earnExit'), ..._nearMiscPorts()
      });
    }

    async function claimRheaOrheaConversion({ wallet, conversionIds = [] } = {}) {
      return requireStorageMiscChains().executeClaimRheaOrheaConversion({
        wallet, conversionIds, earnExit: requireEarnDomain('earnExit'),
        ensureStorageRegistered: ensureNearNep141StorageRegistered, ..._nearMiscPorts()
      });
    }

    async function withdrawFromAaveV3({ wallet, poolId, amount = 'max' } = {}) {
      return requireEarnMultichainExitChains().executeWithdrawFromAaveV3({
        wallet, poolId, amount, findPool: findStakingPool,
        earnRedeem: requireEarnDomain('earnRedeem'), earnErrors: requireEarnDomain('earnErrors'),
        ensureSigningKeys: ensureWalletSigningKeysAsync, resolveChainBalance: resolveWalletChainBalance,
        gasBuffers: DEFAULT_GAS_BUFFERS, getEthersLib, resolveEvmSender: resolveWalletEvmSender,
        sendEvmContractCall, translate: t
      });
    }

    async function fetchEvmAccountStakingPositionsAsync(wallet) {
      return requireEarnMultichainExitChains().fetchEvmAccountStakingPositions({
        wallet, earnPositions: requireEarnDomain('earnPositions'), findPool: findStakingPool,
        multicall3Address: MULTICALL3_ADDRESS, encodeMulticall3Aggregate3, decodeMulticall3Aggregate3Result,
        sliceEvmUint256WordHex, callEvmRpc, ethReadCall, translate: t
      });
    }

    async function redeemErc4626Vault({ wallet, poolId, shares = 'max', mode = 'auto' } = {}) {
      return requireEarnMultichainExitChains().executeRedeemErc4626Vault({
        wallet, poolId, shares, mode, findPool: findStakingPool,
        earnRedeem: requireEarnDomain('earnRedeem'), earnErrors: requireEarnDomain('earnErrors'),
        ensureSigningKeys: ensureWalletSigningKeysAsync, resolveChainBalance: resolveWalletChainBalance,
        gasBuffers: DEFAULT_GAS_BUFFERS, getEthersLib, resolveEvmSender: resolveWalletEvmSender,
        ethReadCall, sliceEvmUint256WordHex, sendEvmContractCall, translate: t
      });
    }

    async function unstakeJupiterDao({ wallet, action = 'auto' } = {}) {
      return requireEarnMultichainExitChains().executeUnstakeJupiterDao({
        wallet, action, earnExit: requireEarnDomain('earnExit'), earnErrors: requireEarnDomain('earnErrors'),
        ensureSigningKeys: ensureWalletSigningKeysAsync, resolveChainBalance: resolveWalletChainBalance,
        gasBuffers: DEFAULT_GAS_BUFFERS, splTokenProgramId: SPL_TOKEN_PROGRAM_ID,
        findSolanaPdaAsync, base58Decode, base64ToBytes, hexToBytes, decodeU64LE,
        callSolanaRpc, buildAndBroadcastSolanaInstructions: buildAndBroadcastSolanaInstructionsAsync, translate: t
      });
    }

    async function exitLiquidStakingToken({ wallet, poolId, amount, slippageBps = 100 } = {}) {
      return requireEarnMultichainExitChains().executeExitLiquidStakingToken({
        wallet, poolId, amount, slippageBps, findPool: findStakingPool,
        earnExit: requireEarnDomain('earnExit'), earnErrors: requireEarnDomain('earnErrors'),
        ensureSigningKeys: ensureWalletSigningKeysAsync, resolveEvmSender: resolveWalletEvmSender,
        quoteNearRefFinanceSwap, executeNearRefFinanceSwap,
        quoteSolanaJupiterSwap, executeSolanaJupiterSwap, wsolMint: WSOL_MINT,
        quoteEvmDexSwap, executeEvmDexSwap, nativeEvmSentinel: NATIVE_EVM_SENTINEL, translate: t
      });
    }
  return { requireNearStorageTools, EARN_DOMAIN_PATHS, _earnDomainWarned, requireEarnDomain, requireStorageMiscChains, requireEarnMultichainExitChains, scanNearReclaimableStorageAsync, executeNearStorageReclaim, _nearMiscPorts, unstakeFromNearValidator, withdrawFromNearValidator, withdrawFromBurrow, unstakeFromNearLst, claimRheaOrheaConversion, withdrawFromAaveV3, fetchEvmAccountStakingPositionsAsync, redeemErc4626Vault, unstakeJupiterDao, exitLiquidStakingToken };
}
