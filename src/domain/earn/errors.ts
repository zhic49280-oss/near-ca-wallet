// Domain 层 · Earn 执行错误的文案整形（唯一实现）。
// Domain 的执行用例只抛稳定 code + details（数字/合约地址），用户可见中英文在这里按 code 生成：
// 调用方注入 `t(zh, en)`，本模块不读语言、不做 I/O、不抛错（未知 code 返回 null，交由调用方保留原错误）。
// 这条约定和 src/domain/tools/near-storage.ts 的 describeNearStorageError 一致，避免旧分片各写一套映射。
import type { JsonDict } from './types.ts';

/** 执行用例抛出的稳定错误形状（code + details）。 */
export interface EarnErrorLike {
  code?: unknown;
  details?: JsonDict;
}

/** 文案上下文（链名/场景文案）。 */
export interface EarnErrorContext {
  evm?: boolean;
  chainLabel?: string;
  symbol?: string;
  amountMessage?: string;
  unsupportedMessage?: string;
}

/**
 * @param err 执行用例抛出的稳定错误
 * @param t 文案函数
 * @param ctx 上下文（链名/场景文案）
 * @returns 命中的用户文案；未知 code 返回 null
 */
export function describeEarnError(
  err: EarnErrorLike | null | undefined,
  t: (zh: string, en: string) => string,
  ctx: EarnErrorContext = {}
): string | null {
  const code = err && err.code;
  if (!code || typeof t !== 'function') return null;
  const d: JsonDict = (err && err.details) || {};
  const num = Number(d.available);
  const available = Number.isFinite(num) ? num : 0;
  switch (code) {
    case 'EARN_GAS_INSUFFICIENT':
      return ctx.evm
        ? t(
          `${String(ctx.chainLabel)} 原生 Gas 不足 (当前: ${available.toFixed(5)})`,
          `Insufficient native gas on ${String(ctx.chainLabel)} (Available: ${available.toFixed(5)})`
        )
        : t(
          `NEAR 余额不足以支付 Gas (当前: ${available.toFixed(4)} NEAR)`,
          `Insufficient NEAR for gas (Available: ${available.toFixed(4)} NEAR)`
        );
    case 'EARN_VALIDATOR_REQUIRED':
      return t('缺少验证节点合约地址', 'Missing validator contract ID');
    case 'EARN_TOKEN_REQUIRED':
      return t('缺少 Burrow 代币合约地址', 'Missing Burrow token contract');
    case 'EARN_AMOUNT_INVALID':
      return ctx.amountMessage || t('数量必须大于 0', 'Amount must be positive');
    case 'EARN_TX_HASH_MISSING':
      return t('链上交易未返回哈希，操作未确认，请稍后重试', 'No tx hash returned — operation not confirmed. Please retry.');
    case 'EARN_BELOW_MIN_STAKE': {
      const minStake = Number(d.minStake) || 0;
      const symbol = String(d.tokenSymbol || ctx.symbol || '');
      const amountText = symbol ? `${minStake} ${symbol}` : String(minStake);
      return t(`该质押池最低质押数量为 ${amountText}`, `Minimum stake for this pool is ${amountText}`);
    }
    case 'EARN_GAS_RESERVE_SHORTFALL': {
      const label = String(d.chainLabel || ctx.chainLabel || '');
      const reserve = Number(d.gasReserve) || 0;
      return t(
        `${label} 原生 Gas 余额不足 (可用: ${available.toFixed(4)}，需预留 ${reserve})`,
        `Insufficient native gas on ${label} (Available: ${available.toFixed(4)}, reserve ${reserve})`
      );
    }
    case 'EARN_GAS_BUFFER_SHORTFALL': {
      const label = String(d.chainLabel || ctx.chainLabel || '');
      const required = Number(d.required) || 0;
      return t(
        `${label} 原生 Gas 余额不足 (可用: ${available.toFixed(5)}，需 >= ${required})`,
        `Insufficient native gas on ${label} (${available.toFixed(5)} < ${required})`
      );
    }
    case 'EARN_COOLDOWN_ACTIVE': {
      const hours = Math.max(1, Number(d.remainHours) || 1);
      return t(
        `sUSDe 仍在冷却期中，预计约 ${hours} 小时后可领取 USDe`,
        `sUSDe cooldown active (~${hours}h remaining)`
      );
    }
    case 'EARN_NO_MATURED_COOLDOWN':
      return t('当前暂无已到期可领取的 USDe', 'No matured USDe cooldown to unstake');
    case 'EARN_NO_SUSDE_POSITION':
      return t('无可赎回或待领取的 sUSDe 持仓', 'No sUSDe balance or matured cooldown to claim');
    case 'EARN_NO_REDEEMABLE_SHARES':
      return t('金库可赎回份额为 0', 'No vault shares available to redeem');
    case 'EARN_LST_UNSUPPORTED':
      return t(`不支持的 NEAR 质押合约: ${String(d.contractId || '')}`, `Unsupported NEAR LST contract: ${String(d.contractId || '')}`);
    case 'EARN_LST_ACTION_UNSUPPORTED':
      return t(`不支持的操作类型: ${String(d.action || '')}`, `Unsupported action: ${String(d.action || '')}`);
    case 'EARN_LST_LIQUID_UNSUPPORTED':
      return t('仅 Meta Pool 支持 liquid_unstake', 'Only Meta Pool supports liquid_unstake');
    case 'EARN_LST_REQUEST_ID_REQUIRED':
      return t('缺少 xRHEA 解质押请求 ID', 'Missing xRHEA unstake request ID');
    case 'EARN_RHEA_NOTHING_TO_CLAIM':
      return t('暂无已到期可领取的 oRHEA 兑换记录', 'No matured oRHEA conversions ready to claim');
    case 'EARN_UNSTAKE_UNSUPPORTED':
      return ctx.unsupportedMessage || t('该质押池不支持此退出方式', 'Exit not supported for this pool');
    case 'EARN_JUP_EMPTY':
      return t('Jupiter DAO 当前可提取 JUP 数量为 0', 'No locked JUP in Jupiter DAO escrow');
    case 'EARN_JUP_MAX_LOCK_OFF':
      return t('当前已处于解锁倒计时状态，无需重复关闭永久锁仓', 'Max lock is already disabled');
    case 'EARN_JUP_COOLDOWN': {
      const days = Math.max(1, Number(d.remainDays) || 1);
      return t(
        `JUP 正在 30 天解锁冷却期中，还剩约 ${days} 天可提取`,
        `JUP unstaking cooldown active (~${days} days remaining)`
      );
    }
    default:
      return null;
  }
}
