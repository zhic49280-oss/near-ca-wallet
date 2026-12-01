import { h, Fragment } from 'preact';
import { useI18n, useWalletState, notifyFrameworkState } from '../store/useWalletStore.js';
import {
  PerpChartStage,
  defaultFormatPerpPx,
  defaultFormatCompactUsd,
  defaultFormatCandleTime
} from './PerpChartPanel.jsx';
import { formatPerpPx as domainFormatPerpPx } from '../../domain/perps/format.mjs';
import { buildPerpOrderMetaView } from '../../domain/perps/view-model.mjs';

function defaultFormatBal(val, dp = 4) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '--';
  return Number(n.toFixed(dp)).toString();
}

const PERP_ALL_INTERVALS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '12h', '1d', '3d', '1w', '1M'];
const PERP_DEFAULT_PINNED = ['5m', '15m', '1h', '4h', '1d'];
const PERP_IV_ZH_MAP = {
  '1m': '1分', '3m': '3分', '5m': '5分', '15m': '15分', '30m': '30分',
  '1h': '1时', '2h': '2时', '4h': '4时', '8h': '8时', '12h': '12时',
  '1d': '1日', '3d': '3日', '1w': '1周', '1M': '1月'
};

export { PerpMarketsSheetPanel } from './PerpTradePanelMarkets.jsx';

export function PerpFundingInfoPanel({
  entries = [],
  selectedValue = '',
  formatBal = defaultFormatBal
}) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length === 0) return null;
  const cleanLabel = (e) => String(e.chainLabel || e.blockchain || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  const counts = {};
  for (const e of list) {
    const k = `${e.symbol}::${cleanLabel(e)}`;
    counts[k] = (counts[k] || 0) + 1;
  }
  return list.map((e) => {
    const baseChain = cleanLabel(e);
    const dup = counts[`${e.symbol}::${baseChain}`] > 1;
    const chainDisplay = dup && e.chainLabel ? e.chainLabel : baseChain;
    return (
      <option key={e.key} value={e.key} selected={selectedValue ? e.key === selectedValue : undefined}>
        {`${e.symbol} · ${chainDisplay} (${formatBal(e.balance, 4)})`}
      </option>
    );
  });
}

/**
 * K 线十字线信息栏（HUD）。内容、行顺序、class 与 data-* 全由 Preact 渲染；
 * 画布容器 `<canvas class="perp-chart-canvas">` 同样由这里 portal 到 `#perp-chart-svg`，
 * 保证整块 K 线卡片只有一个绘图容器（旧分片不再 createElement/appendChild 第二份）。
 */
export function PerpChartHudPanel({
  candles = [],
  selectedIdx = null,
  dockSide: dockSideProp,
  isEn: isEnProp,
  interval: intervalProp,
  formatPerpPx = defaultFormatPerpPx,
  formatBal = defaultFormatBal,
  formatCompactUsd = defaultFormatCompactUsd,
  formatPerpCandleTime = defaultFormatCandleTime,
  onStageReady = null
}) {
  const st = useWalletState(['perp', 'lang']);
  const isEn = typeof isEnProp === 'boolean' ? isEnProp : Boolean(st && st.lang === 'en');
  const interval = intervalProp || (st && st.perp && st.perp.chartInterval) || '15m';
  const list = Array.isArray(candles) ? candles : [];
  // 画布容器常驻渲染（未选中蜡烛时 HUD 为 null，但图表容器必须一直在）。
  const chartStage = <PerpChartStage onReady={onStageReady} />;

  if (!Number.isInteger(selectedIdx) || selectedIdx < 0 || selectedIdx >= list.length) {
    return chartStage;
  }

  const c = list[selectedIdx];
  const dockSide = dockSideProp === 'left' || dockSideProp === 'right'
    ? dockSideProp
    : (selectedIdx < list.length / 2 ? 'right' : 'left');

  const open = Number(c.o);
  const high = Number(c.h);
  const low = Number(c.l);
  const close = Number(c.c);
  const hasOC = Number.isFinite(open) && Number.isFinite(close);
  const diff = hasOC ? close - open : null;
  const pct = hasOC && open > 0 ? (diff / open) * 100 : null;
  const amp = Number.isFinite(high) && Number.isFinite(low) && Number.isFinite(open) && open > 0
    ? ((high - low) / open) * 100
    : null;
  const dirCls = diff !== null ? (diff >= 0 ? 'text-emerald' : 'text-rose') : '';

  const diffStr = diff === null
    ? '--'
    : (diff === 0 ? '0.00' : `${diff > 0 ? '+' : '-'}${formatPerpPx(Math.abs(diff))}`);
  const pctStr = pct === null ? '--' : `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
  const ampStr = amp === null ? '--' : `${amp.toFixed(2)}%`;
  const volQty = Number.isFinite(Number(c.v)) && Number(c.v) > 0 ? formatBal(c.v, 2) : '--';
  const turnover = Number.isFinite(Number(c.v)) && Number(c.v) > 0 && Number.isFinite(close) && close > 0
    ? formatCompactUsd(Number(c.v) * close)
    : '--';

  const rows = [
    { k: 'time', label: isEn ? 'Time' : '时间', val: formatPerpCandleTime(c.t, interval) || `#${selectedIdx + 1}` },
    { k: 'open', label: isEn ? 'Open' : '开盘', val: formatPerpPx(c.o) },
    { k: 'high', label: isEn ? 'High' : '最高', val: formatPerpPx(c.h) },
    { k: 'low', label: isEn ? 'Low' : '最低', val: formatPerpPx(c.l) },
    { k: 'close', label: isEn ? 'Close' : '收盘', val: formatPerpPx(c.c) },
    { k: 'chg', label: isEn ? 'Change' : '涨跌额', val: diffStr, cls: dirCls },
    { k: 'chgPct', label: isEn ? 'Change %' : '涨跌幅', val: pctStr, cls: dirCls },
    { k: 'amp', label: isEn ? 'Amplitude' : '振幅', val: ampStr },
    { k: 'vol', label: isEn ? 'Volume' : '成交量', val: volQty },
    { k: 'turnover', label: isEn ? 'Turnover' : '成交额', val: turnover }
  ];

  return (
    <Fragment>
      {chartStage}
      <div class={`perp-okx-hud-float is-dock-${dockSide}`}>
        {rows.map((r) => (
          <div
            key={r.k}
            class="perp-okx-hud-row"
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}
          >
            <span class="perp-okx-hud-lbl">{r.label}</span>
            <span
              class={`perp-okx-hud-val tabular-nums ${r.cls || ''}`}
              style={{ fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}
            >
              {r.val}
            </span>
          </div>
        ))}
      </div>
    </Fragment>
  );
}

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
  // 票面元数据/按钮禁用态与下单执行共用同一个 Legacy 评估器（evaluatePerpOrderState），
  // 保证「显示的数量/名义/手续费」与「真正提交的 sizeNum」永远一致（无第二套报价）。
  const evalRes = (typeof window !== 'undefined' && typeof window.evaluatePerpOrderState === 'function')
    ? window.evaluatePerpOrderState()
    : null;
  const account = perp.account || null;
  const availNum = account ? Number(account.availableMargin || 0) : null;
  const marginNeeded = evalRes && evalRes.marginNeeded !== undefined ? evalRes.marginNeeded : null;
  const reduceOnly = Boolean(perp.reduceOnly);
  const submitting = Boolean(perp.submitting);
  // 余额不足真实禁用：仅在「已填数量且所需保证金 > 可用保证金」时禁用（空输入仍可点击并给出可见提示）。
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
export function PerpIntervalsSheetPanel() {
  const st = useWalletState(['perp', 'lang']);
  const { tr } = useI18n();
  const activeIv = (st && st.perp && st.perp.chartInterval) || '15m';
  const rawPinned = (st && st.perp && Array.isArray(st.perp.pinnedIntervals)) ? st.perp.pinnedIntervals : PERP_DEFAULT_PINNED;
  const pinned = rawPinned.filter((x) => PERP_ALL_INTERVALS.includes(x)).slice(0, 5);
  const pinnedList = pinned.length ? pinned : PERP_DEFAULT_PINNED;
  const pinnedSet = new Set(pinnedList);
  const editing = Boolean(st && st.perp && st.perp.editingIntervals);
  const labelOf = (iv) => tr(`perp.iv${iv}`, PERP_IV_ZH_MAP[iv] || iv);

  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-col gap-2">
        <div class="flex items-center justify-between">
          <span class="meta-key" style={{ fontSize: '12px', fontWeight: 600 }} data-i18n="perp.ivPrefsTitle">
            {tr('perp.ivPrefsTitle', '常用周期')}
          </span>
          <button
            type="button"
            id="btn-perp-iv-edit"
            class={`btn-ghost-sm${editing ? ' text-emerald' : ''}`}
            onClick={() => window.togglePerpIntervalEditMode && window.togglePerpIntervalEditMode()}
            data-i18n={editing ? 'perp.ivDone' : 'perp.ivEdit'}
          >
            {editing ? tr('perp.ivDone', '完成') : tr('perp.ivEdit', '编辑')}
          </button>
        </div>
        <div class="perp-iv-grid">
          {pinnedList.map((iv) => (
            <button
              key={`pin-${iv}`}
              type="button"
              class={`perp-iv-tile${!editing && activeIv === iv ? ' active' : ''}${editing ? ' is-pinned' : ''}`}
              data-iv-pick={iv}
              onClick={() => window.handlePerpIntervalPick && window.handlePerpIntervalPick(iv)}
            >
              <span>{labelOf(iv)}</span>
              {editing ? <span class="perp-iv-badge">×</span> : null}
            </button>
          ))}
        </div>
      </div>

      <div class="flex flex-col gap-2">
        <span class="meta-key" style={{ fontSize: '12px', fontWeight: 600 }} data-i18n="perp.ivAllTitle">
          {tr('perp.ivAllTitle', '全部周期')}
        </span>
        <div class="perp-iv-grid">
          {PERP_ALL_INTERVALS.map((iv) => {
            const isPinned = pinnedSet.has(iv);
            return (
              <button
                key={`all-${iv}`}
                type="button"
                class={`perp-iv-tile${!editing && activeIv === iv ? ' active' : ''}${editing && isPinned ? ' is-pinned' : ''}`}
                data-iv-pick={iv}
                onClick={() => window.handlePerpIntervalPick && window.handlePerpIntervalPick(iv)}
              >
                <span>{labelOf(iv)}</span>
                {editing ? <span class="perp-iv-badge">{isPinned ? '✓' : '+'}</span> : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// 资金 sheet 面板（PerpFundingPanel.jsx）进入模块图：本文件已由 main.jsx 与 ToolsAndChainSheets.jsx 引用，
// 这里只做 re-export（面板自身在 window 上发布 __NEARCA_PERP_FUNDING_PANEL__ 供旧分片 164 推视图模型）。
export { applyPerpFundingPanel, PERP_FUNDING_PANEL_KEY } from './PerpFundingPanel.jsx';
