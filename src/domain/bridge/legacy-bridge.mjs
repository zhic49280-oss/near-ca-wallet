// 过渡期桥接（迁移用，删除 src/parts 后一并删除）。
// 旧分片（src/parts/chain-contracts/*.part.js）是拼接出来的经典脚本，无法 import ESM；
// 在旧分片彻底删除前，由 Domain 模块出口把执行用例发布到独立命名空间 globalThis.NearCAExecution，
// 供旧分片的薄 delegate 调用。只发布函数/常量引用，绝不发布钱包、私钥或状态。
// 过渡期还发布两处「唯一实现」给旧分片复用（删除 src/parts 后一并删除）：
// - bytes：Chains 的字节/编码纯函数（src/chains/utils/bytes.mjs）
// - solana / bitcoin / pearl：Chains 的链适配（RPC/账户整形/签名位/PDA/节点客户端/费率，src/chains/*/index.mjs）
// - earnMetrics：Domain 的 APY/年化纯计算（src/domain/earn/metrics.mjs）
import * as chainsBytes from '../../chains/utils/bytes.mjs';
import * as solanaChains from '../../chains/solana/index.mjs';
import * as bitcoinChains from '../../chains/bitcoin/index.mjs';
import * as pearlChains from '../../chains/pearl/index.mjs';
import * as earnMetrics from '../earn/metrics.mjs';

export const EXECUTION_BRIDGE_KEY = 'NearCAExecution';

export function publishExecutionBridge(name, api) {
  if (!name || !api) return null;
  const host = typeof globalThis !== 'undefined' ? globalThis : null;
  if (!host) return null;
  if (!host[EXECUTION_BRIDGE_KEY] || typeof host[EXECUTION_BRIDGE_KEY] !== 'object') {
    host[EXECUTION_BRIDGE_KEY] = {};
  }
  host[EXECUTION_BRIDGE_KEY][name] = api;
  return api;
}

export function getExecutionBridge(name) {
  const host = typeof globalThis !== 'undefined' ? globalThis : null;
  const bridge = host ? host[EXECUTION_BRIDGE_KEY] : null;
  return bridge && name ? (bridge[name] || null) : (bridge || null);
}

// 旧分片（经典脚本）在浏览器里通过 globalThis.NearCAExecution.bytes / .earnMetrics 取到同一实现；
// Node 旧测试走 运行期 require 直接加载 ESM，不依赖这里的发布。
publishExecutionBridge('bytes', chainsBytes);
publishExecutionBridge('solana', solanaChains);
publishExecutionBridge('bitcoin', bitcoinChains);
publishExecutionBridge('pearl', pearlChains);
publishExecutionBridge('earnMetrics', earnMetrics);
