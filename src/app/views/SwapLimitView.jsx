import { h } from 'preact';
import { useI18n } from '../store/useWalletStore.js';
import { SwapTabPanel } from './SwapTabPanel.jsx';
import { LimitTabPanel } from './LimitTabPanel.jsx';

/** Unified Swap + Limit view container (`#view-swap`). */
export function SwapLimitView() {
  const { tr } = useI18n();
  return (
    <section id="view-swap" className="view-section hidden">
      <div className="section-header" style={{ marginBottom: '4px' }}>
        <div id="swap-mode-toggle" className="mode-pill-switch" role="tablist">
          <button
            type="button"
            id="swap-mode-market-btn"
            className="mode-pill-btn active"
            onClick={() => window.setSwapPanelMode && window.setSwapPanelMode('market')}
            data-i18n="swap.modeMarket"
          >
            {tr('swap.modeMarket', '闪兑')}
          </button>
          <button
            type="button"
            id="swap-mode-limit-btn"
            className="mode-pill-btn"
            onClick={() => window.setSwapPanelMode && window.setSwapPanelMode('limit')}
            data-i18n="swap.modeLimit"
          >
            {tr('swap.modeLimit', '限价')}
          </button>
        </div>
        <span className="ca-badge" data-i18n="header.caBadge">{tr('header.caBadge', 'NEAR CA')}</span>
      </div>

      <SwapTabPanel />
      <LimitTabPanel />
    </section>
  );
}
