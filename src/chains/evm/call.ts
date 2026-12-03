// Chains 层 · EVM 通用合约调用：任意 calldata、ERC-20 approve 计划、批量步骤。
// 依赖规则：ethers / RPC 执行器 / 回执查询 / 签名器全部由调用方注入；不 import UI / Domain / 旧全局。
// 不产生假签名或假哈希：签名器与广播必须由调用方真实注入。
import {
  EVM_NATIVE_TOKEN_SENTINEL,
  EvmTransferError,
  isValidEvmAddress,
  sendEvmTransfer,
  type EthersLib,
  type EvmAmountInput,
  type EvmProviderRunner,
  type EvmReceiptLike,
  type EvmTransferResult,
  type EvmTxSignerLike
} from './transfer.ts';
import { encodeErc20ApproveCalldata } from './erc20.ts';

export { EVM_APPROVE_ABI } from './erc20.ts';
export const EVM_ALLOWANCE_ABI: ReadonlyArray<string> = Object.freeze([
  'function allowance(address owner, address spender) view returns (uint256)'
]);
/** 旧层行为：以下代币从非 0 额度改额度前必须先 approve(0)，否则交易会 revert。 */
export const EVM_ZERO_RESET_APPROVE_TOKENS: ReadonlyArray<string> = Object.freeze(['0xdac17f958d2ee523a2206206994597c13d831ec7']);
/** approve 步骤的 gas 估算放大：本地路径沿用 ethers 默认（10,000 = 不放大），MPC 路径沿用 12.5%。 */
export const EVM_APPROVAL_LOCAL_BUFFER_BPS = 10000;
export const EVM_APPROVAL_MPC_BUFFER_BPS = 12500;

/** 注入的 ethers 表面：只声明 Contract 构造器（其余由调用方注入完整库）。 */
export interface EvmContractEthersLib extends EthersLib {
  Contract?: new (
    address: string,
    abi: readonly string[],
    provider: unknown
  ) => { allowance(owner: string, spender: string): Promise<unknown> };
}

/** approve 计划里的单步调用。 */
export interface EvmApprovalStep {
  to: string;
  data: string;
  value: string;
  purpose: 'approve' | 'approve-reset';
}

/** approve 计划结果（needed=false 时 steps 为空数组）。 */
export interface EvmApprovalPlan {
  needed: boolean;
  allowance: bigint;
  required: bigint;
  steps: EvmApprovalStep[];
}

/** 批量步骤里的单条可执行调用（flattenEvmCallSteps 的输出）。 */
export interface EvmCallQueueItem {
  to: string;
  data: string;
  value?: string;
  purpose?: string | null;
  [field: string]: unknown;
}

/** 批量步骤输入：可能是 { items: [...] } 包裹形态，也可能直接是 { to, data }。 */
export interface EvmCallStepInput {
  to?: string;
  data?: string;
  value?: string | null;
  gas?: EvmAmountInput | null;
  gasLimit?: EvmAmountInput | null;
  gasPriceWei?: EvmAmountInput | null;
  bufferBps?: EvmAmountInput;
  chainKey?: string;
  chainId?: EvmAmountInput | null;
  explorerBase?: string;
  purpose?: string | null;
  items?: unknown[];
  runWithProvider?: EvmProviderRunner | null;
  getReceipt?: ((txHash: string) => Promise<EvmReceiptLike | null>) | null;
  [field: string]: unknown;
}

/** 批量发送结果：逐步结果 + 最后一步。 */
export interface EvmCallStepsResult {
  results: Array<EvmTransferResult & { purpose: string | null }>;
  last: (EvmTransferResult & { purpose: string | null }) | undefined;
}

function requireEthers(ethers: EthersLib | null | undefined): void {
  if (!ethers || typeof ethers.Interface !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  }
}

function toUint256(amountRaw: unknown, code: string, message: string): bigint {
  try {
    return BigInt(amountRaw as EvmAmountInput);
  } catch (_) {
    throw new EvmTransferError(code, message);
  }
}

/** 只有非原生代币 + 有 spender + 有额度时才需要授权（与旧层条件一致）。 */
export function needsErc20Approval({
  approvalToken = null,
  spender = null,
  approvalAmount = null
}: {
  approvalToken?: string | null;
  spender?: string | null;
  approvalAmount?: EvmAmountInput | null;
} = {}): boolean {
  if (!approvalToken || !spender) return false;
  if (approvalAmount === null || approvalAmount === undefined || approvalAmount === '') return false;
  return String(approvalToken).trim().toLowerCase() !== EVM_NATIVE_TOKEN_SENTINEL;
}

/**
 * ERC-20 approve(spender, amount) calldata；amountRaw 允许 '0'（USDT 归零授权）。
 * 编码唯一实现在 ./erc20.ts（不再依赖 ethers）；ethers 参数保留只为兼容既有调用点。
 */
export function encodeErc20ApproveData({
  ethers,
  spender,
  amountRaw = '0'
}: {
  ethers?: EthersLib | null;
  spender?: unknown;
  amountRaw?: EvmAmountInput;
} = {}): string {
  void ethers;
  return encodeErc20ApproveCalldata({ spender, amountRaw });
}

/** 读取 ERC-20 allowance（BigInt）。owner / spender 必须是合法地址。 */
export async function readErc20Allowance({
  ethers,
  runWithProvider,
  tokenAddress,
  owner,
  spender
}: {
  ethers?: EvmContractEthersLib | null;
  runWithProvider?: EvmProviderRunner | null;
  tokenAddress?: string | null;
  owner?: string | null;
  spender?: string | null;
} = {}): Promise<bigint> {
  requireEthers(ethers);
  if (typeof runWithProvider !== 'function') {
    throw new EvmTransferError('EVM_PROVIDER_REQUIRED', 'runWithProvider is required');
  }
  if (!isValidEvmAddress(tokenAddress)) {
    throw new EvmTransferError('EVM_TOKEN_ADDRESS_INVALID', 'Invalid ERC-20 token address');
  }
  if (!isValidEvmAddress(owner) || !isValidEvmAddress(spender)) {
    throw new EvmTransferError('EVM_APPROVAL_OWNER_INVALID', 'Invalid ERC-20 allowance owner/spender');
  }
  const contractCtor = (ethers as EvmContractEthersLib).Contract;
  if (typeof contractCtor !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  }
  return runWithProvider(async (provider) => {
    const erc20 = new contractCtor(String(tokenAddress).trim(), [...EVM_ALLOWANCE_ABI], provider);
    const allowance = await erc20.allowance(String(owner).trim(), String(spender).trim());
    return BigInt((allowance || 0) as EvmAmountInput);
  });
}

/**
 * 生成 approve 步骤（纯函数，不触网）：
 * - 现有额度已足够 → { needed: false, steps: [] }；
 * - USDT 等归零代币且现有额度 > 0 → 先 approve(0)，再 approve(amount)；
 * - 其余情况只有一步 approve(amount)。
 */
export function planEvmApproval({
  ethers,
  tokenAddress,
  spender = null,
  amountRaw,
  currentAllowance = 0n,
  zeroResetTokens = EVM_ZERO_RESET_APPROVE_TOKENS
}: {
  ethers?: EthersLib | null;
  tokenAddress?: string | null;
  spender?: string | null;
  amountRaw?: EvmAmountInput;
  currentAllowance?: EvmAmountInput | null;
  zeroResetTokens?: ReadonlyArray<string>;
} = {}): EvmApprovalPlan {
  void ethers;
  if (!isValidEvmAddress(tokenAddress)) {
    throw new EvmTransferError('EVM_TOKEN_ADDRESS_INVALID', 'Invalid ERC-20 token address');
  }
  const required = toUint256(amountRaw, 'EVM_APPROVAL_AMOUNT_INVALID', 'Invalid ERC-20 approve amount');
  if (required <= 0n) {
    throw new EvmTransferError('EVM_APPROVAL_AMOUNT_TOO_SMALL', 'ERC-20 approve amount must be positive');
  }
  const current = BigInt(currentAllowance || 0);
  if (current >= required) return { needed: false, allowance: current, required, steps: [] };
  const token = String(tokenAddress).trim();
  const steps: EvmApprovalStep[] = [];
  const zeroReset = new Set(zeroResetTokens.map((addr) => String(addr).toLowerCase()));
  if (current > 0n && zeroReset.has(token.toLowerCase())) {
    steps.push({
      to: token,
      data: encodeErc20ApproveData({ ethers, spender, amountRaw: '0' }),
      value: '0',
      purpose: 'approve-reset'
    });
  }
  steps.push({
    to: token,
    data: encodeErc20ApproveData({ ethers, spender, amountRaw: required.toString() }),
    value: '0',
    purpose: 'approve'
  });
  return { needed: true, allowance: current, required, steps };
}

function assertCalldata(data: unknown): void {
  if (typeof data !== 'string' || !/^0x[0-9a-fA-F]*$/.test(data)) {
    throw new EvmTransferError('EVM_CALLDATA_INVALID', 'EVM calldata must be 0x-prefixed hex');
  }
}

/**
 * 把批量步骤扁平化成可执行调用队列（纯函数，不触网）：
 * - step.items[] 包裹形态：取 item.data（旧聚合器返回）或 item 本身；
 * - 直接 { to, data } 形态：原样入队；
 * 缺少 to/data 的条目直接丢弃（旧行为：不构建交易，也不伪造步骤）。
 */
export function flattenEvmCallSteps(steps: unknown = []): EvmCallQueueItem[] {
  const queue: EvmCallQueueItem[] = [];
  for (const step of (Array.isArray(steps) ? steps : []) as EvmCallStepInput[]) {
    if (step && Array.isArray(step.items) && step.items.length > 0) {
      for (const item of step.items) {
        // 旧行为逐字保留：`{ data: { to, data } }` 包裹形态取内层对象，其余取 item 本身。
        const raw = item as { data?: unknown } | null;
        const itemData = (raw && raw.data ? raw.data : item) as EvmCallQueueItem | string | null;
        if (itemData && typeof itemData === 'object' && itemData.to && itemData.data) queue.push(itemData);
      }
    } else if (step && step.to && step.data) {
      queue.push(step as EvmCallQueueItem);
    }
  }
  return queue;
}

/** sendEvmCalldata 入参（Domain 按旧行为决定 gas 字段）。 */
export interface SendEvmCalldataParams {
  ethers?: EthersLib | null;
  chainKey?: string;
  chainId?: EvmAmountInput | null;
  explorerBase?: string;
  fromAddress?: string | null;
  to?: string | null;
  data?: string;
  value?: EvmAmountInput;
  gasPriceWei?: EvmAmountInput | null;
  gasLimit?: EvmAmountInput | null;
  bufferBps?: EvmAmountInput;
  signer?: EvmTxSignerLike | null;
  runWithProvider?: EvmProviderRunner | null;
  getReceipt?: ((txHash: string) => Promise<EvmReceiptLike | null>) | null;
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
}

/**
 * 发送任意 EVM 合约调用（原生/ERC-20 之外的 Swap、Staking、DApp 通用路径）。
 * gasPriceWei / gasLimit / bufferBps 由调用方（Domain）按旧行为决定。
 */
export async function sendEvmCalldata({
  ethers,
  chainKey = '',
  chainId,
  explorerBase = '',
  fromAddress,
  to = null,
  data = '0x',
  value = '0',
  gasPriceWei = null,
  gasLimit = null,
  bufferBps = 12000,
  signer,
  runWithProvider,
  getReceipt,
  timeoutMs,
  pollMs,
  sleep
}: SendEvmCalldataParams = {}): Promise<EvmTransferResult> {
  requireEthers(ethers);
  assertCalldata(data);
  if (to && !isValidEvmAddress(to)) {
    throw new EvmTransferError('EVM_TO_INVALID', 'Invalid EVM recipient address');
  }
  return sendEvmTransfer({
    ethers,
    chainKey,
    chainId,
    explorerBase,
    fromAddress,
    to,
    data,
    value,
    gasPriceWei,
    gasLimit,
    bufferBps,
    signer,
    runWithProvider,
    getReceipt,
    timeoutMs,
    pollMs,
    sleep
  });
}

/**
 * 批量步骤：严格按顺序逐笔发送，每笔都必须拿到成功回执后才进入下一步。
 * 任何一步失败立即中断（不会带着未完成的授权继续下一步）。
 */
export async function sendEvmCallSteps({
  steps,
  ethers,
  signer,
  fromAddress,
  chainKey = '',
  chainId,
  explorerBase = '',
  gasPriceWei = null,
  bufferBps = 12000,
  runWithProvider,
  getReceipt,
  timeoutMs,
  pollMs,
  sleep
}: {
  steps?: EvmCallStepInput[] | null;
  ethers?: EthersLib | null;
  signer?: EvmTxSignerLike | null;
  fromAddress?: string | null;
  chainKey?: string;
  chainId?: EvmAmountInput | null;
  explorerBase?: string;
  gasPriceWei?: EvmAmountInput | null;
  bufferBps?: EvmAmountInput;
  runWithProvider?: EvmProviderRunner | null;
  getReceipt?: ((txHash: string) => Promise<EvmReceiptLike | null>) | null;
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
} = {}): Promise<EvmCallStepsResult> {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new EvmTransferError('EVM_STEPS_REQUIRED', 'At least one EVM call step is required');
  }
  const results: Array<EvmTransferResult & { purpose: string | null }> = [];
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (!step || !isValidEvmAddress(step.to) || !step.data) {
      throw new EvmTransferError('EVM_STEP_INVALID', 'EVM call step requires a valid to and data', { stepIndex: index });
    }
    // 每一步可用自己的 RPC 执行器 / 回执查询（跨链 batch）；缺省沿用调用方注入的初始链能力。
    const stepRunWithProvider = typeof step.runWithProvider === 'function' ? step.runWithProvider : runWithProvider;
    const stepGetReceipt = typeof step.getReceipt === 'function' ? step.getReceipt : getReceipt;
    const result = await sendEvmCalldata({
      ethers,
      signer,
      fromAddress,
      chainKey: step.chainKey || chainKey,
      chainId: step.chainId !== undefined ? step.chainId : chainId,
      explorerBase: step.explorerBase || explorerBase,
      to: step.to,
      data: step.data,
      value: step.value !== undefined && step.value !== null ? step.value : '0',
      gasPriceWei: step.gasPriceWei !== undefined ? step.gasPriceWei : gasPriceWei,
      gasLimit: step.gasLimit !== undefined && step.gasLimit !== null ? step.gasLimit : null,
      bufferBps: step.bufferBps !== undefined ? step.bufferBps : bufferBps,
      runWithProvider: stepRunWithProvider,
      getReceipt: stepGetReceipt,
      timeoutMs,
      pollMs,
      sleep
    }).catch((err: unknown) => {
      if (err && typeof err === 'object' && (err as { stepIndex?: unknown }).stepIndex === undefined) {
        (err as { stepIndex?: number }).stepIndex = index;
      }
      if (err && typeof err === 'object' && !(err as { stage?: unknown }).stage) {
        (err as { stage?: string }).stage = 'main';
      }
      throw err;
    });
    results.push({ ...result, purpose: step.purpose || null });
  }
  return { results, last: results[results.length - 1] };
}
