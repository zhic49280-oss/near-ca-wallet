// Chains 层 · EVM 发送适配器：把 call.ts / transfer.ts 的真实构建、签名、广播能力
// 收敛成一个可注入的 ChainAdapter（发送扩展），供 Domain 用例只依赖接口、不 import 本层实现。
// 依赖规则：ethers / RPC 执行器 / 回执查询 / 不透明签名能力全部由调用方注入；
// 本模块不 import UI / Domain / 旧全局，也不产生假签名或假哈希。
// 签名能力（capability）已在旧层/Chains 边界解析，适配器只持有 signer 闭包，不持有 wallet 或私钥。
import {
  EVM_APPROVAL_LOCAL_BUFFER_BPS,
  EVM_APPROVAL_MPC_BUFFER_BPS,
  needsErc20Approval,
  planEvmApproval,
  readErc20Allowance,
  sendEvmCalldata,
  sendEvmCallSteps,
  type EvmApprovalPlan,
  type EvmCallStepsResult,
  type EvmCallStepInput,
  type SendEvmCalldataParams
} from './call.ts';
import {
  EVM_LOCAL_ESTIMATE_BUFFER_BPS,
  EVM_MPC_ESTIMATE_BUFFER_BPS
} from './signer.ts';
import {
  EvmTransferError,
  encodeErc20TransferData,
  isNativeEvmToken,
  isValidEvmAddress,
  sendEvmTransfer,
  type EthersLib,
  type EvmAmountInput,
  type EvmProviderRunner,
  type EvmReceiptLike,
  type EvmTransferResult,
  type EvmTxSignerLike
} from './transfer.ts';

/** 注入的签名能力（Chains 边界解析后的不透明对象：mode + signer + 地址 + buffer）。 */
export interface EvmSignerCapabilityLike {
  mode?: string;
  signer?: EvmTxSignerLike | null;
  fromAddress?: string;
  bufferBps?: number | null;
}

/** 适配器暴露给 Domain 的端口（看不到 ethers / signer / wallet / 私钥）。 */
export interface EvmCallAdapter {
  chain: string;
  chainId?: EvmAmountInput | null;
  explorerBase: string;
  mode: 'local' | 'mpc';
  fromAddress: string;
  bufferBps: number;
  buffers: {
    localEstimateBps: number;
    mpcEstimateBps: number;
    approvalLocalBps: number;
    approvalMpcBps: number;
  };
  error: (code: string, message?: string, extra?: Record<string, unknown>) => EvmTransferError;
  validateAddress: (address: unknown) => boolean;
  isNativeToken: (tokenContract?: unknown) => boolean;
  encodeTransferData: (params: { to: string; amountRaw: EvmAmountInput }) => string;
  needsApproval: (params: {
    approvalToken?: string | null;
    spender?: string | null;
    approvalAmount?: EvmAmountInput | null;
  }) => boolean;
  readAllowance: (params?: { tokenAddress?: string | null; owner?: string | null; spender?: string | null }) => Promise<bigint>;
  planApproval: (params: {
    tokenAddress?: string | null;
    spender?: string | null;
    amountRaw?: EvmAmountInput;
    currentAllowance?: EvmAmountInput | null;
  }) => EvmApprovalPlan;
  sendCall: (params?: SendEvmCalldataParams) => Promise<EvmTransferResult>;
  sendTransfer: (params?: Partial<SendEvmCalldataParams>) => Promise<EvmTransferResult>;
  sendSteps: (params?: {
    steps?: EvmCallStepInput[] | null;
    bufferBps?: EvmAmountInput;
    timeoutMs?: number;
    pollMs?: number;
    sleep?: (ms: number) => Promise<unknown>;
  }) => Promise<EvmCallStepsResult>;
}

/**
 * 创建 EVM 发送适配器（ChainAdapter 的发送扩展）。
 * 调用方（070-evm 桥接）传入 Chains 边界解析好的 opaque capability：
 * { mode, signer(address+signTransaction), fromAddress, bufferBps }。
 * Domain 只拿到本对象暴露的端口方法，看不到 ethers / signer / wallet / 私钥。
 */
export function createEvmCallAdapter({
  ethers,
  capability,
  chainKey = '',
  chainId,
  explorerBase = '',
  runWithProvider,
  getReceipt,
  timeoutMs = 45000,
  pollMs = 1800,
  sleep
}: {
  ethers?: EthersLib | null;
  capability?: EvmSignerCapabilityLike | null;
  chainKey?: string;
  chainId?: EvmAmountInput | null;
  explorerBase?: string;
  runWithProvider?: EvmProviderRunner | null;
  getReceipt?: ((txHash: string) => Promise<EvmReceiptLike | null>) | null;
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
} = {}): EvmCallAdapter {
  if (!ethers || typeof ethers.Interface !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  }
  if (!capability || !capability.signer || typeof capability.signer.signTransaction !== 'function') {
    throw new EvmTransferError('EVM_SIGNER_REQUIRED', 'A real EVM signer capability is required');
  }
  const mode: 'local' | 'mpc' = capability.mode === 'mpc' ? 'mpc' : 'local';
  const fromAddress = String(capability.fromAddress || capability.signer.address || '').trim();
  const bufferBps = capability.bufferBps !== undefined && capability.bufferBps !== null
    ? capability.bufferBps
    : (mode === 'mpc' ? EVM_MPC_ESTIMATE_BUFFER_BPS : EVM_LOCAL_ESTIMATE_BUFFER_BPS);
  const key = String(chainKey || '').toLowerCase();
  const base = { ethers, chainKey: key, chainId, explorerBase, fromAddress, signer: capability.signer };
  const call = (params: SendEvmCalldataParams = {}) => sendEvmCalldata({
    ...base,
    runWithProvider,
    getReceipt,
    timeoutMs,
    pollMs,
    sleep,
    ...params
  });
  const adapter: EvmCallAdapter = {
    chain: key,
    chainId,
    explorerBase,
    mode,
    fromAddress,
    bufferBps,
    buffers: Object.freeze({
      localEstimateBps: EVM_LOCAL_ESTIMATE_BUFFER_BPS,
      mpcEstimateBps: EVM_MPC_ESTIMATE_BUFFER_BPS,
      approvalLocalBps: EVM_APPROVAL_LOCAL_BUFFER_BPS,
      approvalMpcBps: EVM_APPROVAL_MPC_BUFFER_BPS
    }),
    error: (code: string, message?: string, extra?: Record<string, unknown>) => new EvmTransferError(code, message, extra),
    validateAddress: (address: unknown) => isValidEvmAddress(address),
    isNativeToken: (tokenContract?: unknown) => isNativeEvmToken(tokenContract),
    encodeTransferData: ({ to, amountRaw }) => encodeErc20TransferData({ ethers, to, amountRaw }),
    needsApproval: (params) => needsErc20Approval(params),
    // owner 固定为本次发送的 fromAddress，Domain 不需要也不应该自己拼 owner。
    readAllowance: ({ tokenAddress, owner = fromAddress, spender }: { tokenAddress?: string | null; owner?: string | null; spender?: string | null } = {}) => readErc20Allowance({
      ethers,
      runWithProvider,
      tokenAddress,
      owner,
      spender
    }),
    planApproval: ({ tokenAddress, spender, amountRaw, currentAllowance }) => planEvmApproval({
      ethers,
      tokenAddress,
      spender,
      amountRaw,
      currentAllowance
    }),
    sendCall: call,
    sendTransfer: (params: Partial<SendEvmCalldataParams> = {}) => sendEvmTransfer({
      ...base,
      runWithProvider,
      getReceipt,
      timeoutMs,
      pollMs,
      sleep,
      ...params
    }),
    // 批量步骤：每步的 runWithProvider / getReceipt / chainKey / chainId 由 Domain 预先解析后随步骤传入。
    sendSteps: ({ steps, bufferBps: stepsBufferBps, timeoutMs: stepTimeoutMs, pollMs: stepPollMs, sleep: stepSleep }: {
      steps?: EvmCallStepInput[] | null;
      bufferBps?: EvmAmountInput;
      timeoutMs?: number;
      pollMs?: number;
      sleep?: (ms: number) => Promise<unknown>;
    } = {}) => sendEvmCallSteps({
      steps,
      ethers,
      signer: capability.signer,
      fromAddress,
      chainKey: key,
      chainId,
      explorerBase,
      bufferBps: stepsBufferBps !== undefined ? stepsBufferBps : bufferBps,
      runWithProvider,
      getReceipt,
      timeoutMs: stepTimeoutMs !== undefined ? stepTimeoutMs : timeoutMs,
      pollMs: stepPollMs !== undefined ? stepPollMs : pollMs,
      sleep: stepSleep !== undefined ? stepSleep : sleep
    })
  };
  return Object.freeze(adapter);
}
