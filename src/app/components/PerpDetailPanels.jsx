import { h, Fragment } from 'preact';
import { useWalletState } from '../store/useWalletStore.js';
import {
  PerpChartStage,
  defaultFormatPerpPx,
  defaultFormatCompactUsd,
  defaultFormatCandleTime
} from './PerpChartPanel.jsx';

function defaultFormatBal(val, dp = 4) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '--';
  return Number(n.toFixed(dp)).toString();
}

export { PerpMarketsSheetPanel } from './PerpTradePanelMarkets.jsx';
export { PerpOrderTicketColumn } from './PerpOrderTicketColumn.jsx';
export { PerpIntervalsSheetPanel } from './PerpIntervalsSheetPanel.jsx';
export { applyPerpFundingPanel, PERP_FUNDING_PANEL_KEY } from './PerpFundingPanel.jsx';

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
    // 与「可用」行同精度（资产精度上限 6 位，去尾零）：4 位会把 2.287094 显示成 2.2871，看起来像少填了零头。
    const availDecimals = Math.max(0, Math.min(6, Math.floor(Number(e.decimals) || 6)));
    const rawAvail = String(formatBal(e.balance, availDecimals));
    const availText = rawAvail.includes('.') ? rawAvail.replace(/0+$/, '').replace(/\.$/, '') : rawAvail;
    return (
      <option key={e.key} value={e.key} selected={selectedValue ? e.key === selectedValue : undefined}>
        {`${e.symbol} · ${chainDisplay} (${availText})`}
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
