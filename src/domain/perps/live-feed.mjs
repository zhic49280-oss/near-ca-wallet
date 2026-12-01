/**
 * 永续实时行情事件（Domain 层，纯函数）。
 *
 * 旧分片 `163-perps-trade` 从 WebSocket 收到原文后调这里：
 *  - `parsePerpHlWsMessage` 把 Hyperliquid 报文变成稳定事件（orderbook / markPrice / candles / account / ignore）；
 *  - `buildPerpOrderbookFromLevels`、`mergePerpCandleBars`、`applyPerpAccountEvent` 负责事件 → 数据模型的整形。
 * 不碰 DOM、不读全局状态、不做国际化；账户解析（szi/杠杆/TPSL 挂靠）由调用方注入 Domain 既有实现。
 */

const CHANNEL_ORDERBOOK = 'l2Book';
const CHANNEL_ALL_MIDS = 'allMids';
const CHANNEL_TRADES = 'trades';
const CHANNEL_CANDLE = 'candle';
const CHANNEL_WEB_DATA2 = 'webData2';

/** 订单簿深度：与旧实现一致只留前 12 档。 */
export const PERP_ORDERBOOK_DEPTH = 12;

function asObject(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch (_) { return null; }
  }
  return typeof raw === 'object' ? raw : null;
}

/** L2 档位 → 订单簿模型（买卖各取前 depth 档，含合计与买盘占比）。 */
export function buildPerpOrderbookFromLevels(levels, depth = PERP_ORDERBOOK_DEPTH) {
  const mapLevels = (rows) => (Array.isArray(rows) ? rows.slice(0, depth).map((r) => ({
    px: Number(r && r.px),
    sz: Number(r && r.sz),
    n: Number(r && r.n) || 1
  })) : []);
  const bids = mapLevels(Array.isArray(levels) ? levels[0] : null);
  const asks = mapLevels(Array.isArray(levels) ? levels[1] : null);
  const bidTotalSz = bids.reduce((sum, r) => sum + r.sz, 0);
  const askTotalSz = asks.reduce((sum, r) => sum + r.sz, 0);
  const total = bidTotalSz + askTotalSz;
  return {
    bids,
    asks,
    bidTotalSz,
    askTotalSz,
    bidRatioPct: total > 0 ? Math.round((bidTotalSz / total) * 100) : 50
  };
}

/**
 * Hyperliquid WS 原文 → 事件。
 * 返回 `{ type: 'orderbook' | 'markPrice' | 'candles' | 'account' | 'ignore' }`，
 * 事件只携带通过基本校验的数据；被忽略的帧带 `reason`，调用方无需再判空。
 */
export function parsePerpHlWsMessage(raw, { coin = '', interval = '15m' } = {}) {
  const msg = asObject(raw);
  if (!msg) return { type: 'ignore', reason: 'invalid-frame' };
  const channel = String(msg.channel || '');
  const data = msg.data;
  const targetCoin = String(coin || '');

  if (channel === CHANNEL_ORDERBOOK) {
    if (!data || String(data.coin || '') !== targetCoin || !Array.isArray(data.levels)) {
      return { type: 'ignore', channel, reason: 'orderbook-mismatch' };
    }
    return { type: 'orderbook', book: buildPerpOrderbookFromLevels(data.levels) };
  }

  if (channel === CHANNEL_ALL_MIDS) {
    if (!data || !data.mids) return { type: 'ignore', channel, reason: 'no-mids' };
    const px = Number(data.mids[targetCoin]);
    if (!Number.isFinite(px) || px <= 0) return { type: 'ignore', channel, reason: 'no-mid' };
    return { type: 'markPrice', px, source: CHANNEL_ALL_MIDS };
  }

  if (channel === CHANNEL_TRADES) {
    if (!Array.isArray(data) || data.length === 0) return { type: 'ignore', channel, reason: 'no-trades' };
    const last = data[data.length - 1];
    const px = Number(last && last.px);
    if (!last || String(last.coin || '') !== targetCoin || !Number.isFinite(px) || px <= 0) {
      return { type: 'ignore', channel, reason: 'trade-mismatch' };
    }
    return { type: 'markPrice', px, source: CHANNEL_TRADES };
  }

  if (channel === CHANNEL_CANDLE) {
    if (!data) return { type: 'ignore', channel, reason: 'no-candle' };
    const frames = Array.isArray(data) ? data : [data];
    const targetInterval = String(interval || '15m');
    const bars = [];
    for (const frame of frames) {
      if (!frame) continue;
      if (frame.s && String(frame.s) !== targetCoin) continue;
      if (frame.i && String(frame.i) !== targetInterval) continue;
      const bar = {
        t: Number(frame.t),
        o: Number(frame.o),
        h: Number(frame.h),
        l: Number(frame.l),
        c: Number(frame.c),
        v: Number(frame.v)
      };
      if (!Number.isFinite(bar.t) || !Number.isFinite(bar.c) || bar.c <= 0) continue;
      bars.push(bar);
    }
    if (bars.length === 0) return { type: 'ignore', channel, reason: 'no-valid-candle' };
    return { type: 'candles', bars };
  }

  if (channel === CHANNEL_WEB_DATA2) {
    if (!data) return { type: 'ignore', channel, reason: 'no-account' };
    return { type: 'account', data };
  }

  return { type: 'ignore', channel: channel || 'unknown' };
}

/**
 * 把实时 K 线合进当前列表（原地修改，保持数组引用不变——图表与缓存都按引用读）。
 * 规则与旧实现一致：同 `t` 覆盖最后一根，更晚的追加，超过 `maxBars` 丢最早。
 */
export function mergePerpCandleBars(list, bars, maxBars = 1000) {
  const target = Array.isArray(list) ? list : [];
  if (!Array.isArray(bars) || bars.length === 0) return { list: target, appended: 0, replaced: 0 };
  let appended = 0;
  let replaced = 0;
  for (const bar of bars) {
    if (!bar) continue;
    const last = target.length ? target[target.length - 1] : null;
    if (last && Number(last.t) === bar.t) {
      target[target.length - 1] = bar;
      replaced += 1;
    } else if (!last || bar.t > Number(last.t)) {
      target.push(bar);
      appended += 1;
      if (target.length > maxBars) target.shift();
    }
  }
  return { list: target, appended, replaced };
}

/**
 * 是否可用「增量区间拉取」刷新 K 线：缓存足够长、最新一根足够新（落后不超过 maxMissedBars 根）。
 * 市场数据接口支持区间拉取时调用方再用 `computePerpBackfillRange` 算窗口。
 */
export function shouldUsePerpIncrementalCandles({
  cached = null,
  ivMs = 0,
  now = 0,
  minBars = 20,
  maxMissedBars = 180
} = {}) {
  if (!Array.isArray(cached) || cached.length < minBars) return false;
  const newestT = Number(cached[cached.length - 1] && cached[cached.length - 1].t);
  if (!Number.isFinite(newestT) || newestT <= 0) return false;
  const step = Number(ivMs);
  if (!Number.isFinite(step) || step <= 0) return false;
  const current = Number(now);
  if (!Number.isFinite(current) || current <= 0) return false;
  const missed = Math.ceil((current - newestT) / step);
  return missed >= 0 && missed <= maxMissedBars;
}

/** 回补窗口：从最老一根往前推 `bars` 个周期。金额/时间均用整数毫秒，负数夹到 0。 */
export function computePerpBackfillRange({ oldestT = 0, ivMs = 0, bars = 180 } = {}) {
  const oldest = Number(oldestT);
  const step = Number(ivMs);
  if (!Number.isFinite(oldest) || oldest <= 0 || !Number.isFinite(step) || step <= 0) return null;
  const span = Math.abs(Math.floor(Number(bars) || 0)) * step;
  return { startTime: Math.max(0, oldest - span), endTime: oldest - 1 };
}

/**
 * webData2 账户快照 → 合并后的账户模型（纯函数）。
 *
 * - HIP-3（名称含 `:`）持仓与挂单在 webData2 里不完整，必须保留旧快照里的部分再合并；
 * - `parseClearinghouse` / `attachTpsl` 由调用方注入（Domain 已有实现），这里不重复解析规则；
 * - 返回 `hip3Refresh` 表示是否检测到需要额外刷新的 HIP-3 仓位（调用方自行限频）。
 */
export function applyPerpAccountEvent({
  prevAccount = null,
  data = null,
  parseClearinghouse = null,
  attachTpsl = null
} = {}) {
  const prev = prevAccount && typeof prevAccount === 'object' ? prevAccount : {};
  if (!data) return { account: prev, hip3Refresh: false, ignored: true };

  const prevHip3Orders = Array.isArray(prev.openOrders)
    ? prev.openOrders.filter((o) => o && String(o.coin || '').includes(':'))
    : [];
  const incomingOrders = Array.isArray(data.openOrders) ? data.openOrders : null;
  const mergedOrders = incomingOrders !== null ? [...incomingOrders, ...prevHip3Orders] : (Array.isArray(prev.openOrders) ? prev.openOrders : []);

  if (data.clearinghouseState && typeof parseClearinghouse === 'function') {
    const nextAcct = parseClearinghouse(data.clearinghouseState, mergedOrders) || {};
    const mainPositions = Array.isArray(nextAcct.positions) ? nextAcct.positions : [];
    const mainCoins = new Set(mainPositions.map((p) => String((p && p.coin) || '')));
    const hip3Positions = Array.isArray(prev.positions)
      ? prev.positions.filter((p) => p && String(p.coin || '').includes(':') && !mainCoins.has(String(p.coin || '')))
      : [];
    const mergedPositions = [...mainPositions, ...hip3Positions];
    if (typeof attachTpsl === 'function') {
      attachTpsl(mergedPositions, nextAcct.openOrders || mergedOrders);
    }
    return {
      account: {
        ...prev,
        ...nextAcct,
        positions: mergedPositions,
        openOrders: nextAcct.openOrders || mergedOrders
      },
      hip3Refresh: hip3Positions.length > 0,
      ignored: false
    };
  }

  if (incomingOrders !== null) {
    const positions = Array.isArray(prev.positions) ? prev.positions.map((p) => ({ ...p })) : [];
    if (typeof attachTpsl === 'function') attachTpsl(positions, mergedOrders);
    return { account: { ...prev, positions, openOrders: mergedOrders }, hip3Refresh: false, ignored: false };
  }

  return { account: prev, hip3Refresh: false, ignored: true };
}

/** 账户帧是否属于当前登录地址（地址大小写不敏感；缺任一地址即判为不匹配，绝不误写别人账户）。 */
export function isPerpAccountEventForUser({ dataUser = '', expectedUser = '', currentAddress = '' } = {}) {
  const expected = String(expectedUser || '').toLowerCase();
  const current = String(currentAddress || '').toLowerCase();
  if (!current) return false;
  if (String(current) !== expected) return false;
  const msgUser = String(dataUser || '').toLowerCase();
  return !msgUser || msgUser === expected;
}

function findPerpMarket(markets, coin) {
  const list = Array.isArray(markets) ? markets : [];
  const target = String(coin || '');
  return list.find((m) => m && String(m.name || '') === target) || null;
}

/**
 * 把一条已解析事件写进 `state.perp`（原地修改，保持持仓/挂单/市场对象引用不变）。
 *
 * 返回 `{ kind }` 供调用方决定后续动作：
 *  - `orderbook` → 刷新订单簿时间戳与渲染；
 *  - `markPrice` → 触发最新价节流渲染；
 *  - `candles` → 把 `bars` 写缓存并重绘图表；
 *  - `account` → `hip3Refresh` 为真时调用方限频刷新，`syncAt` 是本次允许刷新的时间戳（0 表示被限频跳过）。
 */
export function applyPerpWsEventToState({
  state = null,
  event = null,
  hl = null,
  currentAddress = '',
  expectedAddress = '',
  now = () => Date.now(),
  hip3SyncAt = 0,
  hip3MinMs = 15_000
} = {}) {
  const st = state;
  if (!st || !st.perp || !event || event.type === 'ignore') return { kind: 'noop' };

  if (event.type === 'orderbook') {
    st.perp.orderbook = event.book;
    return { kind: 'orderbook' };
  }

  if (event.type === 'markPrice') {
    const market = findPerpMarket(st.perp.markets, st.perp.selectedCoin);
    if (!market || !Number.isFinite(event.px) || event.px <= 0) return { kind: 'noop' };
    market.markPx = event.px;
    return { kind: 'markPrice', px: event.px };
  }

  if (event.type === 'candles') {
    if (!Array.isArray(st.perp.candles) || !Array.isArray(event.bars) || event.bars.length === 0) return { kind: 'noop' };
    const merged = mergePerpCandleBars(st.perp.candles, event.bars);
    if (merged.appended === 0 && merged.replaced === 0) return { kind: 'noop' };
    return { kind: 'candles', bars: event.bars };
  }

  if (event.type === 'account') {
    const data = event.data;
    if (!isPerpAccountEventForUser({ dataUser: data && data.user, expectedUser: expectedAddress, currentAddress })) {
      return { kind: 'noop' };
    }
    const applied = applyPerpAccountEvent({
      prevAccount: st.perp.account,
      data,
      parseClearinghouse: hl && typeof hl.parseHlClearinghouseState === 'function' ? hl.parseHlClearinghouseState : null,
      attachTpsl: hl && typeof hl.attachTpslOrdersToPositions === 'function' ? hl.attachTpslOrdersToPositions : null
    });
    if (applied.ignored) return { kind: 'noop' };
    st.perp.account = applied.account;
    const current = Number(now()) || 0;
    const allowed = applied.hip3Refresh && (current - Number(hip3SyncAt || 0) > hip3MinMs);
    return { kind: 'account', hip3Refresh: Boolean(applied.hip3Refresh), syncAt: allowed ? current : 0 };
  }

  return { kind: 'noop' };
}
