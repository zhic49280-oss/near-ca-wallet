import { describe, expect, it, vi } from 'vitest';
import {
  PERP_FUNDING_CODES,
  PerpFundingError,
  requireTxHash,
  resolveWithdrawResult,
  runPerpArbBridgeDepositFlow,
  runPerpOneClickDepositFlow,
  runPerpWithdrawFlow
} from '../../src/domain/perps/funding-exec.mjs';

const tr = (zh, en) => en || zh;

function makeCtx(overrides = {}) {
  const toasts = [];
  const activities = [];
  const resets = [];
  const closed = [];
  const stepper = { setStep: vi.fn(), finish: vi.fn() };
  const ctx = {
    state: { perp: { fundingQuote: { ok: true, amountOutFormatted: '9.9' }, fundingQuoteError: '' } },
    wallet: { id: 'w1', nearNamedAccount: 'alice.near' },
    hl: {},
    chains: {},
    intents: null,
    tr,
    formatError: (err, zh, en) => `${en || zh}:${(err && err.message) || ''}`,
    formatBal: (v, dp) => Number(v).toFixed(dp),
    formatTxNum: (v) => v,
    chainName: (bc) => String(bc || '').toUpperCase(),
    isNativeAsset: () => false,
    shortenAddr: (a) => `short(${a})`,
    toast: (m) => toasts.push(m),
    beginFlow: vi.fn(async () => ({ ok: true, stepper })),
    ensureEthersLoaded: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    refreshBalances: vi.fn(async () => {}),
    resetForm: () => resets.push('reset'),
    closeSheets: () => closed.push('close'),
    recordActivity: (wallet, item) => activities.push(item),
    optimisticSpend: vi.fn(),
    ...overrides
  };
  return { ctx, toasts, activities, resets, closed, stepper };
}

const EVM_ENTRY = { symbol: 'USDC', blockchain: 'arb', kind: 'erc20', contractAddress: '0xtoken', decimals: 6, balance: 50 };

describe('perp funding exec (Domain)', () => {
  it('跨链充值：余额不足在本地拦截，报价与链上端口 0 次调用（AGENTS §2）', async () => {
    const quote = vi.fn();
    const transfer = vi.fn();
    const { ctx } = makeCtx({ hl: { quoteOneClickDepositToHlSpot: quote }, chains: { executeEvmTransfer: transfer } });
    const res = await runPerpOneClickDepositFlow({ ...ctx, entry: { ...EVM_ENTRY, balance: 1 }, amountInput: '5' });
    expect(res).toMatchObject({ ok: false, reason: 'blocked', code: 'balance_insufficient' });
    expect(quote).not.toHaveBeenCalled();
    expect(transfer).not.toHaveBeenCalled();
    expect(ctx.beginFlow).not.toHaveBeenCalled();
  });

  it('跨链充值：成功时 dry=false 取路由一次、按链下发、记账并返回 depositAddress', async () => {
    const quote = vi.fn(async () => ({ ok: true, depositAddress: '0xdep', amountOutFormatted: '9.9' }));
    const transfer = vi.fn(async () => ({ txHash: '0xhash' }));
    const { ctx, toasts, activities, resets, closed } = makeCtx({
      hl: { quoteOneClickDepositToHlSpot: quote },
      chains: { executeEvmTransfer: transfer }
    });
    const res = await runPerpOneClickDepositFlow({ ...ctx, entry: EVM_ENTRY, amountInput: '10' });

    expect(res).toMatchObject({ ok: true, txHash: '0xhash', depositAddress: '0xdep', amount: 10, symbol: 'USDC' });
    expect(quote).toHaveBeenCalledTimes(1);
    expect(quote.mock.calls[0][0]).toMatchObject({ wallet: ctx.wallet, amount: '10', dry: false });
    expect(transfer).toHaveBeenCalledTimes(1);
    expect(transfer.mock.calls[0][0]).toMatchObject({
      wallet: ctx.wallet,
      chainKey: 'arb',
      toAddress: '0xdep',
      amount: '10',
      tokenContract: '0xtoken',
      decimals: 6,
      tokenBalance: 50
    });
    expect(activities[0]).toMatchObject({ type: 'send', txHash: '0xhash', to: '0xdep', chain: 'arb' });
    expect(resets).toEqual(['reset']);
    expect(closed).toEqual(['close']);
    expect(ctx.refreshBalances).toHaveBeenCalledTimes(1);
    expect(toasts[0].startsWith('✅')).toBe(true);
    expect(ctx.state.perp.fundingQuote).toBeNull();
  });

  it('跨链充值：链上没返回哈希 → 稳定码，不记账、不提示成功', async () => {
    const { ctx, activities, resets, stepper } = makeCtx({
      hl: { quoteOneClickDepositToHlSpot: async () => ({ ok: true, depositAddress: '0xdep' }) },
      chains: { executeEvmTransfer: async () => ({}) }
    });
    const res = await runPerpOneClickDepositFlow({ ...ctx, entry: EVM_ENTRY, amountInput: '10' });
    expect(res).toMatchObject({ ok: false, reason: 'error', code: PERP_FUNDING_CODES.EMPTY_TX_HASH });
    expect(res.error).toContain('returned no hash');
    expect(activities).toEqual([]);
    expect(resets).toEqual([]);
    expect(stepper.finish).toHaveBeenCalledWith(false, res.error);
  });

  it('跨链充值：拿不到路由抛出稳定码 NO_ROUTE，错误文案明确', async () => {
    const { ctx } = makeCtx({ hl: { quoteOneClickDepositToHlSpot: async () => ({ ok: false, error: 'no route' }) } });
    const res = await runPerpOneClickDepositFlow({ ...ctx, entry: EVM_ENTRY, amountInput: '10' });
    expect(res).toMatchObject({ ok: false, code: PERP_FUNDING_CODES.NO_ROUTE });
    expect(res.error).toContain('route unavailable');
  });

  it('跨链充值：用户在预览/生物识别阶段取消 → 不签不发、不清表', async () => {
    const transfer = vi.fn();
    const { ctx, resets } = makeCtx({
      hl: { quoteOneClickDepositToHlSpot: vi.fn() },
      chains: { executeEvmTransfer: transfer },
      beginFlow: async () => ({ ok: false, stepper: null })
    });
    const res = await runPerpOneClickDepositFlow({ ...ctx, entry: EVM_ENTRY, amountInput: '10' });
    expect(res).toMatchObject({ ok: false, reason: 'cancelled' });
    expect(transfer).not.toHaveBeenCalled();
    expect(resets).toEqual([]);
  });

  it('跨链充值 NEAR/SOL/BTC 分支：出款走对应 Chains 适配器', async () => {
    const near = vi.fn(async () => ({ txHash: '0xnear' }));
    const nearCtx = makeCtx({ hl: { quoteOneClickDepositToHlSpot: async () => ({ ok: true, depositAddress: 'dep.near' }) }, chains: { signAndSendNearTransfer: near } });
    const nearRes = await runPerpOneClickDepositFlow({
      ...nearCtx.ctx,
      entry: { symbol: 'NEAR', blockchain: 'near', kind: 'native', balance: 5, decimals: 24 },
      amountInput: '1',
      isNativeAsset: () => true
    });
    expect(nearRes.ok).toBe(true);
    expect(near.mock.calls[0][0]).toMatchObject({ receiverId: 'dep.near', amountNear: '1', gasBuffer: null });

    const sol = vi.fn(async () => ({ txHash: '0xsol' }));
    const solCtx = makeCtx({ hl: { quoteOneClickDepositToHlSpot: async () => ({ ok: true, depositAddress: 'sol.dep' }) }, chains: { executeSolanaNativeTransfer: sol } });
    const solRes = await runPerpOneClickDepositFlow({
      ...solCtx.ctx,
      entry: { symbol: 'SOL', blockchain: 'sol', contractAddress: 'So11111111111111111111111111111111111111112', balance: 2, decimals: 9 },
      amountInput: '1'
    });
    expect(solRes.ok).toBe(true);
    expect(sol.mock.calls[0][0]).toMatchObject({ toAddress: 'sol.dep', amountSol: '1' });

    const btc = vi.fn(async () => ({ txHash: '0xbtc', feeBtc: 0.0001 }));
    const btcCtx = makeCtx({ hl: { quoteOneClickDepositToHlSpot: async () => ({ ok: true, depositAddress: 'bc1dep' }) }, chains: { executeBitcoinTransfer: btc } });
    const btcRes = await runPerpOneClickDepositFlow({
      ...btcCtx.ctx,
      entry: { symbol: 'BTC', blockchain: 'btc', balance: 0.5, decimals: 8 },
      amountInput: '0.1'
    });
    expect(btcRes.ok).toBe(true);
    expect(btc.mock.calls[0][0]).toMatchObject({ toAddress: 'bc1dep', amountBtc: '0.1', feeDeductMode: 'extra' });
    expect(btcCtx.ctx.optimisticSpend).toHaveBeenCalledWith(btcCtx.ctx.wallet, 'btc', 0.1, 0.0001, '0xbtc');
  });

  it('Arbitrum 直充：USDC 余额不足本地拦截（桥接端口 0 次），成功走 hl 桥并补刷两轮', async () => {
    const deposit = vi.fn(async () => ({ txHash: '0xarb' }));
    const setTimer = vi.fn(() => ({ unref() {} }));
    const { ctx, activities, toasts, resets, closed } = makeCtx({ hl: { depositArbUsdcToHlBridge: deposit }, readBalances: () => ({ arbUsdc: 0, arbEth: 1 }), setTimer });
    const blocked = await runPerpArbBridgeDepositFlow({ ...ctx, amountInput: '10' });
    expect(blocked).toMatchObject({ ok: false, reason: 'blocked', code: 'usdc_insufficient' });
    expect(deposit).not.toHaveBeenCalled();
    expect(ctx.beginFlow).not.toHaveBeenCalled();

    const ok = await runPerpArbBridgeDepositFlow({ ...ctx, amountInput: '10', readBalances: () => ({ arbUsdc: 20, arbEth: 0.01 }) });
    expect(ok).toMatchObject({ ok: true, txHash: '0xarb' });
    expect(deposit.mock.calls[0][0]).toMatchObject({ wallet: ctx.wallet, amount: '10' });
    expect(activities[0]).toMatchObject({ chain: 'arb', symbol: 'USDC', txHash: '0xarb' });
    expect(resets).toEqual(['reset']);
    expect(closed).toEqual(['close']);
    expect(ctx.refreshBalances).toHaveBeenCalledTimes(1);
    expect(setTimer).toHaveBeenCalledTimes(2);
    expect(toasts[toasts.length - 1]).toContain('short(0xarb)');
  });

  it('提现：可提现为 0 本地拦截（0 次签名）；兼容真实 HL L1 返回（无 txHash 但 ok:true）；拒绝空/失败响应', async () => {
    const withdraw = vi.fn(async () => ({ ok: true, amount: '10', destination: '0x1111', response: { status: 'ok' } }));
    const { ctx, resets, closed, stepper } = makeCtx({ hl: { withdrawHlToArbitrum: withdraw } });
    ctx.state.perp.account = { withdrawable: 0 };
    const blocked = await runPerpWithdrawFlow({ ...ctx, amountInput: '10' });
    expect(blocked).toMatchObject({ ok: false, reason: 'blocked', code: 'available_below_min' });
    expect(withdraw).not.toHaveBeenCalled();

    ctx.state.perp.account = { withdrawable: 50 };
    const ok = await runPerpWithdrawFlow({ ...ctx, amountInput: '10' });
    expect(ok).toMatchObject({ ok: true, txHash: '', amount: 10, netReceive: 9 });
    expect(withdraw.mock.calls[0][0]).toMatchObject({ wallet: ctx.wallet, amount: 10, withdrawable: 50 });
    expect(stepper.setStep).toHaveBeenCalledWith(0, 'done', { txHash: '', chain: 'hype' });
    expect(resets).toEqual(['reset']);
    expect(closed).toEqual(['close']);
    expect(ctx.refresh).toHaveBeenCalledTimes(1);

    const withHash = makeCtx({ hl: { withdrawHlToArbitrum: async () => ({ txHash: '0xwd' }) } });
    withHash.ctx.state.perp.account = { withdrawable: 50 };
    expect(await runPerpWithdrawFlow({ ...withHash.ctx, amountInput: '10' })).toMatchObject({ ok: true, txHash: '0xwd', netReceive: 9 });

    for (const badRes of [null, {}, { ok: false }]) {
      const badCtx = makeCtx({ hl: { withdrawHlToArbitrum: async () => badRes } });
      badCtx.ctx.state.perp.account = { withdrawable: 50 };
      const res = await runPerpWithdrawFlow({ ...badCtx.ctx, amountInput: '10' });
      expect(res).toMatchObject({ ok: false, code: PERP_FUNDING_CODES.WITHDRAW_FAILED });
      expect(badCtx.resets).toEqual([]);
    }
  });

  it('requireTxHash 与 resolveWithdrawResult：空/失败一律抛稳定码', () => {
    for (const bad of [null, undefined, {}, { txHash: '' }, { txHash: '   ' }, '  ']) {
      let code = '';
      try {
        requireTxHash(bad);
      } catch (err) {
        code = err.code;
        expect(err).toBeInstanceOf(PerpFundingError);
      }
      expect(code).toBe(PERP_FUNDING_CODES.EMPTY_TX_HASH);
    }
    expect(requireTxHash({ txHash: ' 0xabc ' })).toBe('0xabc');
    expect(requireTxHash('0xstr')).toBe('0xstr');

    expect(resolveWithdrawResult({ ok: true, amount: '10' })).toBe('');
    expect(resolveWithdrawResult({ ok: true, txHash: ' 0xwd ' })).toBe('0xwd');
    expect(resolveWithdrawResult({ txHash: '0xwd' })).toBe('0xwd');
    for (const badWd of [null, undefined, {}, { ok: false }, { ok: false, txHash: '0xwd' }]) {
      expect(() => resolveWithdrawResult(badWd)).toThrow(PerpFundingError);
    }
  });

  it('缺上下文直接返回 no-context，不触碰任何端口', async () => {
    const { ctx } = makeCtx({ wallet: null });
    expect(await runPerpOneClickDepositFlow({ ...ctx, entry: EVM_ENTRY, amountInput: '1' })).toMatchObject({ ok: false, reason: 'no-context' });
    expect(await runPerpArbBridgeDepositFlow({ ...ctx, amountInput: '1' })).toMatchObject({ ok: false, reason: 'no-context' });
    expect(await runPerpWithdrawFlow({ ...ctx, amountInput: '1' })).toMatchObject({ ok: false, reason: 'no-context' });
    expect(ctx.beginFlow).not.toHaveBeenCalled();
  });
});
