import { h, Fragment } from 'preact';
import { PanelSlot } from '../components/PanelSlot.jsx';
import { useI18n } from '../store/useWalletStore.js';
import { PerpMarketsSheetPanel, PerpFundingInfoPanel, PerpIntervalsSheetPanel } from '../components/PerpDetailPanels.jsx';
import { PerpTpSlSheetPanel } from '../components/PerpTradePanel.jsx';
import { callWin } from './sheet-utils.js';

/** Perpetual futures bottom sheets: markets picker, deposit/withdraw funding, position TP/SL, and chart intervals. */
export function PerpToolsSheets() {
  const { tr } = useI18n();
  return (
    <Fragment>
      {/* ==================== Sheet: Perp Markets Picker ==================== */}
      <div id="sheet-perp-markets" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="perp.marketsSheetTitle">{tr('perp.marketsSheetTitle', '选择合约市场')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body">
          <div class="search-input-wrap">
            <input id="perp-market-search" type="text" class="input-field" data-i18n-placeholder="perp.marketSearchPlaceholder" placeholder={tr('perp.marketSearchPlaceholder', '搜索币种，如 BTC, ETH, SOL, HYPE...')} onInput={() => callWin('renderPerpMarketsSheet')} />
            <button type="button" id="perp-market-search-clear" class="search-clear-btn hidden" onClick={() => callWin('clearPerpMarketSearch')} aria-label="Clear">✕</button>
          </div>
          <div id="perp-market-filters" class="pill-scroll">
            <button type="button" class="filter-pill active" data-mkt-filter="hot" onClick={() => callWin('setPerpMarketFilter', 'hot')} data-i18n="perp.mktFilterHot">{tr('perp.mktFilterHot', '热门')}</button>
            <button type="button" class="filter-pill" data-mkt-filter="all" onClick={() => callWin('setPerpMarketFilter', 'all')} data-i18n="perp.mktFilterAll">{tr('perp.mktFilterAll', '全部')}</button>
            <button type="button" class="filter-pill" data-mkt-filter="stocks" onClick={() => callWin('setPerpMarketFilter', 'stocks')} data-i18n="perp.mktFilterStocks">{tr('perp.mktFilterStocks', '股票')}</button>
            <button type="button" class="filter-pill" data-mkt-filter="gainers" onClick={() => callWin('setPerpMarketFilter', 'gainers')} data-i18n="perp.mktFilterGainers">{tr('perp.mktFilterGainers', '涨幅榜')}</button>
            <button type="button" class="filter-pill" data-mkt-filter="vol" onClick={() => callWin('setPerpMarketFilter', 'vol')} data-i18n="perp.mktFilterVol">{tr('perp.mktFilterVol', '成交额')}</button>
          </div>
          <div id="perp-market-list" class="flex flex-col gap-2" style={{ maxHeight: '55vh', overflowY: 'auto' }}><PanelSlot slotId="perp-market-list" component={PerpMarketsSheetPanel} /></div>
        </div>
      </div>

      {/* ==================== Sheet: Perp Deposit / Withdraw ==================== */}
      <div id="sheet-perp-funding" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 id="perp-funding-sheet-title" class="sheet-title" />
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body">
          {/* Mode A: Deposit (1Click Cross-Chain | Arbitrum USDC) */}
          <div id="perp-mode-deposit" class="flex flex-col gap-3">
            <div class="flex gap-1">
              <button type="button" id="perp-ftab-oneclick" class="filter-pill active flex-1" onClick={() => callWin('setPerpFundingTab', 'oneclick')} data-i18n="perp.fundingTabOneClick">{tr('perp.fundingTabOneClick', '跨链充值')}</button>
              <button type="button" id="perp-ftab-arbitrum" class="filter-pill flex-1" onClick={() => callWin('setPerpFundingTab', 'arbitrum')} data-i18n="perp.fundingTabArb">{tr('perp.fundingTabArb', 'Arbitrum 充值')}</button>
            </div>

            {/* 1Click Deposit */}
            <div id="perp-funding-panel-oneclick" class="flex flex-col gap-3">
              <div id="perp-oc-empty-state" class="ios-glass-card hidden flex flex-col gap-2" style={{ padding: '14px', textAlign: 'center' }}>
                <span style={{ fontSize: '13px', fontWeight: 700 }} data-i18n="perp.ocEmptyTitle">{tr('perp.ocEmptyTitle', '当前暂无可直充合约的资产')}</span>
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }} data-i18n="perp.ocEmptyDesc">{tr('perp.ocEmptyDesc', '支持从 NEAR、SOL、USDC、USDT、ETH、BTC 等跨链直充合约。若仅持有 PRL，请先在「闪兑」中兑换。')}</span>
                <button type="button" class="btn-secondary" onClick={() => callWin('jumpFromPerpToSwap')} data-i18n="perp.goSwapBtn">{tr('perp.goSwapBtn', '去闪兑换成 USDC / NEAR')}</button>
              </div>
              <div id="perp-oc-form" class="flex flex-col gap-3">
                <div class="flex flex-col gap-1">
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }} data-i18n="perp.ocOriginLabel">{tr('perp.ocOriginLabel', '支付资产')}</span>
                  <select id="perp-oc-origin-select" class="input-field" onChange={() => callWin('schedulePerpOneClickQuote', true)}><PanelSlot slotId="perp-oc-origin-select" component={PerpFundingInfoPanel} /></select>
                </div>
                <div class="swap-box">
                  <div class="swap-box-top">
                    <span data-i18n="perp.ocAmountLabel">{tr('perp.ocAmountLabel', '充值数量')}</span>
                    <div class="flex items-center gap-2">
                      <span style={{ fontSize: '11px' }}><span data-i18n="swap.balanceLabel">{tr('swap.balanceLabel', '可用')}</span>: <span id="perp-oc-origin-avail" class="mono">--</span></span>
                      <button type="button" class="mini-action-btn primary" onClick={() => callWin('setPerpOneClickMax')} data-i18n="swap.maxBtn">{tr('swap.maxBtn', '全部')}</button>
                    </div>
                  </div>
                  <input id="perp-oc-amount" type="number" step="any" min="0" class="amount-input-lg" placeholder="0.00" onInput={() => callWin('schedulePerpOneClickQuote')} />
                </div>
                <div class="meta-list">
                  <div class="meta-row">
                    <span class="meta-key" data-i18n="perp.ocEstReceiveLabel">{tr('perp.ocEstReceiveLabel', '预计到账 (USDC)')}</span>
                    <span id="perp-oc-quote-out" class="meta-val">--</span>
                  </div>
                  <div class="meta-row">
                    <span class="meta-key" data-i18n="perp.ocTargetAddrLabel">{tr('perp.ocTargetAddrLabel', '收款合约账户')}</span>
                    <span id="perp-oc-target-addr" class="meta-val mono">--</span>
                  </div>
                </div>
                <div id="perp-oc-fee-warn" class="hidden" style={{ fontSize: '11px', color: '#fbbf24', lineHeight: 1.45, background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.22)', borderRadius: '8px', padding: '6px 8px' }} />
                <div id="perp-oc-error" class="swap-error-banner hidden" />
                <button type="button" id="btn-perp-oc-deposit" class="btn-primary" onClick={() => callWin('executePerpOneClickDepositUI')} />
              </div>
            </div>

            {/* Arbitrum Direct Deposit */}
            <div id="perp-funding-panel-arbitrum" class="flex flex-col gap-3 hidden">
              <div class="meta-list">
                <div class="meta-row">
                  <span class="meta-key" data-i18n="perp.arbUsdcBalLabel">{tr('perp.arbUsdcBalLabel', 'Arbitrum USDC 可用')}</span>
                  <span id="perp-arb-usdc-avail" class="meta-val text-emerald">--</span>
                </div>
                <div class="meta-row">
                  <span class="meta-key" data-i18n="perp.arbMinLabel">{tr('perp.arbMinLabel', '最低充值')}</span>
                  <span class="meta-val" data-i18n="perp.arbMinVal">{tr('perp.arbMinVal', '5 USDC')}</span>
                </div>
              </div>
              <div class="swap-box">
                <div class="swap-box-top">
                  <span data-i18n="perp.arbAmountLabel">{tr('perp.arbAmountLabel', '充值数量 (USDC)')}</span>
                  <button type="button" class="mini-action-btn primary" onClick={() => callWin('setPerpArbMax')} data-i18n="swap.maxBtn">{tr('swap.maxBtn', '全部')}</button>
                </div>
                <input id="perp-arb-amount" type="number" step="any" min="5" class="amount-input-lg" placeholder="5.00" onInput={() => callWin('evaluatePerpArbDepositUI')} />
              </div>
              <div id="perp-arb-error" class="swap-error-banner hidden" />
              <button type="button" id="btn-perp-arb-deposit" class="btn-primary" onClick={() => callWin('executePerpArbBridgeDepositUI')} />
            </div>
          </div>

          {/* Mode B: Clean Single-Purpose Withdraw to Arbitrum */}
          <div id="perp-mode-withdraw" class="flex flex-col gap-3 hidden">
            <div id="perp-wd-spot-banner" class="perp-spot-banner hidden">
              <span style={{ fontSize: '11.5px' }}>
                <span data-i18n="perp.spotPendingPrefix">{tr('perp.spotPendingPrefix', '跨链资金已到账')}</span>
                <strong id="perp-wd-spot-amt" class="mono text-emerald">--</strong>
              </span>
              <button type="button" class="mini-action-btn primary" onClick={() => callWin('quickTransferSpotToPerpUI')} data-i18n="perp.transferToPerpBtn">{tr('perp.transferToPerpBtn', '一键转入合约 (免费)')}</button>
            </div>

            <div class="meta-list">
              <div class="meta-row">
                <span class="meta-key" data-i18n="perp.perpWithdrawLabel">{tr('perp.perpWithdrawLabel', '可提现余额')}</span>
                <span id="perp-wd-avail" class="meta-val text-emerald">--</span>
              </div>
              <div class="meta-row">
                <span class="meta-key" data-i18n="perp.withdrawDestLabel">{tr('perp.withdrawDestLabel', '收款地址 (Arbitrum)')}</span>
                <span id="perp-wd-dest-addr" class="meta-val mono">--</span>
              </div>
              <div class="meta-row">
                <span class="meta-key" data-i18n="perp.withdrawFeeLabel">{tr('perp.withdrawFeeLabel', '协议手续费')}</span>
                <span class="meta-val" data-i18n="perp.withdrawFeeVal">{tr('perp.withdrawFeeVal', '1 USDC (最低提现 2 USDC)')}</span>
              </div>
            </div>

            <div class="swap-box">
              <div class="swap-box-top">
                <span data-i18n="perp.withdrawAmountLabel">{tr('perp.withdrawAmountLabel', '提现数量 (USDC)')}</span>
                <button type="button" class="mini-action-btn primary" onClick={() => callWin('setPerpWithdrawMax')} data-i18n="swap.maxBtn">{tr('swap.maxBtn', '全部')}</button>
              </div>
              <input id="perp-withdraw-amount" type="number" step="any" min="2" class="amount-input-lg" placeholder="2.00" onInput={() => callWin('evaluatePerpWithdrawUI')} />
              <div class="flex items-center justify-between" style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                <span data-i18n="perp.withdrawNetLabel">{tr('perp.withdrawNetLabel', '预计实际到账')}</span>
                <span id="perp-wd-net-val" class="mono text-emerald">--</span>
              </div>
            </div>

            <div id="perp-wd-error" class="swap-error-banner hidden" />
            <button type="button" id="btn-perp-withdraw" class="btn-primary" onClick={() => callWin('executePerpWithdrawUI')} />
          </div>
        </div>
      </div>

      {/* ==================== Sheet: Perp Position TP / SL Editor ==================== */}
      <div id="sheet-perp-tpsl" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="perp.tpslSheetTitle">{tr('perp.tpslSheetTitle', '设置 / 修改止盈止损')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body">
          <PerpTpSlSheetPanel />
        </div>
      </div>

      {/* ==================== Sheet: Perp K-line Intervals Selector ==================== */}
      <div id="sheet-perp-intervals" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="perp.ivSheetTitle">{tr('perp.ivSheetTitle', '选择周期')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div id="perp-intervals-sheet-body" class="sheet-body">
          <PerpIntervalsSheetPanel />
        </div>
      </div>
    </Fragment>
  );
}
