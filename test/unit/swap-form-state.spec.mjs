// Domain 层 swap 表单状态机真实行为测试：切币/翻币对必须清空金额与旧报价（AGENTS §4 双清红线）。
import { describe, expect, it } from 'vitest';
import {
  buildSwapFlipPatch,
  buildSwapFormResetPatch,
  buildSwapMaxSweepClearedPatch,
  buildSwapQuoteCancelPatch,
  buildSwapQuoteClearedPatch,
  describeInsufficientTokenBalance,
  isSwapMaxSweepActive,
  normalizeSwapAmountText,
  planSwapAmountInput
} from '../../src/domain/swap/form-state.mjs';

const fullSwapState = () => ({
  fromAssetId: 'nep141:wrap.near',
  toAssetId: 'nep141:usdc.near',
  amountIn: '12.5',
  amountOut: '30',
  quoteData: { amountOut: '300000000' },
  _quoteRateOutPerIn: 2.4,
  recipientAddress: 'bob.near',
  rateInverted: true,
  _quoting: true,
  _quotePending: true,
  _lastError: 'old error',
  _liveGas: { key: 'k' },
  _destDexLiveGas: { key: 'd' },
  _isMaxSweep: true,
  _maxSweepAssetId: 'nep141:wrap.near',
  _maxSweepAmount: '12.5'
});

describe('buildSwapFlipPatch（翻币对 / 切币）', () => {
  it('互换源目标并清空金额、旧报价、Max 标记与实时 Gas 缓存', () => {
    const patch = buildSwapFlipPatch(fullSwapState());
    expect(patch.fromAssetId).toBe('nep141:usdc.near');
    expect(patch.toAssetId).toBe('nep141:wrap.near');
    expect(patch.amountIn).toBe('');
    expect(patch.amountOut).toBe('');
    expect(patch.quoteData).toBeNull();
    expect(patch._quoteRateOutPerIn).toBeNull();
    expect(patch._isMaxSweep).toBe(false);
    expect(patch._maxSweepAssetId).toBe('');
    expect(patch._maxSweepAmount).toBe('');
    expect(patch._liveGas).toBeNull();
    expect(patch._destDexLiveGas).toBeNull();
    expect(patch.recipientAddress).toBe('');
    expect(patch.rateInverted).toBe(false);
    expect(patch._quoting).toBe(false);
  });

  it('套用到真实 state 后不会残留上一币对的金额', () => {
    const st = fullSwapState();
    Object.assign(st, buildSwapFlipPatch(st));
    expect(st.amountIn).toBe('');
    expect(st.amountOut).toBe('');
    expect(st.quoteData).toBeNull();
    expect(st.fromAssetId).toBe('nep141:usdc.near');
  });

  it('空 state 不抛错且不伪造币对', () => {
    const patch = buildSwapFlipPatch({});
    expect(patch.fromAssetId).toBeUndefined();
    expect(patch.toAssetId).toBeUndefined();
    expect(patch.amountIn).toBe('');
  });
});

describe('planSwapAmountInput（金额输入）', () => {
  it('trim 用户输入并清掉旧报价与错误态', () => {
    const patch = planSwapAmountInput({ rawInput: '  3.5  ' });
    expect(patch.amountIn).toBe('3.5');
    expect(patch._lastError).toBe('');
    expect(patch._quoting).toBe(false);
    expect(patch._isMaxSweep).toBe(false);
  });

  it('非 Max 输入必须清掉 Max 标记（避免签名前被误判为全部兑换）', () => {
    const patch = planSwapAmountInput({ rawInput: '2' });
    expect(patch._maxSweepAssetId).toBe('');
    expect(patch._maxSweepAmount).toBe('');
  });

  it('preserveMaxSweep 只保留 Max 标记，不动金额文本', () => {
    const patch = planSwapAmountInput({ rawInput: '1.000001', preserveMaxSweep: true });
    expect(patch.amountIn).toBe('1.000001');
    expect('_maxSweepAssetId' in patch).toBe(false);
  });

  it('null/undefined 输入归一成空串而不是 "undefined"', () => {
    expect(normalizeSwapAmountText(null)).toBe('');
    expect(normalizeSwapAmountText(undefined)).toBe('');
    expect(planSwapAmountInput({ rawInput: null }).amountIn).toBe('');
  });
});

describe('重置补丁', () => {
  it('完整重置清空金额、报价、Max、错误与请求态', () => {
    const patch = buildSwapFormResetPatch();
    expect(patch).toEqual({
      amountIn: '',
      _lastError: '',
      _quoting: false,
      _quotePending: false,
      _isMaxSweep: false,
      _maxSweepAssetId: '',
      _maxSweepAmount: '',
      amountOut: '',
      quoteData: null,
      _quoteRateOutPerIn: null
    });
  });

  it('取消报价只清请求态，不清用户已输入金额', () => {
    expect(buildSwapQuoteCancelPatch()).toEqual({ _quotePending: false, _quoting: false, _quoteAbortCtrl: null });
    expect(buildSwapQuoteClearedPatch()).toEqual({ amountOut: '', quoteData: null, _quoteRateOutPerIn: null });
    expect(buildSwapMaxSweepClearedPatch()).toEqual({ _isMaxSweep: false, _maxSweepAssetId: '', _maxSweepAmount: '' });
  });
});

describe('isSwapMaxSweepActive', () => {
  const token = { assetId: 'nep141:wrap.near' };
  const st = { _isMaxSweep: true, _maxSweepAssetId: 'nep141:wrap.near', _maxSweepAmount: '10', amountIn: '10' };

  it('币种与金额都匹配才算 Max 快照', () => {
    expect(isSwapMaxSweepActive(st, token, undefined)).toBe(true);
    expect(isSwapMaxSweepActive(st, token, '10')).toBe(true);
    expect(isSwapMaxSweepActive(st, token, '9')).toBe(false);
  });

  it('切币后旧 Max 标记立即失效（跨币种残留防线）', () => {
    expect(isSwapMaxSweepActive(st, { assetId: 'nep141:usdc.near' }, '10')).toBe(false);
    expect(isSwapMaxSweepActive(Object.assign({}, st, { _isMaxSweep: false }), token, '10')).toBe(false);
    expect(isSwapMaxSweepActive(null, token, '10')).toBe(false);
  });
});

describe('describeInsufficientTokenBalance（余额不足前置拦截文案）', () => {
  const zh = (z) => z;
  const en = (_z, e) => e;
  const fmt = (n) => (Number.isFinite(Number(n)) ? String(Number(n)) : '--');

  it('中文文案必须包含「余额不足 (当前可用: 数值 币种)」', () => {
    const text = describeInsufficientTokenBalance({ symbol: 'USDC', available: 12.5, t: zh, formatAmount: fmt });
    expect(text).toBe('USDC 余额不足 (当前可用: 12.5 USDC)');
    expect(text).toContain('余额不足 (当前可用: 12.5 USDC)');
  });

  it('英文文案同结构，金额交给注入的格式化函数', () => {
    const text = describeInsufficientTokenBalance({ symbol: 'NEAR', available: 0.0001, t: en, formatAmount: () => '0.0001' });
    expect(text).toBe('NEAR insufficient balance (available: 0.0001 NEAR)');
  });

  it('可用余额读取失败时显示 --，不写默认值伪装成 0', () => {
    const text = describeInsufficientTokenBalance({ symbol: 'SOL', available: null, t: zh, formatAmount: fmt });
    expect(text).toBe('SOL 余额不足 (当前可用: -- SOL)');
  });
});
