import { h } from 'preact';
import { useI18n, useWalletState } from '../store/useWalletStore.js';
import { PanelSlot } from '../components/PanelSlot.jsx';
import { PerpOverviewPanel } from '../components/PerpOverviewPanel.jsx';
import { PerpBottomListPanel, PerpOverviewPositionsPanel } from '../components/PerpOrderbookAndPositions.jsx';
import { PerpChartHudPanel, PerpOrderTicketColumn } from '../components/PerpDetailPanels.jsx';

const PERP_VALID_IV_SET = new Set(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '12h', '1d', '3d', '1w', '1M']);
const PERP_DEFAULT_PINNED_IVS = ['5m', '15m', '1h', '4h', '1d'];
const PERP_IV_ZH_FALLBACK = {
  '1m': '1分', '3m': '3分', '5m': '5分', '15m': '15分', '30m': '30分',
  '1h': '1时', '2h': '2时', '4h': '4时', '8h': '8时', '12h': '12时',
  '1d': '1日', '3d': '3日', '1w': '1周', '1M': '1月'
};

export function PerpView() {
  const st = useWalletState(['perp']);
  const { tr, lang } = useI18n();
  const isCoinUnit = Boolean(st && st.perp && st.perp.inputUnit === 'coin');
  const orderType = (st && st.perp && st.perp.orderType) || 'market';
  const chartInterval = (st && st.perp && st.perp.chartInterval) || '15m';
  const rawPinned = (st && st.perp && Array.isArray(st.perp.pinnedIntervals)) ? st.perp.pinnedIntervals : PERP_DEFAULT_PINNED_IVS;
  const pinnedList = rawPinned.filter((x) => PERP_VALID_IV_SET.has(x)).slice(0, 5);
  const pinnedIntervals = pinnedList.length ? pinnedList : PERP_DEFAULT_PINNED_IVS;
  const isCustomInterval = !pinnedIntervals.includes(chartInterval);
  const moreIvLabel = isCustomInterval
    ? `${tr(`perp.iv${chartInterval}`, PERP_IV_ZH_FALLBACK[chartInterval] || chartInterval)} ▾`
    : `${tr('perp.ivMore', '更多')} ▾`;
  const marginMode = (st && st.perp && st.perp.marginMode) || 'isolated';
  const isMarketOrder = orderType !== 'limit' && orderType !== 'post_only';
  const rawPerpCoin = String((st && st.perp && st.perp.selectedCoin) || 'BTC').trim();
  const perpBaseCoin = (rawPerpCoin.includes(':') ? rawPerpCoin.split(':').slice(1).join(':') : rawPerpCoin) || 'BTC';
  const marginInputPlaceholder = isCoinUnit
    ? (lang === 'en' ? `Size (${perpBaseCoin})` : `数量 (${perpBaseCoin})`)
    : tr('perp.marginInputLabel', '保证金 (USDC)');
  return (
    <section id="view-perp" className="view-section hidden">
      {/* 1. Contract Wallet Summary (Always visible in Overview) */}
      <div id="perp-overview-panel" className="flex flex-col gap-3">
        <div className="ios-glass-card flex flex-col gap-2">
          <div className="perp-summary-grid">
            <div className="perp-stat-box">
              <span className="kpi-label" data-i18n="perp.equityLabel">{tr('perp.equityLabel', '合约净值')}</span>
              <span id="perp-equity-val" className="kpi-value">--</span>
            </div>
            <div className="perp-stat-box">
              <span className="kpi-label" data-i18n="perp.availMarginLabel">{tr('perp.availMarginLabel', '可用保证金')}</span>
              <span id="perp-avail-val" className="kpi-value text-emerald">--</span>
            </div>
            <div className="perp-stat-box">
              <span className="kpi-label" data-i18n="perp.upnlLabel">{tr('perp.upnlLabel', '未实现盈亏')}</span>
              <span id="perp-upnl-val" className="kpi-value">--</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              className="mini-action-btn primary flex-1"
              onClick={() => window.openPerpFundingSheet && window.openPerpFundingSheet('deposit')}
              data-i18n="perp.depositBtn"
            >
              {tr('perp.depositBtn', '充值')}
            </button>
            <button
              type="button"
              className="mini-action-btn flex-1"
              onClick={() => window.openPerpFundingSheet && window.openPerpFundingSheet('withdraw')}
              data-i18n="perp.withdrawBtn"
            >
              {tr('perp.withdrawBtn', '提现')}
            </button>
            <button
              type="button"
              id="btn-perp-overview-refresh"
              className="btn-ghost-sm"
              onClick={() => window.refreshPerpDataAsync && window.refreshPerpDataAsync(true)}
              data-i18n="common.refresh"
            >
              {tr('common.refresh', '刷新')}
            </button>
          </div>

          <div id="perp-spot-banner" className="perp-spot-banner hidden">
            <span style={{ fontSize: '11.5px', color: 'var(--text-primary)' }}>
              <span data-i18n="perp.spotPendingPrefix">{tr('perp.spotPendingPrefix', '跨链资金已到账')}</span>{' '}
              <strong id="perp-spot-pending-amt" className="mono text-emerald">--</strong>
            </span>
            <button
              type="button"
              className="mini-action-btn primary"
              onClick={() => window.quickTransferSpotToPerpUI && window.quickTransferSpotToPerpUI()}
              data-i18n="perp.transferToPerpBtn"
            >
              {tr('perp.transferToPerpBtn', '一键转入合约 (免费)')}
            </button>
          </div>

          <div
            id="perp-overview-positions-wrap"
            className="hidden flex flex-col gap-2"
            style={{ paddingTop: '6px', borderTop: '1px solid rgba(255,255,255,0.06)' }}
          >
            <PanelSlot slotId="perp-overview-positions-wrap" component={PerpOverviewPositionsPanel} />
          </div>
        </div>

        {/* Market Overview List: Watchlist / Crypto / Stocks (HIP-3) / All */}
        <div className="ios-glass-card flex flex-col gap-2">
          <div className="search-input-wrap">
            <input
              id="perp-overview-search"
              type="text"
              className="input-field"
              data-i18n-placeholder="perp.overviewSearchPlaceholder"
              placeholder={tr('perp.overviewSearchPlaceholder', '搜索合约 (如 BTC, PEPE, CRCL, NVDA...)')}
              onInput={(e) => window.handlePerpOverviewSearch && window.handlePerpOverviewSearch(e.currentTarget.value)}
            />
            <button
              type="button"
              id="perp-overview-search-clear"
              className="search-clear-btn hidden"
              onClick={() => window.clearPerpOverviewSearch && window.clearPerpOverviewSearch()}
              aria-label="Clear"
            >
              ✕
            </button>
          </div>

          <div id="perp-overview-cats" className="pill-scroll">
            <button type="button" className="filter-pill" data-action="set-perp-overview-cat" data-cat="favorites" data-i18n="perp.catFavorites">{tr('perp.catFavorites', '⭐ 自选')}</button>
            <button type="button" className="filter-pill active" data-action="set-perp-overview-cat" data-cat="crypto" data-i18n="perp.catCrypto">{tr('perp.catCrypto', '🪙 加密货币')}</button>
            <button type="button" className="filter-pill" data-action="set-perp-overview-cat" data-cat="stocks" data-i18n="perp.catStocks">{tr('perp.catStocks', '📈 股票')}</button>
            <button type="button" className="filter-pill" data-action="set-perp-overview-cat" data-cat="all" data-i18n="perp.catAll">{tr('perp.catAll', '全部')}</button>
          </div>

          <div className="perp-mkt-col-hdr">
            <button type="button" className="perp-sort-hdr-btn" data-action="sort-perp-overview" data-sort="vol">
              <span data-i18n="perp.colContractVol">{tr('perp.colContractVol', '合约 / 成交额')}</span> <span id="perp-sort-ind-vol">↓</span>
            </button>
            <div className="flex items-center gap-2">
              <button type="button" className="perp-sort-hdr-btn" data-action="sort-perp-overview" data-sort="px">
                <span data-i18n="perp.colLastPx">{tr('perp.colLastPx', '最新价')}</span> <span id="perp-sort-ind-px">⇅</span>
              </button>
              <button
                type="button"
                className="perp-sort-hdr-btn"
                data-action="sort-perp-overview"
                data-sort="chg"
                style={{ minWidth: '64px', justifyContent: 'flex-end' }}
              >
                <span data-i18n="perp.colChg24h">{tr('perp.colChg24h', '24h 涨跌')}</span> <span id="perp-sort-ind-chg">⇅</span>
              </button>
            </div>
          </div>

          <div id="perp-overview-list" className="flex flex-col gap-2">
            <PanelSlot slotId="perp-overview-list" component={PerpOverviewPanel} />
          </div>
        </div>
      </div>

      {/* 2. OKX-Style Trade View (Hidden until market clicked) */}
      <div id="perp-trade-panel" className="flex flex-col gap-2 hidden">
        {/* Card 1: Market Header + Inline Stats + Always-On K-Line */}
        <div className="ios-glass-card perp-okx-chart-card flex flex-col gap-2">
          <div className="perp-trade-top-bar">
            <div className="perp-trade-top-left">
              <button
                type="button"
                id="btn-perp-back"
                className="btn-ghost-sm perp-back-btn"
                onClick={() => window.backToPerpOverview && window.backToPerpOverview()}
                data-i18n="perp.backToMarkets"
              >
                {tr('perp.backToMarkets', '← 行情')}
              </button>
              <button
                type="button"
                id="perp-coin-btn"
                className="token-select-btn"
                onClick={() => window.openPerpMarketsSheet && window.openPerpMarketsSheet()}
              >
                <span id="perp-coin-icon" className="perp-coin-icon-slot"></span>
                <span id="perp-coin-name" className="perp-coin-name-text">BTC-USDC</span>
                <span className="perp-okx-perp-badge" data-i18n="perp.perpBadge">{tr('perp.perpBadge', '永续')}</span>
                <span style={{ flexShrink: 0, fontSize: '10px', opacity: 0.7 }}>▾</span>
              </button>
              <span id="perp-change-24h" className="perp-okx-chg-badge mono">--</span>
            </div>
            <div className="perp-trade-top-right">
              <button
                type="button"
                id="btn-perp-fav-current"
                className="btn-ghost-sm perp-top-icon-btn"
                onClick={() => window.toggleCurrentPerpFavorite && window.toggleCurrentPerpFavorite()}
              >
                ☆
              </button>
            </div>
          </div>

          <div id="perp-market-stats" className="perp-market-stats perp-okx-stats-strip">
            <div className="perp-mstat">
              <span className="meta-key" data-i18n="perp.colLastPx">{tr('perp.colLastPx', '最新价')}</span>
              <span id="perp-mark-px" className="mono" style={{ fontSize: '11px', fontWeight: 700, color: '#ffffff' }}>--</span>
            </div>
            <div className="perp-mstat">
              <span className="meta-key" data-i18n="perp.vol24hLabel">{tr('perp.vol24hLabel', '24h 成交额')}</span>
              <span id="perp-vol-24h" className="mono" style={{ fontSize: '11px', fontWeight: 700 }}>--</span>
            </div>
            <div className="perp-mstat" style={{ textAlign: 'right' }}>
              <span className="meta-key" data-i18n="perp.oiLabel">{tr('perp.oiLabel', '全网持仓 (OI)')}</span>
              <span id="perp-oi-val" className="mono" style={{ fontSize: '11px', fontWeight: 700 }}>--</span>
            </div>
          </div>

          <div id="perp-chart-wrap" className="perp-chart-wrap">
            <div className="flex items-center justify-between gap-1" style={{ marginBottom: '2px' }}>
              <div id="perp-interval-pills" className="flex gap-1">
                {pinnedIntervals.map((iv) => {
                  const key = `perp.iv${iv}`;
                  const zh = PERP_IV_ZH_FALLBACK[iv] || iv;
                  return (
                    <button
                      key={iv}
                      type="button"
                      className={`filter-pill${chartInterval === iv ? ' active' : ''}`}
                      data-iv={iv}
                      data-i18n={key}
                      onClick={() => window.setPerpChartInterval && window.setPerpChartInterval(iv)}
                    >
                      {tr(key, zh)}
                    </button>
                  );
                })}
                <button
                  type="button"
                  id="btn-perp-iv-more"
                  className={`filter-pill perp-iv-more-btn${isCustomInterval ? ' active' : ''}`}
                  onClick={() => window.openPerpIntervalSheet && window.openPerpIntervalSheet()}
                >
                  {moreIvLabel}
                </button>
              </div>
              <span id="perp-chart-hl" className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>--</span>
            </div>
            <div className="perp-chart-canvas-wrap">
              <div id="perp-chart-svg"></div>
              <div id="perp-candle-detail" className="perp-candle-inspect-bar hidden">
                <PanelSlot slotId="perp-candle-detail" component={PerpChartHudPanel} />
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Merged Single Full-Width Trade Card (57% Left Order Ticket + 43% Right Orderbook) */}
        <div className="ios-glass-card perp-okx-trade-card">
          <div className="perp-okx-split-grid">
            {/* Left: Order Ticket */}
            {/* Left: Order Ticket（Preact 组件 PerpOrderTicketColumn，标记逐字不变） */}
            <PerpOrderTicketColumn
              tr={tr}
              marginMode={marginMode}
              isCoinUnit={isCoinUnit}
              isMarketOrder={isMarketOrder}
              perpBaseCoin={perpBaseCoin}
              marginInputPlaceholder={marginInputPlaceholder}
            />

            {/* Right: Compact Live Orderbook */}
            <div className="perp-okx-ob-col flex flex-col gap-1">
              <div className="perp-ob-funding-row">
                <span className="meta-key" data-i18n="perp.fundingCountdownLabel">{tr('perp.fundingCountdownLabel', '资金费率(1h)/倒计时')}</span>
                <span id="perp-ob-funding-countdown" className="mono">--</span>
              </div>

              <div id="perp-ob-header" className="perp-ob-header" style={{ gridTemplateColumns: '1fr' }}>
                <div className="perp-ob-hcol">
                  <span data-i18n="perp.obPriceShort">{tr('perp.obPriceShort', '价格 (USDC)')}</span>
                  <span id="perp-ob-bid-sz-hdr" data-i18n="perp.obSizeHdr">{tr('perp.obSizeHdr', '数量')}</span>
                </div>
              </div>

              <div className="perp-ob-grid perp-ob-stacked">
                <div className="perp-ob-col" id="perp-ob-asks" />
                <div className="perp-ob-mid-wrap">
                  <div id="perp-ob-mid-badge" className="perp-ob-mid-badge mono">--</div>
                  <div id="perp-ob-mid-sub" className="perp-ob-mid-sub mono">--</div>
                </div>
                <div className="perp-ob-col" id="perp-ob-bids" />
              </div>

              <div id="perp-ob-power-wrap" className="perp-ob-power-wrap">
                <div className="flex items-center gap-1" style={{ fontSize: '9.5px' }}>
                  <span id="perp-ob-bid-summary" className="mono text-emerald">B 50%</span>
                  <div className="perp-ob-power-track flex-1">
                    <div id="perp-ob-bid-bar" className="perp-ob-power-bid" style={{ transform: 'scaleX(0.5)' }}></div>
                    <div id="perp-ob-ask-bar" className="perp-ob-power-ask" style={{ transform: 'scaleX(0.5)' }}></div>
                  </div>
                  <span id="perp-ob-ask-summary" className="mono text-rose">50% S</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Card 3: Bottom Positions / Open Orders / Fills & Assets */}
        <div className="ios-glass-card perp-okx-bottom-card flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 perp-okx-tabs-bar">
            <div className="perp-okx-tabs">
              <button
                type="button"
                id="perp-tab-positions"
                className="perp-okx-tab active"
                onClick={() => window.setPerpBottomTab && window.setPerpBottomTab('positions')}
                data-i18n="perp.tabPositions"
              >
                {tr('perp.tabPositions', '当前持仓')}
              </button>
              <button
                type="button"
                id="perp-tab-orders"
                className="perp-okx-tab"
                onClick={() => window.setPerpBottomTab && window.setPerpBottomTab('orders')}
                data-i18n="perp.tabOrders"
              >
                {tr('perp.tabOrders', '当前委托')}
              </button>
              <button
                type="button"
                id="perp-tab-fills"
                className="perp-okx-tab"
                onClick={() => window.setPerpBottomTab && window.setPerpBottomTab('fills')}
                data-i18n="perp.tabFills"
              >
                {tr('perp.tabFills', '历史成交')}
              </button>
            </div>
            <button
              type="button"
              id="btn-perp-batch-action"
              className="btn-ghost-sm hidden"
              onClick={() => window.executePerpBatchAction && window.executePerpBatchAction()}
            >
              --
            </button>
          </div>
          <div id="perp-bottom-list" className="flex flex-col gap-2">
            <PanelSlot slotId="perp-bottom-list" component={PerpBottomListPanel} />
          </div>
        </div>
      </div>
    </section>
  );
}
