import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { getLazyView, isFeatureLoaded, notifyFeatureDomCommitted, onFeatureLoaded } from '../store/feature-loader.mjs';
import { useI18n } from '../store/useWalletStore.js';
import { SwapTabPanel } from './SwapTabPanel.jsx';

/** Unified Swap + Limit view container (`#view-swap`). Limit pane lazy-loads on first Limit switch. */
export function SwapLimitView() {
  const { tr } = useI18n();
  const [limitLoaded, setLimitLoaded] = useState(() => isFeatureLoaded('limit'));
  useEffect(() => {
    setLimitLoaded(isFeatureLoaded('limit'));
    return onFeatureLoaded((name) => {
      if (name === 'limit') setLimitLoaded(true);
    });
  }, []);
  const LimitPane = limitLoaded ? getLazyView('limit') : null;
  useEffect(() => {
    if (limitLoaded && LimitPane) notifyFeatureDomCommitted('tab:limit');
  }, [limitLoaded, Boolean(LimitPane)]);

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
      {LimitPane ? <LimitPane /> : <div id="limit-mode-pane" className="hidden" />}
    </section>
  );
}
