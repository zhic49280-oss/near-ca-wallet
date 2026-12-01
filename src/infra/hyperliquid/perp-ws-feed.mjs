/**
 * Hyperliquid 永续实时行情 WebSocket 会话（Infra 层）。
 *
 * 职责边界：只做传输侧的事——建连、订阅报文、心跳、指数退避重连、周期重订阅、幂等关闭。
 * 不解析业务语义（消息原文交给注入的 `parseMessage`）、不读应用状态、不碰 DOM、不做国际化。
 * 旧分片 `163-perps-trade` 只据此拿到「打开/关闭/重订」三个动作，供前台切页与后台恢复使用。
 */

export const PERP_HL_WS_URL = 'wss://api.hyperliquid.xyz/ws';
export const PERP_WS_PING_INTERVAL_MS = 25_000;
export const PERP_WS_RECONNECT_BASE_MS = 1_500;
export const PERP_WS_RECONNECT_MAX_MS = 15_000;
export const PERP_WS_RECONNECT_MAX_EXP = 3;
/** WebSocket.OPEN === 1（不引用宿主常量，Node 单测注入假实现时也成立）。 */
export const PERP_WS_OPEN = 1;

const DEFAULT_TIMERS = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle)
};

/** 重连退避：1.5s → 3s → 6s → 12s，之后封顶 15s（与旧实现 `min(15000, 1500*2^min(3,n))` 等值）。 */
export function computePerpReconnectDelay(attempt, {
  baseMs = PERP_WS_RECONNECT_BASE_MS,
  maxMs = PERP_WS_RECONNECT_MAX_MS,
  maxExp = PERP_WS_RECONNECT_MAX_EXP
} = {}) {
  const n = Math.max(0, Math.floor(Number(attempt) || 0));
  return Math.min(maxMs, baseMs * Math.pow(2, Math.min(maxExp, n)));
}

/** 建连后需要发送的订阅报文（l2Book / allMids / trades / candle，登录地址存在时补 webData2）。 */
export function buildPerpSubscriptionMessages({ coin = '', interval = '15m', user = '' } = {}) {
  if (!coin) return [];
  const messages = [
    { method: 'subscribe', subscription: { type: 'l2Book', coin } },
    { method: 'subscribe', subscription: { type: 'allMids' } },
    { method: 'subscribe', subscription: { type: 'trades', coin } },
    { method: 'subscribe', subscription: { type: 'candle', coin, interval } }
  ];
  if (user) messages.push({ method: 'subscribe', subscription: { type: 'webData2', user } });
  return messages;
}

/** 周期切换的重订阅报文；周期没变或没有币种时返回空数组（不发无意义报文）。 */
export function buildPerpCandleResubscribeMessages({ coin = '', fromInterval = '', toInterval = '' } = {}) {
  if (!coin || !toInterval || fromInterval === toInterval) return [];
  const messages = [];
  if (fromInterval) messages.push({ method: 'unsubscribe', subscription: { type: 'candle', coin, interval: fromInterval } });
  messages.push({ method: 'subscribe', subscription: { type: 'candle', coin, interval: toInterval } });
  return messages;
}

/**
 * 建一个永续行情 WS 会话。
 *
 * @param {object} options
 * @param {Function} options.WebSocketImpl  WebSocket 构造器（浏览器宿主注入；缺失时不建连）
 * @param {string}   options.url            端点
 * @param {Function} [options.parseMessage] 消息解析（原文 → 事件）；缺省原样透传
 * @param {Function} [options.onMessage]    (parsed, raw) => void，每帧调用
 * @param {Function} [options.onOpen]       () => void，每次建连成功
 * @param {Function} [options.isActive]     () => boolean，重连前复核前台状态（返回 false 则不重连）
 * @param {Function} [options.shouldPing]   () => boolean，心跳前复核前台状态
 * @param {object}   [options.timers]       定时器注入（单测用）
 * @param {number}   [options.pingIntervalMs]
 */
export function createPerpWsFeed(options = {}) {
  const {
    WebSocketImpl = (typeof WebSocket === 'function' ? WebSocket : null),
    url = PERP_HL_WS_URL,
    parseMessage = null,
    onMessage = null,
    onOpen = null,
    onClose = null,
    isActive = null,
    shouldPing = null,
    timers = DEFAULT_TIMERS,
    pingIntervalMs = PERP_WS_PING_INTERVAL_MS,
    reconnect = {}
  } = options;

  let ws = null;
  let coin = '';
  let interval = '';
  let user = '';
  let attempt = 0;
  let pingTimer = null;
  let reconnectTimer = null;
  let stopped = true;

  function clearPing() {
    if (pingTimer) {
      timers.clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  function clearReconnect() {
    if (reconnectTimer) {
      timers.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function sendRaw(payload) {
    if (!ws || ws.readyState !== PERP_WS_OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch (_) {
      return false;
    }
  }

  function detach(socket) {
    if (!socket) return;
    try {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
    } catch (_) {}
    try { socket.close(); } catch (_) {}
  }

  function scheduleReconnect() {
    if (stopped) return;
    if (typeof isActive === 'function' && !isActive()) return;
    const delay = computePerpReconnectDelay(attempt++, reconnect);
    clearReconnect();
    reconnectTimer = timers.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
    return delay;
  }

  function connect() {
    if (stopped) return false;
    if (typeof WebSocketImpl !== 'function') return false;
    if (typeof isActive === 'function' && !isActive()) return false;
    const socket = new WebSocketImpl(url);
    ws = socket;
    try {
      socket.onopen = () => {
        if (ws !== socket) return;
        attempt = 0;
        const messages = buildPerpSubscriptionMessages({ coin, interval, user });
        for (const message of messages) sendRaw(message);
        clearPing();
        pingTimer = timers.setInterval(() => {
          if (ws !== socket || ws.readyState !== PERP_WS_OPEN) return;
          if (typeof shouldPing === 'function' && !shouldPing()) return;
          sendRaw({ method: 'ping' });
        }, pingIntervalMs);
        if (typeof onOpen === 'function') onOpen();
      };
      socket.onmessage = (evt) => {
        if (ws !== socket) return;
        if (typeof onMessage !== 'function') return;
        const raw = evt ? evt.data : null;
        let parsed = raw;
        if (typeof parseMessage === 'function') {
          try { parsed = parseMessage(raw); } catch (_) { return; }
        }
        onMessage(parsed, raw);
      };
      socket.onerror = () => {};
      socket.onclose = () => {
        clearPing();
        if (ws !== socket) return;
        ws = null;
        if (typeof onClose === 'function') onClose();
        scheduleReconnect();
      };
    } catch (_) {
      ws = null;
      return false;
    }
    return true;
  }

  function start(next = {}) {
    stop();
    stopped = false;
    coin = String(next.coin || '');
    interval = String(next.interval || '15m');
    user = String(next.user || '');
    attempt = 0;
    return connect();
  }

  function stop() {
    stopped = true;
    clearPing();
    clearReconnect();
    const prev = ws;
    ws = null;
    detach(prev);
    coin = '';
    interval = '';
    user = '';
    attempt = 0;
  }

  function resubscribeCandles({ coin: nextCoin = '', interval: nextInterval = '' } = {}) {
    const targetCoin = String(nextCoin || coin || '');
    const targetInterval = String(nextInterval || interval || '15m');
    if (!ws || ws.readyState !== PERP_WS_OPEN || !targetCoin) return false;
    const messages = buildPerpCandleResubscribeMessages({ coin: targetCoin, fromInterval: interval, toInterval: targetInterval });
    if (messages.length === 0) return false;
    interval = targetInterval;
    for (const message of messages) sendRaw(message);
    return true;
  }

  return {
    start,
    stop,
    resubscribeCandles,
    sendRaw,
    isOpen: () => Boolean(ws && ws.readyState === PERP_WS_OPEN),
    getSession: () => ({ coin, interval, user, attempt, open: Boolean(ws && ws.readyState === PERP_WS_OPEN) })
  };
}

export const PERP_FUNDING_TICK_MS = 1_000;
export const PERP_ORDERBOOK_FALLBACK_MS = 1_500;
export const PERP_POLL_MS = 4_500;
export const PERP_FALLBACK_FRESH_MS = 3_000;

/**
 * 永续实时会话的定时器编排（Infra）：资金费倒计时、REST 订单簿兜底、断流轮询。
 *
 * 全部业务判断走注入端口：`isActive`（前台复核）、`fetchOrderbook`/`applyOrderbook`（兜底拉取与落库）、
 * `refreshData`（WS 断开时的兜底刷新）、`onFundingTick`（倒计时文案）。本模块只按固定节奏驱动它们。
 */
export function createPerpLiveSession(options = {}) {
  const {
    createFeed = null,
    feedOptions = {},
    session = {},
    timers = DEFAULT_TIMERS,
    isActive = null,
    now = () => Date.now(),
    onFundingTick = null,
    onPoll = null,
    fetchOrderbook = null,
    applyOrderbook = null,
    getLastL2BookAt = null,
    markL2BookAt = null,
    fundingIntervalMs = PERP_FUNDING_TICK_MS,
    fallbackIntervalMs = PERP_ORDERBOOK_FALLBACK_MS,
    pollIntervalMs = PERP_POLL_MS,
    fallbackFreshMs = PERP_FALLBACK_FRESH_MS
  } = options;
  let feed = null;
  let fundingTimer = null;
  let fallbackTimer = null;
  let pollTimer = null;
  let fallbackInFlight = false;

  const active = () => (typeof isActive === 'function' ? Boolean(isActive()) : true);

  function clearTimers() {
    if (fundingTimer) { timers.clearInterval(fundingTimer); fundingTimer = null; }
    if (fallbackTimer) { timers.clearInterval(fallbackTimer); fallbackTimer = null; }
    if (pollTimer) { timers.clearInterval(pollTimer); pollTimer = null; }
    fallbackInFlight = false;
  }

  function stop() {
    clearTimers();
    const prev = feed;
    feed = null;
    if (prev) prev.stop();
  }

  function start() {
    stop();
    if (!active()) return false;
    feed = typeof createFeed === 'function' ? createFeed(feedOptions) : null;
    if (!feed) return false;
    feed.start(session);

    if (typeof onFundingTick === 'function') onFundingTick();
    fundingTimer = timers.setInterval(() => {
      if (!active() || typeof onFundingTick !== 'function') return;
      onFundingTick();
    }, fundingIntervalMs);

    fallbackTimer = timers.setInterval(async () => {
      if (!active() || typeof fetchOrderbook !== 'function') return;
      const wsOpen = Boolean(feed && feed.isOpen());
      const lastAt = typeof getLastL2BookAt === 'function' ? Number(getLastL2BookAt()) || 0 : 0;
      const fresh = lastAt > 0 && (now() - lastAt < fallbackFreshMs);
      if (wsOpen && fresh) return;
      if (fallbackInFlight) return;
      fallbackInFlight = true;
      try {
        const orderbook = await fetchOrderbook().catch(() => null);
        if (!orderbook) return;
        if (typeof applyOrderbook === 'function') applyOrderbook(orderbook);
        if (typeof markL2BookAt === 'function') markL2BookAt(now());
      } finally {
        fallbackInFlight = false;
      }
    }, fallbackIntervalMs);

    pollTimer = timers.setInterval(() => {
      if (!active()) return;
      if (typeof onFundingTick === 'function') onFundingTick();
      if (feed && feed.isOpen()) return;
      if (typeof onPoll === 'function') onPoll();
    }, pollIntervalMs);

    return true;
  }

  return {
    start,
    stop,
    getFeed: () => feed,
    isFeedOpen: () => Boolean(feed && feed.isOpen())
  };
}
