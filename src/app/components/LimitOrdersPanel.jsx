import { h } from 'preact';
import { useWalletState } from '../store/useWalletStore.js';
import { TokenIconBadge } from './TokenIconBadge.jsx';
import { LimitOrderFormPanel } from './LimitOrderFormPanel.jsx';
import {
  computeLimitOrderProgress,
  canCancelLimitOrder,
  canClaimLimitOrder,
  formatLimitOrderStatusLabel
} from '../../domain/limit/price.mjs';

function defaultFormatBal(val, dp = 4) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '--';
  return Number(n.toFixed(dp)).toString();
}

function defaultFromBaseUnits(raw, decimals = 18) {
  const s = String(raw || '0').trim();
  if (!/^\d+$/.test(s)) return '0';
  const d = Math.max(0, Number(decimals) || 0);
  if (d === 0) return s;
  const padded = s.padStart(d + 1, '0');
  const intPart = padded.slice(0, -d);
  const fracPart = padded.slice(-d).replace(/0+$/, '');
  return fracPart ? `${intPart}.${fracPart}` : intPart;
}

function findTokenMeta(tokenList, addr) {
  const low = String(addr || '').toLowerCase();
  const list = Array.isArray(tokenList) ? tokenList : [];
  return list.find((tk) => String(tk.contractAddress || '').toLowerCase() === low) || {
    symbol: String(addr || '').slice(0, 6) || '--',
    decimals: 18,
    contractAddress: addr || ''
  };
}

/** 剩余量 > 0：上游可能给十进制字符串，绝不因 BigInt 抛错打断整列表渲染。 */
function hasRemainingRaw(raw) {
  const s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!s) return false;
  if (/^\d+$/.test(s)) {
    try { return BigInt(s) > 0n; } catch (_) { return false; }
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0;
}

export function LimitOrdersPanel({
  chain = 'near',
  isHistory = false,
  items = [],
  tokenList = [],
  rateLimited = false,
  ordersLoading = false,
  cancellingOrderId = '',
  claimingOrderId = '',
  isEn: isEnProp,
  formatBal = defaultFormatBal,
  fromBaseUnits = defaultFromBaseUnits,
  dclPointToPrice,
  form = null
}) {
  const st = useWalletState(['limit', 'lang']);
  const isEn = typeof isEnProp === 'boolean' ? isEnProp : Boolean(st && st.lang === 'en');
  const list = Array.isArray(items) ? items.slice(0, 20) : [];
  const anyActionInFlight = Boolean(claimingOrderId || cancellingOrderId);
  const statusLabel = (status) => formatLimitOrderStatusLabel(status, { isHistory, t: (zh, en) => (isEn ? en : zh) });
  const formNode = form ? <LimitOrderFormPanel vm={form} /> : null;

  if (ordersLoading && list.length === 0) {
    return (
      <div className="text-center" style={{ padding: '14px', fontSize: '12px', color: 'var(--text-secondary)' }}>
        {formNode}
        {isEn ? 'Loading limit orders...' : '正在加载限价单...'}
      </div>
    );
  }

  if (rateLimited && list.length === 0) {
    const rateLimitText = chain === 'bsc'
      ? (isEn ? 'BSC limit order service rate limited; refresh shortly' : 'BSC 限价单服务当前请求频繁，请稍后刷新')
      : (isEn ? 'Limit order service rate limited; refresh shortly' : '限价单服务请求频繁，请稍后刷新');
    return (
      <div className="text-center" style={{ padding: '14px', fontSize: '12px', color: 'var(--text-secondary)' }}>
        {formNode}
        {rateLimitText}
      </div>
    );
  }

  if (list.length === 0) {
    return (
      <div className="text-center" style={{ padding: '14px', fontSize: '12px', color: 'var(--text-secondary)' }}>
        {formNode}
        {isHistory
          ? (isEn ? 'No order history' : '暂无历史挂单')
          : (isEn ? 'No active limit orders' : '暂无进行中的限价单')}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2" data-limit-orders-view={chain} data-limit-orders-count={list.length}>
      {formNode}
      {list.map((o, idx) => {
        if (chain === 'near') {
          const sellMeta = findTokenMeta(tokenList, o.sell_token);
          const buyMeta = findTokenMeta(tokenList, o.buy_token);
          const orig = Number(fromBaseUnits(o.original_amount || o.original_deposit_amount || '0', sellMeta.decimals));
          const rem = Number(fromBaseUnits(o.remain_amount || '0', sellMeta.decimals));
          const unclaimed = Number(fromBaseUnits(o.unclaimed_amount || '0', buyMeta.decimals));
          const bought = Number(fromBaseUnits(o.bought_amount || '0', buyMeta.decimals));
          const pct = computeLimitOrderProgress({ total: orig, remaining: rem });
          let priceTxt = '--';
          if (typeof dclPointToPrice === 'function') {
            try {
              const px = dclPointToPrice({
                point: o.point,
                sellToken: o.sell_token,
                poolId: o.pool_id,
                sellDecimals: sellMeta.decimals,
                buyDecimals: buyMeta.decimals
              });
              if (Number.isFinite(px) && px > 0) {
                priceTxt = `1 ${sellMeta.symbol} = ${formatBal(px, 4)} ${buyMeta.symbol}`;
              }
            } catch (_) {}
          }
          const orderId = String(o.order_id || '');
          const isClaiming = Boolean(claimingOrderId && claimingOrderId === orderId);
          const isCancelling = Boolean(cancellingOrderId && cancellingOrderId === orderId);
          // 结构可用性只看数据（挂单页 / 订单号 / 剩余量 / 待领取额），在途请求只影响 disabled，
          // 按钮常驻避免布局跳动；判定本身仍由 Domain 单源给出。
          const canClaim = canClaimLimitOrder({ orderId, claimableAmount: unclaimed, isHistory });
          const canCancel = canCancelLimitOrder({ orderId, isHistory, hasRemaining: hasRemainingRaw(o.remain_amount) });

          return (
            <div key={orderId || idx} className="limit-order-card-item">
              <div className="flex items-center justify-between gap-2" style={{ minWidth: 0 }}>
                <div className="flex items-center gap-1.5" style={{ minWidth: 0 }}>
                  <TokenIconBadge symbol={sellMeta.symbol} blockchain="near" logoURI={sellMeta.logoURI || ''} contractAddress={sellMeta.contractAddress || ''} size={20} showChainBadge={false} />
                  <TokenIconBadge symbol={buyMeta.symbol} blockchain="near" logoURI={buyMeta.logoURI || ''} contractAddress={buyMeta.contractAddress || ''} size={20} showChainBadge={false} />
                  <span style={{ fontWeight: 700, fontSize: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {sellMeta.symbol} ➔ {buyMeta.symbol}
                  </span>
                </div>
                <span className="badge badge-emerald mono" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{priceTxt}</span>
              </div>
              <div className="limit-progress-track">
                <div className="limit-progress-fill" style={{ width: `${pct.toFixed(1)}%` }} />
              </div>
              <div className="flex items-center justify-between gap-2" style={{ fontSize: '11.5px', color: 'var(--text-secondary)', flexWrap: 'wrap' }}>
                <span>{isEn ? 'Filled' : '进度'}: {pct.toFixed(1)}% ({formatBal(orig - rem, 4)} / {formatBal(orig, 4)})</span>
                <span>{isEn ? 'Got' : '已得'}: {formatBal(unclaimed > 0 ? unclaimed : bought, 4)} {buyMeta.symbol}</span>
              </div>
              {!isHistory && (canClaim || canCancel) && (
                <div className="flex gap-2" style={{ marginTop: '2px' }}>
                  {canClaim && (
                    <button
                      type="button"
                      className="mini-action-btn primary"
                      disabled={isClaiming || anyActionInFlight}
                      data-action="claim-limit-order"
                      data-order-id={orderId}
                      data-buy-token={o.buy_token || ''}
                    >
                      {isClaiming ? (isEn ? 'Claiming...' : '领取中...') : `${isEn ? 'Claim' : '领取'} ${formatBal(unclaimed, 4)}`}
                    </button>
                  )}
                  {canCancel && (
                    <button
                      type="button"
                      className="mini-action-btn"
                      disabled={isCancelling || anyActionInFlight}
                      data-action="cancel-limit-order"
                      data-chain="near"
                      data-order-id={orderId}
                      data-remain={String(o.remain_amount || '0')}
                      data-sell-token={o.sell_token || ''}
                      data-buy-token={o.buy_token || ''}
                    >
                      {isCancelling ? (isEn ? 'Cancelling...' : '撤单中...') : (isEn ? 'Cancel' : '撤单')}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        }

        if (chain === 'sol') {
          const sellMeta = findTokenMeta(tokenList, o.inputMint);
          const buyMeta = findTokenMeta(tokenList, o.outputMint);
          const make = Number(fromBaseUnits(o.makingAmount || '0', sellMeta.decimals));
          const rem = Number(fromBaseUnits(o.remainingMakingAmount || '0', sellMeta.decimals));
          const take = Number(fromBaseUnits(o.takingAmount || '0', buyMeta.decimals));
          const pct = computeLimitOrderProgress({ total: make, remaining: rem });
          const rateTxt = make > 0 && take > 0 ? `1 ${sellMeta.symbol} = ${formatBal(take / make, 4)} ${buyMeta.symbol}` : '--';
          const orderKey = String(o.orderKey || o.order || o.publicKey || '');
          const isCancelling = Boolean(cancellingOrderId && cancellingOrderId === orderKey);
          const canCancel = canCancelLimitOrder({ orderId: orderKey, isHistory });

          return (
            <div key={orderKey || idx} className="limit-order-card-item">
              <div className="flex items-center justify-between gap-2" style={{ minWidth: 0 }}>
                <div className="flex items-center gap-1.5" style={{ minWidth: 0 }}>
                  <TokenIconBadge symbol={sellMeta.symbol} blockchain="sol" logoURI={sellMeta.logoURI || ''} contractAddress={sellMeta.contractAddress || ''} size={20} showChainBadge={false} />
                  <TokenIconBadge symbol={buyMeta.symbol} blockchain="sol" logoURI={buyMeta.logoURI || ''} contractAddress={buyMeta.contractAddress || ''} size={20} showChainBadge={false} />
                  <span style={{ fontWeight: 700, fontSize: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {sellMeta.symbol} ➔ {buyMeta.symbol}
                  </span>
                </div>
                <span className="badge badge-cyan mono" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{rateTxt}</span>
              </div>
              <div className="limit-progress-track">
                <div className="limit-progress-fill" style={{ width: `${pct.toFixed(1)}%` }} />
              </div>
              <div className="flex items-center justify-between gap-2" style={{ fontSize: '11.5px', color: 'var(--text-secondary)', flexWrap: 'wrap' }}>
                <span>{formatBal(make, 4)} {sellMeta.symbol} ➔ {formatBal(take, 4)} {buyMeta.symbol}</span>
                <span>{statusLabel(o.status)}</span>
              </div>
              {canCancel && (
                <div className="flex gap-2" style={{ marginTop: '2px' }}>
                  <button
                    type="button"
                    className="mini-action-btn"
                    disabled={isCancelling || anyActionInFlight}
                    data-action="cancel-limit-order"
                    data-chain="sol"
                    data-order-id={orderKey}
                  >
                    {isCancelling ? (isEn ? 'Cancelling...' : '撤单中...') : (isEn ? 'Cancel & Reclaim SOL' : '撤单并退租金')}
                  </button>
                </div>
              )}
            </div>
          );
        }

        const sellMeta = findTokenMeta(tokenList, o.sellToken);
        const buyMeta = findTokenMeta(tokenList, o.buyToken);
        const sellAmt = Number(fromBaseUnits(o.sellAmount || '0', sellMeta.decimals));
        const execSell = Number(fromBaseUnits(o.executedSellAmount || '0', sellMeta.decimals));
        const buyAmt = Number(fromBaseUnits(o.buyAmount || '0', buyMeta.decimals));
        const pct = computeLimitOrderProgress({ total: sellAmt, executed: execSell });
        const rateTxt = sellAmt > 0 && buyAmt > 0 ? `1 ${sellMeta.symbol} = ${formatBal(buyAmt / sellAmt, 4)} ${buyMeta.symbol}` : '--';
        const orderUid = String(o.uid || '');
        const isCancelling = Boolean(cancellingOrderId && cancellingOrderId === orderUid);
        const canCancel = canCancelLimitOrder({ orderId: orderUid, isHistory });

        return (
          <div key={orderUid || idx} className="limit-order-card-item">
            <div className="flex items-center justify-between gap-2" style={{ minWidth: 0 }}>
              <div className="flex items-center gap-1.5" style={{ minWidth: 0 }}>
                <TokenIconBadge symbol={sellMeta.symbol} blockchain={chain} logoURI={sellMeta.logoURI || ''} contractAddress={sellMeta.contractAddress || ''} size={20} showChainBadge={false} />
                <TokenIconBadge symbol={buyMeta.symbol} blockchain={chain} logoURI={buyMeta.logoURI || ''} contractAddress={buyMeta.contractAddress || ''} size={20} showChainBadge={false} />
                <span style={{ fontWeight: 700, fontSize: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {sellMeta.symbol} ➔ {buyMeta.symbol}
                </span>
              </div>
              <span className="badge badge-emerald mono" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{rateTxt}</span>
            </div>
            <div className="limit-progress-track">
              <div className="limit-progress-fill" style={{ width: `${pct.toFixed(1)}%` }} />
            </div>
            <div className="flex items-center justify-between gap-2" style={{ fontSize: '11.5px', color: 'var(--text-secondary)', flexWrap: 'wrap' }}>
              <span>{formatBal(sellAmt, 4)} {sellMeta.symbol} ➔ {formatBal(buyAmt, 4)} {buyMeta.symbol}</span>
              <span>{statusLabel(o.status)}</span>
            </div>
            {canCancel && (
              <div className="flex gap-2" style={{ marginTop: '2px' }}>
                <button
                  type="button"
                  className="mini-action-btn"
                  disabled={isCancelling || anyActionInFlight}
                  data-action="cancel-limit-order"
                  data-chain={chain}
                  data-order-id={orderUid}
                >
                  {isCancelling ? (isEn ? 'Cancelling...' : '撤单中...') : (isEn ? 'Cancel (0 Gas)' : '免费撤单')}
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
