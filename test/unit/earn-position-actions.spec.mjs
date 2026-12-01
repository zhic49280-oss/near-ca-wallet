// Domain · Earn 持仓视图模型与持仓动作计划（真实调用 + 已知答案）。
// 覆盖：持仓阈值/动作判定/ERC-20 余额两种存法、动作→链适配器方法映射、金额与流水口径、
// txHash 缺失必须失败、赎回预览、锁仓提示、质押前置入参装配，以及 APY 佣金权重/TVL/最低质押/奖励预估口径。
import { describe, expect, it } from 'vitest';
import {
  buildEarnPositionItems,
  readErc20PositionBalance,
  EARN_POSITION_DUST
} from '../../src/domain/earn/position-items.mjs';
import {
  planEarnPositionAction,
  resolveEarnActionChain,
  buildEarnRedeemPreviewView,
  assertEarnTxHash
} from '../../src/domain/earn/actions.mjs';
import {
  buildStakePreflightPlan,
  assertStakePreconditions,
  resolveStakeGasReserve
} from '../../src/domain/earn/execute.mjs';
import {
  buildEarnLockupNotice,
  resolvePoolStakersText,
  resolveEarnPoolMinStake,
  computeEarnOutputAmount
} from '../../src/domain/earn/pools.mjs';
import { apyFromValidatorMetrics, apyFromRewardPerSecond } from '../../src/domain/earn/metrics-core.mjs';
import { formatTvlToken } from '../../src/domain/earn/format-metrics.mjs';

const t = (zh) => zh;

describe('buildEarnPositionItems · NEAR 侧持仓', () => {
  it('splits a mixed validator position and keeps the unstake action while cooling down', () => {
    const items = buildEarnPositionItems({
      wallet: {
        nearStakingPositions: [{ poolId: 'validator.poolv1.near', stakedNear: 2, unstakedNear: 3, totalNear: 5, canWithdraw: false }]
      },
      t
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      symbol: 'NEAR',
      chain: 'near',
      title: 'validator.poolv1.near',
      subtitle: '质押中: 2 · 解质押冷却中: 3',
      amountText: '5 NEAR',
      actionType: 'near_unstake',
      actionTarget: 'validator.poolv1.near',
      actionLabel: '解质押'
    });
  });

  it('turns a fully unstaked validator into a withdraw row, and a staked-only one into unstake', () => {
    const ready = buildEarnPositionItems({
      wallet: { nearStakingPositions: [{ poolId: 'v1', stakedNear: 0, unstakedNear: 3, totalNear: 3, canWithdraw: true }] },
      t
    });
    expect(ready[0]).toMatchObject({ subtitle: '已解质押 · 可提取', amountText: '3 NEAR', actionType: 'near_withdraw' });
    const staked = buildEarnPositionItems({
      wallet: { nearStakingPositions: [{ poolId: 'v2', stakedNear: 1.5, totalNear: 1.5 }] },
      t
    });
    expect(staked[0]).toMatchObject({ subtitle: '验证节点质押中', actionType: 'near_unstake', actionLabel: '解质押' });
  });

  it('maps oRHEA lock-convert claims and drops positions below the dust threshold', () => {
    const items = buildEarnPositionItems({
      wallet: {
        nearStakingPositions: [
          { type: 'lock_convert', poolId: 'rhea_orhea_convert', totalAmount: 1.5, canClaim: true, claimableIds: ['c1', 'c2'] },
          { type: 'lock_convert', poolId: 'dust_convert', totalAmount: 0.000001, canClaim: true, claimableIds: ['c3'] }
        ]
      },
      t
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      symbol: 'oRHEA',
      title: 'rhea_orhea_convert',
      subtitle: '锁仓兑换中',
      amountText: '1.5 oRHEA',
      actionType: 'orhea_claim',
      actionTarget: 'c1,c2',
      actionLabel: '领取 RHEA'
    });
    expect(EARN_POSITION_DUST.TINY).toBe(0.00001);
  });

  it('reads NEAR LST NEP-141 balances into unstake rows', () => {
    const items = buildEarnPositionItems({
      wallet: { nearNep141Balances: { 'meta-pool.near': { formatted: 2.5 }, 'lst.rhealab.near': { formatted: 0.000001 } } },
      t
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      symbol: 'stNEAR',
      title: 'Meta Pool stNEAR',
      subtitle: 'meta-pool.near',
      amountText: '2.5 stNEAR',
      actionType: 'near_lst_unstake',
      actionTarget: 'meta-pool.near|2.5'
    });
  });
});

describe('buildEarnPositionItems · Solana / EVM 持仓', () => {
  it('marks a ready Solana validator withdraw with account|lamports|amount target', () => {
    const items = buildEarnPositionItems({
      wallet: {
        solStakingPositions: [{
          type: 'sol_validator',
          subtitle: 'STAKEacct111',
          amount: 1.25,
          lamports: 1250000000,
          isDeactivating: true,
          isReadyToWithdraw: true
        }]
      },
      t
    });
    expect(items[0]).toMatchObject({
      symbol: 'SOL',
      chain: 'sol',
      amountText: '1.25 SOL',
      actionType: 'sol_validator_withdraw',
      actionTarget: 'STAKEacct111|1250000000|1.25',
      actionLabel: '提取'
    });
  });

  it('keeps Jupiter max-lock positions actionable and cooling validators read-only', () => {
    const items = buildEarnPositionItems({
      wallet: {
        solStakingPositions: [
          { type: 'jupiter_dao', amount: 10, isMaxLock: true, canWithdraw: false },
          { type: 'sol_validator', subtitle: 'CoolingAcct', amount: 2, isDeactivating: true }
        ]
      },
      t
    });
    expect(items[0]).toMatchObject({ symbol: 'JUP', actionType: 'jup_dao_toggle', actionTarget: 'toggle_max_lock', actionLabel: '开启解锁' });
    expect(items[1]).toMatchObject({ actionType: '', actionLabel: '冷却中', amountText: '2 SOL' });
  });

  it('dedupes live EVM positions against the static ERC-20 table', () => {
    const items = buildEarnPositionItems({
      wallet: {
        evmStakingPositions: [{ type: 'liquid_lst', poolId: 'lido_steth', chain: 'eth', symbol: 'stETH', amount: 1, canExit: true }],
        erc20Balances: { eth: { '0xae7ab96520de3a18e5e111b5eaab095312d7fe84': 5 } }
      },
      t
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      symbol: 'stETH',
      chain: 'eth',
      amountText: '1 stETH',
      actionType: 'lst_exit',
      actionTarget: 'lido_steth|1'
    });
  });

  it('falls back to the static ERC-20 table with the exact cooldown/redeem/withdraw labels', () => {
    const items = buildEarnPositionItems({
      wallet: {
        erc20Balances: {
          base: { '0x4e65fe4dba92790696d040ac24aa414708f5c0ab': 4 },
          'arc_0xbeef0016cb2fd5c352ea7ca08a9f54739dfa7298': 3
        }
      },
      t
    });
    const baseUsdc = items.find((item) => item.actionTarget === 'aave_base_usdc');
    expect(baseUsdc).toMatchObject({ symbol: 'aBasUSDC', actionType: 'aave_withdraw', actionLabel: '提取', amountText: '4 aBasUSDC' });
    const arc = items.find((item) => item.actionTarget === 'arc_steak_usdc');
    expect(arc).toMatchObject({ actionType: 'erc4626_redeem', actionLabel: '赎回', amountText: '3 steakUSDC' });
  });

  it('reads both nested and flat ERC-20 balance maps and never invents a number', () => {
    expect(readErc20PositionBalance({ erc20Balances: { base: { '0xabc': 2 } }, chain: 'BASE', contract: '0xABC' })).toBe(2);
    expect(readErc20PositionBalance({ erc20Balances: { base_0xabc: 3 }, chain: 'base', contract: '0xabc' })).toBe(3);
    expect(readErc20PositionBalance({ erc20Balances: { base: { '0xabc': 'x' } }, chain: 'base', contract: '0xabc' })).toBe(0);
    expect(readErc20PositionBalance({ erc20Balances: null, chain: 'base', contract: '0xabc' })).toBe(0);
    expect(readErc20PositionBalance({})).toBe(0);
  });

  it('returns an empty list instead of fake rows for a wallet without positions', () => {
    expect(buildEarnPositionItems({ wallet: {}, t })).toEqual([]);
    expect(buildEarnPositionItems({ wallet: null, t })).toEqual([]);
  });
});

describe('planEarnPositionAction · 动作 → 链适配器方法映射', () => {
  const findPool = (poolId) => ({
    lido_steth: { chain: 'eth', inSymbol: 'ETH', outSymbol: 'stETH', name: 'Lido Staked ETH' },
    aave_base_usdc: { chain: 'base', inSymbol: 'USDC', chainLabel: 'Base' },
    ethena_susde: { chain: 'eth', inSymbol: 'USDC', name: 'Ethena Staked USDe' }
  })[poolId] || null;

  it('plans the Solana deactivate call with the stake account and amount from the row target', () => {
    const plan = planEarnPositionAction({ actionType: 'sol_validator_deactivate', actionTarget: 'STAKEacct|2.5', t });
    expect(plan.chain).toBe('sol');
    expect(plan.needsEthers).toBe(false);
    expect(plan.calls).toEqual([{ method: 'deactivateSolanaStakeAccount', args: { stakeAccount: 'STAKEacct' } }]);
    expect(plan.record({ txHash: 'h' })).toEqual({
      symbol: 'SOL',
      chain: 'sol',
      amount: 2.5,
      title: 'SOL 验证节点解押 · STAKEacct'
    });
    expect(plan.toastZh).toBe('已提交 SOL 质押解押 (冷却约 1 Epoch)');
    expect(plan.toastEn).toBe('SOL stake deactivation submitted');
  });

  it('plans NEAR validator unstake/withdraw and derives the recorded amount from the wallet snapshot', () => {
    const wallet = { nearStakingPositions: [{ poolId: 'v1', stakedNear: 2, unstakedNear: 3, totalNear: 5 }] };
    const unstake = planEarnPositionAction({ actionType: 'near_unstake', actionTarget: 'v1', wallet, t });
    expect(unstake.calls).toEqual([{ method: 'unstakeFromNearValidator', args: { validatorId: 'v1' } }]);
    expect(unstake.record({}).amount).toBe(2);
    const withdraw = planEarnPositionAction({ actionType: 'near_withdraw', actionTarget: 'v1', wallet, t });
    expect(withdraw.calls[0].method).toBe('withdrawFromNearValidator');
    expect(withdraw.record({}).amount).toBe(3);
  });

  it('plans an Aave withdraw with max by default and the real pool balance in the activity record', () => {
    const plan = planEarnPositionAction({
      actionType: 'aave_withdraw',
      actionTarget: 'aave_base_usdc',
      findPool,
      readPoolTokenBalance: (pool) => (pool && pool.inSymbol === 'USDC' ? 12.5 : 0),
      t
    });
    expect(plan.chain).toBe('base');
    expect(plan.needsEthers).toBe(true);
    expect(plan.calls).toEqual([{ method: 'withdrawFromAaveV3', args: { poolId: 'aave_base_usdc', amount: 'max' } }]);
    expect(plan.record({})).toEqual({
      symbol: 'USDC',
      chain: 'base',
      amount: 12.5,
      title: 'Aave V3 提取 · aave_base_usdc'
    });
  });

  it('prefers the user-entered amount over the position size (Aave / Burrow / ERC-4626)', () => {
    const aave = planEarnPositionAction({ actionType: 'aave_withdraw', actionTarget: 'aave_base_usdc', customAmount: 3, findPool, t });
    expect(aave.calls[0].args.amount).toBe('3');
    expect(aave.record({}).amount).toBe(3);

    const burrow = planEarnPositionAction({ actionType: 'burrow_withdraw', actionTarget: 'wrap.near|24', t });
    expect(burrow.calls).toEqual([{
      method: 'withdrawFromBurrow',
      args: { tokenContract: 'wrap.near', amount: 'max', decimals: 24 }
    }]);
    expect(burrow.record({ amount: 3 })).toEqual({ symbol: 'NEAR', chain: 'near', amount: 3, title: 'Burrow 提取 · NEAR' });

    const vault = planEarnPositionAction({ actionType: 'erc4626_cooldown', actionTarget: 'ethena_susde', findPool, t });
    expect(vault.calls[0].args).toEqual({ poolId: 'ethena_susde', shares: 'max', mode: 'cooldown' });
    expect(vault.record({}).title).toBe('Ethena Staked USDe (cooldown)');
    expect(vault.toastZh).toBe('已发起 sUSDe 冷却解锁期');
    expect(vault.toastEn).toBe('sUSDe cooldown initiated');
  });

  it('plans an LST exit on the pool chain and only loads ethers for EVM chains', () => {
    const evmExit = planEarnPositionAction({ actionType: 'lst_exit', actionTarget: 'lido_steth|1.5', findPool, t });
    expect(evmExit.chain).toBe('eth');
    expect(evmExit.needsEthers).toBe(true);
    expect(evmExit.calls).toEqual([{ method: 'exitLiquidStakingToken', args: { poolId: 'lido_steth', amount: 1.5 } }]);
    expect(evmExit.record({})).toEqual({
      symbol: 'stETH',
      toSymbol: 'ETH',
      chain: 'eth',
      amount: 1.5,
      title: '流动性质押换回 · Lido Staked ETH'
    });

    const solExit = planEarnPositionAction({ actionType: 'lst_exit', actionTarget: 'jito_sol|2', findPool: () => null, t });
    expect(solExit.chain).toBe('sol');
    expect(solExit.needsEthers).toBe(false);
  });

  it('plans Jupiter / NEAR LST actions exactly as the legacy branches did', () => {
    const jup = planEarnPositionAction({
      actionType: 'jup_dao_toggle',
      actionTarget: 'toggle_max_lock',
      wallet: { solStakingPositions: [{ type: 'jupiter_dao', amount: 10 }] },
      t
    });
    expect(jup.calls).toEqual([{ method: 'unstakeJupiterDao', args: { action: 'toggle_max_lock' } }]);
    expect(jup.record({}).amount).toBe(10);
    expect(jup.toastZh).toBe('已关闭永久锁仓，30天解锁倒计时开始');

    const withdrawAll = planEarnPositionAction({ actionType: 'near_lst_withdraw', actionTarget: 'meta-pool.near', t });
    expect(withdrawAll.calls).toEqual([{ method: 'unstakeFromNearLst', args: { contractId: 'meta-pool.near', action: 'withdraw_all' } }]);

    const claim = planEarnPositionAction({ actionType: 'orhea_claim', actionTarget: 'c1,c2', t });
    expect(claim.calls).toEqual([{ method: 'claimRheaOrheaConversion', args: { conversionIds: ['c1', 'c2'] } }]);
  });

  it('resolves the action chain by fixed chain / pool config with the legacy defaults', () => {
    expect(resolveEarnActionChain({ actionType: 'jup_dao_withdraw' })).toBe('sol');
    expect(resolveEarnActionChain({ actionType: 'aave_withdraw', actionTarget: 'aave_base_usdc', findPool })).toBe('base');
    expect(resolveEarnActionChain({ actionType: 'aave_withdraw', actionTarget: 'ghost', findPool })).toBe('eth');
    expect(resolveEarnActionChain({ actionType: 'lst_exit', actionTarget: 'ghost|1', findPool })).toBe('sol');
    expect(resolveEarnActionChain({ actionType: 'near_unstake' })).toBe('near');
  });

  it('refuses unknown actions instead of falling through to a fake success', () => {
    expect(planEarnPositionAction({ actionType: 'not_a_real_action', actionTarget: 'x', t })).toBeNull();
    expect(planEarnPositionAction({ t })).toBeNull();
  });

  it('rejects a broadcast result without a real tx hash', () => {
    expect(assertEarnTxHash({ txHash: '  ABC123  ' }, { actionType: 'aave_withdraw' })).toBe('ABC123');
    expect(() => assertEarnTxHash({}, { actionType: 'aave_withdraw' })).toThrow(/no tx hash/);
    try {
      assertEarnTxHash(null, { actionType: 'lst_exit' });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('EARN_TX_HASH_MISSING');
      expect(err.details).toEqual({ actionType: 'lst_exit' });
    }
  });
});

describe('buildEarnRedeemPreviewView · 赎回预览', () => {
  it('uses the chain fee text, keeps the auth label and only adds an amount row when given', () => {
    const near = buildEarnRedeemPreviewView({ chain: 'near', authLabel: '解质押 NEAR (v1)', chainName: 'NEAR', t });
    expect(near).toEqual({
      title: '确认赎回 / 领取',
      subtitle: '解质押 NEAR (v1)',
      networkPath: 'NEAR',
      feeText: '< 0.01 NEAR',
      detailRows: [],
      confirmLabel: '确认执行',
      steps: [{ title: '解质押 NEAR (v1)', chain: 'near' }]
    });
    const sol = buildEarnRedeemPreviewView({ chain: 'sol', authLabel: 'x', chainName: 'SOL', t });
    expect(sol.feeText).toBe('≈ 0.0005 SOL');
    const evm = buildEarnRedeemPreviewView({ chain: 'base', authLabel: 'x', chainName: 'Base', amount: 2.5, t });
    expect(evm.feeText).toBe('由网络自动扣除');
    expect(evm.detailRows).toEqual([{ label: '操作数量', value: '2.5', mono: true }]);
  });
});

describe('锁仓提示 / 人数 / 最低质押（已知答案）', () => {
  it('maps pool lockup kinds to the exact bilingual notices', () => {
    expect(buildEarnLockupNotice({ id: 'jupiter_jup' }, t)).toContain('Jupiter DAO 质押将开启永久锁仓');
    expect(buildEarnLockupNotice({ id: 'ethena_susde' }, t)).toContain('7 天冷却期');
    expect(buildEarnLockupNotice({ id: 'metapool_stnear', chain: 'near' }, t)).toContain('4 Epochs');
    expect(buildEarnLockupNotice({ id: 'rhea_orhea_convert', chain: 'near' }, t)).toContain('15~181');
    expect(buildEarnLockupNotice({ id: 'burrow_near_wnear', chain: 'near', isBurrowSupply: true }, t)).toBe('');
    expect(buildEarnLockupNotice(null, t)).toBe('');
  });

  it('shows stakers only for real positive counts', () => {
    expect(resolvePoolStakersText({ stakersCount: 1234 })).toBe('1,234');
    expect(resolvePoolStakersText({ stakersCount: 0 })).toBe('--');
    expect(resolvePoolStakersText({ stakersCount: '12' })).toBe('--');
    expect(resolvePoolStakersText({})).toBe('--');
    expect(resolvePoolStakersText(null)).toBe('--');
  });

  it('keeps the legacy minimum stake thresholds', () => {
    expect(resolveEarnPoolMinStake({ chain: 'near', inSymbol: 'NEAR' })).toBe(1);
    expect(resolveEarnPoolMinStake({ chain: 'near', id: 'metapool_stnear' })).toBe(1);
    expect(resolveEarnPoolMinStake({ chain: 'near', inSymbol: 'NEAR', isBurrowSupply: true })).toBe(0.05);
    expect(resolveEarnPoolMinStake({ chain: 'eth', inSymbol: 'ETH' })).toBe(0);
  });
});

describe('buildStakePreflightPlan · 质押前置入参装配', () => {
  it('assembles native balance / gas reserve / chain buffer from the injected snapshot', () => {
    const plan = buildStakePreflightPlan({
      pool: { chain: 'near', inSymbol: 'NEAR', minStake: 1 },
      amount: 2,
      available: 2,
      wallet: { nativeBalances: { near: 3.4 } },
      gasBuffers: { near: 0.05, eth: 0.005 }
    });
    expect(plan.preflight).toMatchObject({ amount: 2, available: 2, nativeAvailable: 3.4, wrappedBalance: null, gasReserve: 0.12, minNativeBuffer: 0.05 });
    expect(plan.validate).toEqual({ chain: 'near', tokenSymbol: 'NEAR', amount: 2, isNative: true, tokenBalance: null });
  });

  it('falls back to wallet.nearBalance only on NEAR and keeps the wrap balance for supply pools', () => {
    const legacyNear = buildStakePreflightPlan({
      pool: { chain: 'near', inSymbol: 'NEAR' },
      amount: 1,
      wallet: { nearBalance: 1.7 }
    });
    expect(legacyNear.preflight.nativeAvailable).toBe(1.7);

    const wrap = buildStakePreflightPlan({
      pool: { chain: 'near', inSymbol: 'NEAR', isNativeWrapSupply: true, isTokenStake: true },
      amount: 8,
      available: 8,
      wallet: { nativeBalances: { near: 3 } },
      readWrappedBalance: (pool) => (pool.isNativeWrapSupply ? 5 : 0)
    });
    expect(wrap.preflight.wrappedBalance).toBe(5);
    expect(wrap.validate).toEqual({ chain: 'near', tokenSymbol: 'NEAR', amount: 8, isNative: false, tokenBalance: 8 });
  });

  it('throws the domain codes: below minimum stake, native gas buffer, wrap shortfall', () => {
    const belowMin = buildStakePreflightPlan({ pool: { chain: 'near', inSymbol: 'NEAR', minStake: 1 }, amount: 0.5, wallet: { nativeBalances: { near: 2 } } });
    expect(() => assertStakePreconditions(belowMin.preflight)).toThrow(/below pool minimum/);

    const buffer = buildStakePreflightPlan({
      pool: { chain: 'near', inSymbol: 'NEAR' },
      amount: 2,
      wallet: { nativeBalances: { near: 0.01 } },
      gasBuffers: { near: 0.05 }
    });
    try {
      assertStakePreconditions(buffer.preflight);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('EARN_GAS_BUFFER_SHORTFALL');
      expect(err.details).toMatchObject({ available: 0.01, required: 0.05 });
    }

    const wrap = buildStakePreflightPlan({
      pool: { chain: 'near', inSymbol: 'NEAR', isNativeWrapSupply: true, isTokenStake: true },
      amount: 8,
      wallet: { nativeBalances: { near: 3 } },
      readWrappedBalance: () => 5
    });
    try {
      assertStakePreconditions(wrap.preflight);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('EARN_GAS_RESERVE_SHORTFALL');
      expect(err.details).toMatchObject({ nativeShortfall: 3, gasReserve: 0.12, required: 3.12 });
    }
  });

  it('reserves 0.12 on NEAR, 0.005 on ETH and 0.002 elsewhere', () => {
    expect(resolveStakeGasReserve({ chain: 'near' })).toBe(0.12);
    expect(resolveStakeGasReserve({ chain: 'eth' })).toBe(0.005);
    expect(resolveStakeGasReserve({ chain: 'base' })).toBe(0.002);
    expect(resolveStakeGasReserve({ chain: 'sol' })).toBe(0.002);
    expect(resolveStakeGasReserve(null)).toBe(0.002);
  });

  it('returns null for a missing pool so the caller must refuse the order', () => {
    expect(buildStakePreflightPlan({ pool: null, amount: 1 })).toBeNull();
  });
});

describe('口径回归 · APY 佣金权重 / TVL / 奖励预估（已知答案）', () => {
  it('takes the commission-weighted validator APY net value and the unit-price rate as-is', () => {
    const vm = apyFromValidatorMetrics({ st_near_30_day_apy: '9.126', linear_3_day_apy: '8.005', st_near_price: '1.0123' });
    expect(vm.stNearApy).toBe(9.13);
    expect(vm.linearApy).toBe(8.01);
    expect(vm.stNearRate).toBeCloseTo(0.9878494, 6);
    expect(apyFromValidatorMetrics({})).toEqual({ stNearApy: null, stNearRate: null, linearApy: null });
  });

  it('formats TVL text with the compact zh/en units', () => {
    expect(formatTvlToken(1234567, 'NEAR', 4567890, 'zh')).toBe('123万 NEAR ($457万)');
    expect(formatTvlToken(1234567, 'NEAR', 4567890, 'en')).toBe('1.23M NEAR ($4.57M)');
    expect(formatTvlToken(0, 'NEAR', 100, 'zh')).toBeNull();
  });

  it('estimates the reward APY from reward-per-second and the expected output from the unit rate', () => {
    expect(apyFromRewardPerSecond({ rewardPerSec: 0.001, lockedAmount: 50000 })).toBe(63.07);
    expect(apyFromRewardPerSecond({ rewardPerSec: 0.001, lockedAmount: 50000, maxPercent: 50 })).toBeNull();
    expect(apyFromRewardPerSecond({ rewardPerSec: 0, lockedAmount: 50000 })).toBeNull();
    expect(computeEarnOutputAmount({ amount: 100, rate: 0.97 })).toBeCloseTo(97, 12);
  });
});
