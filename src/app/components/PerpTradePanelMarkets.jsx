import { h } from 'preact';
import { useI18n, useWalletState } from '../store/useWalletStore.js';
import { usePerpFavorites } from '../store/usePerpFavorites.js';
import { filterAndSortPerpMarketSheet, parsePerpCoinName } from '../../domain/perps/markets.mjs';
import { formatPerpPx, formatPerpVolumeUsd } from '../../domain/perps/format.mjs';
import { TokenIconBadge } from './TokenIconBadge.jsx';
import { EmptyState } from './ui/EmptyState.jsx';

const DEFAULT_FORMAT_PX = formatPerpPx;

const PERP_SHEET_PINNED_COINS = ['BTC', 'ETH', 'SOL', 'NEAR', 'HYPE'];

/**
 * 合约市场 sheet 列表：行数据（筛选/排序/搜索/自选/成交额）由本组件按 state + Domain 单源计算，
 * 旧分片 163 只把搜索框与筛选状态同步进 state，不再构造任何行 DOM（无双重渲染）。
 */
export function PerpMarketsSheetPanel(props = {}) {
  const st = useWalletState(['perp', 'lang']);
  const { t } = useI18n();
  const { isFavorite } = usePerpFavorites();
  const perp = (st && st.perp) || {};
  const injected = Array.isArray(props.markets) ? props.markets : null;
  const markets = injected || (Array.isArray(perp.markets) ? perp.markets : []);
  const selectedCoin = String(props.selectedCoin || perp.selectedCoin || 'BTC');
  const query = props.query !== undefined ? String(props.query || '') : String(perp.marketSearch || '');
  const filter = String(props.filter || perp.marketFilter || 'hot');
  const formatPx = typeof props.formatPerpPx === 'function' ? props.formatPerpPx : DEFAULT_FORMAT_PX;
  const list = injected
    ? injected.slice(0, 120)
    : filterAndSortPerpMarketSheet({ markets, query, filter, pinned: PERP_SHEET_PINNED_COINS, hotLimit: 45, limit: 120 });

  if (list.length === 0) {
    return (
      <EmptyState
        title={props.emptyText || t('未找到匹配市场', 'No matching market')}
      />
    );
  }

  return (
    <div class="flex flex-col gap-1">
      {list.map((m, idx) => {
        const coin = String(m.name || '');
        const isActive = coin === selectedCoin;
        const chg = typeof m.change24hPct === 'number' && Number.isFinite(m.change24hPct) ? m.change24hPct : null;
        const chgStr = chg !== null ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%` : '--';
        const chgCls = chg !== null ? (chg >= 0 ? 'text-emerald' : 'text-rose') : '';
        const parsed = parsePerpCoinName(coin);
        const pairLabel = m.pair || m.pairLabel || parsed.pairLabel;
        const dexTag = m.dexTag || (m.dex ? String(m.dex).toUpperCase() : parsed.dexTag);
        const isFav = isFavorite(coin);
        const volText = m.volText || `${t('24h量', '24h Vol')} ${formatPerpVolumeUsd(m.dayNtlVlm)}`;

        return (
          <div
            key={coin || idx}
            role="button"
            tabIndex={0}
            class={`perp-market-item ${isActive ? 'active' : ''}`}
            data-action="select-perp-market"
            data-coin={coin}
          >
            <div class="flex items-center gap-2" style={{ minWidth: 0 }}>
              <button
                type="button"
                class="btn-ghost-sm"
                data-action="toggle-perp-fav"
                data-stop="1"
                data-coin={coin}
                style={{ padding: '2px 4px', fontSize: '13px', color: isFav ? '#fbbf24' : 'var(--text-muted)' }}
              >
                {isFav ? '★' : '☆'}
              </button>
              <TokenIconBadge symbol={coin} blockchain="hype" size={28} showChainBadge={false} />
              <div class="flex flex-col" style={{ gap: '1px', minWidth: 0 }}>
                <div class="flex items-center gap-1" style={{ flexWrap: 'wrap' }}>
                  <strong>{pairLabel}</strong>
                  {dexTag ? <span class="perp-dex-pill">{dexTag}</span> : null}
                  <span class="ca-badge">{String(m.maxLeverage || 20)}x</span>
                </div>
                {volText ? (
                  <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>{volText}</span>
                ) : null}
              </div>
            </div>
            <div class="flex flex-col mono" style={{ fontSize: '12.5px', textAlign: 'right', gap: '2px', flexShrink: 0 }}>
              <strong style={{ color: '#fff' }}>{m.markPx ? `$${formatPx(m.markPx)}` : '--'}</strong>
              <span class={chgCls} style={{ fontSize: '11px' }}>{chgStr}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
