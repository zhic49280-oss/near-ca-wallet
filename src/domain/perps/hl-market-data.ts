// Domain 层 · Hyperliquid 行情/账户数据编排与解析（纯映射 + 注入的 Info 请求端口）。
// 依赖规则：只依赖 Chains 适配器接口；不读 DOM / State / 全局，文案由注入的 tr 提供。
//
// 类型口径：Hl* 原始响应形状按 Hyperliquid Info 接口的真实字段声明（字段名与响应一致，一个不改）；
// 数值一律保留 Number(...) 既有换算，类型只做编译期收窄。
import { PINNED_COINS } from '../../chains/hyperliquid/index.mjs';

/** 中英双语翻译端口（缺省时原样返回中文）。 */
export type HlTranslate = (zh: string, en: string) => string;

/** HL metaAndAssetCtxs 的 universe 条目。 */
export interface HlUniverseMeta {
  name?: string;
  szDecimals?: number | string;
  maxLeverage?: number | string;
  isDelisted?: boolean;
  onlyIsolated?: boolean;
  marginMode?: string;
}

/** HL metaAndAssetCtxs 的 asset ctx（行情上下文）。 */
export interface HlAssetCtx {
  markPx?: number | string | null;
  midPx?: number | string | null;
  prevDayPx?: number | string | null;
  funding?: number | string | null;
  openInterest?: number | string | null;
  dayNtlVlm?: number | string | null;
}

/** 归一化后的合约市场（UI/Domain 共用，字段语义与旧实现逐字一致）。 */
export interface HlPerpMarket {
  index: number;
  name: string;
  baseSymbol: string;
  pairLabel: string;
  dex: string;
  category: 'stocks' | 'crypto';
  szDecimals: number;
  maxLeverage: number;
  onlyIsolated: boolean;
  markPx: number | null;
  midPx: number | null;
  prevDayPx: number | null;
  priceChange24h: number | null;
  change24hPct: number | null;
  fundingRate: number | null;
  openInterest: number | null;
  dayNtlVlm: number;
}

/** 归一化后的持仓（含 TP/SL 回填字段）。 */
export interface HlPosition {
  coin: string;
  pairLabel: string;
  dex: string;
  szi: number;
  isLong: boolean;
  absSize: number;
  entryPx: number | null;
  positionValue: number | null;
  unrealizedPnl: number;
  returnOnEquity: number | null;
  liquidationPx: number | null;
  marginUsed: number | null;
  leverageValue: number | null;
  leverageType: string;
  cumFunding: number | null;
  tpTriggerPx: number | null;
  slTriggerPx: number | null;
  tpslOrders: HlOpenOrder[];
}

/** 归一化后的挂单（HL 原始字段原样透传，仅补 isTrigger）。 */
export interface HlOpenOrder {
  coin?: string;
  oid?: number | string;
  orderType?: string;
  isTrigger?: boolean;
  triggerCondition?: string;
  triggerPx?: number | string | null;
  limitPx?: number | string | null;
  [field: string]: unknown;
}

/** HL clearinghouseState 原始响应（只声明本模块读取的字段）。 */
export interface HlRawClearinghouseState {
  marginSummary?: HlRawMarginSummary;
  crossMarginSummary?: HlRawMarginSummary;
  withdrawable?: number | string | null;
  assetPositions?: unknown[];
}

/** HL marginSummary 原始响应。 */
export interface HlRawMarginSummary {
  accountValue?: number | string | null;
  totalMarginUsed?: number | string | null;
  totalNtlPos?: number | string | null;
}

/** HL assetPositions[].position 原始响应。 */
export interface HlRawPosition {
  coin?: string;
  szi?: number | string | null;
  entryPx?: number | string | null;
  positionValue?: number | string | null;
  unrealizedPnl?: number | string | null;
  returnOnEquity?: number | string | null;
  liquidationPx?: number | string | null;
  marginUsed?: number | string | null;
  leverage?: { value?: number | string | null; type?: string } | null;
  cumFunding?: { sinceOpen?: number | string | null } | null;
}

/** 账户快照（fetchHlAccountState 的真实返回）。 */
export interface HlAccountState {
  user: string;
  accountValue: number;
  withdrawable: number;
  totalMarginUsed: number;
  totalNtlPos: number;
  availableMargin: number;
  spotUsdc: number;
  positions: HlPosition[];
  openOrders: HlOpenOrder[];
  fills: HlRawFill[];
  makerFeeRate: number;
  takerFeeRate: number;
}

/** HL userFills 原始成交（字段原样透传，只声明本模块读取的字段）。 */
export interface HlRawFill {
  coin?: string;
  [field: string]: unknown;
}

/** parseHlClearinghouseState 的返回。 */
export interface HlClearinghouseParsed {
  accountValue: number;
  totalMarginUsed: number;
  withdrawable: number;
  availableMargin: number;
  positions: HlPosition[];
  openOrders?: HlOpenOrder[];
}

/** 盘口单档（归一化后的 px/sz/n）。 */
export interface HlOrderbookLevel {
  px: number;
  sz: number;
  n: number;
}

/** 盘口快照（fetchHlOrderbook 的真实返回）。 */
export interface HlOrderbook {
  bids: HlOrderbookLevel[];
  asks: HlOrderbookLevel[];
  bidTotalSz: number;
  askTotalSz: number;
  bidOrderCount: number;
  askOrderCount: number;
  bidRatioPct: number;
}

/** K 线行（HL candleSnapshot 归一化）。 */
export interface HlCandle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** HL candleSnapshot 原始行。 */
export interface HlRawCandle {
  t?: number | string;
  o?: number | string;
  h?: number | string;
  l?: number | string;
  c?: number | string;
  v?: number | string;
}

/** HL userFees 原始响应（只声明本模块读取的字段）。 */
export interface HlRawUserFees {
  userCrossRate?: number | string | null;
  userAddRate?: number | string | null;
  feeSchedule?: { cross?: number | string | null; add?: number | string | null } | null;
}

/** 注入的 Info 请求端口（Chains 适配器实现）。 */
export interface HlInfoPort {
  postHlInfo(
    body: Record<string, unknown>,
    timeoutMs?: number,
    signal?: unknown,
    tr?: HlTranslate
  ): Promise<unknown>;
}

export const HL_CANDLE_INTERVALS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '12h', '1d', '3d', '1w', '1M'];
export const HL_CANDLE_INTERVAL_MS: Record<string, number> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '8h': 28_800_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '3d': 259_200_000,
  '1w': 604_800_000,
  '1M': 2_592_000_000
};

export function extractPerpDexTag(coin: unknown): string {
  const s = String(coin || '').trim();
  const idx = s.indexOf(':');
  return idx > 0 ? s.slice(0, idx) : '';
}

export function extractPerpBaseSymbol(coin: unknown): string {
  const s = String(coin || '').trim();
  const idx = s.indexOf(':');
  return idx >= 0 ? s.slice(idx + 1) : s;
}

export function formatPerpPairName(coin: unknown): string {
  const base = extractPerpBaseSymbol(coin);
  return base ? `${base}-USDC` : '--';
}

export function parsePerpUniverseList(raw: unknown, dexName = '', dexIdx = 0): HlPerpMarket[] {
  if (!Array.isArray(raw) || raw.length < 2 || !raw[0] || !Array.isArray((raw[0] as { universe?: unknown }).universe)) {
    return [];
  }
  const universe = (raw[0] as { universe: HlUniverseMeta[] }).universe;
  const ctxs: HlAssetCtx[] = Array.isArray(raw[1]) ? (raw[1] as HlAssetCtx[]) : [];
  const list: HlPerpMarket[] = [];
  for (let i = 0; i < universe.length; i++) {
    const meta = universe[i];
    const ctx = ctxs[i] || {};
    if (!meta || !meta.name || meta.isDelisted) continue;
    const markPx = Number(ctx.markPx ?? ctx.midPx);
    const midPx = Number(ctx.midPx ?? ctx.markPx);
    const prevDayPx = Number(ctx.prevDayPx);
    const priceChange24h = Number.isFinite(markPx) && Number.isFinite(prevDayPx) && prevDayPx > 0
      ? (markPx - prevDayPx)
      : null;
    const change24hPct = Number.isFinite(markPx) && Number.isFinite(prevDayPx) && prevDayPx > 0
      ? ((markPx - prevDayPx) / prevDayPx) * 100
      : null;
    const rawName = String(meta.name);
    const cleanDex = dexName || extractPerpDexTag(rawName);
    const assetIndex = cleanDex ? (100000 + Number(dexIdx) * 10000 + i) : i;
    const baseSymbol = extractPerpBaseSymbol(rawName);
    list.push({
      index: assetIndex,
      name: rawName,
      baseSymbol,
      pairLabel: `${baseSymbol}-USDC`,
      dex: cleanDex,
      category: cleanDex ? 'stocks' : 'crypto',
      szDecimals: Number(meta.szDecimals) || 0,
      maxLeverage: Number(meta.maxLeverage) || 20,
      onlyIsolated: Boolean(meta.onlyIsolated || (meta.marginMode && meta.marginMode !== 'normal')),
      markPx: Number.isFinite(markPx) && markPx > 0 ? markPx : null,
      midPx: Number.isFinite(midPx) && midPx > 0 ? midPx : null,
      prevDayPx: Number.isFinite(prevDayPx) && prevDayPx > 0 ? prevDayPx : null,
      priceChange24h,
      change24hPct,
      fundingRate: ctx.funding !== undefined && Number.isFinite(Number(ctx.funding)) ? Number(ctx.funding) : null,
      openInterest: ctx.openInterest !== undefined && Number.isFinite(Number(ctx.openInterest)) ? Number(ctx.openInterest) : null,
      dayNtlVlm: ctx.dayNtlVlm !== undefined && Number.isFinite(Number(ctx.dayNtlVlm)) ? Number(ctx.dayNtlVlm) : 0
    });
  }
  return list;
}

export function mapClearinghousePositions(ch: unknown): HlPosition[] {
  const out: HlPosition[] = [];
  const raw = ch as HlRawClearinghouseState | null | undefined;
  const maybeAssetPositions = raw ? raw.assetPositions : undefined;
  const assetPositions: unknown[] = Array.isArray(maybeAssetPositions) ? maybeAssetPositions : [];
  for (const item of assetPositions) {
    const wrapped = item as { position?: HlRawPosition } | null;
    const p: HlRawPosition | null = wrapped && wrapped.position ? wrapped.position : (item as HlRawPosition);
    if (!p || !p.coin) continue;
    const szi = Number(p.szi || 0);
    if (!Number.isFinite(szi) || Math.abs(szi) <= 0) continue;
    out.push({
      coin: String(p.coin),
      pairLabel: formatPerpPairName(p.coin),
      dex: extractPerpDexTag(p.coin),
      szi,
      isLong: szi > 0,
      absSize: Math.abs(szi),
      entryPx: Number.isFinite(Number(p.entryPx)) ? Number(p.entryPx) : null,
      positionValue: Number.isFinite(Number(p.positionValue)) ? Number(p.positionValue) : null,
      unrealizedPnl: Number.isFinite(Number(p.unrealizedPnl)) ? Number(p.unrealizedPnl) : 0,
      returnOnEquity: Number.isFinite(Number(p.returnOnEquity)) ? Number(p.returnOnEquity) : null,
      liquidationPx: p.liquidationPx !== null && p.liquidationPx !== undefined && Number.isFinite(Number(p.liquidationPx))
        ? Number(p.liquidationPx)
        : null,
      marginUsed: Number.isFinite(Number(p.marginUsed)) ? Number(p.marginUsed) : null,
      leverageValue: p.leverage && Number.isFinite(Number(p.leverage.value)) ? Number(p.leverage.value) : null,
      leverageType: p.leverage && p.leverage.type ? String(p.leverage.type) : 'isolated',
      cumFunding: p.cumFunding && p.cumFunding.sinceOpen !== null && p.cumFunding.sinceOpen !== undefined && Number.isFinite(Number(p.cumFunding.sinceOpen))
        ? Number(p.cumFunding.sinceOpen)
        : null,
      tpTriggerPx: null,
      slTriggerPx: null,
      tpslOrders: []
    });
  }
  return out;
}

export function normalizeHlOpenOrders(openOrders: unknown): HlOpenOrder[] {
  if (!Array.isArray(openOrders)) return [];
  return openOrders.map((o) => ({
    ...o,
    isTrigger: Boolean(o && (o.isTrigger || o.orderType === 'Stop Market' || o.orderType === 'Take Profit Market' || o.triggerCondition))
  }));
}

/** 从挂单回填每个持仓的 tpTriggerPx / slTriggerPx / tpslOrders。 */
export function attachTpslOrdersToPositions(positions: unknown, orders: unknown): HlPosition[] {
  const posList = (Array.isArray(positions) ? positions : []) as HlPosition[];
  const orderList = normalizeHlOpenOrders(orders);
  for (const pos of posList) {
    if (!pos || !pos.coin) continue;
    const matching = orderList.filter((o) => String(o.coin || '') === pos.coin && (o.isTrigger || /Take Profit|Stop/i.test(String(o.orderType || ''))));
    pos.tpslOrders = matching;
    pos.tpTriggerPx = null;
    pos.slTriggerPx = null;
    for (const ord of matching) {
      const trigPx = Number(ord.triggerPx || ord.limitPx || 0);
      if (!Number.isFinite(trigPx) || trigPx <= 0) continue;
      if (/Take Profit/i.test(String(ord.orderType || ''))) {
        pos.tpTriggerPx = trigPx;
      } else if (/Stop/i.test(String(ord.orderType || ''))) {
        pos.slTriggerPx = trigPx;
      } else {
        const isTpHeuristic = pos.isLong
          ? (pos.entryPx ? trigPx > pos.entryPx : true)
          : (pos.entryPx ? trigPx < pos.entryPx : true);
        if (isTpHeuristic) pos.tpTriggerPx = pos.tpTriggerPx || trigPx;
        else pos.slTriggerPx = pos.slTriggerPx || trigPx;
      }
    }
  }
  return posList;
}

export function parseHlClearinghouseState(ch: unknown, openOrders: unknown = null): HlClearinghouseParsed | null {
  if (!ch || typeof ch !== 'object') return null;
  const raw = ch as HlRawClearinghouseState;
  const ms: HlRawMarginSummary = raw.marginSummary || raw.crossMarginSummary || {};
  const accountValue = Number(ms.accountValue || 0);
  const totalMarginUsed = Number(ms.totalMarginUsed || 0);
  const withdrawable = Number(raw.withdrawable ?? Math.max(0, accountValue - totalMarginUsed));
  const availableMargin = Math.max(0, Math.min(withdrawable, accountValue - totalMarginUsed));
  const positions = mapClearinghousePositions(ch);
  const parsedOrders = Array.isArray(openOrders)
    ? normalizeHlOpenOrders(openOrders)
    : undefined;
  if (parsedOrders) {
    attachTpslOrdersToPositions(positions, parsedOrders);
  }
  return {
    accountValue,
    totalMarginUsed,
    withdrawable,
    availableMargin,
    positions,
    ...(parsedOrders !== undefined ? { openOrders: parsedOrders } : {})
  };
}

export function isSupportedHlCandleInterval(interval: unknown): boolean {
  return Object.prototype.hasOwnProperty.call(HL_CANDLE_INTERVAL_MS, String(interval || ''));
}

export function getHlCandleIntervalMs(interval: unknown): number {
  const key = String(interval || '');
  return isSupportedHlCandleInterval(key) ? HL_CANDLE_INTERVAL_MS[key] : 900_000;
}

export function normalizeHlCandleRow(c: HlRawCandle): HlCandle {
  return {
    t: Number(c.t),
    o: Number(c.o),
    h: Number(c.h),
    l: Number(c.l),
    c: Number(c.c),
    v: Number(c.v)
  };
}

/** 行情/账户数据编排服务（端口注入，无全局状态）。 */
export interface HlMarketDataDeps {
  chain: HlInfoPort;
  tr?: HlTranslate;
}

/** createHlMarketData 的公开调用面。 */
export interface HlMarketDataApi {
  fetchHlMarkets(): Promise<HlPerpMarket[]>;
  fetchHlOpenOrders(userAddress: unknown, dex?: string): Promise<HlOpenOrder[]>;
  fetchHlAccountState(userAddress: unknown): Promise<HlAccountState | null>;
  fetchHlOrderbook(coin: unknown): Promise<HlOrderbook>;
  fetchHlCandles(coin: unknown, interval?: unknown, count?: number): Promise<HlCandle[]>;
  fetchHlCandlesRange(coin: unknown, interval?: unknown, startTime?: unknown, endTime?: unknown): Promise<HlCandle[]>;
  parsePerpUniverseList: typeof parsePerpUniverseList;
  mapClearinghousePositions: typeof mapClearinghousePositions;
  normalizeHlOpenOrders: typeof normalizeHlOpenOrders;
  attachTpslOrdersToPositions: typeof attachTpslOrdersToPositions;
  parseHlClearinghouseState: typeof parseHlClearinghouseState;
  extractPerpDexTag: typeof extractPerpDexTag;
  extractPerpBaseSymbol: typeof extractPerpBaseSymbol;
  formatPerpPairName: typeof formatPerpPairName;
  HL_CANDLE_INTERVALS: string[];
  HL_CANDLE_INTERVAL_MS: Record<string, number>;
  isSupportedHlCandleInterval: typeof isSupportedHlCandleInterval;
  getHlCandleIntervalMs: typeof getHlCandleIntervalMs;
}

export function createHlMarketData({ chain, tr = (zh) => zh }: HlMarketDataDeps): HlMarketDataApi {
  let cachedActiveHip3Dexs = ['xyz', 'para', 'io'];

  const info = (body: Record<string, unknown>, timeoutMs?: number, signal?: unknown) => chain.postHlInfo(body, timeoutMs, signal, tr);

  async function fetchHlMarkets(): Promise<HlPerpMarket[]> {
    const [mainRaw, dexsRaw] = await Promise.all([
      info({ type: 'metaAndAssetCtxs' }),
      info({ type: 'perpDexs' }).catch(() => null)
    ]);
    const list = parsePerpUniverseList(mainRaw, '', 0);

    if (Array.isArray(dexsRaw) && dexsRaw.length > 1) {
      const dexTargets: Array<{ dexIdx: number; dexName: string }> = [];
      for (let dexIdx = 1; dexIdx < dexsRaw.length; dexIdx++) {
        const entry = dexsRaw[dexIdx] as { name?: string } | null;
        if (entry && entry.name) {
          dexTargets.push({ dexIdx, dexName: String(entry.name) });
        }
      }
      if (dexTargets.length > 0) {
        const dexResults = await Promise.allSettled(
          dexTargets.map((d) => info({ type: 'metaAndAssetCtxs', dex: d.dexName }))
        );
        const activeDexNames: string[] = [];
        for (let j = 0; j < dexTargets.length; j++) {
          const res = dexResults[j];
          if (res.status !== 'fulfilled' || !res.value) continue;
          const items = parsePerpUniverseList(res.value, dexTargets[j].dexName, dexTargets[j].dexIdx);
          if (items.length > 0) {
            activeDexNames.push(dexTargets[j].dexName);
            list.push(...items);
          }
        }
        if (activeDexNames.length > 0) {
          cachedActiveHip3Dexs = activeDexNames;
        }
      }
    }

    const pinRank = new Map(PINNED_COINS.map((c, idx) => [c, idx]));
    list.sort((a, b) => {
      const pa = pinRank.has(a.name) ? (pinRank.get(a.name) as number) : 9999;
      const pb = pinRank.has(b.name) ? (pinRank.get(b.name) as number) : 9999;
      if (pa !== pb) return pa - pb;
      return (b.dayNtlVlm || 0) - (a.dayNtlVlm || 0);
    });
    return list;
  }

  async function fetchHlOpenOrders(userAddress: unknown, dex = ''): Promise<HlOpenOrder[]> {
    const addr = String(userAddress || '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) return [];
    const payload: Record<string, unknown> = { type: 'frontendOpenOrders', user: addr };
    const cleanDex = String(dex || '').trim();
    if (cleanDex) payload.dex = cleanDex;
    const list = await info(payload).catch(() => []);
    if (!Array.isArray(list)) return [];
    return list.map((o) => ({
      ...o,
      isTrigger: Boolean(o && (o.isTrigger || o.orderType === 'Stop Market' || o.orderType === 'Take Profit Market' || o.triggerCondition))
    }));
  }

  async function fetchHlAccountState(userAddress: unknown): Promise<HlAccountState | null> {
    const addr = String(userAddress || '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) return null;
    const hip3Dexes = cachedActiveHip3Dexs.slice(0, 4);
    const [chRes, spotRes, ordRes, fillsRes, foRes, feesRes, ...hip3Settled] = await Promise.allSettled([
      info({ type: 'clearinghouseState', user: addr }),
      info({ type: 'spotClearinghouseState', user: addr }),
      info({ type: 'openOrders', user: addr }),
      info({ type: 'userFills', user: addr }),
      info({ type: 'frontendOpenOrders', user: addr }),
      info({ type: 'userFees', user: addr }),
      ...hip3Dexes.flatMap((d) => [
        info({ type: 'clearinghouseState', user: addr, dex: d }),
        info({ type: 'frontendOpenOrders', user: addr, dex: d })
      ])
    ]);

    const ch = (chRes.status === 'fulfilled' && chRes.value ? chRes.value : {}) as HlRawClearinghouseState;
    const marginSummary: HlRawMarginSummary = ch.marginSummary || ch.crossMarginSummary || {};
    const accountValue = Number.isFinite(Number(marginSummary.accountValue)) ? Number(marginSummary.accountValue) : 0;
    const totalMarginUsed = Number.isFinite(Number(marginSummary.totalMarginUsed)) ? Number(marginSummary.totalMarginUsed) : 0;
    const totalNtlPos = Number.isFinite(Number(marginSummary.totalNtlPos)) ? Number(marginSummary.totalNtlPos) : 0;
    const withdrawable = Number.isFinite(Number(ch.withdrawable)) ? Number(ch.withdrawable) : Math.max(0, accountValue - totalMarginUsed);

    const positions = mapClearinghousePositions(ch);
    const baseOrders: HlOpenOrder[] = (foRes.status === 'fulfilled' && Array.isArray(foRes.value))
      ? (foRes.value as HlOpenOrder[])
      : (ordRes.status === 'fulfilled' && Array.isArray(ordRes.value) ? (ordRes.value as HlOpenOrder[]) : []);
    const openOrders = [...baseOrders];

    for (let idx = 0; idx < hip3Dexes.length; idx++) {
      const hChRes = hip3Settled[idx * 2];
      const hOrdRes = hip3Settled[idx * 2 + 1];
      if (hChRes && hChRes.status === 'fulfilled' && hChRes.value) {
        positions.push(...mapClearinghousePositions(hChRes.value));
      }
      if (hOrdRes && hOrdRes.status === 'fulfilled' && Array.isArray(hOrdRes.value)) {
        openOrders.push(...(hOrdRes.value as HlOpenOrder[]));
      }
    }

    const seenOids = new Set<string>();
    const dedupOrders: HlOpenOrder[] = [];
    for (const o of openOrders) {
      if (!o) continue;
      const key = `${o.coin || ''}:${o.oid || ''}`;
      if (seenOids.has(key)) continue;
      seenOids.add(key);
      dedupOrders.push(o);
    }

    attachTpslOrdersToPositions(positions, dedupOrders);

    let spotUsdc = 0;
    if (spotRes.status === 'fulfilled' && spotRes.value && Array.isArray((spotRes.value as { balances?: unknown }).balances)) {
      const balances = (spotRes.value as { balances: Array<{ coin?: string; total?: number | string | null; hold?: number | string | null }> }).balances;
      const usdcBal = balances.find((b) => String(b && b.coin || '').toUpperCase() === 'USDC');
      if (usdcBal) {
        const tot = Number(usdcBal.total || 0);
        const hold = Number(usdcBal.hold || 0);
        spotUsdc = Math.max(0, (Number.isFinite(tot) ? tot : 0) - (Number.isFinite(hold) ? hold : 0));
      }
    }

    const feesData = (feesRes.status === 'fulfilled' && feesRes.value ? feesRes.value : null) as HlRawUserFees | null;
    const rawTaker = feesData && (feesData.userCrossRate ?? feesData.feeSchedule?.cross);
    const rawMaker = feesData && (feesData.userAddRate ?? feesData.feeSchedule?.add);
    const takerFeeRate = rawTaker !== undefined && Number.isFinite(Number(rawTaker)) ? Number(rawTaker) : 0.00045;
    const makerFeeRate = rawMaker !== undefined && Number.isFinite(Number(rawMaker)) ? Number(rawMaker) : 0.00015;

    const fillsRaw: HlRawFill[] = fillsRes.status === 'fulfilled' && Array.isArray(fillsRes.value) ? (fillsRes.value as HlRawFill[]) : [];
    const fills = fillsRaw.slice(0, 40);

    return {
      user: addr,
      accountValue,
      withdrawable,
      totalMarginUsed,
      totalNtlPos,
      availableMargin: Number.isFinite(withdrawable) && withdrawable >= 0
        ? Math.min(Math.max(0, accountValue - totalMarginUsed), withdrawable)
        : Math.max(0, accountValue - totalMarginUsed),
      spotUsdc,
      positions,
      openOrders: dedupOrders,
      fills,
      makerFeeRate,
      takerFeeRate
    };
  }

  async function fetchHlOrderbook(coin: unknown): Promise<HlOrderbook> {
    const clean = String(coin || '').trim();
    if (!clean) {
      return { bids: [], asks: [], bidTotalSz: 0, askTotalSz: 0, bidOrderCount: 0, askOrderCount: 0, bidRatioPct: 50 };
    }
    const raw = (await info({ type: 'l2Book', coin: clean })) as { levels?: unknown[] } | null;
    const levels = raw && Array.isArray(raw.levels) ? raw.levels : [[], []];
    const mapRow = (row: { px?: number | string | null; sz?: number | string | null; n?: number | string | null } | null): HlOrderbookLevel => ({
      px: Number(row && row.px),
      sz: Number(row && row.sz),
      n: Number(row && row.n) || 1
    });
    const allBids: HlOrderbookLevel[] = Array.isArray(levels[0])
      ? (levels[0] as Array<{ px?: number | string | null; sz?: number | string | null; n?: number | string | null } | null>).slice(0, 20).map(mapRow).filter((r) => r.px > 0 && r.sz > 0)
      : [];
    const allAsks: HlOrderbookLevel[] = Array.isArray(levels[1])
      ? (levels[1] as Array<{ px?: number | string | null; sz?: number | string | null; n?: number | string | null } | null>).slice(0, 20).map(mapRow).filter((r) => r.px > 0 && r.sz > 0)
      : [];
    let bidTotalSz = 0;
    let bidOrderCount = 0;
    for (const r of allBids) {
      bidTotalSz += r.sz;
      bidOrderCount += r.n;
    }
    let askTotalSz = 0;
    let askOrderCount = 0;
    for (const r of allAsks) {
      askTotalSz += r.sz;
      askOrderCount += r.n;
    }
    const totalSz = bidTotalSz + askTotalSz;
    const bidRatioPct = totalSz > 0 ? (bidTotalSz / totalSz) * 100 : 50;
    return {
      bids: allBids.slice(0, 10),
      asks: allAsks.slice(0, 10),
      bidTotalSz,
      askTotalSz,
      bidOrderCount,
      askOrderCount,
      bidRatioPct
    };
  }

  // 闭合 K 线不可变：区间拉取用于增量尾部刷新与更早历史回补。
  async function fetchHlCandlesRange(coin: unknown, interval: unknown = '15m', startTime: unknown = 0, endTime: unknown = Date.now()): Promise<HlCandle[]> {
    const clean = String(coin || '').trim();
    if (!clean) return [];
    const iv = isSupportedHlCandleInterval(interval) ? String(interval) : '15m';
    const end = Number.isFinite(Number(endTime)) && Number(endTime) > 0 ? Math.floor(Number(endTime)) : Date.now();
    const start = Math.max(0, Math.floor(Number(startTime) || 0));
    if (start >= end) return [];
    const raw = await info({
      type: 'candleSnapshot',
      req: { coin: clean, interval: iv, startTime: start, endTime: end }
    });
    if (!Array.isArray(raw)) return [];
    return (raw as HlRawCandle[])
      .map(normalizeHlCandleRow)
      .filter((c) => Number.isFinite(c.t) && Number.isFinite(c.c) && c.c > 0)
      .sort((a, b) => a.t - b.t);
  }

  async function fetchHlCandles(coin: unknown, interval: unknown = '15m', count = 180): Promise<HlCandle[]> {
    const iv = isSupportedHlCandleInterval(interval) ? String(interval) : '15m';
    const endTime = Date.now();
    const startTime = endTime - getHlCandleIntervalMs(iv) * Math.max(12, Number(count) || 180);
    return fetchHlCandlesRange(coin, iv, startTime, endTime);
  }

  return {
    fetchHlMarkets,
    fetchHlOpenOrders,
    fetchHlAccountState,
    fetchHlOrderbook,
    fetchHlCandles,
    fetchHlCandlesRange,
    parsePerpUniverseList,
    mapClearinghousePositions,
    normalizeHlOpenOrders,
    attachTpslOrdersToPositions,
    parseHlClearinghouseState,
    extractPerpDexTag,
    extractPerpBaseSymbol,
    formatPerpPairName,
    HL_CANDLE_INTERVALS,
    HL_CANDLE_INTERVAL_MS,
    isSupportedHlCandleInterval,
    getHlCandleIntervalMs
  };
}
