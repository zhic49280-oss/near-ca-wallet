import { describe, expect, it, vi } from 'vitest';
import {
  PERP_HL_WS_URL,
  PERP_WS_RECONNECT_MAX_MS,
  buildPerpCandleResubscribeMessages,
  buildPerpSubscriptionMessages,
  computePerpReconnectDelay,
  createPerpLiveSession,
  createPerpWsFeed
} from '../../src/infra/hyperliquid/perp-ws-feed.mjs';

/** 可控假定时器：手动触发 tick，便于断言节奏而不依赖真实时钟。 */
function makeTimers() {
  let seq = 1;
  const intervals = new Map();
  const timeouts = new Map();
  return {
    setInterval: (fn, ms) => { const id = seq++; intervals.set(id, { fn, ms }); return id; },
    clearInterval: (id) => intervals.delete(id),
    setTimeout: (fn, ms) => { const id = seq++; timeouts.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => timeouts.delete(id),
    intervals,
    timeouts,
    async fireIntervals() { for (const entry of Array.from(intervals.values())) await entry.fn(); },
    async fireTimeouts() {
      const pending = Array.from(timeouts.entries());
      timeouts.clear();
      for (const [, entry] of pending) await entry.fn();
    }
  };
}

function makeFakeWs() {
  const instances = [];
  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      this.closed = false;
      instances.push(this);
    }
    send(payload) { this.sent.push(JSON.parse(payload)); }
    close() { this.closed = true; this.readyState = 3; if (typeof this.onclose === 'function') this.onclose(); }
    open() { this.readyState = 1; if (typeof this.onopen === 'function') this.onopen(); }
    emit(data) { if (typeof this.onmessage === 'function') this.onmessage({ data: JSON.stringify(data) }); }
    drop() { this.readyState = 3; if (typeof this.onclose === 'function') this.onclose(); }
  }
  return { FakeWebSocket, instances, last: () => instances[instances.length - 1] };
}

describe('perp ws feed (Infra)', () => {
  it('重连退避按 1.5s/3s/6s/12s 递增并按 maxExp 封顶（旧实现同样到 12s 封顶）', () => {
    expect([0, 1, 2, 3, 4, 9].map((n) => computePerpReconnectDelay(n))).toEqual([1500, 3000, 6000, 12000, 12000, 12000]);
    expect(PERP_WS_RECONNECT_MAX_MS).toBe(15000);
    expect(computePerpReconnectDelay(9, { maxExp: 4 })).toBe(15000);
    expect(PERP_HL_WS_URL).toBe('wss://api.hyperliquid.xyz/ws');
  });

  it('订阅报文按 l2Book/allMids/trades/candle 顺序，登录地址存在时补 webData2', () => {
    const plain = buildPerpSubscriptionMessages({ coin: 'BTC', interval: '15m' });
    expect(plain.map((m) => m.subscription.type)).toEqual(['l2Book', 'allMids', 'trades', 'candle']);
    expect(plain[3].subscription).toEqual({ type: 'candle', coin: 'BTC', interval: '15m' });
    const withUser = buildPerpSubscriptionMessages({ coin: 'ETH', interval: '1h', user: '0xabc' });
    expect(withUser).toHaveLength(5);
    expect(withUser[4].subscription).toEqual({ type: 'webData2', user: '0xabc' });
    expect(buildPerpSubscriptionMessages({ coin: '' })).toEqual([]);
  });

  it('切周期只发 unsubscribe+subscribe，周期未变不发报文', () => {
    expect(buildPerpCandleResubscribeMessages({ coin: 'BTC', fromInterval: '15m', toInterval: '15m' })).toEqual([]);
    expect(buildPerpCandleResubscribeMessages({ coin: '', fromInterval: '15m', toInterval: '1h' })).toEqual([]);
    const msgs = buildPerpCandleResubscribeMessages({ coin: 'BTC', fromInterval: '15m', toInterval: '1h' });
    expect(msgs.map((m) => m.method)).toEqual(['unsubscribe', 'subscribe']);
    expect(msgs[0].subscription.interval).toBe('15m');
    expect(msgs[1].subscription.interval).toBe('1h');
  });

  it('建连后按顺序发订阅并起 25s 心跳；断开后按退避排下一次重连', async () => {
    const { FakeWebSocket, last } = makeFakeWs();
    const timers = makeTimers();
    const feed = createPerpWsFeed({ WebSocketImpl: FakeWebSocket, timers, pingIntervalMs: 25000 });
    expect(feed.start({ coin: 'BTC', interval: '15m', user: '0xuser' })).toBe(true);
    const ws = last();
    expect(ws.url).toBe(PERP_HL_WS_URL);
    ws.open();
    expect(ws.sent).toHaveLength(5);
    expect(ws.sent[0]).toEqual({ method: 'subscribe', subscription: { type: 'l2Book', coin: 'BTC' } });

    // 心跳：25s 后发 ping
    await timers.fireIntervals();
    expect(ws.sent[ws.sent.length - 1]).toEqual({ method: 'ping' });

    ws.drop();
    expect(Array.from(timers.timeouts.values()).map((t) => t.ms)).toEqual([1500]);
  });

  it('messages 交给 parseMessage 解析后再回调；stop() 幂等且不再重连', () => {
    const { FakeWebSocket, last, instances } = makeFakeWs();
    const timers = makeTimers();
    const seen = [];
    const feed = createPerpWsFeed({
      WebSocketImpl: FakeWebSocket,
      timers,
      parseMessage: (raw) => ({ parsed: JSON.parse(raw).channel }),
      onMessage: (event) => seen.push(event)
    });
    feed.start({ coin: 'BTC' });
    act(last());
    function act(ws) { ws.open(); ws.emit({ channel: 'allMids', data: { mids: { BTC: '1' } } }); }
    expect(seen).toEqual([{ parsed: 'allMids' }]);

    feed.stop();
    feed.stop();
    expect(instances[0].closed).toBe(true);
    expect(timers.timeouts.size).toBe(0);
    expect(feed.start({ coin: 'BTC' })).toBe(true);
    expect(instances).toHaveLength(2);
  });

  it('resubscribeCandles 只在已连上时发报文', () => {
    const { FakeWebSocket, last } = makeFakeWs();
    const timers = makeTimers();
    const feed = createPerpWsFeed({ WebSocketImpl: FakeWebSocket, timers });
    feed.start({ coin: 'BTC', interval: '15m' });
    expect(feed.resubscribeCandles({ coin: 'BTC', interval: '1h' })).toBe(false);
    last().open();
    expect(feed.resubscribeCandles({ coin: 'BTC', interval: '1h' })).toBe(true);
    const tail = last().sent.slice(-2);
    expect(tail.map((m) => m.subscription.interval)).toEqual(['15m', '1h']);
  });

  it('live session：资金费每秒 tick、订单簿 3s 内新鲜且 WS 在线时不打 REST、断流时轮询刷新', async () => {
    const { FakeWebSocket, last } = makeFakeWs();
    const timers = makeTimers();
    let now = 1_000_000;
    let lastL2 = 0;
    const funding = [];
    const polls = [];
    const fetches = [];
    const session = createPerpLiveSession({
      createFeed: (opts) => createPerpWsFeed({ WebSocketImpl: FakeWebSocket, timers, ...opts }),
      feedOptions: {},
      session: { coin: 'BTC', interval: '15m' },
      timers,
      now: () => now,
      isActive: () => true,
      onFundingTick: () => funding.push(now),
      onPoll: () => polls.push(now),
      fetchOrderbook: async () => { fetches.push(now); return { bids: [], asks: [] }; },
      applyOrderbook: () => { lastL2 = now; },
      getLastL2BookAt: () => lastL2,
      markL2BookAt: (ts) => { lastL2 = ts; }
    });
    expect(session.start()).toBe(true);
    last().open();

    expect(funding).toHaveLength(1); // 启动即 tick 一次
    await timers.fireIntervals();
    expect(funding).toHaveLength(3); // 资金费定时器 + 轮询定时器各 tick 一次
    // WS 在线但从未收到 L2 → 兜底拉一次
    expect(fetches).toHaveLength(1);
    expect(lastL2).toBe(now);

    // 刚拉到 L2 且 WS 在线 → 跳过兜底
    await timers.fireIntervals();
    expect(fetches).toHaveLength(1);

    // WS 关闭 + L2 过期 → 再拉一次；同时触发轮询刷新
    last().drop();
    now += 5000;
    await timers.fireIntervals();
    expect(fetches).toHaveLength(2);
    expect(polls).toHaveLength(1);

    const ticksBeforeStop = funding.length;
    session.stop();
    await timers.fireIntervals();
    expect(funding).toHaveLength(ticksBeforeStop);
    expect(fetches).toHaveLength(2);
    expect(timers.intervals.size).toBe(0);
  });

  it('live session：非前台不建连也不起定时器', () => {
    const timers = makeTimers();
    const session = createPerpLiveSession({ createFeed: vi.fn(), timers, isActive: () => false });
    expect(session.start()).toBe(false);
    expect(timers.intervals.size).toBe(0);
  });
});
