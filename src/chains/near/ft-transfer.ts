// Chains 层 · NEAR NEP-141（FT）转账的链内规划：目标账户校验、存储押金需求与 Gas 预留。
// 旧分片（080-near）只做 RPC 调用、签名广播与 i18n 文案；押金下限/押金 Gas 口径只有这一份。
// 依赖规则：Chains 不依赖 UI / Domain；不做国际化（错误只带 code，文案由旧层映射）。

import { NearAccountError } from './errors.ts';
import { normalizeNearAccountId } from './keys.ts';

/** 代币合约 `storage_balance_bounds()` 拿不到时的兜底押金（0.00125 NEAR = 1.25e21 yocto，NEP-141 FT 惯例）。 */
export const NEAR_FT_STORAGE_MIN_YOCTO = '1250000000000000000000';
/** storage_deposit 与 ft_transfer 的 Gas 上限（30 TGas）。 */
export const NEAR_FT_STORAGE_DEPOSIT_GAS = '30000000000000';
export const NEAR_FT_TRANSFER_GAS = '30000000000000';
/** 存储押金之外给收款方账户留的 NEAR 手续费余量（0.003 NEAR）。 */
export const NEAR_FT_STORAGE_GAS_MARGIN_NEAR = 0.003;
/** ft_transfer 附带的 1 yocto（NEP-141 要求 deposit ≥ 1 yocto 才会记账）。 */
export const NEAR_FT_TRANSFER_ATTACHED_YOCTO = '1';

/** NEAR 账户 ID（含 64 位十六进制隐式账户）语法：`a.b` / `a-b` / `a_b`，每段以字母数字开头结尾。 */
const NEAR_ACCOUNT_ID_SYNTAX_RE = /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;

export function isValidNearAccountIdSyntax(accountId: unknown): boolean {
  const clean = normalizeNearAccountId(accountId);
  if (!clean || clean.length > 64) return false;
  return NEAR_ACCOUNT_ID_SYNTAX_RE.test(clean);
}

/** yocto（字符串）→ NEAR（数字，保留 24 位小数的精确串再转 Number）；非法输入返回 null。 */
export function nearYoctoToNumber(yocto: unknown): number | null {
  const text = String(yocto === null || yocto === undefined ? '' : yocto);
  if (!/^\d+$/.test(text)) return null;
  const whole = BigInt(text) / 10n ** 24n;
  const frac = (BigInt(text) % 10n ** 24n).toString().padStart(24, '0');
  return Number(`${whole}.${frac}`);
}

/**
 * 归一化并校验 FT 转账的两个账户参数（代币合约 + 收款方）。
 * 好处：格式错误的账户在任何 RPC 之前就被拦住，不再把参数错误交给节点换文案。
 * @returns {{ contract: string, dest: string }}
 */
export function assertNearFtTransferTargets({ contractId, receiverId }: { contractId?: unknown; receiverId?: unknown } = {}): { contract: string; dest: string } {
  const contract = normalizeNearAccountId(contractId);
  if (!contract) {
    throw new NearAccountError('NEAR_FT_CONTRACT_REQUIRED', 'Missing NEAR token contract');
  }
  if (!isValidNearAccountIdSyntax(contract)) {
    throw new NearAccountError('NEAR_FT_CONTRACT_INVALID', 'Invalid NEAR token contract account ID');
  }
  const dest = normalizeNearAccountId(receiverId);
  if (!dest) {
    throw new NearAccountError('NEAR_FT_RECEIVER_REQUIRED', 'Missing NEAR recipient account');
  }
  if (!isValidNearAccountIdSyntax(dest)) {
    throw new NearAccountError('NEAR_FT_RECEIVER_INVALID', 'Invalid NEAR recipient account ID');
  }
  return { contract, dest };
}

/** `planNearFtTransferStorage` 入参：storage 为调用方已查询到的存储余额视图（只读字段子集）。 */
export interface NearFtStorageParams {
  storage?: { fetched?: unknown; total?: unknown } | null;
  storageMinBound?: unknown;
  nearBalance?: unknown;
}

/** FT 转账存储押金计划（返回形状；`nearRequired` 为押金 + Gas 余量）。 */
export interface NearFtStoragePlan {
  needsStorageDeposit: boolean;
  registered: boolean;
  storageUnknown: boolean;
  storageDepositYocto: string | null;
  nearRequired: number | null;
  nearBalance?: number | null;
}


/**
 * FT 转账前的存储押金判定：
 * - `storage.fetched && storage.total === null` = **确认未注册** → 需要先 storage_deposit（押金取合约 bounds，缺省 1.25 NEAR）；
 * - 已注册（total 非 null）→ 不需要押金；
 * - 查询失败（fetched=false）→ 既不补押金也不猜，`storageUnknown=true` 让调用方原样继续。
 *
 * `nearRequired` = 押金 + 0.003 NEAR 手续费余量，用于本地余额前置校验。
 */
export function planNearFtTransferStorage({ storage = null, storageMinBound = null, nearBalance = null }: NearFtStorageParams = {}): NearFtStoragePlan {
  const fetched = Boolean(storage && storage.fetched);
  const total = storage ? storage.total : null;
  if (!fetched || total !== null) {
    return {
      needsStorageDeposit: false,
      registered: Boolean(fetched && total !== null),
      storageUnknown: !fetched,
      storageDepositYocto: null,
      nearRequired: null
    };
  }
  const bound = storageMinBound === null || storageMinBound === undefined ? '' : String(storageMinBound);
  const depositYocto = /^\d+$/.test(bound) && BigInt(bound) > 0n ? bound : NEAR_FT_STORAGE_MIN_YOCTO;
  const depositNear = nearYoctoToNumber(depositYocto);
  return {
    needsStorageDeposit: true,
    registered: false,
    storageUnknown: false,
    storageDepositYocto: depositYocto,
    nearRequired: depositNear === null ? null : depositNear + NEAR_FT_STORAGE_GAS_MARGIN_NEAR,
    nearBalance: nearBalance === null || nearBalance === undefined ? null : Number(nearBalance)
  };
}
