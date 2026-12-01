// Domain 层 swap 主按钮状态机真实行为测试：前置校验顺序、余额不足文案、价差确认分支。
import { describe, expect, it } from 'vitest';
import { evaluateSwapButtonState } from '../../src/domain/swap/button-state.mjs';

const zh = (z) => z;
const en = (_z, e) => e;

const NEAR_NATIVE = { assetId: 'nep141:wrap.near', symbol: 'NEAR', blockchain: 'near', decimals: 24, contractAddress: 'wrap.near' };
const NEAR_USDC = { assetId: 'nep141:usdc.near', symbol: 'USDC', blockchain: 'near', decimals: 6, contractAddress: 'usdc.near' };
const SOL_BONK = { assetId: 'sol:bonk', symbol: 'BONK', blockchain: 'sol', decimals: 5, contractAddress: 'BonkMint' };
const UNKNOWN_CHAIN = { assetId: 'zzz:1', symbol: 'ZZZ', blockchain: 'zzz', decimals: 6, contractAddress: 'x' };
const wallet = { id: 'w1', nativeBalances: { near: 5, sol: 0.1 }, nearBalance: 5 };

function makeDeps(over = {}) {
  return Object.assign({
    t: zh,
    formatAmount: (v) => String(v),
    evmChainKeys: ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'],
    getAvailable: () => 5,
    resolveGasPlan: () => ({ kind: 'transfer', gasBuffer: 0.002, exactFeeBaseUnits: null, liveGas: null, gasReserveInfo: { showSelector: false, selectedReserve: 0 } }),
    resolveLiveBalance: ({ avail }) => ({ available: avail, rawBaseUnits: null }),
    resolveFeePlan: ({ amount, avail, isNative }) => (amount > avail
      ? { mode: isNative ? 'insufficient_gas' : 'insufficient_balance', maxSpendable: avail * 0.9, maxSpendableStr: '4.5', gasReserve: 0.002 }
      : { mode: 'extra', maxSpendable: avail, maxSpendableStr: String(avail), gasReserve: 0 }),
    validateChainBalance: () => {},
    getMinNativeGas: () => 0,
    getNativeBalance: () => 1,
    validateNearGas: () => {},
    getGasReserveInfo: () => ({ selectedReserve: 0 }),
    computeNetOut: () => ({ netOutNum: 10 })
  }, over);
}

describe('evaluateSwapButtonState · 基础分支', () => {
  it('执行中优先于一切', () => {
    const view = evaluateSwapButtonState({ wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '0', isExecuting: true }, makeDeps());
    expect(view).toEqual({ disabled: true, isError: false, isWarning: false, text: '执行中...', reason: 'executing' });
  });

  it('未知源链直接拦截并说明不支持', () => {
    const view = evaluateSwapButtonState({ wallet, fromToken: UNKNOWN_CHAIN, toToken: SOL_BONK, amountIn: '1' }, makeDeps());
    expect(view.disabled).toBe(true);
    expect(view.reason).toBe('unsupported_origin');
    expect(view.text).toContain('暂不支持从 ZZZ 发起闪兑');
  });

  it('空金额保持可点击（提示输入），不做任何网络假设', () => {
    const view = evaluateSwapButtonState({ wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '' }, makeDeps());
    expect(view).toEqual({ disabled: false, isError: false, isWarning: false, text: '确认闪兑', reason: 'empty' });
  });

  it('缺少必备 deps 时显式抛错（不允许静默放行）', () => {
    expect(() => evaluateSwapButtonState({ wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '1' }, { t: zh }))
      .toThrow(/requires deps\.getAvailable/);
  });
});

describe('evaluateSwapButtonState · 余额/Gas 前置拦截', () => {
  it('非原生币余额不足文案含「余额不足 (当前可用: 5 USDC)」', () => {
    const view = evaluateSwapButtonState({ wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '8' }, makeDeps());
    expect(view.reason).toBe('insufficient_balance');
    expect(view.disabled).toBe(true);
    expect(view.isError).toBe(true);
    expect(view.text).toBe('USDC 余额不足 (当前可用: 5 USDC)');
  });

  it('英文文案同结构', () => {
    const view = evaluateSwapButtonState(
      { wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '8' },
      makeDeps({ t: en })
    );
    expect(view.text).toBe('USDC insufficient balance (available: 5 USDC)');
  });

  it('原生币 Gas 不足返回可修复的最大可换数量', () => {
    const view = evaluateSwapButtonState({ wallet, fromToken: NEAR_NATIVE, toToken: SOL_BONK, amountIn: '8' }, makeDeps());
    expect(view.reason).toBe('insufficient_gas');
    expect(view.gasSymbol).toBe('NEAR');
    expect(view.tokenSymbol).toBe('NEAR');
    expect(view.maxSpendableStr).toBe('4.5');
  });

  it('链上余额校验抛错时按「金额是否超过余额」区分余额不足与 Gas 不足', () => {
    const throwing = makeDeps({ validateChainBalance: () => { throw new Error('nope'); } });
    const overBalance = evaluateSwapButtonState({ wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '9' }, throwing);
    expect(overBalance.reason).toBe('insufficient_balance');
    expect(overBalance.text).toContain('余额不足 (当前可用: 5 USDC)');

    const gasOnly = evaluateSwapButtonState({ wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '2' }, throwing);
    expect(gasOnly.reason).toBe('insufficient_gas');
  });

  it('非原生币要求主链 Gas 余额达到链默认预留', () => {
    const view = evaluateSwapButtonState(
      { wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '2' },
      makeDeps({ getMinNativeGas: () => 0.5, getNativeBalance: () => 0.01 })
    );
    expect(view.reason).toBe('insufficient_gas');
    const ok = evaluateSwapButtonState(
      { wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '2' },
      makeDeps({ getMinNativeGas: () => 0.5, getNativeBalance: () => 0.6 })
    );
    expect(ok.reason).toBe('ready');
  });

  it('NEAR Hub/MPC Gas 校验失败 → insufficient_near_gas', () => {
    const view = evaluateSwapButtonState(
      { wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '2' },
      makeDeps({ validateNearGas: () => { throw new Error('NEAR short'); } })
    );
    expect(view.reason).toBe('insufficient_near_gas');
    expect(view.text).toBe('NEAR Gas 余额不足');
  });

  it('目标链 Gas 预留吃掉全部产出 → net_out_zero 拦截', () => {
    const view = evaluateSwapButtonState(
      { wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '2', quoteData: { amountOutFormatted: '100' } },
      makeDeps({ getGasReserveInfo: () => ({ selectedReserve: 0.02 }), computeNetOut: () => ({ netOutNum: 0, ratio: 0 }) })
    );
    expect(view.reason).toBe('net_out_zero');
    expect(view.disabled).toBe(true);
  });
});

describe('evaluateSwapButtonState · 报价与价差', () => {
  it('报价中/报价错误禁用按钮并展示原因', () => {
    expect(evaluateSwapButtonState({ wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '2', isQuoting: true }, makeDeps()).reason).toBe('quoting');
    const err = evaluateSwapButtonState({ wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '2', quoteError: '暂无可用报价' }, makeDeps());
    expect(err.reason).toBe('quote_error');
    expect(err.text).toBe('暂无可用报价');
  });

  it('critical 价差不静默执行：保持可点击但强警告（需二次确认）', () => {
    const impact = { pct: 22, level: 'critical' };
    const view = evaluateSwapButtonState({ wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '2', priceImpact: impact }, makeDeps());
    expect(view).toEqual({
      disabled: false,
      isError: false,
      isWarning: true,
      text: '高价差 (-22.0%) · 仍要闪兑',
      reason: 'ready_high_impact'
    });
  });

  it('high（5%~15%）不改变按钮文案，只由横幅提示', () => {
    const view = evaluateSwapButtonState({ wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '2', priceImpact: { pct: 8, level: 'high' } }, makeDeps());
    expect(view.reason).toBe('ready');
  });

  it('一切就绪返回 ready', () => {
    const view = evaluateSwapButtonState({ wallet, fromToken: NEAR_USDC, toToken: SOL_BONK, amountIn: '2' }, makeDeps());
    expect(view).toEqual({ disabled: false, isError: false, isWarning: false, text: '确认闪兑', reason: 'ready' });
  });
});
