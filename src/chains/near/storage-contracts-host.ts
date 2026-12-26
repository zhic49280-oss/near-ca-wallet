import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Chains 层 · 旧分片 src/parts/chain-contracts/135-near-storage-misc 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as nearStorageMiscModule from './storage-misc.ts';
import * as earnMultichainExitModule from './earn-multichain-exit.ts';

/** 通用对象形状（宿主注入与模块返回值）。 */
type HostRecord = Record<string, unknown>;

/** 运行时外部注入（浏览器宿主提供；未提供时调用即 ReferenceError，与迁移前一致）。 */
declare const decodeU64LE: (bytes: Uint8Array, offset: number) => bigint;

/** 宿主运行时注入面（rt）。 */
interface NearStorageHostRt {
  requireLegacyModule?: (parts: string[]) => HostRecord | null;
  DEFAULT_GAS_BUFFERS?: Record<string, number>;
  MULTICALL3_ADDRESS?: string;
  resolveWalletEvmSender?: (...args: unknown[]) => string;
  NEAR_EXPLORER_TX?: string;
  SPL_TOKEN_PROGRAM_ID?: string;
  WSOL_MINT?: string;
  NATIVE_EVM_SENTINEL?: string;
  getEthersLib?: () => unknown;
  t: (zh: string, en: string) => string;
  fromBaseUnits?: (...args: unknown[]) => unknown;
  base58Decode?: (text: unknown) => Uint8Array;
  base64ToBytes?: (b64: string) => Uint8Array;
  hexToBytes?: (hex: string) => Uint8Array;
  fetchFastNearAccountFt?: (...args: unknown[]) => Promise<unknown>;
  ensureWalletSigningKeysAsync?: (wallet: unknown) => Promise<HostRecord>;
  resolveWalletChainBalance?: (wallet: unknown, chain: string) => number;
  validateSufficientChainBalance?: (params: HostRecord) => Promise<unknown>;
  getTokenRegistry?: () => HostRecord | null;
  getDomainPort?: (name: string) => HostRecord | null;
  api: { signAndSendNearFunctionCall: (call: HostRecord) => Promise<unknown> };
}

/** 同层 peers 注入面。 */
interface NearStorageHostPeers {
  requireNearStakeChains: (feature: string) => HostRecord;
  findStakingPool: (poolId: unknown) => HostRecord | null;
  ethReadCall: (...args: unknown[]) => Promise<unknown>;
  ensureNearNep141StorageRegistered: (...args: unknown[]) => Promise<unknown>;
  quoteNearRefFinanceSwap: (...args: unknown[]) => Promise<unknown>;
  executeNearRefFinanceSwap: (...args: unknown[]) => Promise<unknown>;
  viewNearContractCall: (...args: unknown[]) => Promise<unknown>;
  callSolanaRpc: (...args: unknown[]) => Promise<unknown>;
  quoteSolanaJupiterSwap: (...args: unknown[]) => Promise<unknown>;
  executeSolanaJupiterSwap: (...args: unknown[]) => Promise<unknown>;
  findSolanaPdaAsync: (...args: unknown[]) => Promise<{ address: unknown; bytes: unknown }>;
  buildAndBroadcastSolanaInstructionsAsync: (...args: unknown[]) => Promise<unknown>;
  sendEvmContractCall: (...args: unknown[]) => Promise<unknown>;
  sliceEvmUint256WordHex: (...args: unknown[]) => unknown;
  encodeMulticall3Aggregate3: (...args: unknown[]) => unknown;
  decodeMulticall3Aggregate3Result: (...args: unknown[]) => unknown;
  callEvmRpc: (...args: unknown[]) => Promise<unknown>;
  quoteEvmDexSwap: (...args: unknown[]) => Promise<unknown>;
  executeEvmDexSwap: (...args: unknown[]) => Promise<unknown>;
}

/** storage-misc 模块面（本宿主实际调用的入口）。 */
interface NearStorageMiscModule {
  executeNearStorageScan: (params: HostRecord) => Promise<unknown>;
  executeNearStorageReclaimFlow: (params: HostRecord) => Promise<unknown>;
  executeNearValidatorAction: (params: HostRecord) => Promise<unknown>;
  executeWithdrawFromBurrow: (params: HostRecord) => Promise<unknown>;
  executeUnstakeFromNearLst: (params: HostRecord) => Promise<unknown>;
  executeClaimRheaOrheaConversion: (params: HostRecord) => Promise<unknown>;
  [field: string]: unknown;
}

/** earn-multichain-exit 模块面（本宿主实际调用的入口）。 */
interface NearEarnMultichainExitModule {
  executeWithdrawFromAaveV3: (params: HostRecord) => Promise<HostRecord>;
  fetchEvmAccountStakingPositions: (params: HostRecord) => Promise<unknown>;
  executeRedeemErc4626Vault: (params: HostRecord) => Promise<HostRecord>;
  executeUnstakeJupiterDao: (params: HostRecord) => Promise<HostRecord>;
  executeExitLiquidStakingToken: (params: HostRecord) => Promise<HostRecord>;
  [field: string]: unknown;
}

export function createNearStorageContractsHost(opts: { rt?: NearStorageHostRt; consts?: HostRecord }, peers: NearStorageHostPeers) {
  const { rt } = opts || {};
  const { requireLegacyModule, DEFAULT_GAS_BUFFERS, MULTICALL3_ADDRESS, resolveWalletEvmSender, NEAR_EXPLORER_TX, SPL_TOKEN_PROGRAM_ID, WSOL_MINT, NATIVE_EVM_SENTINEL, getEthersLib, t, fromBaseUnits, base58Decode, base64ToBytes, hexToBytes, fetchFastNearAccountFt, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance } = rt as NearStorageHostRt;
  const requireNearStakeChains = (...args: [string]) => peers.requireNearStakeChains(...args);
  const findStakingPool = (...args: [unknown]) => peers.findStakingPool(...args);
  const ethReadCall = (...args: unknown[]) => peers.ethReadCall(...args);
  const ensureNearNep141StorageRegistered = (...args: unknown[]) => peers.ensureNearNep141StorageRegistered(...args);
  const quoteNearRefFinanceSwap = (...args: unknown[]) => peers.quoteNearRefFinanceSwap(...args);
  const executeNearRefFinanceSwap = (...args: unknown[]) => peers.executeNearRefFinanceSwap(...args);
  const viewNearContractCall = (...args: unknown[]) => peers.viewNearContractCall(...args);
  const callSolanaRpc = (...args: unknown[]) => peers.callSolanaRpc(...args);
  const quoteSolanaJupiterSwap = (...args: unknown[]) => peers.quoteSolanaJupiterSwap(...args);
  const executeSolanaJupiterSwap = (...args: unknown[]) => peers.executeSolanaJupiterSwap(...args);
  const findSolanaPdaAsync = (...args: unknown[]) => peers.findSolanaPdaAsync(...args);
  const buildAndBroadcastSolanaInstructionsAsync = (...args: unknown[]) => peers.buildAndBroadcastSolanaInstructionsAsync(...args);
  const sendEvmContractCall = (...args: unknown[]) => peers.sendEvmContractCall(...args);
  const sliceEvmUint256WordHex = (...args: unknown[]) => peers.sliceEvmUint256WordHex(...args);
  const encodeMulticall3Aggregate3 = (...args: unknown[]) => peers.encodeMulticall3Aggregate3(...args);
  const decodeMulticall3Aggregate3Result = (...args: unknown[]) => peers.decodeMulticall3Aggregate3Result(...args);
  const callEvmRpc = (...args: unknown[]) => peers.callEvmRpc(...args);
  const quoteEvmDexSwap = (...args: unknown[]) => peers.quoteEvmDexSwap(...args);
  const executeEvmDexSwap = (...args: unknown[]) => peers.executeEvmDexSwap(...args);
    // NEAR NEP-145 存储押金扫描/回收 + 多链 Earn 退出/持仓薄 delegate。
    // 唯一实现：Domain (tools / earn) + Chains src/chains/near/{storage-misc,earn-multichain-exit}.mjs。
    function requireNearStorageTools(): HostRecord {
      const port = typeof rt!.getDomainPort === 'function' ? rt!.getDomainPort('nearStorageTools') : null;
      if (port && typeof port.scanNearStorageDeposits === 'function') return port;
      const uiPort = typeof rt!.getDomainPort === 'function' ? rt!.getDomainPort('ui') : null;
      if (uiPort && uiPort.nearStorageTools && typeof (uiPort.nearStorageTools as HostRecord).scanNearStorageDeposits === 'function') return uiPort.nearStorageTools as HostRecord;
      const bridged = (typeof globalThis !== 'undefined' && (globalThis as unknown as { __NEARCA_NEAR_STORAGE_TOOLS__?: HostRecord }).__NEARCA_NEAR_STORAGE_TOOLS__) || null;
      if (bridged && typeof bridged.scanNearStorageDeposits === 'function') return bridged;
      if (typeof requireLegacyModule === 'function') {
        const mod = requireLegacyModule!(['domain', 'tools', 'near-storage.mjs']);
        if (mod) return mod;
      }
      const err = new Error(t('工具模块暂不可用，请刷新页面后重试', 'Tools module unavailable, please refresh and retry')) as Error & { code?: string };
      err.code = 'NEAR_TOOLS_BRIDGE_UNAVAILABLE';
      throw err;
    }

    const EARN_DOMAIN_PATHS = ['earnRedeem', 'earnExit', 'earnPositions', 'earnErrors'];
    const _earnDomainWarned = false;
    function requireEarnDomain(name: string): HostRecord {
      const mod = EARN_DOMAIN_PATHS.includes(name) && typeof rt!.getDomainPort === 'function'
        ? rt!.getDomainPort(name)
        : null;
      if (mod) return mod;
      const err = new Error(`EARN_DOMAIN_PORT_REQUIRED:${String(name || '')}`) as Error & { code?: string };
      err.code = 'EARN_DOMAIN_PORT_REQUIRED';
      throw err;
    }

    function requireStorageMiscChains(): NearStorageMiscModule {
      const mod = nearStorageMiscModule as unknown as NearStorageMiscModule;
      if (mod) return mod;
      const err = new Error(t('工具模块暂不可用，请刷新页面后重试', 'Tools module unavailable, please refresh and retry')) as Error & { code?: string };
      err.code = 'NEAR_STORAGE_MISC_UNAVAILABLE';
      throw err;
    }

    function requireEarnMultichainExitChains(): NearEarnMultichainExitModule {
      const mod = earnMultichainExitModule as unknown as NearEarnMultichainExitModule;
      if (mod) return mod;
      const err = new Error(t('工具模块暂不可用，请刷新页面后重试', 'Tools module unavailable, please refresh and retry')) as Error & { code?: string };
      err.code = 'EARN_MULTICHAIN_EXIT_UNAVAILABLE';
      throw err;
    }

    async function scanNearReclaimableStorageAsync(nearAccountId: unknown): Promise<unknown> {
      const registry = (typeof rt!.getTokenRegistry === 'function' ? rt!.getTokenRegistry() : null)
        || (typeof rt!.getDomainPort === 'function' ? rt!.getDomainPort('tokens') : null);
      return requireStorageMiscChains().executeNearStorageScan({
        tools: requireNearStorageTools(),
        nearAccountId,
        fetchAccountFt: fetchFastNearAccountFt!,
        viewContractCall: viewNearContractCall,
        registry,
        fromBaseUnits,
        translate: t
      });
    }

    async function executeNearStorageReclaim({ wallet, contracts = [] }: { wallet?: HostRecord | null; contracts?: unknown[] } = {}): Promise<unknown> {
      return requireStorageMiscChains().executeNearStorageReclaimFlow({
        tools: requireNearStorageTools(),
        storageChains: requireNearStakeChains('executeNearStorageReclaim'),
        wallet, contracts,
        ensureSigningKeys: ensureWalletSigningKeysAsync,
        resolveChainBalance: resolveWalletChainBalance,
        validateBalance: validateSufficientChainBalance,
        viewContractCall: viewNearContractCall,
        signFunctionCall: (call: HostRecord) => rt!.api.signAndSendNearFunctionCall(call),
        translate: t
      });
    }

    function _nearMiscPorts() {
      return {
        earnErrors: requireEarnDomain('earnErrors'),
        ensureSigningKeys: ensureWalletSigningKeysAsync,
        resolveChainBalance: resolveWalletChainBalance,
        viewContractCall: viewNearContractCall,
        signFunctionCall: (call: HostRecord) => rt!.api.signAndSendNearFunctionCall(call),
        explorerBase: NEAR_EXPLORER_TX,
        translate: t
      };
    }

    async function unstakeFromNearValidator({ wallet, validatorId }: { wallet?: HostRecord | null; validatorId?: unknown } = {}): Promise<unknown> {
      return requireStorageMiscChains().executeNearValidatorAction({
        planFn: 'planValidatorUnstake', wallet, validatorId,
        earnRedeem: requireEarnDomain('earnRedeem'), stakeChains: requireNearStakeChains('runValidatorAction'),
        ..._nearMiscPorts()
      });
    }

    async function withdrawFromNearValidator({ wallet, validatorId }: { wallet?: HostRecord | null; validatorId?: unknown } = {}): Promise<unknown> {
      return requireStorageMiscChains().executeNearValidatorAction({
        planFn: 'planValidatorWithdraw', wallet, validatorId,
        earnRedeem: requireEarnDomain('earnRedeem'), stakeChains: requireNearStakeChains('runValidatorAction'),
        ..._nearMiscPorts()
      });
    }

    async function withdrawFromBurrow({ wallet, tokenContract, amount, decimals = 24 }: { wallet?: HostRecord | null; tokenContract?: unknown; amount?: unknown; decimals?: number } = {}): Promise<unknown> {
      return requireStorageMiscChains().executeWithdrawFromBurrow({
        wallet, tokenContract, amount, decimals, earnRedeem: requireEarnDomain('earnRedeem'), ..._nearMiscPorts()
      });
    }

    async function unstakeFromNearLst({ wallet, contractId, amount = null, action = 'unstake_all', requestId = null }: { wallet?: HostRecord | null; contractId?: unknown; amount?: unknown; action?: string; requestId?: unknown } = {}): Promise<unknown> {
      return requireStorageMiscChains().executeUnstakeFromNearLst({
        wallet, contractId, amount, action, requestId, earnExit: requireEarnDomain('earnExit'), ..._nearMiscPorts()
      });
    }

    async function claimRheaOrheaConversion({ wallet, conversionIds = [] }: { wallet?: HostRecord | null; conversionIds?: unknown } = {}): Promise<unknown> {
      return requireStorageMiscChains().executeClaimRheaOrheaConversion({
        wallet, conversionIds, earnExit: requireEarnDomain('earnExit'),
        ensureStorageRegistered: ensureNearNep141StorageRegistered, ..._nearMiscPorts()
      });
    }

    async function withdrawFromAaveV3({ wallet, poolId, amount = 'max' }: { wallet?: HostRecord | null; poolId?: unknown; amount?: unknown } = {}): Promise<HostRecord> {
      return requireEarnMultichainExitChains().executeWithdrawFromAaveV3({
        wallet, poolId, amount, findPool: findStakingPool,
        earnRedeem: requireEarnDomain('earnRedeem'), earnErrors: requireEarnDomain('earnErrors'),
        ensureSigningKeys: ensureWalletSigningKeysAsync, resolveChainBalance: resolveWalletChainBalance,
        gasBuffers: DEFAULT_GAS_BUFFERS, getEthersLib, resolveEvmSender: resolveWalletEvmSender,
        sendEvmContractCall, translate: t
      });
    }

    async function fetchEvmAccountStakingPositionsAsync(wallet: unknown): Promise<unknown> {
      return requireEarnMultichainExitChains().fetchEvmAccountStakingPositions({
        wallet, earnPositions: requireEarnDomain('earnPositions'), findPool: findStakingPool,
        multicall3Address: MULTICALL3_ADDRESS, encodeMulticall3Aggregate3, decodeMulticall3Aggregate3Result,
        sliceEvmUint256WordHex, callEvmRpc, ethReadCall, translate: t
      });
    }

    async function redeemErc4626Vault({ wallet, poolId, shares = 'max', mode = 'auto' }: { wallet?: HostRecord | null; poolId?: unknown; shares?: unknown; mode?: string } = {}): Promise<HostRecord> {
      return requireEarnMultichainExitChains().executeRedeemErc4626Vault({
        wallet, poolId, shares, mode, findPool: findStakingPool,
        earnRedeem: requireEarnDomain('earnRedeem'), earnErrors: requireEarnDomain('earnErrors'),
        ensureSigningKeys: ensureWalletSigningKeysAsync, resolveChainBalance: resolveWalletChainBalance,
        gasBuffers: DEFAULT_GAS_BUFFERS, getEthersLib, resolveEvmSender: resolveWalletEvmSender,
        ethReadCall, sliceEvmUint256WordHex, sendEvmContractCall, translate: t
      });
    }

    async function unstakeJupiterDao({ wallet, action = 'auto' }: { wallet?: HostRecord | null; action?: string } = {}): Promise<HostRecord> {
      return requireEarnMultichainExitChains().executeUnstakeJupiterDao({
        wallet, action, earnExit: requireEarnDomain('earnExit'), earnErrors: requireEarnDomain('earnErrors'),
        ensureSigningKeys: ensureWalletSigningKeysAsync, resolveChainBalance: resolveWalletChainBalance,
        gasBuffers: DEFAULT_GAS_BUFFERS, splTokenProgramId: SPL_TOKEN_PROGRAM_ID,
        findSolanaPdaAsync, base58Decode, base64ToBytes, hexToBytes, decodeU64LE,
        callSolanaRpc, buildAndBroadcastSolanaInstructions: buildAndBroadcastSolanaInstructionsAsync, translate: t
      });
    }

    async function exitLiquidStakingToken({ wallet, poolId, amount, slippageBps = DEFAULT_SLIPPAGE_BPS }: { wallet?: HostRecord | null; poolId?: unknown; amount?: unknown; slippageBps?: unknown } = {}): Promise<HostRecord> {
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
