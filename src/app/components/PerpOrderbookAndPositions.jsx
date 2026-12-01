import { h, Fragment } from 'preact';
import { useLang } from '../store/useWalletStore.js';
import { buildOrderbookView, formatOrderbookSize, orderbookDepthPercent } from '../../domain/perps/orderbook.mjs';

/**
 * 盘口每侧固定槽位：沿用旧 8 槽 DOM 池的常驻高度（空档渲染为 display:none 占位），
 * 保证档位数量变化时容器高度不跳动（Zero CLS）。
 */
const PERP_OB_ROW_SLOTS = 8;

/** 旧分片空态文案（Preact 侧成为唯一渲染方后由组件自己取词，不再由 162 下发）。 */
const PERP_BOTTOM_EMPTY_TEXT = {
  positions: ['暂无持仓', 'No open positions'],
  orders: ['暂无委托', 'No open orders'],
  fills: ['暂无成交记录', 'No recent fills']
};

/** coin → 显示币对；调用方（旧分片）可注入 formatPerpDisplayPair，缺省时用等价规则。 */
function resolvePerpPair(coin, formatPair) {
  if (typeof formatPair === 'function') return formatPair(coin);
  const s = String(coin || '').trim();
  const base = s.includes(':') ? s.split(':').slice(1).join(':') : s;
  return base ? `${base}-USDC` : '--';
}

/** 基础币种符号（用于持仓数量后缀），与旧 getPerpBaseCoinSymbol 同源。 */
function resolvePerpBaseSymbol(coin, formatPair) {
  const pair = resolvePerpPair(coin, formatPair);
  const base = pair === '--' ? '' : String(pair).split('-')[0];
  return base || '--';
}

/**
 * 盘口一侧的视图（档位/最大档量/数量格式化）。
 * 分组、累计量、买卖占比全部来自 Domain `orderbook.mjs`，组件只做排版，不重算聚合。
 */
export function resolvePerpOrderbookSide({ orderbook, side = 'bid', rows = PERP_OB_ROW_SLOTS, szDecimals = null }) {
  const ob = orderbook && typeof orderbook === 'object' ? orderbook : null;
  const bids = ob && Array.isArray(ob.bids) ? ob.bids : [];
  const asks = ob && Array.isArray(ob.asks) ? ob.asks : [];
  const fmtObSz = (v) => formatOrderbookSize(v, szDecimals);
  if (bids.length === 0 && asks.length === 0) {
    return { rows: [], maxSz: 0, fmtObSz: () => '--' };
  }
  const view = buildOrderbookView({
    bids,
    asks,
    rows,
    bidRatioPct: Number.isFinite(Number(ob.bidRatioPct)) ? Number(ob.bidRatioPct) : 50
  });
  const isAsk = side === 'ask';
  return {
    rows: isAsk ? view.askRows : view.bidRows,
    maxSz: isAsk ? view.maxAskSz : view.maxBidSz,
    fmtObSz
  };
}

/**
 * 盘口一侧（买/卖）档位渲染。
 * 结构与旧分片 8 槽 DOM 池逐项对应：容器（#perp-ob-bids / #perp-ob-asks）的直接子节点
 * 就是 8 个 `button.perp-ob-row.<side>[data-action=fill-perp-ob-px][data-px]`，
 * 内部依次为 `div.perp-ob-row-depth[style transform]` + `span.perp-ob-px` + `span.perp-ob-sz`。
 * 不额外包 wrapper：`.perp-ob-col` 的 `gap: 2px` 只作用于直接子节点，多一层会改变 2px 间距。
 */
export function PerpOrderbookSidePanel({
  side = 'bid',
  orderbook = null,
  szDecimals = null,
  formatPerpPx,
  slotCount = PERP_OB_ROW_SLOTS
}) {
  const { rows, maxSz, fmtObSz } = resolvePerpOrderbookSide({ orderbook, side, rows: slotCount, szDecimals });
  const fmtPx = (v) => (typeof formatPerpPx === 'function' ? formatPerpPx(v) : String(v));
  const slots = [];
  for (let i = 0; i < slotCount; i += 1) slots.push(rows[i] || null);

  return (
    <Fragment>
      {slots.map((r, idx) => {
        const pct = r ? orderbookDepthPercent(r.sz, maxSz) : 0;
        return (
          <button
            key={idx}
            type="button"
            className={`perp-ob-row ${side}`}
            data-action="fill-perp-ob-px"
            data-px={r ? String(r.px) : undefined}
            style={r ? undefined : { display: 'none' }}
          >
            <div
              className="perp-ob-row-depth"
              style={r ? { transform: `scaleX(${(pct / 100).toFixed(3)})` } : undefined}
            />
            <span className="perp-ob-px">{r ? fmtPx(r.px) : ''}</span>
            <span className="perp-ob-sz">{r ? fmtObSz(r.sz) : ''}</span>
          </button>
        );
      })}
    </Fragment>
  );
}

/**
 * 持仓/委托/成交列表的视图模型（旧 162 里 `renderPerpBottomList` 的 props 映射）。
 * 只做字段整形（pair 名称、用实时 markPx 覆盖快照价），不做任何业务计算。
 */
export function buildPerpBottomItems({ account = null, markets = null, tab = 'positions', formatPair } = {}) {
  const acct = account && typeof account === 'object' ? account : null;
  if (!acct) return [];
  if (tab === 'positions') {
    const mktByName = new Map((Array.isArray(markets) ? markets : []).map((m) => [m.name, m]));
    return (acct.positions || []).map((p) => {
      const mkt = mktByName.get(p.coin);
      return {
        ...p,
        pair: resolvePerpPair(p.coin || '', formatPair),
        markPx: (mkt && mkt.markPx) ? mkt.markPx : p.markPx
      };
    });
  }
  if (tab === 'orders') {
    return (acct.openOrders || []).slice(0, 25).map((o) => ({ ...o, pair: resolvePerpPair(o.coin || '', formatPair) }));
  }
  return (acct.fills || []).slice(0, 20).map((f) => ({ ...f, pair: resolvePerpPair(f.coin || '', formatPair) }));
}

export function PerpBottomListPanel({
  items,
  account,
  markets,
  tab = 'positions',
  emptyText = '',
  isEn: isEnProp,
  formatPair,
  formatPerpPx,
  busyKey = ''
}) {
  const { isEn: ctxIsEn } = useLang();
  const isEn = (typeof window !== 'undefined' && window.NearCAState)
    ? ctxIsEn
    : (typeof isEnProp === 'boolean' ? isEnProp : ctxIsEn);
  const list = Array.isArray(items)
    ? items
    : buildPerpBottomItems({ account, markets, tab, formatPair });
  if (!Array.isArray(list) || list.length === 0) {
    // 与旧分片口径一致：完全没有账户快照时显示 '--'；有账户但列表为空才显示「暂无持仓/委托/成交」。
    const hasRawAccount = account !== undefined && account !== null;
    const fallbackText = (!Array.isArray(items) && !hasRawAccount)
      ? '--'
      : (PERP_BOTTOM_EMPTY_TEXT[tab]
        ? (isEn ? PERP_BOTTOM_EMPTY_TEXT[tab][1] : PERP_BOTTOM_EMPTY_TEXT[tab][0])
        : '--');
    return (
      <div style={{ fontSize: '12px', color: 'var(--text-muted)', textAlign: 'center', padding: '14px 0' }}>
        {emptyText || fallbackText}
      </div>
    );
  }
  const fmtPx = (v) => (typeof formatPerpPx === 'function' ? formatPerpPx(v) : String(v ?? '--'));

  return (
    <div className="flex flex-col gap-2">
      {list.map((item, idx) => {
        if (tab === 'positions') {
          const pnl = Number(item.unrealizedPnl || 0);
          const pnlCls = pnl >= 0 ? 'text-emerald' : 'text-rose';
          const pnlStr = `${pnl >= 0 ? '+' : '-'}$${Math.abs(pnl).toFixed(2)}`;
          const dirText = item.isLong ? (isEn ? 'Long' : '做多') : (isEn ? 'Short' : '做空');
          const modeText = item.leverageType === 'cross' ? (isEn ? 'Cross' : '全仓') : (isEn ? 'Isolated' : '逐仓');
          const roeNum = item.returnOnEquity !== null && item.returnOnEquity !== undefined && Number.isFinite(Number(item.returnOnEquity))
            ? Number(item.returnOnEquity)
            : null;
          const roeStr = roeNum !== null
            ? `${roeNum >= 0 ? '+' : ''}${(roeNum * 100).toFixed(2)}%`
            : '--';
          const roeCls = roeNum !== null ? (roeNum >= 0 ? 'text-emerald' : 'text-rose') : '';
          const fundingNum = item.cumFunding !== null && item.cumFunding !== undefined && Number.isFinite(Number(item.cumFunding))
            ? Number(item.cumFunding)
            : null;
          const fundingStr = fundingNum !== null
            ? `${fundingNum >= 0 ? '+' : '-'}$${Math.abs(fundingNum).toFixed(2)}`
            : '--';
          const liq = item.liquidationPx || item.liqPx;
          const markStr = item.markPx ? `$${fmtPx(item.markPx)}` : '--';
          const marginText = item.marginUsed !== null && item.marginUsed !== undefined && Number.isFinite(Number(item.marginUsed))
            ? `$${Number(item.marginUsed).toFixed(2)}`
            : '--';
          const tpslSummary = (item.tpTriggerPx || item.slTriggerPx)
            ? `${isEn ? 'TP' : '止盈'}: ${item.tpTriggerPx ? '$' + fmtPx(item.tpTriggerPx) : '--'} / ${isEn ? 'SL' : '止损'}: ${item.slTriggerPx ? '$' + fmtPx(item.slTriggerPx) : '--'}`
            : (isEn ? 'TP/SL: Not set' : '止盈/止损: 未设置');

          const isReversing = busyKey === `reverse:${item.coin}`;
          const isClosing = busyKey === `close:${item.coin}` || busyKey === 'batch';
          const isAnyPosBusy = isReversing || isClosing;
          return (
            <div key={item.coin || idx} className="perp-pos-card">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1" style={{ flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: '13.5px' }}>{item.pair || item.coin}</strong>
                  <span className={`ca-badge ${item.isLong ? 'badge-emerald' : 'badge-rose'}`}>
                    {`${dirText} ${item.leverageValue ? Math.round(Number(item.leverageValue)) : '--'}x`}
                  </span>
                  <span className="perp-dex-pill">{modeText}</span>
                </div>
              </div>
              <div className="perp-pos-pnl-row">
                <div>
                  <div className="meta-key">{isEn ? 'Unrealized PnL (USDC)' : '未实现盈亏 (USDC)'}</div>
                  <div className={`perp-pos-pnl-val mono ${pnlCls}`}>{pnlStr}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="meta-key">{isEn ? 'ROE' : '收益率'}</div>
                  <div className={`perp-pos-pnl-val mono ${roeCls}`}>{roeStr}</div>
                </div>
              </div>
              <div className="perp-pos-metrics-grid" style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                <div>
                  <div className="meta-key">{isEn ? 'Size' : '持仓数量'}</div>
                  <strong className="mono">{String(item.absSize ?? '--')}</strong>
                </div>
                <div>
                  <div className="meta-key">{isEn ? 'Margin (USDC)' : '保证金 (USDC)'}</div>
                  <strong className="mono">{marginText}</strong>
                </div>
                <div>
                  <div className="meta-key">{isEn ? 'Funding' : '资金费用'}</div>
                  <strong className="mono">{fundingStr}</strong>
                </div>
                <div>
                  <div className="meta-key">{isEn ? 'Entry' : '开仓均价'}</div>
                  <span className="mono">{item.entryPx ? `$${fmtPx(item.entryPx)}` : '--'}</span>
                </div>
                <div>
                  <div className="meta-key">{isEn ? 'Mark' : '标记价格'}</div>
                  <span className="mono">{markStr}</span>
                </div>
                <div>
                  <div className="meta-key">{isEn ? 'Est. Liq.' : '预估强平价'}</div>
                  <strong className="mono text-rose">{liq ? `$${fmtPx(liq)}` : '--'}</strong>
                </div>
              </div>
              <div className="perp-pos-tpsl-summary mono">{tpslSummary}</div>
              <div className="flex items-center gap-2" style={{ marginTop: '2px' }}>
                <button type="button" className="mini-action-btn flex-1" data-action="reverse-perp-pos" data-coin={item.coin} disabled={isAnyPosBusy}>
                  {isReversing ? (isEn ? 'Reversing...' : '反手中...') : (isEn ? 'Reverse' : '反手')}
                </button>
                <button type="button" className="mini-action-btn flex-1" data-action="open-perp-pos-tpsl" data-coin={item.coin} disabled={isAnyPosBusy}>
                  {isEn ? 'TP / SL' : '止盈/止损'}
                </button>
                <button type="button" className="mini-action-btn primary flex-1" data-action="close-perp-pos" data-coin={item.coin} disabled={isAnyPosBusy}>
                  {isClosing ? (isEn ? 'Closing...' : '平仓中...') : (isEn ? 'Close' : '市价平仓')}
                </button>
              </div>
            </div>
          );
        }

        if (tab === 'orders') {
          const isBuy = String(item.side || '').toUpperCase() === 'B';
          const isTrigger = Boolean(item.isTrigger || /Take Profit|Stop/i.test(String(item.orderType || '')));
          const tagText = isTrigger ? (item.orderType || (isEn ? 'TP/SL Trigger' : '条件止盈损')) : (isEn ? 'Limit' : '限价委托');
          const pxLabel = isTrigger ? (isEn ? 'Trigger' : '触发价') : (isEn ? 'Price' : '委托价');
          const pxShow = isTrigger ? (item.triggerPx || item.limitPx || '--') : (item.limitPx || '--');

          const isCancelling = busyKey === `cancel:${item.coin}:${item.oid}` || busyKey === 'batch';
          return (
            <div key={item.oid || idx} className="perp-pos-card">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1" style={{ flexWrap: 'wrap' }}>
                  <strong>{item.pair || item.coin}</strong>
                  <span className="ca-badge">{isBuy ? (isEn ? 'Buy' : '买入') : (isEn ? 'Sell' : '卖出')}</span>
                  <span className="perp-dex-pill">{tagText}</span>
                </div>
                <div className="flex items-center gap-1">
                  {isTrigger && (
                    <button type="button" className="mini-action-btn" data-action="open-perp-pos-tpsl" data-coin={String(item.coin || '')} disabled={isCancelling}>
                      {isEn ? 'Modify' : '修改'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="mini-action-btn"
                    data-action="cancel-perp-order"
                    data-coin={String(item.coin || '')}
                    data-oid={String(item.oid || '')}
                    disabled={isCancelling}
                  >
                    {isCancelling ? (isEn ? 'Cancelling...' : '撤单中...') : (isEn ? 'Cancel' : '撤单')}
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between" style={{ fontSize: '11.5px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                <span>
                  {`${pxLabel}: `}
                  <span className="mono">{`$${fmtPx(pxShow)}`}</span>
                </span>
                <span>
                  {`${isEn ? 'Size' : '数量'}: `}
                  <span className="mono">{String(item.sz || '--')}</span>
                </span>
              </div>
            </div>
          );
        }

        const isBuy = String(item.side || '').toUpperCase() === 'B';
        const pnl = Number(item.closedPnl || 0);
        const feeNum = item.fee !== undefined ? Number(item.fee) : null;
        return (
          <div key={item.tid || `${item.coin}_${item.time || idx}`} className="perp-pos-card" style={{ padding: '8px 10px' }}>
            <div className="flex items-center justify-between" style={{ fontSize: '12px' }}>
              <span>
                <strong>{item.pair || item.coin}</strong>
                {` · ${isBuy ? (isEn ? 'Buy' : '买入') : (isEn ? 'Sell' : '卖出')} ${String(item.sz || '')} @ $${fmtPx(item.px)}`}
              </span>
              <span className={`mono ${pnl >= 0 ? 'text-emerald' : 'text-rose'}`}>
                {pnl !== 0 ? `${pnl > 0 ? '+' : ''}$${pnl.toFixed(2)}` : '--'}
              </span>
            </div>
            {Number.isFinite(feeNum) && (
              <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                {`${isEn ? 'Fee' : '手续费'}: `}
                <span className="mono">{`$${feeNum.toFixed(4)} USDC`}</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * 首页持仓卡片视图模型（旧 162 renderPerpOverviewPanel 里的 positions.map）。
 * 原始持仓字段 → 展示串；调用方可注入 formatPair / formatPerpPx 保持与旧实现同源。
 */
export function normalizePerpOverviewPositions(positions, { formatPair, formatPerpPx } = {}) {
  const list = Array.isArray(positions) ? positions : [];
  const fmtPx = (v) => (typeof formatPerpPx === 'function' ? formatPerpPx(v) : String(v));
  return list.map((p) => {
    const upnl = Number(p.unrealizedPnl || 0);
    const szi = Math.abs(Number(p.szi || 0));
    const entryPx = Number(p.entryPx || 0);
    const liqPx = Number(p.liquidationPx || 0);
    return {
      coin: p.coin,
      isLong: Boolean(p.isLong),
      leverage: p.leverage !== undefined ? p.leverage : String(p.leverageValue || '--'),
      sizeDisplay: p.sizeDisplay || `${szi} ${resolvePerpBaseSymbol(p.coin, formatPair)}`,
      pnlDisplay: p.pnlDisplay || `${upnl >= 0 ? '+' : ''}$${upnl.toFixed(2)}`,
      pnlColor: p.pnlColor || (upnl >= 0 ? '#34d399' : '#fb7185'),
      entryDisplay: p.entryDisplay || (entryPx > 0 ? `$${fmtPx(entryPx)}` : '--'),
      liqDisplay: p.liqDisplay || (liqPx > 0 ? `$${fmtPx(liqPx)}` : '--')
    };
  });
}

export function PerpOverviewPositionsPanel({ positions = [], formatPair, formatPerpPx, onSelectCoin, isEn: isEnProp }) {
  const { isEn: ctxIsEn } = useLang();
  const isEn = (typeof window !== 'undefined' && window.NearCAState)
    ? ctxIsEn
    : (typeof isEnProp === 'boolean' ? isEnProp : ctxIsEn);
  const list = normalizePerpOverviewPositions(positions, { formatPair, formatPerpPx });
  if (list.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      {list.map((pos, idx) => {
        const coin = String(pos.coin || '');
        const dirText = pos.isLong ? (isEn ? 'Long' : '做多') : (isEn ? 'Short' : '做空');
        const levText = pos.leverage ? `${pos.leverage}x` : '--';
        return (
          <div
            key={coin || idx}
            className="perp-pos-card"
            role="button"
            tabIndex={0}
            data-action="open-perp-trade"
            data-coin={coin}
            onClick={() => {
              if (typeof onSelectCoin === 'function' && coin) onSelectCoin(coin);
            }}
            style={{ cursor: 'pointer' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1" style={{ flexWrap: 'wrap' }}>
                <strong style={{ fontSize: '13px' }}>{coin}</strong>
                <span className={`ca-badge ${pos.isLong ? 'badge-emerald' : 'badge-rose'}`}>
                  {`${dirText} ${levText}`}
                </span>
              </div>
              <span className="mono" style={{ fontSize: '12.5px', fontWeight: 800, color: pos.pnlColor || '#f8fafc' }}>
                {pos.pnlDisplay || '--'}
              </span>
            </div>
            <div className="perp-pos-metrics-grid" style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
              <div>
                <div className="meta-key">{isEn ? 'Size' : '持仓'}</div>
                <strong className="mono">{pos.sizeDisplay || '--'}</strong>
              </div>
              <div>
                <div className="meta-key">{isEn ? 'Entry' : '开仓价'}</div>
                <span className="mono">{pos.entryDisplay || '--'}</span>
              </div>
              <div>
                <div className="meta-key">{isEn ? 'Liq.' : '强平价'}</div>
                <span className="mono text-rose">{pos.liqDisplay || '--'}</span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
