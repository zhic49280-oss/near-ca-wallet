import { describe, expect, it } from 'vitest';
import { shapeEvmStakingPositions } from '../../src/domain/earn/positions.mjs';

const POOLS = {
  aave_base_usdc: { chain: 'base', outSymbol: 'aBaseUSDC' },
  aave_arb_usdc: { chain: 'arb', outSymbol: 'aArbUSDC' },
  arc_steak_usdc: { chain: 'arc', rate: 2 }
};
const resolvePool = (id) => POOLS[id] || null;

const WEI_1 = '1000000000000000000';
const USDC_1 = '1000000';

describe('earn positions · EVM shaping', () => {
  it('shapes stETH, both Aave Ethereum legs and sUSDe with the cooldown state', () => {
    const positions = shapeEvmStakingPositions({
      eth: {
        stEthRaw: WEI_1,
        aEthUsdcRaw: USDC_1,
        aEthWethRaw: '0',
        susdeSharesRaw: '100000000000000000000',
        cooldownEnd: 0,
        underlyingCooldownRaw: '0',
        cooldownDuration: 604800
      },
      nowSec: 1_000,
      resolvePool
    });
    expect(positions.map((p) => p.poolId)).toEqual(['lido_steth', 'aave_eth_usdc', 'ethena_susde']);
    expect(positions[0]).toMatchObject({ type: 'liquid_lst', symbol: 'stETH', amount: 1, rawAmount: WEI_1, decimals: 18, canExit: true });
    expect(positions[1]).toMatchObject({ type: 'aave_v3', symbol: 'USDC', amount: 1, rawAmount: USDC_1, decimals: 6, canWithdraw: true });
    expect(positions[2]).toMatchObject({
      type: 'erc4626',
      poolId: 'ethena_susde',
      symbol: 'sUSDe',
      amount: 100,
      sharesRaw: '100000000000000000000',
      needsCooldown: true,
      canUnstakeCooldown: false,
      canRedeem: false
    });
    expect(positions[2].subtitle).toBe('Initiate unstake cooldown');
  });

  it('flips sUSDe to claimable once the cooldown end has passed', () => {
    const positions = shapeEvmStakingPositions({
      eth: { stEthRaw: null, aEthUsdcRaw: null, aEthWethRaw: null, susdeSharesRaw: '0', cooldownEnd: 900, underlyingCooldownRaw: '5000000000000000000', cooldownDuration: 604800 },
      nowSec: 1_000,
      resolvePool
    });
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({
      poolId: 'ethena_susde',
      symbol: 'USDe',
      amount: 5,
      underlyingCooldownAmount: 5,
      canUnstakeCooldown: true,
      needsCooldown: false
    });
    expect(positions[0].subtitle).toBe('Cooldown ready (5.00 USDe claimable)');
  });

  it('keeps a running cooldown visible as USDe with the pending amount', () => {
    const positions = shapeEvmStakingPositions({
      eth: { stEthRaw: null, aEthUsdcRaw: null, aEthWethRaw: null, susdeSharesRaw: '0', cooldownEnd: 2_000, underlyingCooldownRaw: '7000000000000000000', cooldownDuration: 604800 },
      nowSec: 1_000,
      resolvePool
    });
    expect(positions[0].symbol).toBe('USDe');
    expect(positions[0].canUnstakeCooldown).toBe(false);
    expect(positions[0].subtitle).toBe('Cooldown in progress (7.00 USDe)');
  });

  it('shapes Aave Base/Arbitrum, the Arc vault rate and kHYPE in order', () => {
    const positions = shapeEvmStakingPositions({
      eth: null,
      baseAaveRaw: '2500000',
      arbAaveRaw: '3000000',
      arcSharesRaw: WEI_1,
      hypeRaw: '2000000000000000000',
      nowSec: 0,
      resolvePool
    });
    expect(positions.map((p) => p.poolId)).toEqual(['aave_base_usdc', 'aave_arb_usdc', 'arc_steak_usdc', 'hyper_khype']);
    expect(positions[0]).toMatchObject({ chain: 'base', outSymbol: 'aBaseUSDC', amount: 2.5 });
    expect(positions[1]).toMatchObject({ chain: 'arb', outSymbol: 'aArbUSDC', amount: 3 });
    expect(positions[2]).toMatchObject({ chain: 'arc', sharesAmount: 1, amount: 0.5, canRedeem: true });
    expect(positions[3]).toMatchObject({ chain: 'hype', symbol: 'kHYPE', amount: 2, canExit: true });
  });

  it('drops dust below the per-asset threshold and survives failed reads', () => {
    const positions = shapeEvmStakingPositions({
      eth: { stEthRaw: '9999', aEthUsdcRaw: '100', aEthWethRaw: '0', susdeSharesRaw: '0', cooldownEnd: 0, underlyingCooldownRaw: '0', cooldownDuration: 604800 },
      baseAaveRaw: '100',
      arbAaveRaw: null,
      arcSharesRaw: '1000',
      hypeRaw: '0',
      nowSec: 0,
      resolvePool
    });
    expect(positions).toEqual([]);
    expect(shapeEvmStakingPositions()).toEqual([]);
  });

  it('defaults an unknown Aave pool to the Base chain label instead of inventing metadata', () => {
    const positions = shapeEvmStakingPositions({
      baseAaveRaw: '1000000',
      resolvePool: () => null
    });
    expect(positions[0]).toMatchObject({ chain: 'base', symbol: 'USDC', outSymbol: 'USDC' });
  });
});
