// 限价单救回拆分后的 5 个 Domain 模块真实行为测试：
// - dcl-tuning.mjs（buildLimitTick / planLimitRateOffset / planLimitTickStep / resolveLimitTickGeometry）
// - market-context.mjs（loadLimitMarketContext / loadLimitOrders，重点防 currentPoint=null 假价与过期丢弃）
// - submit-view.mjs & panel-model.mjs（resolveLimitTokenBalance / buildLimitSubmitView / buildLimitFormPanel / buildLimitOrdersPanelProps）
// - action-runner.mjs（runLimitOrderAction / runLimitCancelAction / runLimitClaimAction / runLimitWrapAction）
import { describe, expect, it, vi } from 'vitest';
import {
  buildLimitTick,
  planLimitRateOffset,
  planLimitTickStep,
  planLimitTickStepFromState,
  resolveLimitTickGeometry
} from '../../src/domain/limit/dcl-tuning.mjs';
import { loadLimitMarketContext, loadLimitOrders } from '../../src/domain/limit/market-context.mjs';
import { buildLimitSubmitView } from '../../src/domain/limit/submit-view.mjs';
import {
  resolveLimitTokenBalance,
  buildLimitSubmitState,
  buildLimitFormPanel,
  buildLimitOrdersPanelProps
} from '../../src/domain/limit/panel-model.mjs';
import {
  runLimitWrapAction,
  runLimitClaimAction,
  runLimitCancelAction,
  runLimitOrderAction
} from '../../src/domain/limit/action-runner.mjs';

const SELL_RHEA = { symbol: 'RHEA', contractAddress: 'token.rhealab.near', blockchain: 'near', decimals: 18 };
const BUY_ORHEA = { symbol: 'oRHEA', contractAddress: 'otoken.rhealab.near', blockchain: 'near', decimals: 18 };
const TICK_PORTS = {
  pointToPrice: ({ point }) => Math.exp(point / 100),
  priceToPoint: ({ rateOutPerIn }) => Math.round(100 * Math.log(rateOutPerIn))
};

describe('dcl-tuning.mjs', () => {
  it('snaps offset rates to pool ticks and returns null without a base rate', () => {
    const tick = buildLimitTick({
      sellToken: SELL_RHEA,
      buyToken: BUY_ORHEA,
      poolInfo: { poolId: 'otoken.rhealab.near|token.rhealab.near|10000', pointDelta: 200 },
      resolvePoolId: () => 'otoken.rhealab.near|token.rhealab.near|10000',
      ports: TICK_PORTS
    });
    expect(tick).not.toBeNull();
    expect(planLimitRateOffset({ baseRate: null, pct: 0.02, tick })).toBeNull();

    const offset = planLimitRateOffset({ baseRate: 2, inverted: false, pct: 0.05, tick });
    expect(offset.point).toBe(Math.round(100 * Math.log(2.1)));
    expect(Number(offset.targetRate)).toBeCloseTo(Math.exp(offset.point / 100), 4);
  });

  it('steps DCL ticks respecting inverted display and sellIsX', () => {
    const tick = buildLimitTick({
      sellToken: SELL_RHEA,
      buyToken: BUY_ORHEA,
      resolvePoolId: () => 'token.rhealab.near|otoken.rhealab.near|2000',
      ports: TICK_PORTS
    });
    const geom = resolveLimitTickGeometry({ poolId: 'token.rhealab.near|otoken.rhealab.near|2000' });
    expect(geom).toEqual({ pointDelta: 40, tokenX: 'token.rhealab.near' });

    const up = planLimitTickStep({ direction: 1, inverted: false, sellIsX: true, pointDelta: 40, point: 0, tick });
    expect(up.point).toBe(40);
    const invUp = planLimitTickStep({ direction: 1, inverted: true, sellIsX: true, pointDelta: 40, point: 0, tick });
    expect(invUp.point).toBe(-40);
  });

  it('resolves geometry and sell side from state before stepping a DCL tick', () => {
    const tick = buildLimitTick({
      sellToken: SELL_RHEA,
      buyToken: BUY_ORHEA,
      resolvePoolId: () => 'token.rhealab.near|otoken.rhealab.near|2000',
      ports: TICK_PORTS
    });

    // 卖出币 = tokenX：向上走 pointDelta=40，价格 e^0.4
    const up = planLimitTickStepFromState({ direction: 1, inverted: false, sellToken: SELL_RHEA, tick, point: 0 });
    expect(up.point).toBe(40);
    expect(Number(up.targetRate)).toBeCloseTo(Math.exp(0.4), 5);

    // 反向显示时视觉上「上一档」= point 减少
    const invUp = planLimitTickStepFromState({ direction: 1, inverted: true, sellToken: SELL_RHEA, tick, point: 0 });
    expect(invUp.point).toBe(-40);
    expect(Number(invUp.targetRate)).toBeCloseTo(Math.exp(-0.4), 5);

    // 注入的合约归一化参与 tokenX 比对：大小写不一致也必须仍判为 X 侧
    const normalized = planLimitTickStepFromState({
      direction: 1, inverted: false, sellToken: { ...SELL_RHEA, contractAddress: 'TOKEN.RHEALAB.NEAR' }, tick, point: 0,
      normalizeContract: (addr) => String(addr).toLowerCase()
    });
    expect(normalized.point).toBe(40);

    // 卖出币不是 tokenX：同方向走反侧
    const buySide = planLimitTickStepFromState({ direction: 1, inverted: false, sellToken: BUY_ORHEA, tick, point: 0 });
    expect(buySide.point).toBe(-40);
  });

  it('returns null when the tick or the selling token is missing (no invented tick)', () => {
    expect(planLimitTickStepFromState({ direction: 1, sellToken: SELL_RHEA })).toBeNull();
    expect(planLimitTickStepFromState({ direction: 1, tick: { poolId: 'a|b|2000', pointToPrice: () => 1, priceToPoint: () => 0 } })).toBeNull();
  });
});

describe('market-context.mjs', () => {
  it('never treats poolInfo.currentPoint=null or empty string as point 0 (zero fake price)', async () => {
    const pointToPrice = vi.fn(() => 1);
    const resNull = await loadLimitMarketContext({
      chain: 'near',
      wallet: { nearNamedAccount: 'alice.near' },
      sellToken: SELL_RHEA,
      buyToken: BUY_ORHEA,
      ports: {
        resolvePoolId: () => 'otoken.rhealab.near|token.rhealab.near|10000',
        fetchPool: async () => ({ poolId: 'otoken.rhealab.near|token.rhealab.near|10000', currentPoint: null }),
        checkStorage: async () => ({ registered: true }),
        pointToPrice,
        quoteNearRef: async () => null,
        toBaseUnits: () => '1000000000000000000',
        fromBaseUnits: () => '0',
        tokenPrice: () => null
      }
    });
    expect(pointToPrice).not.toHaveBeenCalled();
    expect(resNull.stale).toBe(false);
    expect(resNull.patch.liveMarketRate).toBeUndefined();
    expect(resNull.patch.dclStorageRegistered).toBe(true);

    const resEmpty = await loadLimitMarketContext({
      chain: 'near',
      wallet: { nearNamedAccount: 'alice.near' },
      sellToken: SELL_RHEA,
      buyToken: BUY_ORHEA,
      ports: {
        resolvePoolId: () => 'p',
        fetchPool: async () => ({ poolId: 'p', currentPoint: '' }),
        pointToPrice,
        tokenPrice: () => null
      }
    });
    expect(pointToPrice).not.toHaveBeenCalled();
    expect(resEmpty.patch.liveMarketRate).toBeUndefined();
  });

  it('discards patches when request becomes stale mid-flight and loads orders per chain', async () => {
    let stale = false;
    const ctx = await loadLimitMarketContext({
      chain: 'sol',
      wallet: { solAddress: 'So1ana' },
      sellToken: { ...SELL_RHEA, blockchain: 'sol', decimals: 6 },
      buyToken: { ...BUY_ORHEA, blockchain: 'sol', decimals: 6 },
      isStale: () => stale,
      ports: {
        toBaseUnits: () => '1000000',
        fromBaseUnits: (raw) => String(Number(raw) / 1e6),
        quoteSolana: async () => {
          stale = true;
          return { outAmount: '2500000' };
        }
      }
    });
    expect(ctx).toEqual({ stale: true, patch: {} });

    const fetchEvm = vi.fn(async (chainKey, owner) => ({ active: [{ uid: `${chainKey}:${owner}` }], history: [] }));
    const orders = await loadLimitOrders({
      chain: 'base',
      wallet: { evmAddress: '0xabc' },
      ports: { supportsEvm: true, resolveEvmOwner: (w) => w.evmAddress, fetchEvm }
    });
    expect(fetchEvm).toHaveBeenCalledWith('base', '0xabc');
    expect(orders.active[0].uid).toBe('base:0xabc');
  });
});

describe('panel-model.mjs & submit-view.mjs', () => {
  it('resolves wrap.near, NEP-141, and non-NEAR balances cleanly', () => {
    const wallet = {
      nearNep141Balances: {
        'wrap.near': { formatted: 1.5 },
        'token.rhealab.near': { formatted: 42 }
      }
    };
    expect(resolveLimitTokenBalance({
      wallet,
      token: { blockchain: 'near', contractAddress: 'wrap.near' },
      nearChainBalance: 5,
      gasReserve: 0.05,
      storageDeposit: 0.5,
      storageRegistered: false
    })).toBeCloseTo(5.95, 10);
    expect(resolveLimitTokenBalance({
      wallet,
      token: { blockchain: 'near', contractAddress: 'token.rhealab.near' }
    })).toBe(42);
    expect(resolveLimitTokenBalance({
      wallet,
      token: { blockchain: 'base', symbol: 'USDC', contractAddress: '0x1' },
      nativeBalanceOf: () => 88.5
    })).toBe(88.5);
    expect(resolveLimitTokenBalance({ wallet: null, token: SELL_RHEA })).toBeNull();
  });

  it('builds bilingual submit views, form panels, and order panel props without fake prices', () => {
    const view = buildLimitSubmitView({
      chain: 'near',
      wallet: { nearNamedAccount: 'a.near', nearNep141Balances: { 'wrap.near': { formatted: 1 } } },
      sellToken: { symbol: 'wNEAR', contractAddress: 'wrap.near', decimals: 24 },
      buyToken: BUY_ORHEA,
      amountIn: '3',
      targetRate: '2',
      dclStorageRegistered: true,
      ports: {
        tokenBalance: () => 5.95,
        chainBalance: () => 5,
        resolvePoolId: () => 'pool',
        formatBal: (v) => String(v)
      }
    });
    expect(view.disabled).toBe(false);
    expect(view.text.zh).toContain('自动封装 2 NEAR');

    const panel = buildLimitFormPanel({
      chain: 'near',
      lang: 'en',
      limitState: { amountIn: '2', targetRate: '1.5', poolInfo: null, liveMarketRate: null },
      wallet: { nearNamedAccount: 'a.near' },
      sellToken: SELL_RHEA,
      buyToken: BUY_ORHEA,
      baseSymbol: 'RHEA',
      quoteSymbol: 'oRHEA',
      ports: { t: (_zh, en) => en, formatBal: (v) => String(v), formatUsd: () => '--', tokenBalance: () => 10 }
    });
    expect(panel.form.marketRate).toBe('--');
    expect(panel.form.poolFee).toBe('--');

    const ordersProps = buildLimitOrdersPanelProps({
      chain: 'near',
      lang: 'zh',
      limitState: { ordersActive: [{ order_id: 'o1' }], ordersHistory: [], ordersTab: 'active' },
      tokenList: [SELL_RHEA],
      form: panel.form,
      ports: { formatBal: (v) => String(v) }
    });
    expect(ordersProps.items).toHaveLength(1);
    expect(ordersProps.isEn).toBe(false);
  });
});

describe('action-runner.mjs', () => {
  it('blocks disabled submit states with zero auth or chain calls and clears draft on partial failure', async () => {
    const openPreview = vi.fn();
    const blocked = await runLimitOrderAction({
      wallet: { id: 'w1' },
      sellToken: SELL_RHEA,
      buyToken: BUY_ORHEA,
      submitState: { disabled: true, text: '余额不足' },
      ports: { openPreview, showToast: vi.fn() }
    });
    expect(blocked).toEqual({ ok: false, blocked: true });
    expect(openPreview).not.toHaveBeenCalled();

    const clearDraft = vi.fn();
    const partialErr = new Error('second leg failed');
    partialErr.partialTxHashes = ['tx1'];
    const failed = await runLimitOrderAction({
      chain: 'near',
      wallet: { id: 'w1' },
      sellToken: SELL_RHEA,
      buyToken: BUY_ORHEA,
      amountIn: '1',
      targetRate: '2',
      submitState: { disabled: false, action: 'submit', text: '提交限价单' },
      ports: {
        verifyAuth: async () => true,
        toBaseUnits: () => '1000000000000000000',
        exactBuyRaw: () => ({ ok: true, raw: '2000000000000000000' }),
        resolvePoolId: () => 'p',
        priceToPoint: () => 69,
        placeNear: async () => { throw partialErr; },
        clearDraft,
        userFriendlyError: (e) => e.message
      }
    });
    expect(failed).toEqual({ ok: false, error: 'second leg failed' });
    expect(clearDraft).toHaveBeenCalledTimes(1);
  });

  it('runs wrap, claim, and cancel actions through injected auth & chain ports', async () => {
    const wrapNear = vi.fn(async () => ({ txHash: 'wrap1' }));
    const claimNear = vi.fn(async () => ({ txHash: 'claim1' }));
    const cancelSolana = vi.fn(async () => ({ txHash: 'cancel1' }));
    expect(await runLimitWrapAction({
      chain: 'near',
      wallet: { id: 'w1' },
      sellToken: { ...SELL_RHEA, contractAddress: 'wrap.near' },
      amount: 1,
      ports: { verifyAuth: async () => true, toBaseUnits: () => '1000', wrapNear }
    })).toEqual({ ok: true });
    expect(wrapNear).toHaveBeenCalledTimes(1);

    expect(await runLimitClaimAction({
      wallet: { id: 'w1' },
      orderId: 'o1',
      buyToken: 'oRHEA',
      ports: { verifyAuth: async () => true, claimNear }
    })).toEqual({ ok: true });
    expect(claimNear).toHaveBeenCalledTimes(1);

    expect(await runLimitCancelAction({
      chain: 'sol',
      wallet: { id: 'w1' },
      orderId: 'sol-ord-1',
      ports: { verifyAuth: async () => true, cancelSolana }
    })).toEqual({ ok: true });
    expect(cancelSolana).toHaveBeenCalledWith({ wallet: { id: 'w1' }, orderPubkey: 'sol-ord-1' });
  });
});
