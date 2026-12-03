// Chains 层 · 旧分片 src/parts/chain-contracts/135-live-gas-estimator 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as gasEstimatorModule from '../gas/index.mjs';
import {
  buildGasAccountView,
  createGasEstimationBridgeRunner,
  fallbackDestDexGasEstimate,
  fallbackGasEstimate,
  type GasEstimationModules
} from './gas-bridge.ts';

/** 注入的传输 peers（旧分片宿主的链上调用面）。 */
export interface GasHostPeers {
  callSolanaRpc: (...args: unknown[]) => unknown;
  callEvmRpc: (...args: unknown[]) => unknown;
  nearRpcPostAsync: (...args: unknown[]) => unknown;
  viewNearContractCall: (...args: unknown[]) => unknown;
  btcApiRequestJson: (...args: unknown[]) => unknown;
  fetchBtcFeeRateSatVb: (...args: unknown[]) => unknown;
  pearlBlockbookRequest: (...args: unknown[]) => unknown;
}

/** Domain 注入的 Gas 估计端口（组合根提供）。 */
export interface GasDomainPort {
  createGasEstimationService?: (opts: Record<string, unknown>) => unknown;
  createGasEstimator?: (opts: Record<string, unknown>) => unknown;
  estimateLiveNativeGas?: (opts: Record<string, unknown>) => Promise<unknown>;
  estimateDestDexGas?: (opts: Record<string, unknown>) => Promise<unknown>;
}

/** Chains 共享出口（gas-bridge 的四个函数）。 */
export interface ChainsSharedSurface {
  createGasEstimationBridgeRunner: typeof createGasEstimationBridgeRunner;
  fallbackGasEstimate: typeof fallbackGasEstimate;
  fallbackDestDexGasEstimate: typeof fallbackDestDexGasEstimate;
  buildGasAccountView: typeof buildGasAccountView;
}

/** 注入的运行时（rt）。 */
export interface GasHostRuntime {
  getChainsShared: () => ChainsSharedSurface;
  EVM_CHAINS: Record<string, unknown>;
  DEFAULT_GAS_BUFFERS: Record<string, unknown>;
  getEthersLib: () => unknown;
  getDomainPort?: (name: string) => GasDomainPort | null;
}

/** Gas 估计服务（本宿主只调用这两个方法）。 */
interface GasServiceLike {
  estimateLiveNativeGas: (opts: Record<string, unknown>) => Promise<unknown>;
  estimateDestDexGas: (opts: Record<string, unknown>) => Promise<unknown>;
}

export function createGasContractsHost(
  opts: { rt?: GasHostRuntime } | null | undefined,
  peers: GasHostPeers
) {
  const rt = (opts || {}).rt as GasHostRuntime;
  const { getChainsShared, EVM_CHAINS, DEFAULT_GAS_BUFFERS, getEthersLib } = rt;
  const callSolanaRpc = (...args: unknown[]) => peers.callSolanaRpc(...args);
  const callEvmRpc = (...args: unknown[]) => peers.callEvmRpc(...args);
  const nearRpcPostAsync = (...args: unknown[]) => peers.nearRpcPostAsync(...args);
  const viewNearContractCall = (...args: unknown[]) => peers.viewNearContractCall(...args);
  const btcApiRequestJson = (...args: unknown[]) => peers.btcApiRequestJson(...args);
  const fetchBtcFeeRateSatVb = (...args: unknown[]) => peers.fetchBtcFeeRateSatVb(...args);
  const pearlBlockbookRequest = (...args: unknown[]) => peers.pearlBlockbookRequest(...args);
    // ==================== Live Native Gas & Exact MAX Sweep Estimator（薄 delegate） ====================
    let _gasModules: GasEstimationModules | null = null;
    let _cachedGasPort: GasDomainPort | null = null;
    const _gasModulesWarned = false;
    function getGasModules(): GasEstimationModules {
      const gasPort = typeof rt.getDomainPort === 'function' ? rt.getDomainPort('gas') : null;
      if (!gasPort || typeof gasPort.createGasEstimationService !== 'function') {
        const err: Error & { code?: string } = new Error('GAS_ESTIMATION_PORT_REQUIRED');
        err.code = 'GAS_ESTIMATION_PORT_REQUIRED';
        throw err;
      }
      if (_gasModules && _cachedGasPort === gasPort) return _gasModules;
      _cachedGasPort = gasPort;
      _gasService = null;
      const estimator = typeof gasPort.createGasEstimator === 'function' ? gasPort : gasEstimatorModule;
      _gasModules = {
        plan: gasPort,
        service: gasPort,
        estimator
      } as unknown as GasEstimationModules;
      return _gasModules;
    }

    let _gasService: GasServiceLike | null = null;
    function getGasService(): GasServiceLike {
      const modules = getGasModules();
      if (_gasService) return _gasService;
      _gasService = getChainsShared().createGasEstimationBridgeRunner({
        modules,
        rpc: {
          solanaCall: (method: unknown, params: unknown, timeoutMs: unknown) => callSolanaRpc(method, params, timeoutMs),
          evmCall: (chainKey: unknown, payload: unknown, timeoutMs: unknown) => callEvmRpc(chainKey, payload, timeoutMs),
          nearPost: (payload: unknown, timeoutMs: unknown) => nearRpcPostAsync(payload, timeoutMs),
          viewNear: (contractId: unknown, methodName: unknown, args: unknown) => viewNearContractCall(contractId, methodName, args)
        },
        utxo: {
          btcUtxos: (address: string) => btcApiRequestJson(`/address/${encodeURIComponent(address)}/utxo`, {}, 5000),
          btcFeeRate: (timeoutMs: unknown) => fetchBtcFeeRateSatVb(timeoutMs),
          pearlUtxos: (address: string) => pearlBlockbookRequest(`/api/v2/utxo/${encodeURIComponent(address)}?confirmed=false`),
          pearlFeeRate: () => pearlBlockbookRequest('/api/v2/estimatefee/2')
        },
        fallbacks: DEFAULT_GAS_BUFFERS,
        evmChains: EVM_CHAINS
      }) as GasServiceLike;
      return _gasService;
    }

    async function estimateLiveNativeGasAsync({
      wallet = null,
      chain,
      kind = 'transfer',
      fromToken = null,
      toToken = null,
      quoteData = null,
      isNewSolAta = null
    }: {
      wallet?: Record<string, unknown> | null;
      chain?: string;
      kind?: string;
      fromToken?: string | null;
      toToken?: string | null;
      quoteData?: Record<string, unknown> | null;
      isNewSolAta?: boolean | null;
    } = {}): Promise<unknown> {
      const chainKey = String(chain || '').toLowerCase();
      const mode = kind === 'dex_swap' ? 'dex_swap' : 'transfer';
      const service = getGasService();
      const shared = getChainsShared();
      if (!service) return shared.fallbackGasEstimate(chainKey, mode, DEFAULT_GAS_BUFFERS);
      try {
        return await service.estimateLiveNativeGas({
          account: shared.buildGasAccountView(wallet, Boolean(EVM_CHAINS[chainKey]), getEthersLib() as never),
          chain: chainKey,
          kind: mode,
          fromToken,
          toToken,
          quoteData,
          isNewSolAta
        });
      } catch (_) {
        return shared.fallbackGasEstimate(chainKey, mode, DEFAULT_GAS_BUFFERS);
      }
    }

    async function estimateDestDexGasAsync({
      chainKey,
      wallet = null,
      isNewSolAta = false
    }: {
      chainKey?: string;
      wallet?: Record<string, unknown> | null;
      isNewSolAta?: boolean;
    } = {}): Promise<unknown> {
      const ck = String(chainKey || '').trim().toLowerCase();
      const service = getGasService();
      const shared = getChainsShared();
      if (!service) return shared.fallbackDestDexGasEstimate(ck, isNewSolAta, DEFAULT_GAS_BUFFERS);
      try {
        return await service.estimateDestDexGas({
          chainKey: ck,
          account: shared.buildGasAccountView(wallet, Boolean(EVM_CHAINS[ck]), getEthersLib() as never),
          isNewSolAta
        });
      } catch (_) {
        return shared.fallbackDestDexGasEstimate(ck, isNewSolAta, DEFAULT_GAS_BUFFERS);
      }
    }
  return { _gasModules, _gasModulesWarned, getGasModules, _gasService, getGasService, estimateLiveNativeGasAsync, estimateDestDexGasAsync };
}
