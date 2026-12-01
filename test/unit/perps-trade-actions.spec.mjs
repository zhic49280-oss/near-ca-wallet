import { describe, expect, it, vi } from 'vitest';
import { createPerpTradeActions } from '../../src/domain/perps/trade-actions.mjs';
import * as perpsDomain from '../../src/domain/perps/index.mjs';

function makeActionsHarness(overrides = {}) {
  const toasts = [];
  const sheets = [];
  const st = {
    perp: {
      side: 'long',
      orderType: 'market',
      leverage: 10,
      marginMode: 'isolated',
      limitPriceInput: '',
      marginInput: '100',
      tpInput: '',
      slInput: '',
      reduceOnly: false,
      submitting: false,
      errorMsg: '',
      selectedCoin: 'BTC',
      bottomTab: 'positions',
      editingTpslCoin: 'BTC',
      tpDraft: '65000',
      slDraft: '55000',
      tpslSubmitting: false,
      actionBusyKey: '',
      markets: [{ name: 'BTC', markPx: 60000, index: 0 }],
      account: {
        availableMargin: 500,
        spotUsdc: 20,
        positions: [{ coin: 'BTC', szi: '0.2', isLong: true, entryPx: 59000, leverageValue: 10, tpTriggerPx: '65000', slTriggerPx: '55000' }],
        openOrders: [{ coin: 'BTC', oid: 7 }]
      }
    },
    getActiveWallet: () => ({ id: 'w1' })
  };
  const hl = {
    placeHlPerpOrder: vi.fn(async () => ({ txHash: '0xorder' })),
    closeHlPositionMarket: vi.fn(async () => ({ txHash: '0xclose' })),
    reverseHlPositionMarket: vi.fn(async () => ({ txHash: '0xreverse' })),
    cancelHlOrder: vi.fn(async () => ({ txHash: '0xcancel' })),
    updateHlPositionTpSl: vi.fn(async () => ({ ok: true })),
    cancelAllHlOrders: vi.fn(async () => ({ ok: true })),
    transferHlUsdClass: vi.fn(async () => ({ txHash: '0xtransfer' }))
  };
  const actions = createPerpTradeActions({
    getState: () => st,
    flowFn: (n) => perpsDomain[n],
    getMarket: () => st.perp.markets[0],
    getHyperliquid: () => hl,
    t: (zh, en) => en || zh,
    toast: (msg) => toasts.push(msg),
    renderView: vi.fn(),
    renderBottom: vi.fn(),
    notify: vi.fn(),
    openSheet: (id) => sheets.push(['open', id]),
    closeSheets: () => sheets.push(['close']),
    resetForm: vi.fn(),
    openTxPreview: vi.fn(async () => true),
    verifyAuth: vi.fn(async () => true),
    ensureEthersLoaded: vi.fn(async () => {}),
    confirm: vi.fn(async () => true),
    domainFn: (n) => perpsDomain[n],
    ensureMarket: vi.fn(async () => st.perp.markets[0]),
    refresh: vi.fn(async () => {}),
    friendlyError: (err) => (err && err.message) || 'failed',
    evaluateOrder: vi.fn(() => ({ disabled: false, sizeNum: 0.01, marginNeeded: 60 })),
    setTransferBusy: vi.fn(),
    formatPair: (c) => `${c}-USDC`,
    formatPx: (v) => String(v),
    baseSymbol: (c) => c,
    formatBal: (v, dp) => Number(v).toFixed(dp),
    ...overrides
  });

  return { actions, st, hl, toasts, sheets };
}

describe('createPerpTradeActions (Domain)', () => {
  it('blocks empty/disabled orders locally without setting submitting or calling exchange', async () => {
    const { actions, st, hl, toasts } = makeActionsHarness({
      evaluateOrder: () => ({ disabled: true, sizeNum: 0, error: '' })
    });
    st.perp.marginInput = '';
    await actions.executePerpOrderUI();
    expect(st.perp.submitting).toBe(false);
    expect(hl.placeHlPerpOrder).not.toHaveBeenCalled();
    expect(toasts[0]).toMatch(/Enter an order amount or size/i);
  });

  it('acquires busy lock before verifyAuth across order/close/reverse/cancel/tpsl/batch/transfer', async () => {
    const busyStates = [];
    let actionsRef = null;
    const { actions, st } = makeActionsHarness({
      verifyAuth: async () => {
        busyStates.push({ busy: actionsRef.isPerpActionBusy(), submitting: st.perp.submitting });
        return false;
      }
    });
    actionsRef = actions;

    await actions.executePerpOrderUI();
    expect(busyStates[0]).toEqual({ busy: true, submitting: true });
    expect(actions.isPerpActionBusy()).toBe(false);

    for (const fn of [
      () => actions.closePerpPositionUI('BTC'),
      () => actions.reversePerpPositionUI('BTC'),
      () => actions.cancelPerpOrderUI('BTC', '7'),
      () => actions.submitPerpPositionTpSlUI(false),
      () => actions.executePerpBatchAction(),
      () => actions.quickTransferSpotToPerpUI()
    ]) {
      await fn();
      expect(busyStates[busyStates.length - 1].busy).toBe(true);
      expect(actions.isPerpActionBusy()).toBe(false);
    }
    expect(busyStates).toHaveLength(7);
  });

  it('openPerpPositionTpSlSheet populates drafts from position state and clears on save', async () => {
    const { actions, st, sheets, hl } = makeActionsHarness();
    actions.openPerpPositionTpSlSheet('BTC');
    expect(st.perp.editingTpslCoin).toBe('BTC');
    expect(st.perp.tpDraft).toBe('65000');
    expect(st.perp.slDraft).toBe('55000');
    expect(sheets).toEqual([['open', 'sheet-perp-tpsl']]);

    await actions.submitPerpPositionTpSlUI(false);
    expect(hl.updateHlPositionTpSl).toHaveBeenCalledTimes(1);
    expect(sheets).toContainEqual(['close']);
    expect(st.perp.tpDraft).toBe('');
    expect(st.perp.slDraft).toBe('');
    expect(st.perp.editingTpslCoin).toBe('');
  });

  it('formatPerpError strips Hyperliquid API jargon', () => {
    const { actions } = makeActionsHarness({
      friendlyError: () => 'Hyperliquid info API rate limit'
    });
    expect(actions.formatPerpError(new Error('x'))).toBe('rate limit');
  });
});
