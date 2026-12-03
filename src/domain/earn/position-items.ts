// Domain 层 · Earn 持仓列表视图模型（纯函数）。
// 依赖规则：不读 DOM / 不读全局状态 / 不发请求；钱包快照、文案 `t`、金额格式化 `formatBal` 全部注入。
// 阈值、动作类型与标题全部在这里判定，旧分片只负责把结果推给 Preact 面板（DOM/class 零改动）。
// 不伪造数据：余额缺失或低于粉尘阈值一律不出行，金额格式化缺值显示 `--`。

import { partitionStakingPositionAmounts } from './available.ts';
import type { EarnAmountFormatter, EarnTranslator, JsonDict } from './types.ts';

const DEFAULT_T: EarnTranslator = (_zh, en) => en;

/** 与旧层 formatBal 完全同口径：缺失 `--`、0 显示 `0`、极小值科学计数、其余去尾零。 */
export function defaultFormatAmount(value: unknown, maxDec = 6): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '--';
  const num = Number(value);
  if (num === 0) return '0';
  if (Math.abs(num) < 0.000001) return num.toExponential(2);
  return Number(num.toFixed(maxDec)).toString();
}

/** 持仓粉尘阈值（与迁移前逐项一致：NEAR/oRHEA/Solana ST 类用小阈值，LST 余额用更小的阈值）。 */
export const EARN_POSITION_DUST = Object.freeze({
  TINY: 0.00001,
  SMALL: 0.0001
});

/** 单条持仓视图行（Preact 面板直接渲染）。 */
export interface EarnPositionItem {
  symbol: string;
  chain: string;
  title: string;
  subtitle: string;
  amountText: string;
  actionType: string;
  actionTarget: string;
  actionLabel: string;
}

/** 持仓行动作（无动作时为空字符串字段）。 */
interface NearPositionAction {
  type?: string;
  target?: unknown;
  label?: string;
}

/** NEAR 钱包字段里的四类非验证节点持仓规格。 */
interface NearPositionSpec {
  min: number;
  sym: string;
  chain: (vp: JsonDict) => string;
  title: (vp: JsonDict, sym: string) => string;
  sub: (vp: JsonDict, sym: string, t: EarnTranslator) => string;
  amount: (vp: JsonDict, sym: string, formatBal: EarnAmountFormatter) => string;
  action: (vp: JsonDict, sym: string, t: EarnTranslator) => NearPositionAction | null;
}

/** NEAR 钱包字段里的四类非验证节点持仓：只有阈值/文案/动作不同，用一张表描述。 */
export const EARN_NEAR_POSITION_SPECS: Readonly<Record<string, NearPositionSpec>> = Object.freeze({
  lock_convert: {
    min: 0.00001,
    sym: 'oRHEA',
    chain: (vp) => String(vp.chain || 'near'),
    title: (vp) => String(vp.poolId || 'Rhea oRHEA Convert'),
    sub: (vp, sym, t) => t('锁仓兑换中', 'Locked Converting'),
    amount: (vp, sym, formatBal) => `${formatBal(vp.totalAmount, 4)} ${sym}`,
    action: (vp, sym, t) => (Boolean(vp.canClaim) && Array.isArray(vp.claimableIds) && vp.claimableIds.length > 0)
      ? { type: 'orhea_claim', target: (vp.claimableIds as unknown[]).join(','), label: t('领取 RHEA', 'Claim') }
      : null
  },
  xrhea_unstake: {
    min: 0.00001,
    sym: 'RHEA',
    chain: () => 'near',
    title: () => 'Rhea xRHEA Unstake',
    sub: (vp, sym, t) => t('xRHEA 解质押解锁中', 'xRHEA unstaking cooldown'),
    amount: (vp, sym, formatBal) => `${formatBal(vp.totalAmount, 4)} ${sym}`,
    action: (vp, sym, t) => (vp.canWithdraw && vp.requestId)
      ? { type: 'xrhea_claim', target: String(vp.requestId), label: t('领取 RHEA', 'Claim') }
      : null
  },
  near_lst_unstaked: {
    min: 0.0001,
    sym: 'NEAR',
    chain: () => 'near',
    title: (vp) => String(vp.contractId || 'NEAR LST'),
    sub: (vp, sym, t) => t('解质押冷却中', 'Unbonding'),
    amount: (vp, sym, formatBal) => `${formatBal(vp.totalAmount, 4)} NEAR`,
    action: (vp, sym, t) => (vp.canWithdraw && vp.contractId)
      ? { type: 'near_lst_withdraw', target: vp.contractId, label: t('提取', 'Withdraw') }
      : null
  },
  burrow_supply: {
    min: 0.00001,
    sym: 'NEAR',
    chain: () => 'near',
    title: (vp, sym) => `Burrow ${sym}`,
    sub: (vp, sym, t) => t('Burrow 活期存款', 'Burrow Supply Position'),
    amount: (vp, sym, formatBal) => `${formatBal(vp.totalAmount, 4)} ${sym}`,
    action: (vp, sym, t) => ({ type: 'burrow_withdraw', target: `${String(vp.tokenContract || 'wrap.near')}|${String(vp.decimals || 24)}`, label: t('提取', 'Withdraw') })
  }
});

/** NEAR LST 合约表条目。 */
export interface NearLstContract {
  cid: string;
  sym: string;
  name: string;
  actionType: string;
}

/** NEAR 钱包里以 NEP-141 余额形式存在的 LST 合约表（余额来自 wallet.nearNep141Balances[cid].formatted）。 */
export const EARN_NEAR_LST_CONTRACTS: readonly NearLstContract[] = Object.freeze([
  Object.freeze({ cid: 'lst.rhealab.near', sym: 'rNEAR', name: 'Rhea Staked NEAR', actionType: 'near_lst_unstake' }),
  Object.freeze({ cid: 'xtoken.rhealab.near', sym: 'xRHEA', name: 'Staked RHEA', actionType: 'xrhea_unstake' }),
  Object.freeze({ cid: 'meta-pool.near', sym: 'stNEAR', name: 'Meta Pool stNEAR', actionType: 'near_lst_unstake' }),
  Object.freeze({ cid: 'linear-protocol.near', sym: 'LiNEAR', name: 'LiNEAR Protocol', actionType: 'near_lst_unstake' }),
  Object.freeze({ cid: 'v2-nearx.stader-labs.near', sym: 'NearX', name: 'Stader NearX', actionType: 'near_lst_unstake' })
]);

/** Solana LST mint 表条目。 */
export interface SolLstMint {
  poolId: string;
  mint: string;
  sym: string;
  name: string;
}

/** Solana LST mint 表（余额来自 wallet.splBalances[mint]）。 */
export const EARN_SOL_LST_MINTS: readonly SolLstMint[] = Object.freeze([
  Object.freeze({ poolId: 'jito_sol', mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', sym: 'JitoSOL', name: 'Jito Liquid Staking' }),
  Object.freeze({ poolId: 'jupiter_sol', mint: 'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v', sym: 'jupSOL', name: 'Jupiter Staked SOL' }),
  Object.freeze({ poolId: 'marinade_msol', mint: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', sym: 'mSOL', name: 'Marinade Staked SOL' }),
  Object.freeze({ poolId: 'sanctum_inf', mint: '5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm', sym: 'INF', name: 'Sanctum Infinity' })
]);

/** EVM 静态持仓表条目。 */
export interface EvmPositionSpec {
  chain: string;
  contract: string;
  sym: string;
  title: string;
  subtitle: string;
  poolId: string;
  actionType: string;
}

/** EVM 静态持仓表：钱包里没有实时 evmStakingPositions 时按 ERC-20 余额兜底展示。 */
export const EARN_EVM_POSITION_SPECS: readonly EvmPositionSpec[] = Object.freeze([
  Object.freeze({ chain: 'eth', contract: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', sym: 'stETH', title: 'Lido Staked ETH', subtitle: 'Ethereum · Lido', poolId: 'lido_steth', actionType: 'lst_exit' }),
  Object.freeze({ chain: 'eth', contract: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', sym: 'sUSDe', title: 'Ethena Staked USDe', subtitle: 'Ethereum · Ethena', poolId: 'ethena_susde', actionType: 'erc4626_cooldown' }),
  Object.freeze({ chain: 'eth', contract: '0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c', sym: 'aEthUSDC', title: 'Aave V3 Ethereum USDC', subtitle: 'Ethereum · Aave V3', poolId: 'aave_eth_usdc', actionType: 'aave_withdraw' }),
  Object.freeze({ chain: 'eth', contract: '0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8', sym: 'aEthWETH', title: 'Aave V3 Ethereum ETH', subtitle: 'Ethereum · Aave V3', poolId: 'aave_eth_weth', actionType: 'aave_withdraw' }),
  Object.freeze({ chain: 'base', contract: '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB', sym: 'aBasUSDC', title: 'Aave V3 Base USDC', subtitle: 'Base · Aave V3', poolId: 'aave_base_usdc', actionType: 'aave_withdraw' }),
  Object.freeze({ chain: 'arb', contract: '0x724dc807b04555b71ed48a6896b6F41593b8C637', sym: 'aArbUSDCn', title: 'Aave V3 Arbitrum USDC', subtitle: 'Arbitrum · Aave V3', poolId: 'aave_arb_usdc', actionType: 'aave_withdraw' }),
  Object.freeze({ chain: 'arc', contract: '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298', sym: 'steakUSDC', title: 'Steakhouse Prime USDC', subtitle: 'Arc · Morpho', poolId: 'arc_steak_usdc', actionType: 'erc4626_redeem' }),
  Object.freeze({ chain: 'hype', contract: '0xfD739d4e423301CE9385c1fb8850539D657C296D', sym: 'kHYPE', title: 'Kinetiq Staked HYPE', subtitle: 'HyperEVM · Kinetiq', poolId: 'hyper_khype', actionType: 'lst_exit' })
]);

/**
 * ERC-20 余额读取：同时支持嵌套 `erc20Balances[chain][contract]` 与扁平 `erc20Balances[`${chain}_${contract}`]`。
 * 非有限数字一律 0（旧层同口径）；地址大小写不敏感。
 */
export function readErc20PositionBalance({
  erc20Balances,
  chain,
  contract
}: { erc20Balances?: JsonDict | null; chain?: unknown; contract?: unknown } = {}): number {
  if (!erc20Balances || !chain || !contract) return 0;
  const chainKey = String(chain).toLowerCase();
  const addr = String(contract).toLowerCase();
  const chainMap = erc20Balances[chainKey] as JsonDict | undefined;
  const nested = chainMap ? chainMap[addr] : undefined;
  if (typeof nested === 'number' && Number.isFinite(nested)) return nested;
  const flat = erc20Balances[`${chainKey}_${addr}`];
  if (typeof flat === 'number' && Number.isFinite(flat)) return flat;
  return 0;
}

function pushItem(items: EarnPositionItem[], base: Partial<EarnPositionItem>): void {
  items.push({
    actionType: '',
    actionTarget: '',
    actionLabel: '',
    ...base
  } as EarnPositionItem);
}

/** NEAR 验证节点 / oRHEA / xRHEA / NEAR LST / Burrow 五类 NEAR 侧持仓。 */
function collectNearPositions(items: EarnPositionItem[], wallet: JsonDict, t: EarnTranslator, formatBal: EarnAmountFormatter): void {
  const validators = Array.isArray(wallet.nearStakingPositions) ? (wallet.nearStakingPositions as JsonDict[]) : [];
  for (const vp of validators) {
    if (!vp) continue;
    const spec = EARN_NEAR_POSITION_SPECS[String(vp.type)];
    if (spec) {
      if (!(Number(vp.totalAmount) > spec.min)) continue;
      const sym = String(vp.symbol || spec.sym);
      const act = spec.action(vp, sym, t) || {};
      pushItem(items, {
        symbol: sym,
        chain: spec.chain(vp),
        title: String(vp.title || spec.title(vp, sym)),
        subtitle: String(vp.subtitle || spec.sub(vp, sym, t)),
        amountText: spec.amount(vp, sym, formatBal),
        actionType: String(act.type || ''),
        actionTarget: act.target === undefined || act.target === null ? '' : String(act.target),
        actionLabel: String(act.label || '')
      });
      continue;
    }
    const buckets = partitionStakingPositionAmounts(vp);
    if (!buckets.hasPosition) continue;
    const unlocked = buckets.unstaking + buckets.withdrawable;
    let statusText: string;
    if (buckets.mode === 'mixed') {
      statusText = `${t('质押中', 'Staked')}: ${formatBal(buckets.staked, 4)} · ${buckets.ready ? t('可提现', 'Withdrawable') : t('解质押冷却中', 'Unstaking')}: ${formatBal(unlocked, 4)}`;
    } else if (buckets.mode === 'staked') {
      statusText = t('验证节点质押中', 'Validator Staked');
    } else {
      statusText = buckets.ready ? t('已解质押 · 可提取', 'Unstaked · Ready') : t('解质押冷却中 (4 Epochs)', 'Unstaking (Cooldown)');
    }
    pushItem(items, {
      symbol: 'NEAR',
      chain: 'near',
      title: vp.poolId as string,
      subtitle: statusText,
      amountText: `${formatBal(buckets.total, 4)} NEAR`,
      actionType: buckets.ready ? 'near_withdraw' : (buckets.staked > 0 ? 'near_unstake' : ''),
      actionTarget: vp.poolId as string,
      actionLabel: buckets.ready ? t('提取', 'Withdraw') : (buckets.staked > 0 ? t('解质押', 'Unstake') : '')
    });
  }

  const nepMap = (wallet.nearNep141Balances || {}) as JsonDict;
  for (const lst of EARN_NEAR_LST_CONTRACTS) {
    const entry = nepMap[lst.cid] as JsonDict | undefined;
    const balance = entry && entry.formatted;
    if (typeof balance === 'number' && balance > EARN_POSITION_DUST.TINY) {
      pushItem(items, {
        symbol: lst.sym,
        chain: 'near',
        title: lst.name,
        subtitle: lst.cid,
        amountText: `${formatBal(balance, 4)} ${lst.sym}`,
        actionType: lst.actionType,
        actionTarget: `${lst.cid}|${balance}`,
        actionLabel: t('解质押', 'Unstake')
      });
    }
  }
}

/** Solana 验证节点 / Jupiter DAO / Solana LST 三类持仓。 */
function collectSolanaPositions(items: EarnPositionItem[], wallet: JsonDict, t: EarnTranslator, formatBal: EarnAmountFormatter): void {
  const solPositions = Array.isArray(wallet.solStakingPositions) ? (wallet.solStakingPositions as JsonDict[]) : [];
  for (const sp of solPositions) {
    if (!sp || !(Number(sp.amount) > EARN_POSITION_DUST.TINY)) continue;
    const isJup = sp.type === 'jupiter_dao';
    const subAddr = String(sp.subtitle || '');
    const shortAddr = subAddr.length > 12 ? `${subAddr.slice(0, 6)}...${subAddr.slice(-4)}` : subAddr;
    let actionType = '';
    let actionTarget = '';
    let actionLabel = '';
    if (isJup) {
      if (sp.canWithdraw) {
        actionType = 'jup_dao_withdraw';
        actionTarget = 'withdraw';
        actionLabel = t('提取', 'Withdraw');
      } else if (sp.isMaxLock) {
        actionType = 'jup_dao_toggle';
        actionTarget = 'toggle_max_lock';
        actionLabel = t('开启解锁', 'Unstake');
      }
    } else if (sp.type === 'sol_validator' && sp.subtitle) {
      if (sp.isDeactivating && sp.isReadyToWithdraw) {
        actionType = 'sol_validator_withdraw';
        actionTarget = `${String(sp.subtitle)}|${sp.lamports || 0}|${sp.amount || 0}`;
        actionLabel = t('提取', 'Withdraw');
      } else if (sp.isDeactivating) {
        actionLabel = t('冷却中', 'Cooling');
      } else {
        actionType = 'sol_validator_deactivate';
        actionTarget = `${String(sp.subtitle)}|${sp.amount || 0}`;
        actionLabel = t('解质押', 'Unstake');
      }
    }
    const sym = String(sp.symbol || (isJup ? 'JUP' : 'SOL'));
    pushItem(items, {
      symbol: sym,
      chain: String(sp.chain || 'sol'),
      title: String(sp.title || (isJup ? 'Jupiter DAO (ASR)' : 'Solana Validator')),
      subtitle: isJup
        ? t('Jupiter DAO 锁仓质押', 'Jupiter DAO Locked Stake')
        : (shortAddr ? `${t('验证节点质押', 'Validator Stake')} · ${shortAddr}` : t('Solana 原生质押', 'Solana Native Stake')),
      amountText: `${formatBal(sp.amount, 4)} ${sym}`,
      actionType,
      actionTarget,
      actionLabel
    });
  }

  const spl = (wallet.splBalances || {}) as JsonDict;
  for (const sl of EARN_SOL_LST_MINTS) {
    const balance = spl[sl.mint];
    if (typeof balance === 'number' && balance > EARN_POSITION_DUST.TINY) {
      pushItem(items, {
        symbol: sl.sym,
        chain: 'sol',
        title: sl.name,
        subtitle: 'Solana LST',
        amountText: `${formatBal(balance, 4)} ${sl.sym}`,
        actionType: 'lst_exit',
        actionTarget: `${sl.poolId}|${balance}`,
        actionLabel: t('换回 SOL', 'Exit')
      });
    }
  }
}

/** EVM：实时 evmStakingPositions 优先，未被覆盖的再按静态 ERC-20 余额兜底（同 poolId 不重复出行）。 */
function collectEvmPositions(items: EarnPositionItem[], wallet: JsonDict, t: EarnTranslator, formatBal: EarnAmountFormatter): void {
  const seenPoolIds = new Set<string>();
  const live = Array.isArray(wallet.evmStakingPositions) ? (wallet.evmStakingPositions as JsonDict[]) : [];
  for (const ep of live) {
    if (!ep || !(Number(ep.amount) > EARN_POSITION_DUST.TINY)) continue;
    if (ep.poolId) seenPoolIds.add(String(ep.poolId));
    let actionType = '';
    let actionTarget = '';
    let actionLabel = '';
    if (ep.type === 'aave_v3' && ep.canWithdraw !== false && ep.poolId) {
      actionType = 'aave_withdraw';
      actionTarget = String(ep.poolId);
      actionLabel = t('提取', 'Withdraw');
    } else if (ep.type === 'erc4626' && ep.poolId) {
      if (ep.canUnstakeCooldown) {
        actionType = 'erc4626_unstake';
        actionTarget = String(ep.poolId);
        actionLabel = t('领取', 'Claim');
      } else if (ep.needsCooldown) {
        actionType = 'erc4626_cooldown';
        actionTarget = String(ep.poolId);
        actionLabel = t('发起冷却', 'Cooldown');
      } else if (ep.canRedeem) {
        actionType = 'erc4626_redeem';
        actionTarget = String(ep.poolId);
        actionLabel = t('赎回', 'Redeem');
      }
    } else if (ep.type === 'liquid_lst' && ep.canExit && ep.poolId) {
      actionType = 'lst_exit';
      actionTarget = `${String(ep.poolId)}|${String(ep.amount)}`;
      actionLabel = t('换回', 'Exit');
    }
    pushItem(items, {
      symbol: (ep.outSymbol || ep.symbol) as string,
      chain: String(ep.chain || 'eth'),
      title: (ep.title || ep.poolId) as string,
      subtitle: String(ep.subtitle || `${String(ep.chain || 'eth').toUpperCase()} Earn`),
      amountText: `${formatBal(ep.amount, 4)} ${String(ep.symbol || ep.outSymbol)}`,
      actionType,
      actionTarget,
      actionLabel
    });
  }

  for (const ep of EARN_EVM_POSITION_SPECS) {
    if (ep.poolId && seenPoolIds.has(ep.poolId)) continue;
    const balance = readErc20PositionBalance({ erc20Balances: wallet.erc20Balances as JsonDict | undefined, chain: ep.chain, contract: ep.contract });
    if (!(balance > EARN_POSITION_DUST.TINY)) continue;
    const isExit = ep.actionType === 'lst_exit';
    pushItem(items, {
      symbol: ep.sym,
      chain: ep.chain,
      title: ep.title,
      subtitle: ep.subtitle,
      amountText: `${formatBal(balance, 4)} ${ep.sym}`,
      actionType: ep.actionType || '',
      actionTarget: isExit ? `${ep.poolId}|${balance}` : (ep.poolId || ''),
      actionLabel: isExit
        ? t('换回', 'Exit')
        : (ep.actionType === 'erc4626_cooldown'
            ? t('发起冷却', 'Cooldown')
            : (ep.actionType === 'erc4626_redeem' ? t('赎回', 'Redeem') : t('提取', 'Withdraw')))
    });
  }
}

/**
 * Earn 持仓区视图模型（唯一实现）。
 */
export function buildEarnPositionItems({
  wallet,
  t = DEFAULT_T,
  formatBal = defaultFormatAmount
}: { wallet?: JsonDict | null; t?: EarnTranslator; formatBal?: EarnAmountFormatter } = {}): EarnPositionItem[] {
  const items: EarnPositionItem[] = [];
  if (!wallet || typeof wallet !== 'object') return items;
  collectNearPositions(items, wallet, t, formatBal);
  collectSolanaPositions(items, wallet, t, formatBal);
  collectEvmPositions(items, wallet, t, formatBal);
  return items;
}
