// Chains 层 · NEAR 兑换的资金/存储准备（wrap 充值与 NEP-141 SNS 押金）。
// 职责：把「wNEAR 缺口 → near_deposit 补足」「目标代币未注册 → storage_deposit」这一步链上准备做成可测的纯计划 + 注入式执行。
// 约束：不发请求、不持私钥；RPC 读取与签名广播全部由 `ports` 注入（queryStorageBalance / queryStorageMinimum /
// queryFtBalance / sendFunctionCall），失败一律抛带 code 的错误，绝不假装充值/注册成功。
import { WRAP_NEAR_CONTRACT } from './ref-dex.mjs';

/** NEP-141 账户注册的兜底押金（0.00125 NEAR）：链上 storage_balance_bounds.min 拿不到时使用。 */
export const NEP141_STORAGE_DEPOSIT_FALLBACK_YOCTO = '1250000000000000000000';
/** 押金上限（0.05 NEAR）：防止异常合约抬高 min 把整笔 swap 拖垮。 */
export const NEP141_STORAGE_DEPOSIT_CAP_YOCTO = 50_000_000_000_000_000_000_000n;
export const NEP141_STORAGE_DEPOSIT_GAS = '30000000000000';
export const NEAR_WRAP_DEPOSIT_GAS = '30000000000000';

export class NearSwapFundingError extends Error {
  constructor(code, message, details) {
    super(message || code);
    this.name = 'NearSwapFundingError';
    this.code = code;
    if (details && typeof details === 'object') this.details = details;
  }
}

/**
 * 存储押金 = clamp(minStorageYocto, (0, cap])；拿不到 min 时用兜底值。
 * min 非法/<=0 → 兜底；min > cap → cap（与旧实现 `min <= maxCap ? min : maxCap` 一致）。
 */
export function resolveStorageDepositYocto(minStorageYocto, {
  fallbackYocto = NEP141_STORAGE_DEPOSIT_FALLBACK_YOCTO,
  capYocto = NEP141_STORAGE_DEPOSIT_CAP_YOCTO
} = {}) {
  if (minStorageYocto === null || minStorageYocto === undefined || minStorageYocto === '') return String(fallbackYocto);
  let minBig;
  try {
    minBig = BigInt(String(minStorageYocto).trim());
  } catch (_) {
    return String(fallbackYocto);
  }
  if (minBig <= 0n) return String(fallbackYocto);
  const cap = typeof capYocto === 'bigint' ? capYocto : BigInt(String(capYocto));
  return (minBig <= cap ? minBig : cap).toString();
}

/**
 * 纯计划：wNEAR 缺口金额 + 需要确认注册的合约清单。
 * @returns {{ inId:string, outId:string|null, amountRaw:string, wrapDepositYocto:string,
 *             needsWrapDeposit:boolean, storageContracts:string[] }}
 */
export function planNearSwapFunding({
  inId,
  outId = null,
  amountRaw,
  wrapBalanceRaw = null,
  wrapContract = WRAP_NEAR_CONTRACT
} = {}) {
  const amtStr = String(amountRaw === undefined || amountRaw === null ? '0' : amountRaw).trim();
  if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
    throw new NearSwapFundingError('NEAR_SWAP_FUNDING_AMOUNT_INVALID', 'Swap amount must be positive', { amountRaw });
  }
  const inToken = String(inId || '');
  const outToken = outId === null || outId === undefined || outId === '' ? null : String(outId);
  let wrapDepositYocto = '0';
  if (inToken === wrapContract) {
    let bal = 0n;
    try {
      bal = wrapBalanceRaw === null || wrapBalanceRaw === undefined ? 0n : BigInt(String(wrapBalanceRaw));
    } catch (_) {
      bal = 0n;
    }
    const needed = BigInt(amtStr);
    if (bal < needed) wrapDepositYocto = (needed - bal).toString();
  }
  const storageContracts = [];
  if (outToken && outToken !== wrapContract) storageContracts.push(outToken);
  else if (outToken === wrapContract) storageContracts.push(wrapContract);
  return {
    inId: inToken,
    outId: outToken,
    amountRaw: amtStr,
    wrapDepositYocto,
    needsWrapDeposit: wrapDepositYocto !== '0',
    storageContracts
  };
}

function requirePort(ports, name) {
  if (!ports || typeof ports[name] !== 'function') {
    throw new NearSwapFundingError('NEAR_SWAP_FUNDING_PORT_MISSING', `Near swap funding port missing: ${name}`, { port: name });
  }
  return ports[name];
}

/**
 * 确认 NEP-141 账户已注册（已注册直接返回 true；否则按 min 押金 storage_deposit 一次）。
 * 返回 true=本次做了注册或已注册，false=参数不足无需注册。
 */
export async function ensureNep141StorageRegistered({ accountId, tokenContract, ports } = {}) {
  const acct = String(accountId || '').trim();
  const cid = String(tokenContract || '').trim();
  if (!acct || !cid || cid.toLowerCase() === 'near') return false;
  const queryStorageBalance = requirePort(ports, 'queryStorageBalance');
  const sendFunctionCall = requirePort(ports, 'sendFunctionCall');

  try {
    const storage = await queryStorageBalance(cid, acct);
    if (storage && storage.registered) return true;
  } catch (_) {}

  let depositYocto = NEP141_STORAGE_DEPOSIT_FALLBACK_YOCTO;
  if (typeof ports.queryStorageMinimum === 'function') {
    try {
      depositYocto = resolveStorageDepositYocto(await ports.queryStorageMinimum(cid));
    } catch (_) {}
  }

  await sendFunctionCall({
    accountId: acct,
    receiverId: cid,
    methodName: 'storage_deposit',
    argsJson: JSON.stringify({ account_id: acct, registration_only: true }),
    gas: NEP141_STORAGE_DEPOSIT_GAS,
    depositYocto
  });
  return true;
}

/**
 * 交换前置：wNEAR 不足则先注册 + near_deposit 补足，再确认输出代币已注册。
 * @returns {Promise<{wrappedShortfallYocto:string}>} 本次充值进去的 wNEAR（失败回滚用）
 */
export async function prepareNearSwapFunding({ accountId, inId, outId = null, amountRaw, ports } = {}) {
  const sendFunctionCall = requirePort(ports, 'sendFunctionCall');
  const sender = String(accountId || '').trim();
  if (!sender) {
    throw new NearSwapFundingError('NEAR_SWAP_FUNDING_ACCOUNT_REQUIRED', 'NEAR account address unavailable');
  }
  let wrapBalanceRaw = null;
  if (String(inId || '') === WRAP_NEAR_CONTRACT && typeof ports.queryFtBalance === 'function') {
    try {
      wrapBalanceRaw = await ports.queryFtBalance(WRAP_NEAR_CONTRACT, sender);
    } catch (_) {
      wrapBalanceRaw = null;
    }
  }
  const plan = planNearSwapFunding({ inId, outId, amountRaw, wrapBalanceRaw });

  if (plan.needsWrapDeposit) {
    await ensureNep141StorageRegistered({ accountId: sender, tokenContract: WRAP_NEAR_CONTRACT, ports });
    await sendFunctionCall({
      accountId: sender,
      receiverId: WRAP_NEAR_CONTRACT,
      methodName: 'near_deposit',
      argsJson: '{}',
      gas: NEAR_WRAP_DEPOSIT_GAS,
      depositYocto: plan.wrapDepositYocto
    });
  }

  for (const contractId of plan.storageContracts) {
    const call = ensureNep141StorageRegistered({ accountId: sender, tokenContract: contractId, ports });
    // 输出侧是 wNEAR 时注册失败不阻断（wNEAR 一定可用）；其他代币失败按原样抛给调用方。
    if (contractId === WRAP_NEAR_CONTRACT) await call.catch(() => {});
    else await call;
  }

  return { wrappedShortfallYocto: plan.wrapDepositYocto };
}
