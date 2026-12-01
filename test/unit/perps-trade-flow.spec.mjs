import { describe, expect, it, vi } from 'vitest';
import {
  buildPerpCancelPreviewRequest,
  buildPerpClosePreviewRequest,
  buildPerpOrderPreviewRequest,
  buildPerpReversePreviewRequest,
  buildPerpTransferPreviewRequest,
  resolvePerpOrderBlockedReason,
  resolvePerpTpSlErrorText
} from '../../src/domain/perps/trade-previews.mjs';
import {
  finishPerpStepper,
  runPerpBatchActionFlow,
  runPerpCancelOrderFlow,
  runPerpClosePositionFlow,
  runPerpOrderFlow,
  runPerpPositionTpSlFlow,
  runPerpReversePositionFlow,
  runPerpSpotToPerpTransferFlow
} from '../../src/domain/perps/trade-flow.mjs';

const tr = (zh, en) => en || zh;
const formatPair = (coin) => `${String(coin || '').replace(/^.*:/, '')}-USDC`;
const formatPx = (v) => Number(v).toFixed(1);

function makeCtx(overrides = {}) {
  const toasts = [];
  const stepper = { steps: [], setStep: vi.fn(), finish: vi.fn() };
  const ctx = {
    state: {
      perp: {
        side: 'long',
        orderType: 'market',
        leverage: 10,
        marginMode: 'isolated',
        limitPriceInput: '',
        tpInput: '',
        slInput: '',
        reduceOnly: false,
        submitting: false,
        selectedCoin: 'BTC',
        bottomTab: 'positions',
        markets: [{ name: 'BTC', markPx: 95000, index: 3 }],
        account: {
          availableMargin: 500,
          positions: [{ coin: 'BTC', szi: '-0.5', isLong: false, unrealizedPnl: '12.5', entryPx: 94000, leverageValue: 20 }],
          openOrders: [{ coin: 'BTC', oid: 11 }]
        }
      }
    },
    hl: {},
    wallet: { id: 'w1' },
    market: { name: 'BTC', markPx: 95000, index: 3 },
    tr,
    formatPair,
    formatPx,
    baseSymbol: () => 'BTC',
    formatBal: (v, dp) => Number(v).toFixed(dp),
    formatError: (err, zh, en) => `${en || zh}:${(err && err.message) || ''}`,
    toast: (msg) => toasts.push(msg),
    refresh: vi.fn(async () => {}),
    resetForm: vi.fn(),
    beginFlow: vi.fn(async () => ({ ok: true, stepper })),
    auth: vi.fn(async () => true),
    ensureEthersLoaded: vi.fn(async () => {}),
    ensureMarket: vi.fn(async () => ({ name: 'BTC', markPx: 95000, index: 3 })),
    ensureMarkets: vi.fn(async () => [{ name: 'BTC', markPx: 95000, index: 3 }]),
    confirm: vi.fn(async () => true),
    ...overrides
  };
  return { ctx, toasts, stepper };
}

describe('perp trade previews (Domain)', () => {
  it('下单预览：行序/文案/格式化与旧实现一致', () => {
    const req = buildPerpOrderPreviewRequest({
      market: { name: 'BTC' },
      isBuy: false,
      leverage: 20,
      marginMode: 'cross',
      orderType: 'post_only',
      sizeNum: '0.0123',
      marginNeeded: 123.456,
      refPx: 95000.55,
      tpPrice: 96000,
      slPrice: null,
      tr,
      formatPair,
      formatPx,
      baseSymbol: 'BTC'
    });
    expect(req.preview.title).toBe('Confirm Perp Order');
    expect(req.preview.subtitle).toBe('BTC-USDC · Short 20x');
    expect(req.preview.detailRows.map((r) => r.label)).toEqual(['Side', 'Order Type', 'Size', 'Price', 'Leverage', 'Est. Margin', 'Take Profit']);
    expect(req.preview.detailRows[1].value).toBe('Post Only');
    expect(req.preview.detailRows[2].value).toBe('0.0123 BTC');
    expect(req.preview.detailRows[3].value).toBe('$95000.6');
    expect(req.preview.detailRows[4].value).toBe('20x (Cross)');
    expect(req.preview.detailRows[5].value).toBe('$123.46 USDC');
    expect(req.preview.detailRows[6]).toMatchObject({ value: '$96000.0', tone: 'emerald' });
    expect(req.authLabel).toBe('Confirm Perp Order: Short BTC-USDC 20x · 0.0123');
    expect(req.stepperTitle).toBe('Submitting Perp Order');
    expect(req.steps).toEqual([{ title: 'Sign & submit perp order', chain: 'hype' }]);
  });

  it('平仓/反手/撤单/划转预览：字段缺省显示 -- 而非 0', () => {
    const close = buildPerpClosePreviewRequest({
      coin: 'BTC',
      position: { isLong: true, entryPx: 0 },
      plan: { size: null, pnl: null },
      tr, formatPair, formatPx, baseSymbol: 'BTC'
    });
    expect(close.preview.subtitle).toBe('BTC-USDC · Close Long');
    expect(close.preview.detailRows.map((r) => r.value)).toEqual(['--', '--', '--']);
    expect(close.successText).toBe('BTC-USDC position closed');

    const reverse = buildPerpReversePreviewRequest({ coin: 'xyz:CRCL', position: { isLong: false, leverageValue: 5 }, plan: { size: 2 }, tr, formatPair, baseSymbol: 'CRCL' });
    expect(reverse.preview.subtitle).toBe('CRCL-USDC · Short → Long');
    expect(reverse.preview.detailRows[0].value).toBe('2 CRCL');
    expect(reverse.preview.detailRows[1].value).toBe('5x');

    const cancel = buildPerpCancelPreviewRequest({ coin: 'BTC', oid: 42, tr, formatPair });
    expect(cancel.preview.subtitle).toBe('BTC-USDC · #42');
    expect(cancel.preview.detailRows[1].value).toBe('#42');

    const transfer = buildPerpTransferPreviewRequest({ amount: 12.345678, tr, formatBal: (v, dp) => Number(v).toFixed(dp) });
    expect(transfer.preview.subtitle).toBe('12.3457 USDC');
    expect(transfer.preview.networkPath).toBe('Hyperliquid Spot → Perp');
  });

  it('本地阻断原因与 TP/SL 错误码文案（顺序钉住）', () => {
    expect(resolvePerpOrderBlockedReason({ error: 'margin', tr })).toBe('margin');
    expect(resolvePerpOrderBlockedReason({ submitting: true, tr })).toBe('Order is submitting, please wait');
    expect(resolvePerpOrderBlockedReason({ hasMarketPrice: false, tr })).toBe('Syncing market data, please retry shortly');
    expect(resolvePerpOrderBlockedReason({ hasMarketPrice: true, orderType: 'limit', limitPriceInput: '', tr })).toBe('Enter a limit price to submit this limit order');
    expect(resolvePerpOrderBlockedReason({ hasMarketPrice: true, marginInput: '  ', tr })).toBe('Enter an order amount or size');
    expect(resolvePerpOrderBlockedReason({ hasMarketPrice: true, marginInput: '100', tr })).toBe('Order size is below the minimum step; increase margin');
    expect(resolvePerpTpSlErrorText('tp_direction', tr)).toBe('Invalid TP price direction');
    expect(resolvePerpTpSlErrorText('unknown', tr)).toBe('TP/SL validation unavailable; please reload');
  });
});

describe('perp trade flow (Domain)', () => {
  it('下单：本地校验拦截时不签不发（AGENTS §2）', async () => {
    const { ctx, stepper } = makeCtx({ evalRes: { disabled: true, sizeNum: 0 } });
    const res = await runPerpOrderFlow(ctx);
    expect(res).toEqual({ ok: false, reason: 'blocked' });
    expect(ctx.beginFlow).not.toHaveBeenCalled();
    expect(stepper.finish).not.toHaveBeenCalled();
  });

  it('下单成功：TP/SL 已校验、杠杆计划、成功文案、清空表单与刷新', async () => {
    const place = vi.fn(async () => ({ txHash: '0xabc' }));
    const { ctx, toasts, stepper } = makeCtx({
      evalRes: { disabled: false, sizeNum: '0.01', marginNeeded: 95 },
      hl: { placeHlPerpOrder: place }
    });
    ctx.state.perp.tpInput = '96000';
    ctx.state.perp.leverage = 10;
    const res = await runPerpOrderFlow(ctx);
    expect(res.ok).toBe(true);
    const args = place.mock.calls[0][0];
    expect(args).toMatchObject({ isBuy: true, size: '0.01', orderType: 'market', tif: 'Ioc', reduceOnly: false, availableMargin: 500 });
    expect(args.tpPrice).toBe(96000);
    expect(args.leverage).toBe(10);
    expect(args.currentLeverage).toBe(20);
    expect(ctx.resetForm).toHaveBeenCalledTimes(1);
    expect(ctx.refresh).toHaveBeenCalledTimes(1);
    expect(toasts).toEqual(['✅ Perp order submitted']);
    expect(stepper.finish).toHaveBeenCalledWith(true, 'Perp order submitted');
  });

  it('下单部分失败：主单成交但 TP/SL 失败时给出可操作警告并清空表单', async () => {
    const { ctx, toasts } = makeCtx({
      evalRes: { disabled: false, sizeNum: '0.01', marginNeeded: 0 },
      hl: { placeHlPerpOrder: async () => ({ txHash: '0x1', partialTpslError: new Error('reduce-only rejected') }) }
    });
    const res = await runPerpOrderFlow(ctx);
    expect(res.ok).toBe(true);
    expect(res.warning).toContain('TP/SL setup failed');
    expect(toasts[0].startsWith('⚠️')).toBe(true);
    expect(ctx.resetForm).toHaveBeenCalledTimes(1);
  });

  it('下单报错：does not exist 映射为未激活账户，其余走 formatError，表单保留', async () => {
    const missing = makeCtx({
      evalRes: { disabled: false, sizeNum: '0.01' },
      hl: { placeHlPerpOrder: async () => { throw new Error('order does not exist'); } }
    });
    await runPerpOrderFlow(missing.ctx);
    expect(missing.ctx.state.perp.errorMsg).toBe('Perp account not activated; please deposit USDC first');
    expect(missing.ctx.resetForm).not.toHaveBeenCalled();

    const other = makeCtx({
      evalRes: { disabled: false, sizeNum: '0.01' },
      hl: { placeHlPerpOrder: async () => { throw new Error('boom'); } }
    });
    await runPerpOrderFlow(other.ctx);
    expect(other.ctx.state.perp.errorMsg).toBe('Order failed. Please try again.:boom');
  });

  it('用户取消预览/生物识别：不发单、不清空表单、不 toast', async () => {
    const place = vi.fn();
    const { ctx, toasts } = makeCtx({
      evalRes: { disabled: false, sizeNum: '0.01' },
      hl: { placeHlPerpOrder: place },
      beginFlow: async () => ({ ok: false, stepper: null })
    });
    const res = await runPerpOrderFlow(ctx);
    expect(res.reason).toBe('cancelled');
    expect(place).not.toHaveBeenCalled();
    expect(ctx.resetForm).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
  });

  it('平仓：空头 szi 取绝对值，按市场下市价平仓，成功刷新', async () => {
    const close = vi.fn(async () => ({ txHash: '0xclose' }));
    const { ctx, toasts } = makeCtx({ hl: { closeHlPositionMarket: close } });
    const res = await runPerpClosePositionFlow(ctx, 'BTC');
    expect(res.ok).toBe(true);
    expect(ctx.beginFlow.mock.calls[0][0].detailRows[0].value).toBe('0.5 BTC');
    expect(close).toHaveBeenCalledWith({ wallet: ctx.wallet, market: expect.objectContaining({ name: 'BTC' }), position: expect.objectContaining({ coin: 'BTC' }) });
    expect(toasts).toEqual(['✅ BTC-USDC position closed']);
    expect(ctx.refresh).toHaveBeenCalledTimes(1);
    expect(res.txHash).toBe('0xclose');
  });

  it('反手：带可用保证金下发，缺少市场时报错并回滚文案', async () => {
    const reverse = vi.fn(async () => ({ txHash: '0xrev' }));
    const { ctx, toasts } = makeCtx({ hl: { reverseHlPositionMarket: reverse } });
    const ok = await runPerpReversePositionFlow(ctx, 'BTC');
    expect(ok.ok).toBe(true);
    expect(reverse.mock.calls[0][0].availableMargin).toBe(500);
    expect(toasts[0]).toBe('✅ BTC-USDC position reversed');

    const broken = makeCtx({
      hl: { reverseHlPositionMarket: async () => { throw new Error('margin'); } },
      ensureMarket: async () => ({ name: 'BTC' })
    });
    const bad = await runPerpReversePositionFlow(broken.ctx, 'BTC');
    expect(bad.ok).toBe(false);
    expect(broken.toasts[0]).toBe('Reverse failed. Please try again.:margin');
  });

  it('撤单：用市场的 assetIndex + 数字 oid', async () => {
    const cancel = vi.fn(async () => ({ txHash: '0xc' }));
    const { ctx } = makeCtx({ hl: { cancelHlOrder: cancel } });
    const res = await runPerpCancelOrderFlow(ctx, 'BTC', '11');
    expect(res.ok).toBe(true);
    expect(cancel).toHaveBeenCalledWith({ wallet: ctx.wallet, assetIndex: 3, oid: 11 });
    expect(ctx.beginFlow.mock.calls[0][0].confirmLabel).toBe('Cancel Order');
  });

  it('持仓 TP/SL：clearOnly 下发 null 价；方向错误时只 toast 不鉴权', async () => {
    const update = vi.fn(async () => ({}));
    const { ctx, toasts } = makeCtx({ hl: { updateHlPositionTpSl: update } });
    ctx.state.perp.editingTpslCoin = 'BTC';
    ctx.state.perp.markets = [{ name: 'BTC', markPx: 95000 }];
    ctx.state.perp.tpDraft = '';
    ctx.state.perp.slDraft = '';
    const cleared = await runPerpPositionTpSlFlow(ctx, { clearOnly: true });
    expect(cleared.ok).toBe(true);
    expect(update.mock.calls[0][0]).toMatchObject({ tpPrice: null, slPrice: null });

    const invalid = makeCtx({ hl: { updateHlPositionTpSl: update } });
    invalid.ctx.state.perp.editingTpslCoin = 'BTC';
    invalid.ctx.state.perp.markets = [{ name: 'BTC', markPx: 95000 }];
    // 空头止损必须高于参考价
    invalid.ctx.state.perp.tpDraft = '';
    invalid.ctx.state.perp.slDraft = '90000';
    const bad = await runPerpPositionTpSlFlow(invalid.ctx, { clearOnly: false });
    expect(bad).toMatchObject({ ok: false, reason: 'tpsl-invalid', code: 'sl_direction' });
    expect(invalid.ctx.auth).not.toHaveBeenCalled();
    expect(invalid.toasts[0]).toBe('Invalid SL price direction');
  });

  it('批量：空目标直接返回；撤单页全撤；持仓页逐仓平仓并按成功数报文案', async () => {
    const empty = makeCtx();
    empty.ctx.state.perp.account = { positions: [], openOrders: [] };
    expect(await runPerpBatchActionFlow(empty.ctx)).toEqual({ ok: false, reason: 'empty' });
    expect(empty.ctx.confirm).not.toHaveBeenCalled();

    const cancelAll = vi.fn(async () => ({}));
    const cancelCtx = makeCtx({ hl: { cancelAllHlOrders: cancelAll } });
    cancelCtx.ctx.state.perp.bottomTab = 'orders';
    const cancelRes = await runPerpBatchActionFlow(cancelCtx.ctx);
    expect(cancelRes).toMatchObject({ ok: true, count: 1 });
    expect(cancelCtx.ctx.confirm.mock.calls[0][0]).toBe('Cancel all 1 open orders? This cannot be undone.');

    const closeOne = vi.fn(async () => ({}));
    const closeCtx = makeCtx({ hl: { closeHlPositionMarket: closeOne } });
    closeCtx.ctx.state.perp.account = {
      positions: [{ coin: 'BTC' }, { coin: 'xyz:CRCL' }],
      openOrders: []
    };
    const closeRes = await runPerpBatchActionFlow(closeCtx.ctx);
    expect(closeRes).toMatchObject({ ok: true, closedCount: 1, total: 2 });
    expect(closeCtx.toasts[0]).toMatch(/^Closed 1\/2 positions/);
  });

  it('批量：用户取消二次确认 → 不鉴权、不调交易所', async () => {
    const cancelAll = vi.fn();
    const { ctx } = makeCtx({ hl: { cancelAllHlOrders: cancelAll }, confirm: async () => false });
    ctx.state.perp.bottomTab = 'orders';
    const res = await runPerpBatchActionFlow(ctx);
    expect(res.reason).toBe('cancelled');
    expect(ctx.auth).not.toHaveBeenCalled();
    expect(cancelAll).not.toHaveBeenCalled();
  });

  it('现货划转：金额为 0 直接返回；成功走 usdClassTransfer 并刷新', async () => {
    const transfer = vi.fn(async () => ({ txHash: '0xt' }));
    const { ctx, toasts } = makeCtx({ hl: { transferHlUsdClass: transfer } });
    expect(await runPerpSpotToPerpTransferFlow(ctx, { amount: 0 })).toEqual({ ok: false, reason: 'empty' });
    const res = await runPerpSpotToPerpTransferFlow(ctx, { amount: 12.5 });
    expect(res.ok).toBe(true);
    expect(transfer).toHaveBeenCalledWith({ wallet: ctx.wallet, amount: 12.5, toPerp: true });
    expect(toasts[0]).toBe('✅ Moved to Perp account');
  });

  it('步骤条收尾：成功带 txHash/chain，失败带 error', () => {
    const stepper = { setStep: vi.fn(), finish: vi.fn() };
    finishPerpStepper(stepper, true, 'done', '0x1');
    expect(stepper.setStep).toHaveBeenCalledWith(0, 'done', { txHash: '0x1', chain: 'hype' });
    finishPerpStepper(stepper, false, 'bad');
    expect(stepper.setStep).toHaveBeenLastCalledWith(0, 'error', { error: 'bad' });
    expect(stepper.finish).toHaveBeenLastCalledWith(false, 'bad');
    finishPerpStepper(null, true, 'noop');
  });
});
