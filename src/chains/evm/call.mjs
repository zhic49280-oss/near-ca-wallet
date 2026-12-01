// Chains 层 · EVM 通用合约调用：任意 calldata、ERC-20 approve 计划、批量步骤。
// 依赖规则：ethers / RPC 执行器 / 回执查询 / 签名器全部由调用方注入；不 import UI / Domain / 旧全局。
// 不产生假签名或假哈希：签名器与广播必须由调用方真实注入。
import {
  EVM_NATIVE_TOKEN_SENTINEL,
  EvmTransferError,
  isValidEvmAddress,
  sendEvmTransfer
} from './transfer.mjs';

export const EVM_APPROVE_ABI = Object.freeze(['function approve(address spender, uint256 amount) returns (bool)']);
export const EVM_ALLOWANCE_ABI = Object.freeze([
  'function allowance(address owner, address spender) view returns (uint256)'
]);
/** 旧层行为：以下代币从非 0 额度改额度前必须先 approve(0)，否则交易会 revert。 */
export const EVM_ZERO_RESET_APPROVE_TOKENS = Object.freeze(['0xdac17f958d2ee523a2206206994597c13d831ec7']);
/** approve 步骤的 gas 估算放大：本地路径沿用 ethers 默认（10,000 = 不放大），MPC 路径沿用 12.5%。 */
export const EVM_APPROVAL_LOCAL_BUFFER_BPS = 10000;
export const EVM_APPROVAL_MPC_BUFFER_BPS = 12500;

function requireEthers(ethers) {
  if (!ethers || typeof ethers.Interface !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  }
}

function toUint256(amountRaw, code, message) {
  try {
    return BigInt(amountRaw);
  } catch (_) {
    throw new EvmTransferError(code, message);
  }
}

/** 只有非原生代币 + 有 spender + 有额度时才需要授权（与旧层条件一致）。 */
export function needsErc20Approval({ approvalToken = null, spender = null, approvalAmount = null } = {}) {
  if (!approvalToken || !spender) return false;
  if (approvalAmount === null || approvalAmount === undefined || approvalAmount === '') return false;
  return String(approvalToken).trim().toLowerCase() !== EVM_NATIVE_TOKEN_SENTINEL;
}

/** ERC-20 approve(spender, amount) calldata；amountRaw 允许 '0'（USDT 归零授权）。 */
export function encodeErc20ApproveData({ ethers, spender, amountRaw = '0' } = {}) {
  requireEthers(ethers);
  if (!isValidEvmAddress(spender)) {
    throw new EvmTransferError('EVM_SPENDER_INVALID', 'Invalid ERC-20 spender address');
  }
  const amount = toUint256(amountRaw, 'EVM_APPROVAL_AMOUNT_INVALID', 'Invalid ERC-20 approve amount');
  if (amount < 0n) throw new EvmTransferError('EVM_APPROVAL_AMOUNT_INVALID', 'ERC-20 approve amount cannot be negative');
  const iface = new ethers.Interface([...EVM_APPROVE_ABI]);
  return iface.encodeFunctionData('approve', [String(spender).trim(), amount]);
}

/** 读取 ERC-20 allowance（BigInt）。owner / spender 必须是合法地址。 */
export async function readErc20Allowance({ ethers, runWithProvider, tokenAddress, owner, spender } = {}) {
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
  return runWithProvider(async (provider) => {
    const erc20 = new ethers.Contract(String(tokenAddress).trim(), [...EVM_ALLOWANCE_ABI], provider);
    const allowance = await erc20.allowance(String(owner).trim(), String(spender).trim());
    return BigInt(allowance || 0);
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
} = {}) {
  requireEthers(ethers);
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
  const steps = [];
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

function assertCalldata(data) {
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
export function flattenEvmCallSteps(steps = []) {
  const queue = [];
  for (const step of Array.isArray(steps) ? steps : []) {
    if (step && Array.isArray(step.items) && step.items.length > 0) {
      for (const item of step.items) {
        const itemData = item && item.data ? item.data : item;
        if (itemData && itemData.to && itemData.data) queue.push(itemData);
      }
    } else if (step && step.to && step.data) {
      queue.push(step);
    }
  }
  return queue;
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
} = {}) {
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
} = {}) {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new EvmTransferError('EVM_STEPS_REQUIRED', 'At least one EVM call step is required');
  }
  const results = [];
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
    }).catch((err) => {
      if (err && typeof err === 'object' && err.stepIndex === undefined) err.stepIndex = index;
      if (err && typeof err === 'object' && !err.stage) err.stage = 'main';
      throw err;
    });
    results.push({ ...result, purpose: step.purpose || null });
  }
  return { results, last: results[results.length - 1] };
}
