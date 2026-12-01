// Chains 层 · EVM Provider 运行时：静态网络 provider、节点级故障转移、回执查询端口。
// 依赖规则：ethers 与节点池（infra.createRpcPool）由调用方注入；本模块不 import UI / Domain / 旧全局。
// 失败语义：确定性执行错误（revert / 余额不足 / nonce）→ fatal（不冷却节点、不换节点）；
// 其余（超时/CORS/5xx）→ retry（冷却该节点并换下一个）。
import { fatal, retry, success } from '../../infra/rpc-pool.mjs';
import { EvmTransferError } from './transfer.mjs';
import { callEvmRpcMethod } from './rpc.mjs';

export const EVM_PROVIDER_COOLDOWN_MS = 90_000;

/** staticNetwork provider：避免每次请求重新探测 eth_chainId（旧行为一致）。 */
export function createEvmStaticProvider({ ethers, chainId, name = 'evm', rpcUrl } = {}) {
  if (!ethers || typeof ethers.JsonRpcProvider !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  }
  if (!rpcUrl) throw new EvmTransferError('EVM_RPC_ENDPOINTS_MISSING', 'EVM RPC url is required');
  const net = ethers.Network && typeof ethers.Network.from === 'function'
    ? ethers.Network.from({ name: String(name || 'evm').toLowerCase(), chainId: Number(chainId) })
    : Number(chainId);
  return new ethers.JsonRpcProvider(rpcUrl, net, { staticNetwork: true });
}

/** 确定性执行错误：重试其他节点不会有不同结果，必须原样抛给调用方。 */
export function isDeterministicEvmExecutionError(err) {
  if (!err) return false;
  const msg = String(err.shortMessage || err.message || '').toLowerCase();
  return Boolean(
    err.code === 'CALL_EXCEPTION' ||
      err.code === 'INSUFFICIENT_FUNDS' ||
      err.code === 'NONCE_EXPIRED' ||
      /reverted|insufficient funds|already known|nonce too low|invalid argument/i.test(msg)
  );
}

/**
 * 在节点池上跑一段需要 provider 的任务（getBalance / estimateGas / broadcast 等）。
 * task(provider, rpcUrl) 抛错时按确定性/网络错误分流。
 */
export async function runEvmWithProviderFailover({ pool, ethers, chainId, name = 'evm', task } = {}) {
  if (!pool || typeof pool.run !== 'function') {
    throw new EvmTransferError('EVM_RPC_POOL_REQUIRED', 'EVM RPC pool is required');
  }
  if (typeof task !== 'function') {
    throw new EvmTransferError('EVM_TASK_REQUIRED', 'EVM provider task is required');
  }
  return pool.run(async (rpcUrl) => {
    const provider = createEvmStaticProvider({ ethers, chainId, name, rpcUrl });
    try {
      return success(await task(provider, rpcUrl));
    } catch (err) {
      return isDeterministicEvmExecutionError(err) ? fatal(err) : retry(EVM_PROVIDER_COOLDOWN_MS, err);
    }
  });
}

/** 绑定到一条链的 provider 执行器：Domain/适配器只需要 (task) => Promise。 */
export function createEvmProviderRunner({ pool, ethers, chainId, name = 'evm' } = {}) {
  return (task) => runEvmWithProviderFailover({ pool, ethers, chainId, name, task });
}

/** 回执查询端口：绑定本链节点池，固定 5s 超时（与旧 getReceipt 行为一致）。 */
export function createEvmReceiptFetcher({ pool, send, timeoutMs = 5000 } = {}) {
  if (typeof send !== 'function') {
    throw new EvmTransferError('EVM_RPC_TRANSPORT_REQUIRED', 'rpc transport is required');
  }
  return (txHash) => callEvmRpcMethod({
    pool,
    send,
    method: 'eth_getTransactionReceipt',
    params: [txHash],
    timeoutMs,
    id: 'receipt'
  });
}
