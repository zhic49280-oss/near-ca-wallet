import { describe, expect, it } from 'vitest';
import {
  NEAR_GAS_RESERVE,
  NEAR_STORAGE_DEPOSIT_YOCTO,
  assertMinimumStake,
  executeEarnStake,
  planNearStake,
  resolveEffectiveStakeSource,
  resolveLockTierDays,
  runEarnSteps,
  toRawUnits
} from '../../src/domain/earn/execute.mjs';
import {
  planEarnRedeem,
  planEarnUnstake,
  planValidatorUnstake,
  planValidatorWithdraw
} from '../../src/domain/earn/redeem.mjs';

const NATIVE_POOL = {
  id: 'metapool_stnear', chain: 'near', chainLabel: 'NEAR', contract: 'meta-pool.near',
  method: 'deposit_and_stake', decimals: 24, inSymbol: 'NEAR', outSymbol: 'stNEAR'
};

const WRAP_SUPPLY_POOL = {
  id: 'burrow_near_wnear', chain: 'near', chainLabel: 'NEAR', contract: 'contract.main.burrow.near',
  tokenContract: 'wrap.near', decimals: 24, inSymbol: 'NEAR', outSymbol: 'bNEAR',
  isTokenStake: true, isBurrowSupply: true, isNativeWrapSupply: true
};

const LOCK_CONVERT_POOL = {
  id: 'rhea_orhea_convert', chain: 'near', chainLabel: 'NEAR', contract: 'token.rhealab.near',
  tokenContract: 'otoken.rhealab.near', decimals: 18, inSymbol: 'oRHEA', outSymbol: 'RHEA',
  isTokenStake: true, isLockConvert: true,
  lockTiers: [{ days: 15 }, { days: 91 }]
};

const XRHEA_POOL = {
  id: 'rhea_xrhea', chain: 'near', chainLabel: 'NEAR', contract: 'xtoken.rhealab.near',
  tokenContract: 'token.rhealab.near', decimals: 18, inSymbol: 'RHEA', outSymbol: 'xRHEA',
  isTokenStake: true, isBurrowSupply: false
};

function makeHarness({ pools = {}, overrides = {} } = {}) {
  const calls = [];
  const ports = {
    t: (zh, en) => en || zh,
    explorerBase: 'https://explorer.near.org/txns/',
    findPool: (poolId) => pools[poolId] || null,
    readChainBalance: () => 10,
    readTokenBalance: () => 10,
    readWrappedBalance: () => 0,
    readWrappedRaw: async () => null,
    validateBalance: (args) => { calls.push({ fn: 'validateBalance', args }); },
    ensureSigningKeys: async () => { calls.push({ fn: 'ensureSigningKeys' }); },
    ensureStorage: async (args) => { calls.push({ fn: 'ensureStorage', args }); },
    nearCall: async (step) => { calls.push({ fn: 'nearCall', args: step }); return `0xhash-${calls.length}`; },
    fromBaseUnits: (raw, dec) => {
      const padded = String(raw).padStart(Number(dec) + 1, '0');
      const head = padded.slice(0, padded.length - Number(dec));
      const tail = padded.slice(padded.length - Number(dec)).replace(/0+$/, '');
      return tail ? `${head}.${tail}` : head;
    },
    ...overrides
  };
  return { ports, calls };
}

describe('earn execute · amount + lock tier rules', () => {
  it('converts decimal amounts to base units with known answers', () => {
    expect(toRawUnits(2, 24)).toBe('2000000000000000000000000');
    expect(toRawUnits('0.5', 18)).toBe('500000000000000000');
    expect(toRawUnits('abc', 24)).toBe('0');
    expect(toRawUnits(0, 24)).toBe('0');
  });

  it('enforces pool minimum stake and positive amounts', () => {
    expect(assertMinimumStake({ amount: 10, minStake: 10 })).toBe(10);
    expect(() => assertMinimumStake({ amount: 9.9, minStake: 10 })).toThrowError(/below pool minimum/);
    try {
      assertMinimumStake({ amount: 5, minStake: 10 });
    } catch (err) {
      expect(err.code).toBe('EARN_BELOW_MIN_STAKE');
      expect(err.details).toEqual({ amount: 5, minStake: 10 });
    }
    expect(() => assertMinimumStake({ amount: 0 })).toThrowError(/positive number/);
  });

  it('accepts only configured lock tiers', () => {
    expect(resolveLockTierDays({ pool: LOCK_CONVERT_POOL, lockDays: 91 }).days).toBe(91);
    expect(() => resolveLockTierDays({ pool: LOCK_CONVERT_POOL, lockDays: 181 })).toThrowError(/Unsupported lock period/);
    try {
      resolveLockTierDays({ pool: LOCK_CONVERT_POOL, lockDays: 30 });
    } catch (err) {
      expect(err.code).toBe('EARN_LOCK_TIER_UNSUPPORTED');
      expect(err.details.allowed).toEqual([15, 91]);
    }
    expect(resolveLockTierDays({ pool: {}, lockDays: 45 }).allowed).toEqual([15, 45, 91, 181]);
  });

  it('picks wrapped vs native supply source from real balances', () => {
    const pool = WRAP_SUPPLY_POOL;
    expect(resolveEffectiveStakeSource({ pool, amount: 5, wrappedBalance: 6, nativeBalance: 1 }))
      .toEqual({ isNative: false, tokenBalance: 6 });
    expect(resolveEffectiveStakeSource({ pool, amount: 5, wrappedBalance: 2, nativeBalance: 4 }))
      .toEqual({ isNative: false, tokenBalance: 6 });
    expect(resolveEffectiveStakeSource({ pool, amount: 5, wrappedBalance: 2, nativeBalance: 1 }))
      .toEqual({ isNative: true, tokenBalance: 0 });
    expect(resolveEffectiveStakeSource({ pool, amount: 5, wrappedBalance: 0, nativeBalance: 9 }))
      .toEqual({ isNative: true, tokenBalance: 0 });
  });
});

describe('earn execute · NEAR stake planning', () => {
  it('rejects insufficient balance before any network call', async () => {
    const { ports, calls } = makeHarness({
      pools: { metapool_stnear: NATIVE_POOL },
      overrides: {
        validateBalance: () => {
          calls.push({ fn: 'validateBalance' });
          throw new Error('NEAR 余额不足 (当前可用: 0.5)');
        }
      }
    });
    await expect(executeEarnStake({ request: { poolId: 'metapool_stnear', amount: 2 }, ports }))
      .rejects.toThrowError(/余额不足/);
    expect(calls.map((c) => c.fn)).toEqual(['validateBalance']);
    expect(calls.some((c) => c.fn === 'nearCall' || c.fn === 'ensureStorage')).toBe(false);
  });

  it('plans native deposit_and_stake with exact yocto amount', async () => {
    const { ports } = makeHarness({ pools: { metapool_stnear: NATIVE_POOL } });
    const plan = await planNearStake({ pool: NATIVE_POOL, amount: 2, ports });
    expect(plan.kind).toBe('native-stake');
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]).toMatchObject({
      kind: 'nearCall',
      receiverId: 'meta-pool.near',
      methodName: 'deposit_and_stake',
      gas: '80000000000000',
      depositYocto: '2000000000000000000000000'
    });
  });

  it('plans wrap -> storage -> supply in order for Burrow wNEAR', async () => {
    const { ports, calls } = makeHarness({
      pools: { burrow_near_wnear: WRAP_SUPPLY_POOL },
      overrides: { readChainBalance: () => 3, readWrappedRaw: async () => 0n }
    });
    const result = await executeEarnStake({ request: { poolId: 'burrow_near_wnear', amount: 2 }, ports });
    expect(calls.map((c) => c.fn)).toEqual(['validateBalance', 'ensureSigningKeys', 'ensureStorage', 'nearCall', 'ensureStorage', 'nearCall']);
    expect(calls[2].args).toEqual({ tokenContract: 'wrap.near', depositYocto: NEAR_STORAGE_DEPOSIT_YOCTO.LOCK_STAKE });
    expect(calls[3].args).toMatchObject({
      methodName: 'near_deposit',
      receiverId: 'wrap.near',
      depositYocto: '2000000000000000000000000',
      gas: '30000000000000'
    });
    expect(calls[4].args).toEqual({ tokenContract: 'contract.main.burrow.near', depositYocto: NEAR_STORAGE_DEPOSIT_YOCTO.SUPPLY });
    expect(calls[5].args.methodName).toBe('ft_transfer_call');
    expect(JSON.parse(calls[5].args.argsJson)).toEqual({
      receiver_id: 'contract.main.burrow.near',
      amount: '2000000000000000000000000',
      msg: ''
    });
    expect(calls[5].args.gas).toBe('100000000000000');
    expect(result).toEqual({
      txHash: '0xhash-6',
      explorerUrl: 'https://explorer.near.org/txns/0xhash-6',
      poolId: 'burrow_near_wnear',
      inSymbol: 'NEAR',
      outSymbol: 'bNEAR',
      amount: 2
    });
  });

  it('skips wrapping when cached wNEAR already covers the stake', async () => {
    const { ports, calls } = makeHarness({
      pools: { burrow_near_wnear: WRAP_SUPPLY_POOL },
      overrides: { readChainBalance: () => 3, readWrappedRaw: async () => 5n * 10n ** 24n }
    });
    const plan = await planNearStake({ pool: WRAP_SUPPLY_POOL, amount: 2, ports });
    expect(plan.steps.map((s) => s.kind)).toEqual(['ensureStorage', 'nearCall']);
    expect(calls.some((c) => c.fn === 'nearCall')).toBe(false);
  });

  it('rejects supply when NEAR gas reserve is below the 0.12 requirement', async () => {
    const { ports } = makeHarness({
      pools: { burrow_near_wnear: WRAP_SUPPLY_POOL },
      overrides: { readChainBalance: () => 0.1 }
    });
    await expect(executeEarnStake({ request: { poolId: 'burrow_near_wnear', amount: 2 }, ports }))
      .rejects.toThrowError(/Insufficient NEAR/);
    try {
      await executeEarnStake({ request: { poolId: 'burrow_near_wnear', amount: 2 }, ports });
    } catch (err) {
      expect(err.code).toBe('EARN_GAS_INSUFFICIENT');
      expect(err.details.required).toBe(NEAR_GAS_RESERVE.SUPPLY);
    }
  });

  it('builds the LockConvert Oneshot message with the validated tier', async () => {
    const { ports } = makeHarness({ pools: { rhea_orhea_convert: LOCK_CONVERT_POOL }, overrides: { readChainBalance: () => 1 } });
    const plan = await planNearStake({ pool: LOCK_CONVERT_POOL, amount: 10, lockDays: 91, ports });
    expect(plan.kind).toBe('lock-convert');
    expect(plan.steps.map((s) => s.kind)).toEqual(['ensureStorage', 'nearCall']);
    expect(plan.steps[0].depositYocto).toBe(NEAR_STORAGE_DEPOSIT_YOCTO.LOCK_CONVERT);
    const args = JSON.parse(plan.steps[1].argsJson);
    expect(args).toEqual({
      receiver_id: 'token.rhealab.near',
      amount: '10000000000000000000',
      msg: JSON.stringify({
        Oneshot: { lock_period_days: 91, source_token_id: 'otoken.rhealab.near', target_token_id: 'token.rhealab.near' }
      })
    });
    expect(plan.steps[1].gas).toBe('100000000000000');
  });

  it('requires the higher 0.12 reserve for xRHEA staking', async () => {
    const { ports } = makeHarness({ pools: { rhea_xrhea: XRHEA_POOL }, overrides: { readChainBalance: () => 0.1 } });
    await expect(planNearStake({ pool: XRHEA_POOL, amount: 10, ports })).rejects.toThrowError(/Insufficient NEAR/);
    const ok = makeHarness({ pools: { rhea_xrhea: XRHEA_POOL }, overrides: { readChainBalance: () => 0.2 } });
    const plan = await planNearStake({ pool: XRHEA_POOL, amount: 10, ports: ok.ports });
    expect(plan.steps[0]).toEqual({ kind: 'ensureStorage', tokenContract: 'xtoken.rhealab.near', depositYocto: NEAR_STORAGE_DEPOSIT_YOCTO.LOCK_STAKE });
  });

  it('rejects unknown pools with a stable code', async () => {
    const { ports } = makeHarness({ pools: {} });
    await expect(executeEarnStake({ request: { poolId: 'nope', amount: 1 }, ports }))
      .rejects.toThrowError(/Unsupported staking pool: nope/);
  });

  it('never reports success when the chain call returns no tx hash', async () => {
    const { ports } = makeHarness({
      pools: { metapool_stnear: NATIVE_POOL },
      overrides: { nearCall: async () => '' }
    });
    await expect(executeEarnStake({ request: { poolId: 'metapool_stnear', amount: 2 }, ports }))
      .rejects.toThrowError(/did not return a tx hash/);
  });

  it('runs storage steps before the call and stops on the first failure', async () => {
    const seen = [];
    const ports = {
      ensureStorage: async (args) => { seen.push(`storage:${args.tokenContract}`); },
      nearCall: async (step) => { seen.push(`call:${step.methodName}`); throw new Error('rpc down'); }
    };
    await expect(runEarnSteps({
      steps: [
        { kind: 'ensureStorage', tokenContract: 'wrap.near', depositYocto: '1' },
        { kind: 'nearCall', methodName: 'ft_transfer_call', receiverId: 'x' },
        { kind: 'nearCall', methodName: 'second', receiverId: 'y' }
      ],
      ports
    })).rejects.toThrowError('rpc down');
    expect(seen).toEqual(['storage:wrap.near', 'call:ft_transfer_call']);
  });
});

describe('earn redeem / unstake step plans', () => {
  it('rejects validator withdraw before the cooling period ends', () => {
    expect(() => planValidatorWithdraw({ validatorId: 'v.near', canWithdraw: false, unstakedNear: 5, nearBalance: 1 }))
      .toThrowError(/not withdrawable yet/);
    expect(() => planValidatorWithdraw({ validatorId: 'v.near', canWithdraw: true, unstakedNear: 0, nearBalance: 1 }))
      .toThrowError(/not withdrawable yet/);
    const plan = planValidatorWithdraw({ validatorId: 'v.near', canWithdraw: true, unstakedNear: 5, nearBalance: 1 });
    expect(plan.steps[0]).toMatchObject({ methodName: 'withdraw_all', receiverId: 'v.near', depositYocto: '0' });
    expect(plan.claimable).toBe(5);
  });

  it('orders validator unstake and gates it on gas', () => {
    const plan = planValidatorUnstake({ validatorId: 'v.near', nearBalance: 0.05 });
    expect(plan.steps.map((s) => s.methodName)).toEqual(['unstake_all']);
    expect(plan.steps[0].gas).toBe('80000000000000');
    expect(() => planValidatorUnstake({ validatorId: 'v.near', nearBalance: 0.01 })).toThrowError(/Insufficient NEAR/);
    expect(() => planValidatorUnstake({ validatorId: '  ', nearBalance: 1 })).toThrowError(/Missing validator/);
  });

  it('plans ERC-4626 / Aave / Burrow redeem with the right target', () => {
    const vault = planEarnRedeem({
      pool: { id: 'steak_usdc', chain: 'base', chainLabel: 'Base', isErc4626: true, contract: '0xvault', tokenContract: '0xusdc' },
      amount: 'max', chainBalance: 0.02
    });
    expect(vault.steps[0]).toMatchObject({ kind: 'evmCall', op: 'erc4626-redeem', to: '0xvault', amount: 'max' });

    const aave = planEarnRedeem({
      pool: { id: 'aave_eth_usdc', chain: 'eth', chainLabel: 'Ethereum', isAaveV3: true, contract: '0xpool', tokenContract: '0xusdc' },
      amount: 12.5, chainBalance: 0.02
    });
    expect(aave.steps[0]).toMatchObject({ kind: 'evmCall', op: 'aave-withdraw', asset: '0xusdc', amount: '12.5' });

    const burrow = planEarnRedeem({
      pool: { id: 'burrow_near_usdt', chain: 'near', chainLabel: 'NEAR', isBurrowSupply: true, tokenContract: 'usdt.tether-token.near' },
      amount: 'max', nearBalance: 1
    });
    expect(burrow.steps[0]).toMatchObject({
      receiverId: 'contract.main.burrow.near', methodName: 'execute', gas: '120000000000000', depositYocto: '1', max: true
    });
  });

  it('rejects Aave redeem when native gas is below the chain minimum', () => {
    expect(() => planEarnRedeem({
      pool: { id: 'aave_eth_usdc', chain: 'eth', chainLabel: 'Ethereum', isAaveV3: true, contract: '0xpool', tokenContract: '0xusdc' },
      amount: 'max', chainBalance: 0.001
    })).toThrowError(/Insufficient Ethereum/);
  });

  it('maps liquid staking exits to their swap venue', () => {
    const nearExit = planEarnUnstake({ pool: { id: 'rhea_rnear', chain: 'near', decimals: 24 }, amount: 3, nearBalance: 1 });
    expect(nearExit.steps[0]).toMatchObject({
      kind: 'nearSwap', tokenIn: 'lst.rhealab.near', tokenOut: 'wrap.near', amount: 3, inputDecimals: 24
    });
    const solExit = planEarnUnstake({ pool: { id: 'jito_sol', chain: 'sol', mintOut: 'J1toso', decimals: 9 }, amount: 1.5 });
    expect(solExit.steps[0]).toMatchObject({ kind: 'solanaSwap', inputMint: 'J1toso', amount: 1.5 });
    expect(() => planEarnUnstake({ pool: { id: 'unknown_near', chain: 'near' }, amount: 1, nearBalance: 1 }))
      .toThrowError(/Instant unstake unsupported/);
  });
});
