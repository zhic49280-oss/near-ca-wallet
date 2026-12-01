import { h } from 'preact';
import { useI18n, useWalletState } from '../store/useWalletStore.js';
import { usePerpFavorites } from '../store/usePerpFavorites.js';
import { filterAndSortPerpMarketSheet } from '../../domain/perps/markets.mjs';
import { formatPerpPx as domainFormatPerpPx, formatPerpVolumeUsd } from '../../domain/perps/format.mjs';
import { TokenIconBadge } from './TokenIconBadge.jsx';
import { EmptyState } from './ui/EmptyState.jsx';

function defaultFormatPerpPx(px) {
  const n = Number(px);
  if (!Number.isFinite(n) || n <= 0) return '--';
  if (n >= 1000) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (n >= 1) return n.toFixed(4);
  return n.toFixed(6);
}

function defaultFormatBal(val, dp = 4) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '--';
  return Number(n.toFixed(dp)).toString();
}

function defaultFormatCompactUsd(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return '--';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

const PERP_DATE_ONLY_INTERVALS = new Set(['1d', '3d', '1w', '1M']);
const PERP_ALL_INTERVALS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '12h', '1d', '3d', '1w', '1M'];
const PERP_DEFAULT_PINNED = ['5m', '15m', '1h', '4h', '1d'];
const PERP_IV_ZH_MAP = {
  '1m': '1分', '3m': '3分', '5m': '5分', '15m': '15分', '30m': '30分',
  '1h': '1时', '2h': '2时', '4h': '4时', '8h': '8时', '12h': '12时',
  '1d': '1日', '3d': '3日', '1w': '1周', '1M': '1月'
};

function defaultFormatCandleTime(ts, interval = null) {
  if (!Number.isFinite(ts) || ts <= 1e9) return '';
  const d = new Date(ts);
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  if (interval && PERP_DATE_ONLY_INTERVALS.has(String(interval))) {
    return `${yyyy}/${mm}/${dd}`;
  }
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}/${mm}/${dd} ${hh}:${mi}`;
}

const PERP_SHEET_PINNED_COINS = ['BTC', 'ETH', 'SOL', 'NEAR', 'HYPE'];

/** 合约名 → 展示币对（HIP-3 形如 `dex:BASE` 只取基础币），与旧分片 formatPerpDisplayPair 同源规则。 */
function perpSheetPairLabel(coin) {
  const s = String(coin || '').trim();
  const base = s.includes(':') ? s.split(':').slice(1).join(':') : s;
  return base ? `${base}-USDC` : '--';
}

/** HIP-3 市场名 → DEX 角标（`xyz:CRCL` → `xyz`）。 */
function perpSheetDexTag(coin) {
  const s = String(coin || '').trim();
  const idx = s.indexOf(':');
  return idx > 0 ? s.slice(0, idx) : '';
}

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
  const formatPx = typeof props.formatPerpPx === 'function' ? props.formatPerpPx : domainFormatPerpPx;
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
        const pairLabel = m.pair || m.pairLabel || perpSheetPairLabel(coin);
        const dexTag = m.dexTag || (m.dex ? String(m.dex).toUpperCase() : perpSheetDexTag(coin));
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

export function PerpChartHudPanel({
  candles = [],
  selectedIdx = null,
  dockSide: dockSideProp,
  isEn: isEnProp,
  interval: intervalProp,
  formatPerpPx = defaultFormatPerpPx,
  formatBal = defaultFormatBal,
  formatCompactUsd = defaultFormatCompactUsd,
  formatPerpCandleTime = defaultFormatCandleTime
}) {
  const st = useWalletState(['perp', 'lang']);
  const isEn = typeof isEnProp === 'boolean' ? isEnProp : Boolean(st && st.lang === 'en');
  const interval = intervalProp || (st && st.perp && st.perp.chartInterval) || '15m';
  const list = Array.isArray(candles) ? candles : [];

  if (!Number.isInteger(selectedIdx) || selectedIdx < 0 || selectedIdx >= list.length) {
    return null;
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
  );
}

/** 交易页下单区（左 57% 订单票）：逐仓/全仓、杠杆滑块、市价/限价/只做Maker、限价与保证金、单位切换、保证金圆点、
 *  只减仓、TP/SL、名义价值/数量/强平/手续费预估与双色下单按钮；class/data-* 属性与文案 key 与原内联标记逐字一致。 */
export function PerpOrderTicketColumn({
  tr,
  marginMode = 'isolated',
  isCoinUnit = false,
  isMarketOrder = true,
  perpBaseCoin = 'BTC',
  marginInputPlaceholder = ''
}) {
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
                onInput={(e) => window.setPerpLeverage && window.setPerpLeverage(e.currentTarget.value)}
              />

              <div className="mode-pill-switch perp-okx-ordtype-switch" style={{ width: '100%', justifyContent: 'space-between' }}>
                <button
                  type="button"
                  id="perp-type-market"
                  className="mode-pill-btn active flex-1"
                  onClick={() => window.setPerpOrderType && window.setPerpOrderType('market')}
                  data-i18n="perp.marketBtn"
                >
                  {tr('perp.marketBtn', '市价')}
                </button>
                <button
                  type="button"
                  id="perp-type-limit"
                  className="mode-pill-btn flex-1"
                  onClick={() => window.setPerpOrderType && window.setPerpOrderType('limit')}
                  data-i18n="perp.limitBtn"
                >
                  {tr('perp.limitBtn', '限价')}
                </button>
                <button
                  type="button"
                  id="perp-type-post-only"
                  className="mode-pill-btn flex-1"
                  onClick={() => window.setPerpOrderType && window.setPerpOrderType('post_only')}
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
                  onInput={() => window.handlePerpLimitPriceInput && window.handlePerpLimitPriceInput()}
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
                  onInput={() => window.handlePerpMarginInput && window.handlePerpMarginInput()}
                />
                <button
                  type="button"
                  id="btn-perp-input-unit"
                  className="perp-okx-unit-toggle mono"
                  onClick={() => window.togglePerpInputUnit && window.togglePerpInputUnit()}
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
                    onClick={() => window.setPerpMarginPercent && window.setPerpMarginPercent(n.pct)}
                  >
                    <span className="perp-okx-pct-dot" />
                    <span className="perp-okx-pct-lbl mono">{n.label}</span>
                  </button>
                ))}
              </div>

              <div className="perp-okx-avail-row">
                <span className="meta-key" data-i18n="swap.balanceLabel">{tr('swap.balanceLabel', '可用')}</span>
                <div className="flex items-center gap-1">
                  <span id="perp-ticket-avail" className="mono">--</span>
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
                    onChange={(e) => window.togglePerpReduceOnly && window.togglePerpReduceOnly(e.currentTarget.checked)}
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
                    }}
                    onBlur={() => window.updatePerpTpSlEstimateTooltip && window.updatePerpTpSlEstimateTooltip('sl', false)}
                  />
                </div>
              </div>

              <div className="perp-okx-meta-grid">
                <div className="perp-okx-meta-cell">
                  <span className="meta-key" data-i18n="perp.notionalLabel">{tr('perp.notionalLabel', '名义价值')}</span>
                  <span id="perp-meta-notional" className="meta-val">--</span>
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
                  <span id="perp-meta-size" className="meta-val">--</span>
                </div>
                <div className="perp-okx-meta-cell">
                  <span className="meta-key" data-i18n="perp.liqEstLabel">{tr('perp.liqEstLabel', '预估强平价')}</span>
                  <span id="perp-meta-liq" className="meta-val">--</span>
                </div>
                <div className="perp-okx-meta-cell">
                  <span className="meta-key" data-i18n="perp.estFeeLabel">{tr('perp.estFeeLabel', '预估手续费')}</span>
                  <span id="perp-meta-fee" className="meta-val">--</span>
                </div>
              </div>

              <div id="perp-error-banner" className="swap-error-banner hidden"></div>
              <div className="perp-okx-dual-actions">
                <button
                  type="button"
                  id="btn-perp-submit-long"
                  className="perp-okx-btn-long"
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
