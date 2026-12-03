// Chains 层 · ChainAdapter 契约
// 依赖规则：不得依赖 UI / Domain；适配器可以依赖 Infra。

export class ChainAdapterError extends Error {
  declare code: string;
  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'ChainAdapterError';
    this.code = code;
  }
}

/**
 * 最小适配器契约（过渡期）：链名 + sendTransfer。
 * 后续接入 buildTx/sign/broadcast 时在这里扩展，但 Domain 只依赖这个接口。
 */
export interface ChainAdapterContract {
  chain?: unknown;
  sendTransfer?: unknown;
}

export function assertChainAdapter<T extends ChainAdapterContract>(
  adapter: T | null | undefined,
  expectedChain = ''
): T {
  if (!adapter || typeof adapter !== 'object') {
    throw new ChainAdapterError('CHAIN_ADAPTER_REQUIRED', 'chain adapter is required');
  }
  if (!adapter.chain || typeof adapter.chain !== 'string') {
    throw new ChainAdapterError('CHAIN_ADAPTER_CHAIN_REQUIRED', 'chain adapter must declare chain');
  }
  if (expectedChain && adapter.chain !== expectedChain) {
    throw new ChainAdapterError('CHAIN_ADAPTER_MISMATCH', `expected ${expectedChain}, got ${adapter.chain}`);
  }
  if (typeof adapter.sendTransfer !== 'function') {
    throw new ChainAdapterError('CHAIN_ADAPTER_SEND_REQUIRED', 'chain adapter must implement sendTransfer');
  }
  return adapter;
}
