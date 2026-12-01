// Chains 层 · NEAR 质押协议调用构造（原生质押 / NEP-141 ft_transfer_call / near_deposit / 锁仓消息）。
// 归属：Gas 预算、action 参数形状、RHEA Oneshot 锁仓消息与档位校验属 NEAR 链语义。
// 不负责：余额/预算前置校验、签名广播（调用方注入）、池子展示字段、双语文案。
// 说明：这里只构造 `signAndSendNearFunctionCall` 的调用参数（纯函数），不发起任何网络请求。

export class NearStakeError extends Error {
  constructor(code, message, details = {}) {
    super(message || code);
    this.name = 'NearStakeError';
    this.code = code;
    this.details = details;
    for (const [key, value] of Object.entries(details)) this[key] = value;
  }
}

/** NEAR 质押相关调用 Gas（yoctoGas）。 */
export const NEAR_STAKE_GAS = Object.freeze({
  STORAGE_DEPOSIT: '30000000000000',
  DEPOSIT_AND_STAKE: '80000000000000',
  FT_TRANSFER_CALL: '100000000000000',
  FT_TRANSFER_CALL_BASIC: '80000000000000'
});

/** RHEA 锁仓默认档位（池子配置缺省时使用）。 */
export const NEAR_STAKE_LOCK_TIERS = Object.freeze([15, 45, 91, 181]);

/** RHEA 锁仓目标代币（Oneshot 消息里的 target_token_id）。 */
export const NEAR_LOCK_CONVERT_TARGET = 'token.rhealab.near';

function positiveAmount(amountYocto) {
  const text = String(amountYocto === undefined || amountYocto === null ? '' : amountYocto).trim();
  if (!/^\d+$/.test(text) || BigInt(text) <= 0n) {
    throw new NearStakeError('NEAR_STAKE_AMOUNT_INVALID', 'Stake amount must be a positive integer string');
  }
  return text;
}

/** 锁仓档位校验：必须是整数且命中池子配置（缺省 15/45/91/181）。 */
export function resolveStakeLockTier({ lockTiers = null, lockDays } = {}) {
  const configured = Array.isArray(lockTiers)
    ? lockTiers.map((tier) => Number(tier && tier.days)).filter((d) => Number.isInteger(d) && d > 0)
    : [];
  const allowed = configured.length > 0 ? configured : [...NEAR_STAKE_LOCK_TIERS];
  const parsed = Number(lockDays);
  if (!Number.isInteger(parsed) || !allowed.includes(parsed)) {
    throw new NearStakeError('NEAR_STAKE_LOCK_TIER_UNSUPPORTED', `Unsupported lock period: ${lockDays} days`, {
      lockDays,
      allowed
    });
  }
  return { days: parsed, allowed };
}

/** RHEA Oneshot 锁仓消息（ft_transfer_call 的 msg）。 */
export function buildLockConvertMsg({ tokenContract, days, targetTokenId = NEAR_LOCK_CONVERT_TARGET } = {}) {
  if (!tokenContract) throw new NearStakeError('NEAR_TOKEN_CONTRACT_REQUIRED', 'tokenContract is required');
  if (!Number.isInteger(Number(days)) || Number(days) <= 0) {
    throw new NearStakeError('NEAR_STAKE_LOCK_TIER_UNSUPPORTED', `Unsupported lock period: ${days} days`, { days });
  }
  return JSON.stringify({
    Oneshot: {
      lock_period_days: Number(days),
      source_token_id: tokenContract,
      target_token_id: targetTokenId
    }
  });
}

/** 原生质押：validator.pool 的 deposit_and_stake（或池子自定义方法），value = 质押金额。 */
export function buildNativeStakeCall({ contract, method = 'deposit_and_stake', amountYocto } = {}) {
  if (!contract) throw new NearStakeError('NEAR_CONTRACT_REQUIRED', 'Staking contract is required');
  return {
    receiverId: contract,
    methodName: method || 'deposit_and_stake',
    argsJson: '{}',
    gas: NEAR_STAKE_GAS.DEPOSIT_AND_STAKE,
    depositYocto: positiveAmount(amountYocto)
  };
}

/** wrap.near `near_deposit`：把 NEAR 差额包成 wNEAR（deposit = 差额）。 */
export function buildNearDepositCall({ tokenContract, shortfallYocto } = {}) {
  if (!tokenContract) throw new NearStakeError('NEAR_TOKEN_CONTRACT_REQUIRED', 'tokenContract is required');
  return {
    receiverId: tokenContract,
    methodName: 'near_deposit',
    argsJson: '{}',
    gas: NEAR_STAKE_GAS.STORAGE_DEPOSIT,
    depositYocto: positiveAmount(shortfallYocto)
  };
}

/** NEP-141 `ft_transfer_call`：把代币转给质押/借贷合约（deposit 固定 1 yocto）。 */
export function buildFtTransferCallCall({ tokenContract, receiverId, amountRaw, msg = '', gas } = {}) {
  if (!tokenContract || !receiverId) {
    throw new NearStakeError('NEAR_CONTRACT_REQUIRED', 'tokenContract and receiverId are required');
  }
  return {
    receiverId: tokenContract,
    methodName: 'ft_transfer_call',
    argsJson: JSON.stringify({ receiver_id: receiverId, amount: positiveAmount(amountRaw), msg }),
    gas: gas || NEAR_STAKE_GAS.FT_TRANSFER_CALL_BASIC,
    depositYocto: '1'
  };
}
