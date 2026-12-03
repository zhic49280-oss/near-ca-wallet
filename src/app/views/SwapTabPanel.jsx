import { h } from 'preact';
import { useI18n } from '../store/useWalletStore.js';
import { PanelSlot } from '../components/PanelSlot.jsx';
import { SwapRouteInfoPanel } from '../components/SwapQuoteStatusPanel.jsx';
import { SwapOrdersPanel } from '../components/SwapOrdersPanel.jsx';
import { SwapHistoryPanel } from '../components/SwapHistoryPanel.jsx';

/** Market Swap panel (`#swap-market-panel`) rendered inside `#view-swap`. */
export function SwapTabPanel() {
  const { tr } = useI18n();
  return (
    <div id="swap-market-panel" className="flex flex-col gap-3">
      {/* Swap Main Card */}
      <div className="ios-glass-card flex flex-col gap-3">
        {/* From Box */}
        <div className="swap-box">
          <div className="swap-box-top">
            <span data-i18n="swap.fromLabel">{tr('swap.fromLabel', '支付')}</span>
            <div className="flex items-center gap-2">
              <span>
                <span data-i18n="swap.balanceLabel">{tr('swap.balanceLabel', '可用')}</span>: <span id="swap-from-balance" className="mono">--</span>
              </span>
              <button
                type="button"
                className="mini-action-btn primary"
                onClick={() => window.setSwapMaxAmount && window.setSwapMaxAmount()}
                data-i18n="swap.maxBtn"
              >
                {tr('swap.maxBtn', '全部')}
              </button>
            </div>
          </div>
          <div className="swap-box-main">
            <button
              type="button"
              id="swap-from-token-btn"
              className="token-select-btn"
              onClick={() => window.openTokenPicker && window.openTokenPicker('from')}
            ></button>
            <input
              id="swap-amount-in"
              type="number"
              step="any"
              min="0"
              className="amount-input-lg"
              placeholder="0.00"
              onInput={() => window.handleSwapAmountInput && window.handleSwapAmountInput()}
            />
          </div>
          <div className="swap-box-top">
            <span id="swap-from-net-label">--</span>
            <span id="swap-usd-in">--</span>
          </div>
        </div>

        {/* Flip Button */}
        <div className="swap-flip-wrap">
          <button
            type="button"
            className="swap-flip-btn"
            onClick={() => window.flipSwapTokens && window.flipSwapTokens()}
            aria-label="Flip"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
            </svg>
          </button>
        </div>

        {/* To Box */}
        <div className="swap-box">
          <div className="swap-box-top">
            <span data-i18n="swap.toLabel">{tr('swap.toLabel', '获得')}</span>
            <span>
              <span data-i18n="swap.balanceLabel">{tr('swap.balanceLabel', '可用')}</span>: <span id="swap-to-balance" className="mono">--</span>
            </span>
          </div>
          <div className="swap-box-main">
            <button
              type="button"
              id="swap-to-token-btn"
              className="token-select-btn"
              onClick={() => window.openTokenPicker && window.openTokenPicker('to')}
            ></button>
            <input id="swap-amount-out" type="text" readOnly className="amount-input-lg" placeholder="--" />
          </div>
          <div className="swap-box-top">
            <span id="swap-to-net-label">--</span>
            <span id="swap-usd-out">--</span>
          </div>
        </div>

        {/* Auto Route & Recipient */}
        <div className="meta-row" style={{ fontSize: '12px' }}>
          <span className="meta-key" data-i18n="swap.autoRouteLabel">{tr('swap.autoRouteLabel', '智能路由')}</span>
          <span id="swap-auto-route-badge" className="ca-badge">--</span>
        </div>
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <span style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }} data-i18n="swap.recipientLabel">{tr('swap.recipientLabel', '目标链收款地址')}</span>
            <button
              type="button"
              id="swap-recipient-contacts-btn"
              className="btn-ghost-sm"
              onClick={() => window.openContactsPicker && window.openContactsPicker('swap')}
              data-i18n="common.contacts"
            >
              {tr('common.contacts', '地址簿')}
            </button>
          </div>
          <input
            id="swap-recipient-input"
            type="text"
            className="input-field mono"
            data-i18n-placeholder="swap.recipientPlaceholder"
            placeholder={tr('swap.recipientPlaceholder', '自动匹配当前主账户对应链地址')}
            onInput={() => window.handleSwapRecipientInput && window.handleSwapRecipientInput()}
          />
        </div>

        {/* Quote Meta */}
        <div id="swap-quote-meta" className="meta-list">
          <div className="meta-row">
            <span className="meta-key" data-i18n="swap.rateLabel">{tr('swap.rateLabel', '参考汇率')}</span>
            <span
              id="swap-quote-rate"
              className="meta-val"
              role="button"
              tabIndex={0}
              style={{ cursor: 'pointer' }}
              onClick={() => window.toggleSwapRateOrientation && window.toggleSwapRateOrientation()}
            >
              --
            </span>
          </div>
          <button
            type="button"
            id="swap-details-toggle"
            className="meta-toggle-btn"
            onClick={() => window.toggleSwapDetails && window.toggleSwapDetails()}
            aria-expanded="false"
          >
            <span className="meta-key" data-i18n="swap.detailsLabel">{tr('swap.detailsLabel', '更多设置')}</span>
            <span className="flex items-center gap-1">
              <span id="swap-details-summary" className="meta-summary" data-i18n="swap.detailsDefaultSummary">{tr('swap.detailsDefaultSummary', '滑点 1%')}</span>
              <span className="meta-chevron">▾</span>
            </span>
          </button>
          <div id="swap-details-body" className="meta-details-body hidden">
            <div className="meta-row">
              <span className="meta-key" data-i18n="swap.routeLabel">{tr('swap.routeLabel', '执行路由')}</span>
              <span id="swap-quote-route" className="meta-val">
                <PanelSlot slotId="swap-quote-route" component={SwapRouteInfoPanel} renderEmpty="--" />
              </span>
            </div>
            <div className="meta-row">
              <span className="meta-key" data-i18n="swap.feeLabel">{tr('swap.feeLabel', '服务费')}</span>
              <span id="swap-quote-fee" className="meta-val">--</span>
            </div>
            <div className="meta-row">
              <span className="meta-key" data-i18n="swap.slippageLabel">{tr('swap.slippageLabel', '滑点容差')}</span>
              <div className="flex gap-1">
                <button type="button" className="filter-pill" data-bps="50" onClick={() => window.setSwapSlippage && window.setSwapSlippage(50)}>0.5%</button>
                <button type="button" className="filter-pill active" data-bps="100" onClick={() => window.setSwapSlippage && window.setSwapSlippage(100)}>1%</button>
                <button type="button" className="filter-pill" data-bps="300" onClick={() => window.setSwapSlippage && window.setSwapSlippage(300)}>3%</button>
              </div>
            </div>
            <div id="swap-gas-reserve-row" className="meta-row hidden">
              <span id="swap-gas-reserve-label" className="meta-key" data-i18n="swap.gasReserveLabel">{tr('swap.gasReserveLabel', '目标链 Gas 预留')}</span>
              <div className="flex gap-1 items-center">
                <button
                  type="button"
                  className="filter-pill active"
                  data-gas-mode="auto"
                  onClick={() => window.setSwapGasReserveMode && window.setSwapGasReserveMode('auto')}
                  data-i18n="swap.gasModeAuto"
                >
                  {tr('swap.gasModeAuto', '默认')}
                </button>
                <button
                  type="button"
                  className="filter-pill"
                  data-gas-mode="extra"
                  onClick={() => window.setSwapGasReserveMode && window.setSwapGasReserveMode('extra')}
                  data-i18n="swap.gasModeExtra"
                >
                  {tr('swap.gasModeExtra', '多留')}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div id="swap-price-impact-banner" className="swap-impact-banner hidden" role="alert"></div>

        <div id="swap-gas-fix-banner" className="gas-fix-banner hidden">
          <span id="swap-gas-fix-text" className="gas-fix-text"></span>
          <button
            type="button"
            id="btn-swap-gas-fix"
            className="mini-action-btn primary"
            onClick={() => window.applySwapMaxSpendableFix && window.applySwapMaxSpendableFix()}
            data-i18n="swap.useMaxBtn"
          >
            {tr('swap.useMaxBtn', '设为最大可用')}
          </button>
        </div>

        <div id="swap-error-banner" className="swap-error-banner hidden"></div>

        <button
          type="button"
          id="btn-execute-swap"
          className="btn-primary"
          onClick={() => window.executeActiveSwap && window.executeActiveSwap()}
          data-i18n="swap.executeBtn"
        >
          {tr('swap.executeBtn', '确认闪兑')}
        </button>
      </div>

      {/* 进行中订单卡：内容由 SwapOrdersPanel（Preact）独占渲染，旧层只推 State。 */}
      <SwapOrdersPanel />

      {/* Swap History Card */}
      <div className="ios-glass-card flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span style={{ fontWeight: 700, fontSize: '14px' }} data-i18n="swap.historyTitle">{tr('swap.historyTitle', '闪兑记录')}</span>
        </div>
        <div id="swap-history-list" className="flex flex-col gap-2">
          <PanelSlot slotId="swap-history-list" component={SwapHistoryPanel} />
        </div>
      </div>
    </div>
  );
}
