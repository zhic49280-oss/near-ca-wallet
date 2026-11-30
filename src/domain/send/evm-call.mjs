// Domain 层 · EVM 通用发送用例（Swap / Staking / WalletConnect / DApp / Earn 共用）。
// 依赖方向：Domain -> Chains；ethers / RPC 执行器 / MPC 回调 / 回执查询全部由调用方注入。
// 不 import UI / State；私钥只在 Chains 签名器内部使用，不进入本层的状态对象。
import { EvmTransferError } from '../../chains/evm/transfer.mjs';
import {
  EVM_APPROVAL_LOCAL_BUFFER_BPS,
  EVM_APPROVAL_MPC_BUFFER_BPS,
  needsErc20Approval,
  planEvmApproval,
  readErc20Allowance,
  sendEvmCalldata,
  sendEvmCallSteps
} from '../../chains/evm/call.mjs';
import {
  EVM_LOCAL_ESTIMATE_BUFFER_BPS,
  EVM_MPC_ESTIMATE_BUFFER_BPS
} from '../../chains/evm/signer.mjs';

// Domain 只接受 Chains 边界解析好的不透明签名能力（signer/fromAddress/mode/bufferBps）；
// wallet、私钥、MPC 回调绑定都留在旧层/Chains，本模块不读取也不透传。
function requireEvmSignerCapability({ signer, fromAddress, mode = 'local' } = {}) {
  if (!signer || typeof signer.signTransaction !== 'function') {
    throw new EvmTransferError('EVM_SIGNER_REQUIRED', 'A real EVM signer capability is required');
  }
  if (mode !== 'local' && mode !== 'mpc') {
    throw new EvmTransferError('EVM_SIGN_MODE_INVALID', `Unsupported EVM sign mode: ${mode}`);
  }
  return mode;
}

/**
 * 执行一次 EVM 合约调用（可带 ERC-20 前置授权）。
 * - 签名能力：signer / fromAddress / mode / bufferBps 由旧层在 Chains 边界解析后注入（本层看不到 wallet 与私钥）；
 * - 授权顺序：allowance 不足 →（USDT 先归零）approve(amount) → 复核 allowance → 主调用；
 * - 失败恢复：任一步失败立即中断，错误带 stage（approval/main）与真实 txHash，绝不带着未完成的授权继续。
 * 返回 { txHash, explorerUrl, receipt }，与旧 sendEvm*SignedTransaction 形状一致。
 */
export async function executeEvmContractCallOnChain({
  signer,
  fromAddress = '',
  mode = 'local',
  bufferBps = EVM_LOCAL_ESTIMATE_BUFFER_BPS,
  chainKey = '',
  chainId,
  explorerBase = '',
  to = null,
  data = '0x',
  value = '0',
  approvalToken = null,
  spender = null,
  approvalAmount = null,
  gasPriceWei = null,
  gasLimit = null,
  ethers,
  runWithProvider,
  getReceipt,
  timeoutMs = 45000,
  pollMs = 1800,
  sleep
} = {}) {
  if (!ethers) throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  // 先验证 Chains 边界给的签名能力，再检查 RPC 依赖：缺能力必须显式 EVM_SIGNER_REQUIRED。
  const signerMode = requireEvmSignerCapability({ signer, fromAddress, mode });
  const senderAddress = String(fromAddress || signer.address || '').trim();
  if (typeof runWithProvider !== 'function') {
    throw new EvmTransferError('EVM_PROVIDER_REQUIRED', 'runWithProvider is required');
  }
  if (typeof getReceipt !== 'function') {
    throw new EvmTransferError('EVM_RECEIPT_POLLER_REQUIRED', 'getReceipt is required');
  }

  const approvalTxHashes = [];
  if (needsErc20Approval({ approvalToken, spender, approvalAmount })) {
    const currentAllowance = await readErc20Allowance({
      ethers,
      runWithProvider,
      tokenAddress: approvalToken,
      owner: senderAddress,
      spender
    });
    const plan = planEvmApproval({
      ethers,
      tokenAddress: approvalToken,
      spender,
      amountRaw: approvalAmount,
      currentAllowance
    });
    for (const step of plan.steps) {
      let approvalResult;
      try {
        approvalResult = await sendEvmCalldata({
          ethers,
          chainKey,
          chainId,
          explorerBase,
          fromAddress: senderAddress,
          to: step.to,
          data: step.data,
          value: '0',
          gasPriceWei: null,
          gasLimit: null,
          bufferBps: signerMode === 'mpc' ? EVM_APPROVAL_MPC_BUFFER_BPS : EVM_APPROVAL_LOCAL_BUFFER_BPS,
          signer,
          runWithProvider,
          getReceipt,
          timeoutMs,
          pollMs,
          sleep
        });
      } catch (err) {
        if (err && typeof err === 'object' && !err.stage) err.stage = 'approval';
        throw err;
      }
      approvalTxHashes.push(approvalResult.txHash);
      if (step.purpose !== 'approve') continue;
      // 授权回执成功不等于额度已生效（节点/索引延迟），必须真实复核后再发主调用。
      const confirmed = await readErc20Allowance({
        ethers,
        runWithProvider,
        tokenAddress: approvalToken,
        owner: senderAddress,
        spender
      });
      if (confirmed < plan.required) {
        throw new EvmTransferError('EVM_APPROVAL_NOT_EFFECTIVE', 'Approval allowance not yet confirmed; please retry', {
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
    ? EVM_LOCAL_ESTIMATE_BUFFER_BPS
    : ((!hasApprovalToken && mainGasPriceWei !== null) ? EVM_LOCAL_ESTIMATE_BUFFER_BPS : bufferBps);

  try {
    const result = await sendEvmCalldata({
      ethers,
      chainKey,
      chainId,
      explorerBase,
      fromAddress: senderAddress,
      to,
      data,
      value,
      gasPriceWei: mainGasPriceWei,
      gasLimit: mainGasLimit,
      bufferBps: mainBufferBps,
      signer,
      runWithProvider,
      getReceipt,
      timeoutMs,
      pollMs,
      sleep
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
  signer,
  fromAddress = '',
  mode = 'local',
  bufferBps = EVM_LOCAL_ESTIMATE_BUFFER_BPS,
  steps = [],
  chainKey = '',
  chainId,
  explorerBase = '',
  resolveChain = null,
  createChainDeps = null,
  ethers,
  runWithProvider,
  getReceipt,
  timeoutMs = 45000,
  pollMs = 1800,
  sleep
} = {}) {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new EvmTransferError('EVM_STEPS_REQUIRED', 'At least one EVM call step is required');
  }
  if (!ethers) throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  if (typeof runWithProvider !== 'function') {
    throw new EvmTransferError('EVM_PROVIDER_REQUIRED', 'runWithProvider is required');
  }
  if (typeof getReceipt !== 'function') {
    throw new EvmTransferError('EVM_RECEIPT_POLLER_REQUIRED', 'getReceipt is required');
  }
  const signerMode = requireEvmSignerCapability({ signer, fromAddress, mode });
  const senderAddress = String(fromAddress || signer.address || '').trim();
  const initialChainKey = String(chainKey || '').toLowerCase();
  const initialChainId = chainId !== undefined && chainId !== null && !Number.isNaN(Number(chainId))
    ? Number(chainId)
    : null;
  const hasResolver = typeof resolveChain === 'function';
  const unsupportedChainError = (index, chainId) => new EvmTransferError(
    'EVM_UNSUPPORTED_CHAIN',
    `Unsupported EVM chainId ${chainId} for batch step ${index}`,
    { stepIndex: index, chainId, initialChainKey, initialChainId }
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
      explorerBase: resolved ? resolved.explorerBase : explorerBase
    };
  });
  const hasCrossChainStep = prepared.some((step) => (
    (step.chainKey && initialChainKey && step.chainKey !== initialChainKey) ||
    (initialChainId !== null && step.chainId !== undefined && step.chainId !== null && Number(step.chainId) !== initialChainId)
  ));
  if (hasCrossChainStep && typeof createChainDeps !== 'function') {
    throw new EvmTransferError('EVM_CROSS_CHAIN_BATCH_UNSUPPORTED', 'Cross-chain EVM batch requires per-chain RPC deps', {
      initialChainKey,
      initialChainId,
      stepChains: prepared.map((step) => ({ chainKey: step.chainKey, chainId: step.chainId }))
    });
  }
  // 跨链步骤存在但没有链解析器时无法为每一步绑定正确 RPC：显式拒绝，绝不把交易发到初始链。
  if (hasCrossChainStep && !hasResolver) {
    throw new EvmTransferError('EVM_UNSUPPORTED_CHAIN', 'Cross-chain EVM batch requires resolveChain to bind per-chain RPC', {
      initialChainKey,
      initialChainId,
      stepChains: prepared.map((step) => ({ chainKey: step.chainKey, chainId: step.chainId }))
    });
  }
  // 每一步的 RPC 执行器 / 回执查询都绑定其解析后的链；缺省沿用调用方注入的初始链能力。
  const withDeps = prepared.map((step) => {
    const deps = typeof createChainDeps === 'function' ? (createChainDeps(step) || {}) : {};
    return {
      ...step,
      runWithProvider: typeof deps.runWithProvider === 'function' ? deps.runWithProvider : undefined,
      getReceipt: typeof deps.getReceipt === 'function' ? deps.getReceipt : undefined
    };
  });
  // 批量步骤由 Chains 顺序执行；任一步 revert/超时立即中断并带 stepIndex。
  const out = await sendEvmCallSteps({
    steps: withDeps,
    ethers,
    signer,
    fromAddress: senderAddress,
    bufferBps,
    runWithProvider,
    getReceipt,
    timeoutMs,
    pollMs,
    sleep
  });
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
