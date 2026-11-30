// Domain 层 · Earn 赎回 / 解质押步骤计划。
// 依赖规则：不得依赖 UI / Chains / Infra；本文件只输出步骤计划与前置校验（Gas/可提取状态），
// 真实 calldata 编码、签名与广播由 Chains 端口完成。当前 135 分片仍持有旧实现，本模块作为
// 接线目标先行落地并逐条行为测试（计划顺序 / 拒绝路径），不产生任何假执行。
import {
  EarnExecuteError,
  WRAP_NEAR_CONTRACT,
  assertNativeGas
} from './execute.mjs';

export const BURROW_CONTRACT = 'contract.main.burrow.near';
export const NEAR_GAS_RESERVE_VALIDATOR = 0.02;
export const NEAR_GAS_VALIDATOR = '80000000000000';
export const NEAR_GAS_BURROW_EXECUTE = '120000000000000';

const NEAR_LST_CONTRACTS = Object.freeze({
  rhea_rnear: 'lst.rhealab.near',
  metapool_stnear: 'meta-pool.near',
  linear_near: 'linear-protocol.near',
  stader_nearx: 'v2-nearx.stader-labs.near'
});

function asFinite(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

/** NEAR 验证节点解质押（unstake_all）；提取已在冷却期的余额请用 planValidatorWithdraw。 */
export function planValidatorUnstake({ validatorId, nearBalance = 0, chainLabel = 'NEAR' } = {}) {
  const vid = String(validatorId || '').trim();
  if (!vid) throw new EarnExecuteError('EARN_VALIDATOR_REQUIRED', 'Missing validator contract ID');
  assertNativeGas({ chainLabel, available: nearBalance, required: NEAR_GAS_RESERVE_VALIDATOR });
  return {
    validatorId: vid,
    steps: [{
      kind: 'nearCall',
      op: 'unstake_all',
      receiverId: vid,
      methodName: 'unstake_all',
      argsJson: '{}',
      gas: NEAR_GAS_VALIDATOR,
      depositYocto: '0'
    }]
  };
}

/** NEAR 验证节点提取已冷却余额（withdraw_all）：未解锁/无余额一律拒绝，不做假成功。 */
export function planValidatorWithdraw({ validatorId, canWithdraw = false, unstakedNear = 0, nearBalance = 0, chainLabel = 'NEAR' } = {}) {
  const vid = String(validatorId || '').trim();
  if (!vid) throw new EarnExecuteError('EARN_VALIDATOR_REQUIRED', 'Missing validator contract ID');
  const claimable = asFinite(unstakedNear, 0);
  if (!canWithdraw || claimable <= 0) {
    throw new EarnExecuteError('EARN_WITHDRAW_NOT_READY', 'Validator balance is not withdrawable yet', {
      validatorId: vid,
      canWithdraw: Boolean(canWithdraw),
      unstakedNear: claimable
    });
  }
  assertNativeGas({ chainLabel, available: nearBalance, required: NEAR_GAS_RESERVE_VALIDATOR });
  return {
    validatorId: vid,
    claimable,
    steps: [{
      kind: 'nearCall',
      op: 'withdraw_all',
      receiverId: vid,
      methodName: 'withdraw_all',
      argsJson: '{}',
      gas: NEAR_GAS_VALIDATOR,
      depositYocto: '0'
    }]
  };
}

/** 赎回（借贷/金库）步骤计划：Burrow（NEAR）/ ERC-4626 / Aave V3。 */
export function planEarnRedeem({ pool, amount = 'max', nearBalance = 0, chainBalance = 0 } = {}) {
  if (!pool) throw new EarnExecuteError('EARN_POOL_UNSUPPORTED', 'Earn pool is required for redeem');
  const isMax = String(amount).trim().toLowerCase() === 'max';
  if (!isMax) {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw new EarnExecuteError('EARN_AMOUNT_INVALID', 'Redeem amount must be positive', { amount });
    }
  }
  if (pool.chain === 'near') {
    if (!pool.isBurrowSupply) {
      throw new EarnExecuteError('EARN_REDEEM_UNSUPPORTED', 'Unsupported NEAR redeem pool', { poolId: pool.id });
    }
    assertNativeGas({ chainLabel: pool.chainLabel, available: nearBalance, required: 0.05 });
    return {
      poolId: pool.id,
      kind: 'burrow-withdraw',
      steps: [{
        kind: 'nearCall',
        op: 'burrow-withdraw',
        receiverId: BURROW_CONTRACT,
        methodName: 'execute',
        tokenContract: pool.tokenContract,
        max: isMax,
        gas: NEAR_GAS_BURROW_EXECUTE,
        depositYocto: '1'
      }]
    };
  }
  const requiredGas = pool.chain === 'eth' ? 0.005 : asFinite(pool.minGas, 0.001);
  assertNativeGas({
    chainLabel: pool.chainLabel,
    available: chainBalance,
    required: requiredGas,
    symbol: pool.chainLabel || pool.chain
  });
  if (pool.isErc4626) {
    return {
      poolId: pool.id,
      kind: 'erc4626-redeem',
      steps: [{ kind: 'evmCall', op: 'erc4626-redeem', to: pool.contract, token: pool.tokenContract, amount: isMax ? 'max' : String(amount) }]
    };
  }
  if (pool.isAaveV3) {
    return {
      poolId: pool.id,
      kind: 'aave-withdraw',
      steps: [{ kind: 'evmCall', op: 'aave-withdraw', to: pool.contract, asset: pool.tokenContract, amount: isMax ? 'max' : String(amount) }]
    };
  }
  throw new EarnExecuteError('EARN_REDEEM_UNSUPPORTED', 'Unsupported redeem pool', { poolId: pool.id, chain: pool.chain });
}

/**
 * 解质押 / 流动性质押退出步骤计划。
 * NEAR LST 走 Ref 市价换回 wNEAR；Solana/EVM LST 走各自 DEX 端口。
 */
export function planEarnUnstake({ pool, amount, nearBalance = 0 } = {}) {
  if (!pool) throw new EarnExecuteError('EARN_POOL_UNSUPPORTED', 'Earn pool is required for unstake');
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    throw new EarnExecuteError('EARN_AMOUNT_INVALID', 'Unstake amount must be positive', { amount });
  }
  if (pool.chain === 'near') {
    const lstContract = NEAR_LST_CONTRACTS[pool.id];
    if (!lstContract) {
      throw new EarnExecuteError('EARN_UNSTAKE_UNSUPPORTED', 'Instant unstake unsupported for this NEAR pool', { poolId: pool.id });
    }
    assertNativeGas({ chainLabel: pool.chainLabel, available: nearBalance, required: 0.05 });
    return {
      poolId: pool.id,
      kind: 'near-lst-exit',
      steps: [{
        kind: 'nearSwap',
        op: 'ref-swap',
        tokenIn: lstContract,
        tokenOut: WRAP_NEAR_CONTRACT,
        amount: amt,
        inputDecimals: pool.decimals || 24
      }]
    };
  }
  if (pool.chain === 'sol' && pool.mintOut) {
    return {
      poolId: pool.id,
      kind: 'solana-lst-exit',
      steps: [{ kind: 'solanaSwap', op: 'jupiter-swap', inputMint: pool.mintOut, amount: amt, inputDecimals: pool.decimals || 9 }]
    };
  }
  if (pool.chain === 'eth' || pool.chain === 'hype') {
    return {
      poolId: pool.id,
      kind: 'evm-lst-exit',
      steps: [{ kind: 'evmSwap', op: 'evm-dex-swap', chain: pool.chain, tokenOut: WRAP_NEAR_CONTRACT, amount: amt }]
    };
  }
  throw new EarnExecuteError('EARN_UNSTAKE_UNSUPPORTED', 'Unsupported unstake pool', { poolId: pool.id, chain: pool.chain });
}
