import { PERP_CLOSE_SLIPPAGE_BPS, PERP_OPEN_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · Hyperliquid 下单/撤单/止盈止损编排（校验在前，签名与广播走 Chains 适配器）。
// 依赖规则：只依赖 Chains 适配器接口与注入的合约端口；不读 DOM / State / 全局。
//
// 类型口径：下单/撤单 payload 的字段名与 HL exchange 接口一致（a/b/p/s/r/t 一个不改），
// 价格与数量仍由 formatHlPrice / formatHlSize 产出字符串，精度口径不变。
import { formatHlPrice as formatHlPriceRaw, formatHlSize as formatHlSizeRaw } from './hl-format.ts';
import { HL_MIN_ORDER_USD } from '../../chains/hyperliquid/index.ts';
import type { HlOpenOrder, HlPerpMarket, HlPosition, HlTranslate } from './hl-market-data.ts';

const formatHlPrice = formatHlPriceRaw as unknown as (px: number, szDecimals?: number, isSpot?: boolean) => string;
const formatHlSize = formatHlSizeRaw as unknown as (sz: number | string, szDecimals?: number) => string;

/** 钱包引用（Domain 不持有私钥，只透传给 Chains 签名端口）。 */
export interface HlWalletRef {
  mpcEvmAddress?: string;
  evmAddress?: string;
  [field: string]: unknown;
}

/** HL L1 action 的线上 JSON（字段由各 action 类型决定）。 */
export type HlAction = Record<string, unknown>;

/** 单笔委托的线上形状（HL exchange `orders[]`）。 */
export interface HlOrderWire {
  a: number;
  b: boolean;
  p: string;
  s: string;
  r: boolean;
  t:
    | { limit: { tif: string } }
    | { trigger: { isMarket: boolean; triggerPx: string; tpsl: 'tp' | 'sl' } };
}

/** L1 action 签名结果（nonce 与 signature 原样回传广播端口）。 */
export interface HlSignedL1Action {
  nonce: number;
  signature: unknown;
}

/** HL exchange 返回的逐单状态。 */
export interface HlExchangeOrderStatus {
  error?: string;
  resting?: { oid?: number | string };
  filled?: unknown;
}

/** HL exchange 响应（只声明本模块读取的字段）。 */
export interface HlExchangeResponse {
  status?: string;
  response?: { data?: { statuses?: HlExchangeOrderStatus[] } };
}

/** 注入的 Chains 签名/广播端口。 */
export interface HlTradingChainPort {
  signHlL1Action(args: { wallet: HlWalletRef; action: HlAction }): Promise<HlSignedL1Action>;
  postHlExchange(
    payload: { action: HlAction; nonce: number; signature: unknown; throwOnSubOrderError?: boolean },
    tr?: HlTranslate
  ): Promise<HlExchangeResponse>;
}

/** 注入的合约端口（派生私钥自愈 / EVM 发送地址）。 */
export interface HlContractsPort {
  ensureWalletSigningKeysAsync?: (wallet: HlWalletRef) => Promise<HlWalletRef>;
  resolveWalletEvmSender?: (wallet: HlWalletRef) => string | undefined | null;
}

/** 下单所需的行情端口（由 createHlMarketData 提供）。 */
export interface HlTradingMarketDataPort {
  fetchHlOpenOrders(userAddress: unknown, dex?: string): Promise<HlOpenOrder[]>;
  extractPerpDexTag(coin: unknown): string;
}

/** 撤单对（a=asset index，o=oid）。 */
export interface HlCancelRef {
  a?: number | string;
  o?: number | string;
}

/** placeHlPerpOrder 入参。 */
export interface PlaceHlPerpOrderArgs {
  wallet: HlWalletRef | null;
  market: HlPerpMarket | null;
  isBuy: boolean;
  size: number | string;
  orderType?: string;
  tif?: string | null;
  limitPrice?: number | string | null;
  slippageBps?: number;
  reduceOnly?: boolean;
  leverage?: number | null;
  isCross?: boolean;
  tpPrice?: number | string | null;
  slPrice?: number | string | null;
  availableMargin?: number | string | null;
  currentLeverage?: number | string | null;
}

/** 带「旧单已撤」标记的错误（调用方据此提示用户重设 TP/SL）。 */
export type HlWarningError = Error & { oldCancelled?: boolean };

export interface HlTradingDeps {
  chain: HlTradingChainPort;
  tr?: HlTranslate;
  getContracts?: () => HlContractsPort | null;
  marketData: HlTradingMarketDataPort;
}

export function createHlTrading({ chain, tr = (zh) => zh, getContracts = () => null, marketData }: HlTradingDeps) {
  async function updateHlLeverage({ wallet, assetIndex, leverage, isCross = false }: {
    wallet: HlWalletRef;
    assetIndex: number | string;
    leverage: number | string;
    isCross?: boolean;
  }) {
    const lev = Math.max(1, Math.round(Number(leverage) || 1));
    const action: HlAction = {
      type: 'updateLeverage',
      asset: Number(assetIndex),
      isCross: Boolean(isCross),
      leverage: lev
    };
    const signed = await chain.signHlL1Action({ wallet, action });
    return chain.postHlExchange({ action, nonce: signed.nonce, signature: signed.signature }, tr);
  }

  async function placeHlPerpOrder({
    wallet,
    market,
    isBuy,
    size,
    orderType = 'market',
    tif = null,
    limitPrice = null,
    slippageBps = PERP_OPEN_SLIPPAGE_BPS,
    reduceOnly = false,
    leverage = null,
    isCross = false,
    tpPrice = null,
    slPrice = null,
    availableMargin = null,
    currentLeverage = null
  }: PlaceHlPerpOrderArgs) {
    if (!wallet) throw new Error(tr('钱包对象不可用', 'Wallet is required'));
    if (!market || market.index === undefined) throw new Error(tr('请选择有效合约市场', 'Select a valid perpetual market'));

    const szDec = Number(market.szDecimals) || 0;
    const sizeStr = formatHlSize(size, szDec);
    const sizeNum = Number(sizeStr);
    if (!Number.isFinite(sizeNum) || sizeNum <= 0) {
      throw new Error(tr('下单数量过小', 'Order size too small'));
    }

    const typeLower = String(orderType || 'market').toLowerCase();
    const isPostOnly = typeLower === 'post_only' || String(tif || '').toLowerCase() === 'alo';
    const isMarket = typeLower !== 'limit' && !isPostOnly;
    const resolvedTif = isMarket ? 'Ioc' : (isPostOnly ? 'Alo' : (tif || 'Gtc'));

    let refPx = 0;
    if (isMarket) {
      const mark = Number(market.markPx || market.midPx || 0);
      if (!Number.isFinite(mark) || mark <= 0) {
        throw new Error(tr('暂未获取实时价格', 'Live market price unavailable'));
      }
      const slip = Math.max(10, Number(slippageBps) || 200) / 10_000;
      refPx = isBuy ? mark * (1 + slip) : mark * (1 - slip);
    } else {
      refPx = Number(limitPrice);
      if (!Number.isFinite(refPx) || refPx <= 0) {
        throw new Error(tr('请输入有效的限价委托价格', 'Enter a valid limit price'));
      }
    }

    const pxStr = formatHlPrice(refPx, szDec);
    const pxNum = Number(pxStr);
    const estNotional = sizeNum * (isMarket ? Number(market.markPx || pxNum) : pxNum);

    if (!reduceOnly && estNotional < HL_MIN_ORDER_USD) {
      throw new Error(
        tr(
          `Hyperliquid 最低下单名义价值为 $${HL_MIN_ORDER_USD} USDC`,
          `Hyperliquid minimum order notional is $${HL_MIN_ORDER_USD} USDC`
        )
      );
    }

    const maxLev = Number(market.maxLeverage) || 20;
    const liveLevNum = Number(currentLeverage);
    const levForCheck = (leverage !== null && leverage !== undefined)
      ? Number(leverage)
      : (Number.isFinite(liveLevNum) && liveLevNum >= 1 ? liveLevNum : 5);
    const effLev = Math.max(1, Math.min(maxLev, Math.round(levForCheck || 5)));
    const effectiveCross = market.onlyIsolated ? false : Boolean(isCross);

    if (!reduceOnly && availableMargin !== null && availableMargin !== undefined) {
      const avail = Number(availableMargin);
      const reqMargin = estNotional / effLev;
      if (!Number.isFinite(avail) || avail < reqMargin) {
        throw new Error(
          tr(
            `合约可用保证金不足 (当前可用: $${Math.max(0, avail || 0).toFixed(2)}, 需约: $${reqMargin.toFixed(2)})`,
            `Insufficient margin (available: $${Math.max(0, avail || 0).toFixed(2)}, required: $${reqMargin.toFixed(2)})`
          )
        );
      }
    }

    if (!reduceOnly && leverage !== null && leverage !== undefined) {
      await updateHlLeverage({
        wallet,
        assetIndex: market.index,
        leverage: effLev,
        isCross: effectiveCross
      });
    }

    const orders: HlOrderWire[] = [
      {
        a: Number(market.index),
        b: Boolean(isBuy),
        p: pxStr,
        s: sizeStr,
        r: Boolean(reduceOnly),
        t: { limit: { tif: resolvedTif } }
      }
    ];

    let grouping = 'na';
    const tpNum = Number(tpPrice);
    const slNum = Number(slPrice);
    if (!reduceOnly && Number.isFinite(tpNum) && tpNum > 0) {
      grouping = 'normalTpsl';
      const tpStr = formatHlPrice(tpNum, szDec);
      const tpLimitPx = formatHlPrice(!isBuy ? tpNum * 1.08 : tpNum * 0.92, szDec);
      orders.push({
        a: Number(market.index),
        b: !Boolean(isBuy),
        p: tpLimitPx,
        s: sizeStr,
        r: true,
        t: { trigger: { isMarket: true, triggerPx: tpStr, tpsl: 'tp' } }
      });
    }
    if (!reduceOnly && Number.isFinite(slNum) && slNum > 0) {
      grouping = 'normalTpsl';
      const slStr = formatHlPrice(slNum, szDec);
      const slLimitPx = formatHlPrice(!isBuy ? slNum * 1.08 : slNum * 0.92, szDec);
      orders.push({
        a: Number(market.index),
        b: !Boolean(isBuy),
        p: slLimitPx,
        s: sizeStr,
        r: true,
        t: { trigger: { isMarket: true, triggerPx: slStr, tpsl: 'sl' } }
      });
    }

    const action: HlAction = { type: 'order', orders, grouping };
    const signed = await chain.signHlL1Action({ wallet, action });
    const res = await chain.postHlExchange({ action, nonce: signed.nonce, signature: signed.signature, throwOnSubOrderError: false }, tr);
    const statuses = res?.response?.data?.statuses;
    if (Array.isArray(statuses) && statuses.length > 0) {
      const primaryStatus = statuses[0];
      if (primaryStatus && primaryStatus.error) {
        throw new Error(String(primaryStatus.error));
      }
      const subErrors = statuses.slice(1).filter((s) => s && s.error).map((s) => String(s.error));
      if (subErrors.length > 0) {
        return { ok: true, action, response: res, partialTpslError: subErrors.join('; ') };
      }
    }
    return { ok: true, action, response: res };
  }

  async function cancelHlOrder({ wallet, assetIndex, oid }: {
    wallet: HlWalletRef | null;
    assetIndex: number | string;
    oid: number | string;
  }) {
    if (!wallet) throw new Error(tr('钱包对象不可用', 'Wallet is required'));
    const action: HlAction = {
      type: 'cancel',
      cancels: [{ a: Number(assetIndex), o: Number(oid) }]
    };
    const signed = await chain.signHlL1Action({ wallet, action });
    const res = await chain.postHlExchange({ action, nonce: signed.nonce, signature: signed.signature }, tr);
    return { ok: true, response: res };
  }

  async function cancelHlOrdersBatch({ wallet, cancels = [] }: {
    wallet: HlWalletRef | null;
    cancels?: HlCancelRef[];
  }) {
    if (!wallet) throw new Error(tr('钱包对象不可用', 'Wallet is required'));
    const clean = (Array.isArray(cancels) ? cancels : []).filter((c) => c && c.a !== undefined && c.o !== undefined);
    if (clean.length === 0) return { ok: true, cancelled: 0 };
    const action: HlAction = {
      type: 'cancel',
      cancels: clean.map((c) => ({ a: Number(c.a), o: Number(c.o) }))
    };
    const signed = await chain.signHlL1Action({ wallet, action });
    const res = await chain.postHlExchange({ action, nonce: signed.nonce, signature: signed.signature }, tr);
    return { ok: true, cancelled: clean.length, response: res };
  }

  async function cancelAllHlOrders({ wallet, openOrders = [], markets = [] }: {
    wallet: HlWalletRef | null;
    openOrders?: HlOpenOrder[];
    markets?: HlPerpMarket[];
  }) {
    const byName = new Map<string, HlPerpMarket>((Array.isArray(markets) ? markets : []).map((m) => [m.name, m]));
    const cancels: HlCancelRef[] = [];
    for (const o of (Array.isArray(openOrders) ? openOrders : [])) {
      const m = byName.get((o && o.coin) as string);
      if (m && o && o.oid !== undefined) {
        cancels.push({ a: m.index, o: o.oid });
      }
    }
    return cancelHlOrdersBatch({ wallet, cancels });
  }

  async function updateHlPositionTpSl({ wallet, market, position, tpPrice = null, slPrice = null, openOrders = [] }: {
    wallet: HlWalletRef | null;
    market: HlPerpMarket | null;
    position: HlPosition | null;
    tpPrice?: number | string | null;
    slPrice?: number | string | null;
    openOrders?: HlOpenOrder[];
  }) {
    if (!wallet) throw new Error(tr('钱包对象不可用', 'Wallet is required'));
    if (!market || market.index === undefined) throw new Error(tr('请选择有效合约市场', 'Select a valid perpetual market'));
    if (!position || !position.absSize) throw new Error(tr('无效持仓', 'Invalid position'));

    const szDec = Number(market.szDecimals) || 0;
    const sizeStr = formatHlSize(position.absSize, szDec);
    const orders: HlOrderWire[] = [];
    const tpNum = Number(tpPrice);
    const slNum = Number(slPrice);
    const refMark = Number(market.markPx || position.entryPx || 0);
    if (refMark > 0) {
      if (Number.isFinite(tpNum) && tpNum > 0 && ((position.isLong && tpNum <= refMark) || (!position.isLong && tpNum >= refMark))) {
        throw new Error(tr('止盈价方向有误（多单需高于标记价，空单需低于标记价）', 'Invalid TP trigger direction relative to mark price'));
      }
      if (Number.isFinite(slNum) && slNum > 0 && ((position.isLong && slNum >= refMark) || (!position.isLong && slNum <= refMark))) {
        throw new Error(tr('止损价方向有误（多单需低于标记价，空单需高于标记价）', 'Invalid SL trigger direction relative to mark price'));
      }
    }

    const existingTriggers = (Array.isArray(openOrders) ? openOrders : []).filter(
      (o) => o && String(o.coin || '') === String(position.coin || '') && (o.isTrigger || /Take Profit|Stop/i.test(String(o.orderType || ''))) && o.oid !== undefined
    );
    let cancelledOld = false;
    if (existingTriggers.length > 0) {
      await cancelHlOrdersBatch({
        wallet,
        cancels: existingTriggers.map((o) => ({ a: market.index, o: o.oid }))
      });
      cancelledOld = true;
    }

    if (Number.isFinite(tpNum) && tpNum > 0) {
      const tpStr = formatHlPrice(tpNum, szDec);
      const tpLimitPx = formatHlPrice(!position.isLong ? tpNum * 1.08 : tpNum * 0.92, szDec);
      orders.push({
        a: Number(market.index),
        b: !Boolean(position.isLong),
        p: tpLimitPx,
        s: sizeStr,
        r: true,
        t: { trigger: { isMarket: true, triggerPx: tpStr, tpsl: 'tp' } }
      });
    }
    if (Number.isFinite(slNum) && slNum > 0) {
      const slStr = formatHlPrice(slNum, szDec);
      const slLimitPx = formatHlPrice(!position.isLong ? slNum * 1.08 : slNum * 0.92, szDec);
      orders.push({
        a: Number(market.index),
        b: !Boolean(position.isLong),
        p: slLimitPx,
        s: sizeStr,
        r: true,
        t: { trigger: { isMarket: true, triggerPx: slStr, tpsl: 'sl' } }
      });
    }

    if (orders.length === 0) {
      return { ok: true, cleared: existingTriggers.length };
    }

    const action: HlAction = { type: 'order', orders, grouping: 'positionTpsl' };
    try {
      const signed = await chain.signHlL1Action({ wallet, action });
      const res = await chain.postHlExchange({ action, nonce: signed.nonce, signature: signed.signature }, tr);
      return { ok: true, action, response: res };
    } catch (err) {
      if (cancelledOld) {
        const warn = new Error(tr(`旧止盈止损已撤销，但新单提交失败，请立即重设！(${(err as Error)?.message || 'Error'})`, `Old TP/SL cancelled, but new order failed — re-set immediately! (${(err as Error)?.message || 'Error'})`)) as HlWarningError;
        warn.oldCancelled = true;
        throw warn;
      }
      throw err;
    }
  }

  async function closeHlPositionMarket({ wallet, market, position, slippageBps = PERP_CLOSE_SLIPPAGE_BPS }: {
    wallet: HlWalletRef | null;
    market: HlPerpMarket | null;
    position: HlPosition | null;
    slippageBps?: number;
  }) {
    if (!position || !position.absSize) throw new Error(tr('无效持仓', 'Invalid position'));
    return placeHlPerpOrder({
      wallet,
      market,
      isBuy: !position.isLong,
      size: position.absSize,
      orderType: 'market',
      slippageBps,
      reduceOnly: true
    });
  }

  async function reverseHlPositionMarket({ wallet, market, position, slippageBps = PERP_CLOSE_SLIPPAGE_BPS, availableMargin = null }: {
    wallet: HlWalletRef | null;
    market: HlPerpMarket | null;
    position: HlPosition | null;
    slippageBps?: number;
    availableMargin?: number | string | null;
  }) {
    if (!position || !position.absSize) throw new Error(tr('无效持仓', 'Invalid position'));
    const curLev = Number(position.leverageValue || 5);
    const mark = Number((market as HlPerpMarket).markPx) || Number(position.entryPx) || 0;
    const freedMargin = Number(position.marginUsed) || ((Number(position.absSize) * mark) / Math.max(1, curLev));
    const unrealized = Number(position.unrealizedPnl || 0);
    const lossBuffer = unrealized < 0 ? Math.abs(unrealized) : 0;
    const effectiveAvail = (availableMargin !== null && availableMargin !== undefined)
      ? Math.max(0, Number(availableMargin) + Math.max(0, freedMargin) - lossBuffer)
      : null;

    if (effectiveAvail !== null && mark > 0) {
      const newReqMargin = (Number(position.absSize) * mark) / Math.max(1, curLev);
      if (newReqMargin > effectiveAvail + 1e-6) {
        throw new Error(tr('反手开仓保证金不足（已计入未实现盈亏）', 'Insufficient margin for reverse position (after PnL)'));
      }
    }

    // 保证金校验通过后才撤销该币种现有止盈止损，避免校验失败时误撤保护单。
    const contracts = getContracts();
    let resolvedWallet: HlWalletRef = wallet as HlWalletRef;
    if (contracts && typeof contracts.ensureWalletSigningKeysAsync === 'function') {
      resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet as HlWalletRef).catch(() => wallet as HlWalletRef);
    }
    let cancelledTriggers = 0;
    const addr = contracts && typeof contracts.resolveWalletEvmSender === 'function'
      ? contracts.resolveWalletEvmSender(resolvedWallet)
      : (resolvedWallet.mpcEvmAddress || resolvedWallet.evmAddress);
    if (addr) {
      let orders: HlOpenOrder[] = [];
      try {
        orders = await marketData.fetchHlOpenOrders(addr, (market as HlPerpMarket).dex || marketData.extractPerpDexTag((market as HlPerpMarket).name));
      } catch (err) {
        throw new Error(tr(
          `查询现有止盈止损挂单失败，已中止反手开仓以防重复触发 (${(err as Error)?.message || 'Network error'})`,
          `Failed to check existing TP/SL orders; aborted reverse to prevent conflicts (${(err as Error)?.message || 'Network error'})`
        ));
      }
      const coinTriggers = (orders || []).filter((o) => o && o.coin === (market as HlPerpMarket).name && o.isTrigger);
      if (coinTriggers.length > 0) {
        try {
          await cancelHlOrdersBatch({ wallet: resolvedWallet, cancels: coinTriggers.map((o) => ({ a: (market as HlPerpMarket).index, o: o.oid })) });
          cancelledTriggers = coinTriggers.length;
        } catch (err) {
          throw new Error(tr(
            `取消现有止盈止损挂单失败，已中止反手开仓 (${(err as Error)?.message || 'Cancel failed'})`,
            `Failed to cancel existing TP/SL orders; aborted reverse (${(err as Error)?.message || 'Cancel failed'})`
          ));
        }
      }
    }

    try {
      return await placeHlPerpOrder({
        wallet: resolvedWallet,
        market,
        isBuy: !position.isLong,
        size: Number(position.absSize) * 2,
        orderType: 'market',
        slippageBps,
        reduceOnly: false,
        leverage: curLev,
        isCross: position.leverageType === 'cross',
        availableMargin: null
      });
    } catch (err) {
      if (cancelledTriggers > 0) {
        const warn = new Error(tr(
          `原止盈止损已取消，但反手开仓失败，请重新设置止盈止损 (${(err as Error)?.message || 'Error'})`,
          `Original TP/SL were cancelled but the reverse order failed — please set TP/SL again (${(err as Error)?.message || 'Error'})`
        )) as HlWarningError;
        warn.oldCancelled = true;
        throw warn;
      }
      throw err;
    }
  }

  return {
    updateHlLeverage,
    placeHlPerpOrder,
    cancelHlOrder,
    cancelHlOrdersBatch,
    cancelAllHlOrders,
    updateHlPositionTpSl,
    closeHlPositionMarket,
    reverseHlPositionMarket
  };
}
