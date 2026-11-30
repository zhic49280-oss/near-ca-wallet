// Domain 层 · EVM 通用发送用例（Swap / Staking / WalletConnect / DApp / Earn 共用）。
// 依赖规则：只通过注入的 ChainAdapter（发送扩展 createEvmCallAdapter）使用链能力，
// 本模块不 import src/chains，也不接触 ethers / RPC / signer / wallet / 私钥；
// 适配器由旧层在 Chains 边界创建，签名能力与私钥始终留在 Chains 内部。
import { createEvmSendError } from './evm-send-error.mjs';

const EVM_ADAPTER_METHODS = [
  'sendCall',
  'sendSteps',
  'sendTransfer',
  'needsApproval',
  'readAllowance',
  'planApproval',
  'validateAddress',
  'isNativeToken',
  'encodeTransferData'
];

/** 只接受注入的适配器端口；缺适配器/签名能力必须显式拒绝，绝不伪造。 */
function requireEvmAdapter(adapter) {
  if (!adapter || typeof adapter.sendCall !== 'function') {
    throw createEvmSendError('EVM_SIGNER_REQUIRED', 'A real EVM signer capability is required');
  }
  const missing = EVM_ADAPTER_METHODS.filter((name) => typeof adapter[name] !== 'function');
  const buffers = adapter.buffers || {};
  const bufferValues = [buffers.localEstimateBps, buffers.mpcEstimateBps, buffers.approvalLocalBps, buffers.approvalMpcBps];
  const hasBuffers = bufferValues.every((value) => Number.isFinite(value));
  if (missing.length > 0 || !hasBuffers) {
    throw createEvmSendError('EVM_ADAPTER_INVALID', 'EVM send adapter is missing required ports', {
      missing,
      hasBuffers
    });
  }
  if (adapter.mode !== 'local' && adapter.mode !== 'mpc') {
    throw createEvmSendError('EVM_SIGN_MODE_INVALID', `Unsupported EVM sign mode: ${adapter.mode}`);
  }
  return adapter.mode;
}

/** 调用方可选覆盖超时/轮询/休眠；未给时不覆盖适配器默认值。 */
function timeoutOverrides({ timeoutMs, pollMs, sleep } = {}) {
  const out = {};
  if (timeoutMs !== undefined) out.timeoutMs = timeoutMs;
  if (pollMs !== undefined) out.pollMs = pollMs;
  if (sleep !== undefined) out.sleep = sleep;
  return out;
}

/**
 * 执行一次 EVM 合约调用（可带 ERC-20 前置授权）。
 * - 适配器：由旧层在 Chains 边界创建（createEvmCallAdapter），本层只调端口方法；
 * - 授权顺序：allowance 不足 →（USDT 先归零）approve(amount) → 复核 allowance → 主调用；
 * - 失败恢复：任一步失败立即中断，错误带 stage（approval/main）与真实 txHash，绝不带着未完成的授权继续。
 * 返回 { txHash, explorerUrl, receipt }，与旧 sendEvm*SignedTransaction 形状一致。
 */
export async function executeEvmContractCallOnChain({
  adapter,
  to = null,
  data = '0x',
  value = '0',
  approvalToken = null,
  spender = null,
  approvalAmount = null,
  gasPriceWei = null,
  gasLimit = null,
  timeoutMs,
  pollMs,
  sleep
} = {}) {
  const signerMode = requireEvmAdapter(adapter);
  const overrides = timeoutOverrides({ timeoutMs, pollMs, sleep });
  const approvalTxHashes = [];

  if (adapter.needsApproval({ approvalToken, spender, approvalAmount })) {
    const currentAllowance = await adapter.readAllowance({ tokenAddress: approvalToken, spender });
    const plan = adapter.planApproval({
      tokenAddress: approvalToken,
      spender,
      amountRaw: approvalAmount,
      currentAllowance
    });
    for (const step of plan.steps) {
      let approvalResult;
      try {
        approvalResult = await adapter.sendCall({
          to: step.to,
          data: step.data,
          value: '0',
          gasPriceWei: null,
          gasLimit: null,
          bufferBps: signerMode === 'mpc' ? adapter.buffers.approvalMpcBps : adapter.buffers.approvalLocalBps,
          ...overrides
        });
      } catch (err) {
        if (err && typeof err === 'object' && !err.stage) err.stage = 'approval';
        throw err;
      }
      approvalTxHashes.push(approvalResult.txHash);
      if (step.purpose !== 'approve') continue;
      // 授权回执成功不等于额度已生效（节点/索引延迟），必须真实复核后再发主调用。
      const confirmed = await adapter.readAllowance({ tokenAddress: approvalToken, spender });
      if (confirmed < plan.required) {
        throw createEvmSendError('EVM_APPROVAL_NOT_EFFECTIVE', 'Approval allowance not yet confirmed; please retry', {
          stage: 'approval',
          tokenAddress: String(approvalToken),
          spender: String(spender),
          requiredAllowance: plan.required.toString(),
          actualAllowance: confirmed.toString(),
          approvalTxHash: approvalTxHashes[approvalTxHashes.length - 1]
        });
      }
    }
  }

  // 旧行为：带 approvalToken 的主调用不套用调用方 gasPrice/gasLimit；MPC 未指定 gasPrice 时忽略 gasLimit。
  const hasApprovalToken = Boolean(approvalToken);
  const mainGasPriceWei = hasApprovalToken ? null : gasPriceWei;
  const mainGasLimit = signerMode === 'local'
    ? (hasApprovalToken ? null : gasLimit)
    : ((!hasApprovalToken && mainGasPriceWei !== null && mainGasPriceWei !== undefined) ? gasLimit : null);
  const mainBufferBps = signerMode === 'local'
    ? adapter.buffers.localEstimateBps
    : ((!hasApprovalToken && mainGasPriceWei !== null) ? adapter.buffers.localEstimateBps : adapter.bufferBps);

  try {
    const result = await adapter.sendCall({
      to,
      data,
      value,
      gasPriceWei: mainGasPriceWei,
      gasLimit: mainGasLimit,
      bufferBps: mainBufferBps,
      ...overrides
    });
    return { ...result, mode: signerMode, approvalTxHashes };
  } catch (err) {
    if (err && typeof err === 'object' && !err.stage) err.stage = 'main';
    throw err;
  }
}

/**
 * 批量步骤（Swap 聚合器 / 多步 DApp 交易）：按顺序执行，任一步失败立即中断。
 * resolveChain(chainId) 由旧层注入（EVM_CHAINS 配置属于调用方），返回 { chainKey, chainId, explorerBase }。
 * createChainDeps(resolvedStep) 必须为每一步提供绑定到该链的 { runWithProvider, getReceipt }；
 * 缺少该工厂时只允许单链 batch，跨链 batch 会显式拒绝（绝不把交易发到错误链）。
 */
export async function executeEvmStepsOnChain({
  adapter,
  steps = [],
  chainKey = '',
  chainId,
  resolveChain = null,
  createChainDeps = null,
  timeoutMs,
  pollMs,
  sleep
} = {}) {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw createEvmSendError('EVM_STEPS_REQUIRED', 'At least one EVM call step is required');
  }
  const signerMode = requireEvmAdapter(adapter);
  const initialChainKey = String(chainKey || adapter.chain || '').toLowerCase();
  const explicitInitialChainId = chainId !== undefined && chainId !== null && !Number.isNaN(Number(chainId))
    ? Number(chainId)
    : null;
  const initialChainId = explicitInitialChainId !== null
    ? explicitInitialChainId
    : ((adapter.chainId !== undefined && adapter.chainId !== null) ? Number(adapter.chainId) : null);
  const initialExplorerBase = adapter.explorerBase || '';
  const hasResolver = typeof resolveChain === 'function';
  const unsupportedChainError = (index, chainIdValue) => createEvmSendError(
    'EVM_UNSUPPORTED_CHAIN',
    `Unsupported EVM chainId ${chainIdValue} for batch step ${index}`,
    { stepIndex: index, chainId: chainIdValue, initialChainKey, initialChainId }
  );
  const prepared = steps.map((step, index) => {
    const raw = step || {};
    const hasExplicitChainId = raw.chainId !== undefined && raw.chainId !== null;
    const explicitChainId = hasExplicitChainId ? Number(raw.chainId) : null;
    if (hasExplicitChainId && !Number.isFinite(explicitChainId)) {
      throw unsupportedChainError(index, raw.chainId);
    }
    const stepChainId = hasExplicitChainId ? explicitChainId : chainId;
    const resolved = hasResolver && stepChainId !== undefined && stepChainId !== null && !Number.isNaN(Number(stepChainId))
      ? resolveChain(stepChainId)
      : null;
    // Fail closed：注入了解析器时，显式 chainId 必须解析到同一 id 的已知链，绝不回退初始链 RPC。
    if (hasExplicitChainId && hasResolver && (!resolved || Number(resolved.chainId) !== explicitChainId)) {
      throw unsupportedChainError(index, explicitChainId);
    }
    return {
      to: raw.to,
      data: raw.data,
      value: raw.value !== undefined && raw.value !== null ? raw.value : '0',
      gasLimit: raw.gasLimit || raw.gas || null,
      chainKey: resolved ? String(resolved.chainKey || '').toLowerCase() : initialChainKey,
      chainId: resolved ? resolved.chainId : stepChainId,
      explorerBase: resolved ? resolved.explorerBase : initialExplorerBase
    };
  });
  const hasCrossChainStep = prepared.some((step) => (
    (step.chainKey && initialChainKey && step.chainKey !== initialChainKey) ||
    (initialChainId !== null && step.chainId !== undefined && step.chainId !== null && Number(step.chainId) !== initialChainId)
  ));
  if (hasCrossChainStep && typeof createChainDeps !== 'function') {
    throw createEvmSendError('EVM_CROSS_CHAIN_BATCH_UNSUPPORTED', 'Cross-chain EVM batch requires per-chain RPC deps', {
      initialChainKey,
      initialChainId,
      stepChains: prepared.map((step) => ({ chainKey: step.chainKey, chainId: step.chainId }))
    });
  }
  // 跨链步骤存在但没有链解析器时无法为每一步绑定正确 RPC：显式拒绝，绝不把交易发到初始链。
  if (hasCrossChainStep && !hasResolver) {
    throw createEvmSendError('EVM_UNSUPPORTED_CHAIN', 'Cross-chain EVM batch requires resolveChain to bind per-chain RPC', {
      initialChainKey,
      initialChainId,
      stepChains: prepared.map((step) => ({ chainKey: step.chainKey, chainId: step.chainId }))
    });
  }
  // 每一步的 RPC 执行器 / 回执查询都绑定其解析后的链；缺省沿用适配器注入的初始链能力。
  const withDeps = prepared.map((step) => {
    const deps = typeof createChainDeps === 'function' ? (createChainDeps(step) || {}) : {};
    return {
      ...step,
      runWithProvider: typeof deps.runWithProvider === 'function' ? deps.runWithProvider : undefined,
      getReceipt: typeof deps.getReceipt === 'function' ? deps.getReceipt : undefined
    };
  });
  // 批量步骤由注入适配器顺序执行；任一步 revert/超时立即中断并带 stepIndex。
  const out = await adapter.sendSteps({ steps: withDeps, ...timeoutOverrides({ timeoutMs, pollMs, sleep }) });
  return { ...out.last, mode: signerMode, steps: out.results };
}

/**
 * Chains/Domain 错误码 → 用户可见双语文案（t 由旧层注入，Domain 不保存文案）。
 * 未知错误原样返回，避免把网络/节点错误伪装成已知失败。
 */
export function mapEvmSendError(err, t) {
  if (!err || typeof err !== 'object' || !err.code) return err;
  const tr = typeof t === 'function' ? t : (zh, en) => en || zh;
  const stage = err.stage === 'approval' ? 'approval' : 'main';
  const tag = err.txHash ? ` (tx: ${err.txHash})` : '';
  let message = '';
  switch (err.code) {
    case 'EVM_APPROVAL_NOT_EFFECTIVE':
      message = tr('授权额度尚未生效，请稍后重试', 'Approval allowance not yet confirmed; please retry');
      break;
    case 'EVM_APPROVAL_AMOUNT_INVALID':
    case 'EVM_APPROVAL_AMOUNT_TOO_SMALL':
    case 'EVM_APPROVAL_OWNER_INVALID':
    case 'EVM_SPENDER_INVALID':
      message = tr('授权参数无效，无法发起授权', 'Invalid ERC-20 approval parameters');
      break;
    case 'EVM_TX_REVERTED':
      message = stage === 'approval'
        ? tr(`授权交易执行失败${tag}`, `Approval transaction reverted${tag}`)
        : tr(`链上交易执行失败${tag}`, `On-chain transaction reverted${tag}`);
      break;
    case 'EVM_RECEIPT_TIMEOUT':
      message = stage === 'approval'
        ? tr('授权交易确认超时，请稍后重试', 'Approval confirmation timed out; please retry')
        : tr(`链上交易确认超时，请到区块浏览器核对结果${tag}`, `On-chain transaction confirmation timed out; please check explorer${tag}`);
      break;
    case 'EVM_CROSS_CHAIN_BATCH_UNSUPPORTED':
      message = tr('跨链批量交易暂不支持，请按链分别提交', 'Cross-chain batch is not supported; submit per chain');
      break;
    case 'EVM_UNSUPPORTED_CHAIN':
      message = tr('暂不支持该 EVM 链，交易未提交', 'Unsupported EVM chain; transaction was not submitted');
      break;
    case 'EVM_ADAPTER_INVALID':
      message = tr('EVM 发送适配器不可用', 'EVM send adapter unavailable');
      break;
    case 'EVM_TX_HASH_MISSING':
      message = tr('EVM 交易广播未返回交易哈希', 'EVM transaction broadcast returned no txHash');
      break;
    case 'EVM_SIGNER_REQUIRED':
      message = tr('NEAR 主账户或 MPC EVM 地址不可用', 'NEAR Master Account or MPC EVM address unavailable');
      break;
    case 'EVM_PRIVATE_KEY_REQUIRED':
      message = tr('EVM 私钥不可用', 'EVM private key unavailable');
      break;
    case 'EVM_MPC_SIGNATURE_INVALID':
      message = tr('NEAR MPC 未返回有效的 Secp256k1 签名', 'NEAR MPC did not return a valid Secp256k1 signature');
      break;
    case 'EVM_SIGNER_MISMATCH':
      message = tr('MPC 签名恢复地址与发送地址不匹配', 'MPC signature recovered address mismatch');
      break;
    case 'EVM_WALLET_REQUIRED':
      message = tr('钱包对象不可用', 'Wallet is required');
      break;
    case 'EVM_TO_INVALID':
      message = tr('EVM 收款地址无效', 'Invalid EVM recipient address');
      break;
    case 'EVM_CALLDATA_INVALID':
      message = tr('链上交易数据格式无效', 'Invalid EVM calldata');
      break;
    default:
      return err;
  }
  const mapped = new Error(message);
  mapped.code = err.code;
  if (err.stage) mapped.stage = err.stage;
  if (err.txHash) mapped.txHash = err.txHash;
  if (err.approvalTxHash) mapped.approvalTxHash = err.approvalTxHash;
  if (err.requiredAllowance) mapped.requiredAllowance = err.requiredAllowance;
  if (err.actualAllowance) mapped.actualAllowance = err.actualAllowance;
  if (err.stepIndex !== undefined) mapped.stepIndex = err.stepIndex;
  mapped.cause = err;
  return mapped;
}
