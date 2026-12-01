import { describe, expect, it } from 'vitest';
import {
  planAaveWithdraw,
  planBurrowWithdraw,
  planErc4626Redeem,
  planValidatorUnstake,
  planValidatorWithdraw,
  resolveBurrowInternalDecimals,
  resolveCooldownRemainHours
} from '../../src/domain/earn/redeem.mjs';

const AAVE_ETH_USDC = {
  id: 'aave_eth_usdc',
  chain: 'eth',
  chainLabel: 'Ethereum',
  contract: '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2',
  tokenContract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  decimals: 6,
  isAaveV3: true
};

const STEAK_ARC = {
  id: 'arc_steak_usdc',
  chain: 'arc',
  chainLabel: 'Arc',
  contract: '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298',
  outDecimals: 6,
  isErc4626: true
};

const ETHENA = {
  id: 'ethena_susde',
  chain: 'eth',
  chainLabel: 'Ethereum',
  contract: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497',
  outDecimals: 18,
  isErc4626: true
};

describe('earn redeem · NEAR validator', () => {
  it('plans unstake_all with the protocol gas budget and rejects a thin NEAR balance', () => {
    const plan = planValidatorUnstake({ validatorId: 'astro-stakers.poolv1.near', nearBalance: 0.5 });
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]).toMatchObject({
      methodName: 'unstake_all',
      receiverId: 'astro-stakers.poolv1.near',
      argsJson: '{}',
      gas: '80000000000000',
      depositYocto: '0'
    });
    expect(() => planValidatorUnstake({ validatorId: 'astro-stakers.poolv1.near', nearBalance: 0.019 }))
      .toThrowError(/Insufficient NEAR/);
  });

  it('gates withdraw_all on readiness only when readiness data is supplied', () => {
    const ungated = planValidatorWithdraw({ validatorId: 'v.near', nearBalance: 1 });
    expect(ungated.readinessChecked).toBe(false);
    expect(ungated.steps[0].methodName).toBe('withdraw_all');

    expect(() => planValidatorWithdraw({ validatorId: 'v.near', canWithdraw: false, unstakedNear: 3, nearBalance: 1 }))
      .toThrowError(/not withdrawable yet/);
    const gated = planValidatorWithdraw({ validatorId: 'v.near', canWithdraw: true, unstakedNear: 3, nearBalance: 1 });
    expect(gated.readinessChecked).toBe(true);
    expect(gated.claimable).toBe(3);
  });
});

describe('earn redeem · Aave V3 withdraw', () => {
  it('converts a decimal amount with the pool decimals (1 USDC = 1e6)', () => {
    expect(planAaveWithdraw({ pool: AAVE_ETH_USDC, amount: 12.5, chainBalance: 1 }).rawAmount).toBe('12500000');
    expect(planAaveWithdraw({ pool: AAVE_ETH_USDC, amount: '0.000001', chainBalance: 1 }).rawAmount).toBe('1');
  });

  it('maps max to a max flag instead of inventing an amount', () => {
    const plan = planAaveWithdraw({ pool: AAVE_ETH_USDC, amount: 'MAX', chainBalance: 1 });
    expect(plan.isMax).toBe(true);
    expect(plan.rawAmount).toBe('max');
    expect(plan.asset).toBe(AAVE_ETH_USDC.tokenContract);
    expect(plan.to).toBe(AAVE_ETH_USDC.contract);
  });

  it('rejects before any RPC when native gas is under the chain buffer', () => {
    expect(() => planAaveWithdraw({ pool: AAVE_ETH_USDC, amount: 'max', chainBalance: 0.0014, minGas: 0.0015 }))
      .toThrowError(/Insufficient Ethereum/);
  });

  it('rejects a zero or non-numeric amount', () => {
    expect(() => planAaveWithdraw({ pool: AAVE_ETH_USDC, amount: 'abc', chainBalance: 1 }))
      .toThrowError(/Withdraw amount must be positive/);
    expect(() => planAaveWithdraw({ pool: AAVE_ETH_USDC, amount: '0', chainBalance: 1 }))
      .toThrowError(/Withdraw amount must be positive/);
  });
});

describe('earn redeem · Burrow withdraw', () => {
  it('uses extra_decimals to reach the internal 30-decimal balance (wrap.near 24 + 6)', () => {
    const plan = planBurrowWithdraw({
      tokenContract: 'wrap.near',
      amount: '1.5',
      decimals: 24,
      assetInfo: { config: { extra_decimals: 6 } },
      nearBalance: 1
    });
    expect(plan.internalDecimals).toBe(30);
    expect(plan.withdrawAction).toEqual({ token_id: 'wrap.near', max_amount: '1500000000000000000000000000000' });
    expect(JSON.parse(plan.argsJson)).toEqual({
      actions: [{ Withdraw: { token_id: 'wrap.near', max_amount: '1500000000000000000000000000000' } }]
    });
    expect(plan.gas).toBe('120000000000000');
    expect(plan.depositYocto).toBe('1');
  });

  it('omits max_amount for max so the contract withdraws 100%', () => {
    const plan = planBurrowWithdraw({ tokenContract: 'wrap.near', amount: 'max', decimals: 24, nearBalance: 1 });
    expect(plan.isMax).toBe(true);
    expect(Object.keys(plan.withdrawAction)).toEqual(['token_id']);
    expect(plan.argsJson.includes('max_amount')).toBe(false);
  });

  it('falls back to 18 internal decimals for a 6-decimal token without asset info', () => {
    expect(resolveBurrowInternalDecimals({ tokenId: 'usdt.tether-token.near', decimals: 6, assetInfo: null })).toBe(18);
    expect(resolveBurrowInternalDecimals({ tokenId: 'wrap.near', decimals: 24, assetInfo: null })).toBe(24);
    const plan = planBurrowWithdraw({ tokenContract: 'usdt.tether-token.near', amount: 2, decimals: 6, nearBalance: 1 });
    expect(plan.maxAmountRaw).toBe('2000000000000000000');
  });

  it('gates on 0.05 NEAR gas and rejects a zero amount', () => {
    expect(() => planBurrowWithdraw({ tokenContract: 'wrap.near', amount: 'max', nearBalance: 0.049 }))
      .toThrowError(/Insufficient NEAR/);
    expect(() => planBurrowWithdraw({ tokenContract: 'wrap.near', amount: 0, nearBalance: 1 }))
      .toThrowError(/Withdraw amount must be positive/);
  });
});

describe('earn redeem · ERC-4626 / Ethena', () => {
  it('redeems all shares on max and a decimal share amount otherwise', () => {
    const maxPlan = planErc4626Redeem({ pool: STEAK_ARC, shares: 'max', currentSharesRaw: '2850000' });
    expect(maxPlan).toMatchObject({ op: 'redeem', step: 'redeemed', sharesRaw: '2850000' });

    const partial = planErc4626Redeem({ pool: STEAK_ARC, shares: '1.5', currentSharesRaw: '2850000' });
    expect(partial.sharesRaw).toBe('1500000');
  });

  it('rejects a vault with no shares and an unknown pool', () => {
    expect(() => planErc4626Redeem({ pool: STEAK_ARC, shares: 'max', currentSharesRaw: '0' }))
      .toThrowError(/No vault shares available/);
    expect(() => planErc4626Redeem({ pool: { id: 'x', chain: 'eth' }, shares: 'max' }))
      .toThrowError(/ERC-4626 vault pool not found/);
  });

  it('unstakes a matured sUSDe cooldown instead of starting a new one', () => {
    const plan = planErc4626Redeem({
      pool: ETHENA,
      shares: 'max',
      currentSharesRaw: '2000000000000000000',
      cooldown: { duration: 604800, end: 1_000, underlyingRaw: '5000000000000000000' },
      nowSec: 1_000
    });
    expect(plan).toEqual({ poolId: 'ethena_susde', op: 'unstake', step: 'unstaked', sharesRaw: null });
  });

  it('starts a cooldown when shares are present and nothing is matured', () => {
    const plan = planErc4626Redeem({
      pool: ETHENA,
      shares: 'max',
      currentSharesRaw: '2000000000000000000',
      cooldown: { duration: 604800, end: 0, underlyingRaw: '0' },
      nowSec: 5_000
    });
    expect(plan.op).toBe('cooldownShares');
    expect(plan.sharesRaw).toBe('2000000000000000000');
    expect(plan.step).toBe('cooldown_started');
  });

  it('reports exact remaining hours for an active cooldown', () => {
    expect(resolveCooldownRemainHours(1_000 + 7_200, 1_000)).toBe(2);
    expect(resolveCooldownRemainHours(1_000 + 3_599, 1_000)).toBe(1);
    expect(resolveCooldownRemainHours(1_000, 1_000)).toBe(1);
    let error = null;
    try {
      planErc4626Redeem({
        pool: ETHENA,
        shares: 'max',
        currentSharesRaw: '0',
        mode: 'unstake',
        cooldown: { duration: 604800, end: 8_200, underlyingRaw: '1000000000000000000' },
        nowSec: 1_000
      });
    } catch (err) {
      error = err;
    }
    expect(error && error.code).toBe('EARN_COOLDOWN_ACTIVE');
    expect(error.details.remainHours).toBe(2);
  });

  it('refuses an explicit unstake without a matured cooldown', () => {
    expect(() => planErc4626Redeem({
      pool: ETHENA,
      shares: 'max',
      currentSharesRaw: '0',
      mode: 'unstake',
      cooldown: { duration: 604800, end: 0, underlyingRaw: '0' },
      nowSec: 5_000
    })).toThrowError(/No matured USDe cooldown/);
  });
});
