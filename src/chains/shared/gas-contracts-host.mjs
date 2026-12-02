// Chains 层 · 旧分片 src/parts/chain-contracts/135-live-gas-estimator 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as gasEstimatorModule from '../gas/index.mjs';
import { loadSrcModule } from '../../infra/src-loader.mjs';

export function createGasContractsHost(opts, peers) {
  const { rt } = opts || {};
  const { getChainsShared, EVM_CHAINS, DEFAULT_GAS_BUFFERS, getEthersLib } = rt;
  const callSolanaRpc = (...args) => peers.callSolanaRpc(...args);
  const callEvmRpc = (...args) => peers.callEvmRpc(...args);
  const nearRpcPostAsync = (...args) => peers.nearRpcPostAsync(...args);
  const viewNearContractCall = (...args) => peers.viewNearContractCall(...args);
  const btcApiRequestJson = (...args) => peers.btcApiRequestJson(...args);
  const fetchBtcFeeRateSatVb = (...args) => peers.fetchBtcFeeRateSatVb(...args);
  const pearlBlockbookRequest = (...args) => peers.pearlBlockbookRequest(...args);
    // ==================== Live Native Gas & Exact MAX Sweep Estimator（薄 delegate） ====================
    let _gasModules = null;
    let _gasModulesWarned = false;
    function getGasModules() {
      if (_gasModules) return _gasModules;
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.gas) || null;
      const plan = bridge || loadSrcModule('./domain/amounts/gas-plan.mjs');
      const service = bridge || loadSrcModule('./domain/amounts/gas-estimate-service.mjs');
      const estimator = bridge || gasEstimatorModule;
      if (!plan || !service || !estimator) {
        if (!_gasModulesWarned) {
          _gasModulesWarned = true;
          console.warn('[legacy] Gas bridge unavailable (NearCAExecution.gas / src/domain/amounts / src/chains/gas); estimates fall back to static buffers (isLive=false)');
        }
        return null;
      }
      _gasModules = { plan, service, estimator };
      return _gasModules;
    }

    let _gasService = null;
    function getGasService() {
      if (_gasService) return _gasService;
      const modules = getGasModules();
      if (!modules) return null;
      _gasService = getChainsShared().createGasEstimationBridgeRunner({
        modules,
        rpc: {
          solanaCall: (method, params, timeoutMs) => callSolanaRpc(method, params, timeoutMs),
          evmCall: (chainKey, payload, timeoutMs) => callEvmRpc(chainKey, payload, timeoutMs),
          nearPost: (payload, timeoutMs) => nearRpcPostAsync(payload, timeoutMs),
          viewNear: (contractId, methodName, args) => viewNearContractCall(contractId, methodName, args)
        },
        utxo: {
          btcUtxos: (address) => btcApiRequestJson(`/address/${encodeURIComponent(address)}/utxo`, {}, 5000),
          btcFeeRate: (timeoutMs) => fetchBtcFeeRateSatVb(timeoutMs),
          pearlUtxos: (address) => pearlBlockbookRequest(`/api/v2/utxo/${encodeURIComponent(address)}?confirmed=false`),
          pearlFeeRate: () => pearlBlockbookRequest('/api/v2/estimatefee/2')
        },
        fallbacks: DEFAULT_GAS_BUFFERS,
        evmChains: EVM_CHAINS
      });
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
    } = {}) {
      const chainKey = String(chain || '').toLowerCase();
      const mode = kind === 'dex_swap' ? 'dex_swap' : 'transfer';
      const service = getGasService();
      const shared = getChainsShared();
      if (!service) return shared.fallbackGasEstimate(chainKey, mode, DEFAULT_GAS_BUFFERS);
      try {
        return await service.estimateLiveNativeGas({
          account: shared.buildGasAccountView(wallet, Boolean(EVM_CHAINS[chainKey]), getEthersLib()),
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

    async function estimateDestDexGasAsync({ chainKey, wallet = null, isNewSolAta = false } = {}) {
      const ck = String(chainKey || '').trim().toLowerCase();
      const service = getGasService();
      const shared = getChainsShared();
      if (!service) return shared.fallbackDestDexGasEstimate(ck, isNewSolAta, DEFAULT_GAS_BUFFERS);
      try {
        return await service.estimateDestDexGas({
          chainKey: ck,
          account: shared.buildGasAccountView(wallet, Boolean(EVM_CHAINS[ck]), getEthersLib()),
          isNewSolAta
        });
      } catch (_) {
        return shared.fallbackDestDexGasEstimate(ck, isNewSolAta, DEFAULT_GAS_BUFFERS);
      }
    }
  return { _gasModules, _gasModulesWarned, getGasModules, _gasService, getGasService, estimateLiveNativeGasAsync, estimateDestDexGasAsync };
}
