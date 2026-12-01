import { describe, expect, it } from 'vitest';
import {
  applyPerpAccountEvent,
  applyPerpWsEventToState,
  buildPerpOrderbookFromLevels,
  computePerpBackfillRange,
  isPerpAccountEventForUser,
  mergePerpCandleBars,
  parsePerpHlWsMessage,
  shouldUsePerpIncrementalCandles
} from '../../src/domain/perps/live-feed.mjs';

const BAR = (t, c) => ({ t, o: c - 1, h: c + 2, l: c - 3, c, v: 7 });

describe('perp live feed (Domain)', () => {
  it('L2 档位取前 12 档并算买盘占比（已知答案）', () => {
    const levels = [
      [{ px: '100.5', sz: '2' }, { px: '100', sz: '1' }],
      [{ px: '101', sz: '1' }]
    ];
    const book = buildPerpOrderbookFromLevels(levels);
    expect(book.bids).toEqual([{ px: 100.5, sz: 2, n: 1 }, { px: 100, sz: 1, n: 1 }]);
    expect(book.asks).toEqual([{ px: 101, sz: 1, n: 1 }]);
    expect(book.bidTotalSz).toBe(3);
    expect(book.askTotalSz).toBe(1);
    expect(book.bidRatioPct).toBe(75);
    const empty = buildPerpOrderbookFromLevels(null);
    expect(empty).toMatchObject({ bids: [], asks: [], bidTotalSz: 0, askTotalSz: 0, bidRatioPct: 50 });
    const deep = buildPerpOrderbookFromLevels([Array.from({ length: 20 }, (_, i) => ({ px: String(10 + i), sz: '1' })), []]);
    expect(deep.bids).toHaveLength(12);
  });

  it('报文解析：l2Book/allMids/trades/candle/webData2 与币种/周期不匹配的忽略', () => {
    const l2 = parsePerpHlWsMessage({ channel: 'l2Book', data: { coin: 'BTC', levels: [[{ px: '1', sz: '1' }], []] } }, { coin: 'BTC' });
    expect(l2.type).toBe('orderbook');
    expect(parsePerpHlWsMessage({ channel: 'l2Book', data: { coin: 'ETH', levels: [] } }, { coin: 'BTC' }).reason).toBe('orderbook-mismatch');

    expect(parsePerpHlWsMessage(JSON.stringify({ channel: 'allMids', data: { mids: { BTC: '95000.5' } } }), { coin: 'BTC' }))
      .toMatchObject({ type: 'markPrice', px: 95000.5, source: 'allMids' });
    expect(parsePerpHlWsMessage({ channel: 'allMids', data: { mids: { BTC: '0' } } }, { coin: 'BTC' }).type).toBe('ignore');

    const trades = parsePerpHlWsMessage({ channel: 'trades', data: [{ coin: 'ETH', px: '1' }, { coin: 'BTC', px: '95001' }] }, { coin: 'BTC' });
    expect(trades).toMatchObject({ type: 'markPrice', px: 95001, source: 'trades' });
    expect(parsePerpHlWsMessage({ channel: 'trades', data: [{ coin: 'ETH', px: '9' }] }, { coin: 'BTC' }).type).toBe('ignore');

    const candle = parsePerpHlWsMessage({
      channel: 'candle',
      data: [
        { s: 'BTC', i: '15m', t: 1, o: '1', h: '2', l: '0.5', c: '1.5', v: '3' },
        { s: 'BTC', i: '1h', t: 1, o: '1', h: '2', l: '0.5', c: '1.5', v: '3' },
        { s: 'BTC', i: '15m', t: 2, o: '1', h: '2', l: '0.5', c: '0', v: '3' },
        { s: 'ETH', i: '15m', t: 3, o: '1', h: '2', l: '0.5', c: '1', v: '3' }
      ]
    }, { coin: 'BTC', interval: '15m' });
    expect(candle.type).toBe('candles');
    expect(candle.bars).toEqual([{ t: 1, o: 1, h: 2, l: 0.5, c: 1.5, v: 3 }]);

    expect(parsePerpHlWsMessage({ channel: 'webData2', data: { user: '0x1' } }, { coin: 'BTC' }).type).toBe('account');
    expect(parsePerpHlWsMessage('not-json', { coin: 'BTC' }).reason).toBe('invalid-frame');
    expect(parsePerpHlWsMessage({ channel: 'pong' }).type).toBe('ignore');
  });

  it('实时 K 线合并：同 t 覆盖最后一根、更晚追加、超上限丢最早且保持数组引用', () => {
    const list = [BAR(1, 10), BAR(2, 11)];
    const sameRef = list;
    const res = mergePerpCandleBars(list, [{ ...BAR(2, 12) }, BAR(3, 13)]);
    expect(res).toMatchObject({ appended: 1, replaced: 1 });
    expect(list).toBe(sameRef);
    expect(list.map((b) => b.c)).toEqual([10, 12, 13]);
    // 更早的 bar 丢弃（不破坏已渲染历史）
    mergePerpCandleBars(list, [BAR(0, 5)]);
    expect(list.map((b) => b.t)).toEqual([1, 2, 3]);
    // 上限裁剪
    const capped = [BAR(1, 1), BAR(2, 2)];
    mergePerpCandleBars(capped, [BAR(3, 3)], 2);
    expect(capped.map((b) => b.t)).toEqual([2, 3]);
  });

  it('增量刷新判定与回补窗口（数值钉住）', () => {
    const cached = Array.from({ length: 20 }, (_, i) => BAR(1_000_000 + i * 900_000, 100));
    const newest = cached[cached.length - 1].t;
    expect(shouldUsePerpIncrementalCandles({ cached, ivMs: 900_000, now: newest + 3 * 900_000 })).toBe(true);
    expect(shouldUsePerpIncrementalCandles({ cached, ivMs: 900_000, now: newest + 200 * 900_000 })).toBe(false);
    expect(shouldUsePerpIncrementalCandles({ cached: cached.slice(0, 5), ivMs: 900_000, now: newest })).toBe(false);
    expect(shouldUsePerpIncrementalCandles({ cached, ivMs: 0, now: newest })).toBe(false);

    expect(computePerpBackfillRange({ oldestT: 1_700_000_000_000, ivMs: 900_000, bars: 180 }))
      .toEqual({ startTime: 1_700_000_000_000 - 180 * 900_000, endTime: 1_699_999_999_999 });
    expect(computePerpBackfillRange({ oldestT: 100, ivMs: 900_000, bars: 1 })).toEqual({ startTime: 0, endTime: 99 });
    expect(computePerpBackfillRange({ oldestT: 0, ivMs: 900_000 })).toBeNull();
  });

  it('账户帧合并：保留 HIP-3 持仓/挂单、挂接 TP/SL，地址不符直接忽略', () => {
    const prev = {
      accountValue: 100,
      positions: [{ coin: 'BTC', szi: '0.1' }, { coin: 'xyz:CRCL', szi: '2' }],
      openOrders: [{ coin: 'xyz:CRCL', oid: 1 }, { coin: 'BTC', oid: 2 }]
    };
    const parsed = [];
    const attached = [];
    const res = applyPerpAccountEvent({
      prevAccount: prev,
      data: {
        clearinghouseState: { marginSummary: { accountValue: '100' } },
        openOrders: [{ coin: 'BTC', oid: 3 }]
      },
      parseClearinghouse: (ch, orders) => {
        parsed.push(orders);
        return { availableMargin: 88, positions: [{ coin: 'BTC', szi: '0.2' }], openOrders: orders };
      },
      attachTpsl: (positions, orders) => attached.push([positions.length, orders.length])
    });
    expect(res.ignored).toBe(false);
    expect(res.hip3Refresh).toBe(true);
    // 入站挂单 + 旧 HIP-3 挂单
    expect(parsed[0]).toEqual([{ coin: 'BTC', oid: 3 }, { coin: 'xyz:CRCL', oid: 1 }]);
    expect(res.account.positions.map((p) => p.coin)).toEqual(['BTC', 'xyz:CRCL']);
    expect(res.account.availableMargin).toBe(88);
    expect(res.account.accountValue).toBe(100);
    expect(attached).toEqual([[2, 2]]);

    expect(applyPerpAccountEvent({ prevAccount: prev, data: null }).ignored).toBe(true);
    expect(isPerpAccountEventForUser({ dataUser: '0xAA', expectedUser: '0xaa', currentAddress: '0xAa' })).toBe(true);
    expect(isPerpAccountEventForUser({ dataUser: '0xbb', expectedUser: '0xaa', currentAddress: '0xAa' })).toBe(false);
    expect(isPerpAccountEventForUser({ dataUser: '', expectedUser: '', currentAddress: '' })).toBe(false);
  });

  it('事件 reducer：订单簿/最新价/K 线/账户写进 state 并返回动作类型', () => {
    const state = {
      perp: {
        selectedCoin: 'BTC',
        chartInterval: '15m',
        markets: [{ name: 'BTC', markPx: 100 }, { name: 'ETH', markPx: 50 }],
        candles: [BAR(1, 10)],
        account: { positions: [], openOrders: [] }
      }
    };
    expect(applyPerpWsEventToState({ state, event: { type: 'ignore' } })).toEqual({ kind: 'noop' });
    expect(applyPerpWsEventToState({ state, event: { type: 'orderbook', book: { bids: [] } } }).kind).toBe('orderbook');
    expect(state.perp.orderbook).toEqual({ bids: [] });

    expect(applyPerpWsEventToState({ state, event: { type: 'markPrice', px: 123 } })).toEqual({ kind: 'markPrice', px: 123 });
    expect(state.perp.markets[0].markPx).toBe(123);
    expect(state.perp.markets[1].markPx).toBe(50);
    expect(applyPerpWsEventToState({ state, event: { type: 'markPrice', px: 0 } }).kind).toBe('noop');

    const candles = applyPerpWsEventToState({ state, event: { type: 'candles', bars: [BAR(1, 11)] } });
    expect(candles.kind).toBe('candles');
    expect(state.perp.candles[0].c).toBe(11);
    expect(applyPerpWsEventToState({ state, event: { type: 'candles', bars: [BAR(0, 9)] } }).kind).toBe('noop');

    const account = applyPerpWsEventToState({
      state,
      event: { type: 'account', data: { user: '0xabc', openOrders: [] } },
      currentAddress: '0xabc',
      expectedAddress: '0xabc',
      now: () => 5_000,
      hip3SyncAt: 0
    });
    expect(account.kind).toBe('account');
    expect(account.syncAt).toBe(0);
    expect(applyPerpWsEventToState({
      state,
      event: { type: 'account', data: { user: '0xabc', openOrders: [] } },
      currentAddress: '0xzzz',
      expectedAddress: '0xabc'
    }).kind).toBe('noop');
  });
});
