import { h } from 'preact';
import { useWalletState, notifyFrameworkState } from '../store/useWalletStore.js';
import { formatPerpPx as domainFormatPerpPx } from '../../domain/perps/format.mjs';
import { buildPerpOrderMetaView } from '../../domain/perps/view-model.mjs';

/** Declarative OKX-style Perpetuals order ticket column. */
export function PerpOrderTicketColumn({
  tr,
  marginMode = 'isolated',
  isCoinUnit = false,
  isMarketOrder = true,
  perpBaseCoin = 'BTC',
  marginInputPlaceholder = ''
}) {
  const st = useWalletState(['perp', 'lang']);
  const perp = (st && st.perp) || {};
  const evalRes = (typeof window !== 'undefined' && typeof window.evaluatePerpOrderState === 'function')
    ? window.evaluatePerpOrderState()
    : null;
  const account = perp.account || null;
  const availNum = account ? Number(account.availableMargin || 0) : null;
  const marginNeeded = evalRes && evalRes.marginNeeded !== undefined ? evalRes.marginNeeded : null;
  const reduceOnly = Boolean(perp.reduceOnly);
  const submitting = Boolean(perp.submitting);
  const insufficient = Boolean(
    evalRes && availNum !== null && marginNeeded !== null && Number(marginNeeded) > availNum + 1e-6 && !reduceOnly
  );
  const blocked = insufficient || submitting;
  const meta = buildPerpOrderMetaView({ evalRes: evalRes || {}, perp, formatPx: domainFormatPerpPx });
  const availText = availNum === null ? '--' : `$${availNum.toFixed(2)}`;
  const errorMsg = perp.errorMsg || (insufficient ? evalRes.error : '');
  const notifyPerp = () => notifyFrameworkState('perp');
  return (
    <div className="perp-okx-ticket-col flex flex-col gap-2">
      <div className="flex items-center justify-between gap-1">
        <div className="mode-pill-switch">
          <button
            type="button"
            id="perp-mode-isolated"
            className={`mode-pill-btn${marginMode !== 'cross' ? ' active' : ''}`}
            onClick={() => window.setPerpMarginMode && window.setPerpMarginMode('isolated')}
            data-i18n="perp.isolatedBtn"
          >
            {tr('perp.isolatedBtn', '逐仓')}
          </button>
          <button
            type="button"
            id="perp-mode-cross"
            className={`mode-pill-btn${marginMode === 'cross' ? ' active' : ''}`}
            onClick={() => window.setPerpMarginMode && window.setPerpMarginMode('cross')}
            data-i18n="perp.crossBtn"
          >
            {tr('perp.crossBtn', '全仓')}
          </button>
        </div>
        <span id="perp-lev-val" className="perp-okx-lev-badge mono">5x</span>
      </div>

      <input
        id="perp-leverage-slider"
        type="range"
        min="1"
        max="50"
        step="1"
        defaultValue="5"
        className="perp-slider"
        onInput={(e) => { if (window.setPerpLeverage) window.setPerpLeverage(e.currentTarget.value); notifyPerp(); }}
      />

      <div className="mode-pill-switch perp-okx-ordtype-switch" style={{ width: '100%', justifyContent: 'space-between' }}>
        <button
          type="button"
          id="perp-type-market"
          className="mode-pill-btn active flex-1"
          onClick={() => { if (window.setPerpOrderType) window.setPerpOrderType('market'); notifyPerp(); }}
          data-i18n="perp.marketBtn"
        >
          {tr('perp.marketBtn', '市价')}
        </button>
        <button
          type="button"
          id="perp-type-limit"
          className="mode-pill-btn flex-1"
          onClick={() => { if (window.setPerpOrderType) window.setPerpOrderType('limit'); notifyPerp(); }}
          data-i18n="perp.limitBtn"
        >
          {tr('perp.limitBtn', '限价')}
        </button>
        <button
          type="button"
          id="perp-type-post-only"
          className="mode-pill-btn flex-1"
          onClick={() => { if (window.setPerpOrderType) window.setPerpOrderType('post_only'); notifyPerp(); }}
          data-i18n="perp.postOnlyBtn"
        >
          {tr('perp.postOnlyBtn', '只做Maker')}
        </button>
      </div>

      <div
        id="perp-limit-price-row"
        className={`perp-okx-input-row${isMarketOrder ? ' is-market-locked' : ''}`}
      >
        <input
          id="perp-limit-price-input"
          type="number"
          step="any"
          min="0"
          disabled={isMarketOrder}
          className="perp-okx-input mono"
          data-i18n-placeholder={isMarketOrder ? 'perp.marketPricePlaceholder' : 'perp.limitPriceLabel'}
          placeholder={isMarketOrder ? tr('perp.marketPricePlaceholder', '以最优市价成交') : tr('perp.limitPriceLabel', '委托价格')}
          onInput={() => { if (window.handlePerpLimitPriceInput) window.handlePerpLimitPriceInput(); notifyPerp(); }}
        />
        <button
          type="button"
          className="perp-okx-bbo-btn"
          onClick={() => window.fillPerpBboPrice && window.fillPerpBboPrice()}
          data-i18n="perp.bboBtn"
        >
          {tr('perp.bboBtn', '最优价')}
        </button>
      </div>

      <div className="perp-okx-input-row">
        <input
          id="perp-margin-input"
          type="number"
          step="any"
          min="0"
          className="perp-okx-input mono"
          data-i18n-placeholder={isCoinUnit ? undefined : 'perp.marginInputLabel'}
          placeholder={marginInputPlaceholder}
          onInput={() => { if (window.handlePerpMarginInput) window.handlePerpMarginInput(); notifyPerp(); }}
        />
        <button
          type="button"
          id="btn-perp-input-unit"
          className="perp-okx-unit-toggle mono"
          onClick={() => { if (window.togglePerpInputUnit) window.togglePerpInputUnit(); notifyPerp(); }}
        >
          {isCoinUnit ? `${perpBaseCoin} ▾` : 'USDC ▾'}
        </button>
      </div>

      <div className="perp-okx-pct-dots" role="group" aria-label="Margin percentage">
        <div className="perp-okx-pct-track" />
        {[
          { pct: 0, label: '0%' },
          { pct: 0.25, label: '25%' },
          { pct: 0.5, label: '50%' },
          { pct: 0.75, label: '75%' },
          { pct: 0.99, label: '100%' }
        ].map((n) => (
          <button
            key={n.label}
            type="button"
            className="perp-okx-pct-node"
            data-pct={String(n.pct)}
            onClick={() => { if (window.setPerpMarginPercent) window.setPerpMarginPercent(n.pct); notifyPerp(); }}
          >
            <span className="perp-okx-pct-dot" />
            <span className="perp-okx-pct-lbl mono">{n.label}</span>
          </button>
        ))}
      </div>

      <div className="perp-okx-avail-row">
        <span className="meta-key" data-i18n="swap.balanceLabel">{tr('swap.balanceLabel', '可用')}</span>
        <div className="flex items-center gap-1">
          <span id="perp-ticket-avail" key={`avail:${availText}`} className="mono">{availText}</span>
          <button
            type="button"
            className="perp-okx-deposit-plus"
            onClick={() => window.openPerpFundingSheet && window.openPerpFundingSheet('deposit')}
            aria-label="Deposit"
          >
            ⊕
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-1" style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
        <label className="flex items-center gap-1" style={{ cursor: 'pointer' }}>
          <input
            id="perp-reduce-only-chk"
            type="checkbox"
            onChange={(e) => { if (window.togglePerpReduceOnly) window.togglePerpReduceOnly(e.currentTarget.checked); notifyPerp(); }}
          />
          <span data-i18n="perp.reduceOnlyLabel">{tr('perp.reduceOnlyLabel', '只减仓')}</span>
        </label>
        <span className="meta-key" style={{ fontSize: '10.5px' }} data-i18n="perp.tpslLabel">{tr('perp.tpslLabel', '止盈/止损')}</span>
      </div>
      <div className="perp-tpsl-wrap">
        <div id="perp-tpsl-est-tooltip" className="perp-tpsl-est-tooltip hidden" />
        <div id="perp-tpsl-drawer" className="flex gap-1">
          <input
            id="perp-tp-input"
            type="number"
            step="any"
            min="0"
            className="input-field mono flex-1"
            style={{ fontSize: '11.5px', padding: '5px 7px' }}
            data-i18n-placeholder="perp.tpPlaceholder"
            placeholder={tr('perp.tpPlaceholder', '止盈触发价')}
            onFocus={() => window.updatePerpTpSlEstimateTooltip && window.updatePerpTpSlEstimateTooltip('tp', true)}
            onInput={() => {
              if (window.evaluatePerpOrderUI) window.evaluatePerpOrderUI();
              if (window.updatePerpTpSlEstimateTooltip) window.updatePerpTpSlEstimateTooltip('tp', true);
              notifyPerp();
            }}
            onBlur={() => window.updatePerpTpSlEstimateTooltip && window.updatePerpTpSlEstimateTooltip('tp', false)}
          />
          <input
            id="perp-sl-input"
            type="number"
            step="any"
            min="0"
            className="input-field mono flex-1"
            style={{ fontSize: '11.5px', padding: '5px 7px' }}
            data-i18n-placeholder="perp.slPlaceholder"
            placeholder={tr('perp.slPlaceholder', '止损触发价')}
            onFocus={() => window.updatePerpTpSlEstimateTooltip && window.updatePerpTpSlEstimateTooltip('sl', true)}
            onInput={() => {
              if (window.evaluatePerpOrderUI) window.evaluatePerpOrderUI();
              if (window.updatePerpTpSlEstimateTooltip) window.updatePerpTpSlEstimateTooltip('sl', true);
              notifyPerp();
            }}
            onBlur={() => window.updatePerpTpSlEstimateTooltip && window.updatePerpTpSlEstimateTooltip('sl', false)}
          />
        </div>
      </div>

      <div className="perp-okx-meta-grid">
        <div className="perp-okx-meta-cell">
          <span className="meta-key" data-i18n="perp.notionalLabel">{tr('perp.notionalLabel', '名义价值')}</span>
          <span id="perp-meta-notional" key={`notional:${meta.notional}`} className="meta-val">{meta.notional}</span>
        </div>
        <div className="perp-okx-meta-cell">
          <span
            id="perp-meta-size-label"
            className="meta-key"
            data-i18n={isCoinUnit ? 'perp.requiredMarginLabel' : 'perp.sizeLabel'}
            data-i18n-dynamic="1"
          >
            {isCoinUnit ? tr('perp.requiredMarginLabel', '所需保证金') : tr('perp.sizeLabel', '委托数量')}
          </span>
          <span id="perp-meta-size" key={`size:${meta.size}`} className="meta-val">{meta.size}</span>
        </div>
        <div className="perp-okx-meta-cell">
          <span className="meta-key" data-i18n="perp.liqEstLabel">{tr('perp.liqEstLabel', '预估强平价')}</span>
          <span id="perp-meta-liq" key={`liq:${meta.liq}`} className="meta-val">{meta.liq}</span>
        </div>
        <div className="perp-okx-meta-cell">
          <span className="meta-key" data-i18n="perp.estFeeLabel">{tr('perp.estFeeLabel', '预估手续费')}</span>
          <span id="perp-meta-fee" key={`fee:${meta.fee}`} className="meta-val">{meta.fee}</span>
        </div>
      </div>

      <div id="perp-error-banner" className={`swap-error-banner${errorMsg ? '' : ' hidden'}`}>{errorMsg}</div>
      <div className="perp-okx-dual-actions">
        <button
          type="button"
          id="btn-perp-submit-long"
          className="perp-okx-btn-long"
          disabled={submitting}
          aria-disabled={blocked ? 'true' : undefined}
          style={insufficient && !submitting ? { opacity: 0.55 } : undefined}
          onClick={() => (window.submitPerpOrderWithSide
            ? window.submitPerpOrderWithSide('long')
            : (window.setPerpSide && window.setPerpSide('long'), window.executePerpOrderUI && window.executePerpOrderUI()))}
          data-i18n="perp.buyLongBtn"
        >
          {tr('perp.buyLongBtn', '买入 (做多)')}
        </button>
        <button
          type="button"
          id="btn-perp-submit-short"
          className="perp-okx-btn-short"
          disabled={submitting}
          aria-disabled={blocked ? 'true' : undefined}
          style={insufficient && !submitting ? { opacity: 0.55 } : undefined}
          onClick={() => (window.submitPerpOrderWithSide
            ? window.submitPerpOrderWithSide('short')
            : (window.setPerpSide && window.setPerpSide('short'), window.executePerpOrderUI && window.executePerpOrderUI()))}
          data-i18n="perp.sellShortBtn"
        >
          {tr('perp.sellShortBtn', '卖出 (做空)')}
        </button>
        <button
          type="button"
          id="btn-perp-submit"
          className="hidden"
          onClick={() => window.executePerpOrderUI && window.executePerpOrderUI()}
        />
      </div>
    </div>
  );
}
