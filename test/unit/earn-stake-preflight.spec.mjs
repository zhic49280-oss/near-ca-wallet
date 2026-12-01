// Earn 质押前置校验 + 预览视图（Domain 唯一实现）真实行为测试。
import { describe, expect, it } from 'vitest';
import { EarnExecuteError, assertStakePreconditions } from '../../src/domain/earn/execute.mjs';
import {
  buildStakePreviewView,
  formatStakeFeeText,
  formatStakeLockText,
  resolveLivePoolApyPercent
} from '../../src/domain/earn/pools.mjs';
import { describeEarnError } from '../../src/domain/earn/errors.mjs';

const zh = (zhText) => zhText;
const en = (_zhText, enText) => enText;

const NEAR_POOL = { id: 'metapool_stnear', name: 'Meta Pool', chain: 'near', chainLabel: 'NEAR', inSymbol: 'NEAR', outSymbol: 'stNEAR', minStake: 1, apy: 9.5 };
const WRAP_POOL = { id: 'burrow_wnear', name: 'Burrow', chain: 'near', chainLabel: 'NEAR', inSymbol: 'wNEAR', outSymbol: 'bNEAR', minStake: 0, isNativeWrapSupply: true };

function expectCode(fn, code) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(EarnExecuteError);
    expect(err.code).toBe(code);
    return err;
  }
  throw new Error(`expected ${code} to throw`);
}

describe('assertStakePreconditions：最低质押量', () => {
  it('低于 pool.minStake 直接拦在本地（不产生任何网络请求）', () => {
    const err = expectCode(() => assertStakePreconditions({ pool: NEAR_POOL, amount: 0.5, nativeAvailable: 5 }), 'EARN_BELOW_MIN_STAKE');
    expect(err.details).toMatchObject({ minStake: 1, tokenSymbol: 'NEAR' });
    expect(describeEarnError(err, en)).toBe('Minimum stake for this pool is 1 NEAR');
  });

  it('正好等于门槛放行；高于门槛放行', () => {
    expect(assertStakePreconditions({ pool: NEAR_POOL, amount: 1, nativeAvailable: 5 }).amount).toBe(1);
    expect(assertStakePreconditions({ pool: NEAR_POOL, amount: 2.5, nativeAvailable: 5 }).amount).toBe(2.5);
  });
});

describe('assertStakePreconditions：原生 Gas 预留', () => {
  it('代币质押：原生 Gas 低于链级 buffer 时拦截（5 位小数文案）', () => {
    const err = expectCode(
      () => assertStakePreconditions({ pool: { ...NEAR_POOL, minStake: 0, isTokenStake: true }, amount: 10, nativeAvailable: 0.001234, minNativeBuffer: 0.002 }),
      'EARN_GAS_BUFFER_SHORTFALL'
    );
    expect(describeEarnError(err, en)).toBe('Insufficient native gas on NEAR (0.00123 < 0.002)');
  });

  it('代币质押：Gas 达标放行', () => {
    const res = assertStakePreconditions({ pool: { ...NEAR_POOL, minStake: 0, isTokenStake: true }, amount: 10, nativeAvailable: 0.002, minNativeBuffer: 0.002 });
    expect(res.isNativeWrapSupply).toBe(false);
    expect(res.nativeShortfall).toBe(0);
  });

  it('wrap 供应：原生缺口 + 预留 Gas 一起校验（已知答案 8 + 0.12 = 8.12）', () => {
    const err = expectCode(
      () => assertStakePreconditions({ pool: WRAP_POOL, amount: 10, wrappedBalance: 2, gasReserve: 0.12, nativeAvailable: 8.1 }),
      'EARN_GAS_RESERVE_SHORTFALL'
    );
    expect(err.details).toMatchObject({ nativeShortfall: 8, gasReserve: 0.12, required: 8.12, available: 8.1 });
    expect(describeEarnError(err, en)).toBe('Insufficient native gas on NEAR (Available: 8.1000, reserve 0.12)');
  });

  it('wrap 供应：原生余额足够时返回缺口与预留，不修改金额', () => {
    const res = assertStakePreconditions({ pool: WRAP_POOL, amount: 10, wrappedBalance: 2, gasReserve: 0.12, nativeAvailable: 8.2 });
    expect(res).toMatchObject({ amount: 10, isNativeWrapSupply: true, nativeShortfall: 8, gasReserve: 0.12 });
  });

  it('包装代币余额已够：原生缺口为 0，只校验 Gas 预留', () => {
    const res = assertStakePreconditions({ pool: WRAP_POOL, amount: 10, wrappedBalance: 12, gasReserve: 0.12, nativeAvailable: 0.2 });
    expect(res.nativeShortfall).toBe(0);
    expectCode(
      () => assertStakePreconditions({ pool: WRAP_POOL, amount: 10, wrappedBalance: 12, gasReserve: 0.12, nativeAvailable: 0.05 }),
      'EARN_GAS_RESERVE_SHORTFALL'
    );
  });
});

describe('APY / 锁定期 / 手续费文案（下单预览口径）', () => {
  it('live apyMap 优先于 pool.apy，且必须是 > 0 的有限数字', () => {
    expect(resolveLivePoolApyPercent({ pool: NEAR_POOL, apyMap: { metapool_stnear: 8.87 } })).toBe(8.87);
    expect(resolveLivePoolApyPercent({ pool: NEAR_POOL, apyMap: {} })).toBe(9.5);
    expect(resolveLivePoolApyPercent({ pool: { ...NEAR_POOL, apy: 0 }, apyMap: { metapool_stnear: 0 } })).toBeNull();
    expect(resolveLivePoolApyPercent({ pool: { ...NEAR_POOL, apy: 'n/a' } })).toBeNull();
    expect(resolveLivePoolApyPercent({ pool: null })).toBeNull();
  });

  it('锁定期：池子固定 > 锁仓兑换档位 > 随存随取', () => {
    expect(formatStakeLockText({ pool: { ...NEAR_POOL, lockDays: 30 }, t: en })).toBe('30 days');
    expect(formatStakeLockText({ pool: { id: 'rhea_orhea_convert', isLockConvert: true }, lockDays: 45, t: en })).toBe('45 days');
    expect(formatStakeLockText({ pool: { id: 'rhea_orhea_convert', isLockConvert: true }, t: en })).toBe('181 days');
    expect(formatStakeLockText({ pool: { ...NEAR_POOL, id: 'x', chain: 'base' }, t: en })).toBe('Flexible / Protocol cooldown');
  });

  it('手续费按链口径', () => {
    expect(formatStakeFeeText({ chain: 'near' }, en)).toBe('< 0.02 NEAR');
    expect(formatStakeFeeText({ chain: 'sol' }, en)).toBe('≈ 0.0005 SOL');
    expect(formatStakeFeeText({ chain: 'base' }, en)).toBe('Network auto-calculated');
  });

  it('buildStakePreviewView：APY 缺值显示 --（不伪造 0.00%）', () => {
    const view = buildStakePreviewView({ pool: { ...NEAR_POOL, apy: null }, amount: 1.25, t: en, chainName: 'NEAR Protocol' });
    expect(view.detailRows[0]).toEqual({ label: 'Est. APY', value: '--', tone: 'emerald', mono: true });
    expect(view.payAmountText).toBe('1.25 NEAR');
    expect(view.networkPath).toBe('NEAR Protocol');
    expect(view.steps).toEqual([{ title: 'Confirm Meta Pool stake', chain: 'near' }]);
    expect(view.feeText).toBe('< 0.02 NEAR');
  });

  it('buildStakePreviewView：live APY 保留两位小数', () => {
    const view = buildStakePreviewView({
      pool: NEAR_POOL,
      amount: 2,
      apyMap: { metapool_stnear: 8.874 },
      lockDays: 181,
      t: zh
    });
    expect(view.detailRows[0].value).toBe('8.87%');
    expect(view.subtitle).toBe('Meta Pool (NEAR → stNEAR)');
    expect(view.confirmLabel).toBe('确认质押');
  });
});
