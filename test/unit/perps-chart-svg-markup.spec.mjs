import { describe, expect, it } from 'vitest';
import {
  PERP_SVG_STYLES,
  formatPerpSvgCoord,
  escapePerpSvgText,
  buildPerpSvgLegendParts,
  buildPerpSvgGridParts,
  buildPerpSvgAxisParts,
  buildPerpSvgBarParts,
  buildPerpSvgMaParts,
  buildPerpSvgExtremePinPart,
  buildPerpSvgMarkParts,
  buildPerpSvgCrosshairPart,
  buildPerpSvgHitParts,
  buildPerpSvgRootAttrs,
  buildPerpSvgFragments,
  serializePerpSvgMarkup,
  buildPerpCrosshairOverlayAttrs
} from '../../src/domain/perps/chart-svg-markup.mjs';
import { buildPerpSvgScene, buildPerpCrosshairLayout } from '../../src/domain/perps/chart-svg-scene.mjs';

const candle = (i, base = 100) => ({
  t: 1_700_000_000_000 + i * 900_000,
  o: base + i,
  h: base + i + 5,
  l: base + i - 5,
  c: base + i + 1,
  v: 10 + i
});

const CLOCK_CANDLES = [
  { t: new Date(2026, 10, 14, 12, 0).getTime(), o: 100, h: 110, l: 95, c: 105, v: 10 },
  { t: new Date(2026, 10, 14, 12, 15).getTime(), o: 105, h: 120, l: 100, c: 100, v: 20 }
];

describe('perps SVG markup primitives (known answer)', () => {
  it('formats SVG coordinates to one decimal, matching the legacy toFixed(1) output', () => {
    expect(formatPerpSvgCoord(18)).toBe('18.0');
    expect(formatPerpSvgCoord(354)).toBe('354.0');
    expect(formatPerpSvgCoord(93.46)).toBe('93.5');
    expect(formatPerpSvgCoord(125.2499)).toBe('125.2');
    expect(formatPerpSvgCoord(-1.04)).toBe('-1.0');
  });

  it('escapes SVG text exactly like the legacy escapeHtml (order and entities)', () => {
    expect(escapePerpSvgText(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
    expect(escapePerpSvgText(null)).toBe('');
    expect(escapePerpSvgText(undefined)).toBe('');
    expect(escapePerpSvgText(0)).toBe('0');
  });

  it('renders the MA legend with the shared legend style table', () => {
    expect(buildPerpSvgLegendParts([{ x: 6, y: 11, color: '#f59e0b', text: 'MA5:105.50' }])).toEqual([
      '<text x="6" y="11" fill="#f59e0b" font-size="8.2" font-weight="600" font-family="ui-monospace, monospace">MA5:105.50</text>'
    ]);
  });

  it('renders price grid lines with one-decimal y coordinates', () => {
    expect(buildPerpSvgGridParts([{ x1: 6, x2: 354, y: 18 }])).toEqual([
      '<line x1="6" y1="18.0" x2="354.0" y2="18.0" stroke="rgba(255,255,255,0.06)" stroke-dasharray="2 3" stroke-width="0.7" />'
    ]);
  });

  it('renders a time grid line plus axis label, and skips the label when text is empty', () => {
    const [withLabel] = buildPerpSvgAxisParts([{ x: 62.4, align: 'middle', label: '11/14 12:00' }]);
    expect(withLabel).toBe(
      '<line x1="62.4" y1="18" x2="62.4" y2="196" stroke="rgba(255,255,255,0.05)" stroke-dasharray="2 3" stroke-width="0.7" />' +
      '<text x="62.4" y="209" text-anchor="middle" fill="rgba(148,163,184,0.75)" font-size="8.0" font-family="ui-monospace, monospace">11/14 12:00</text>'
    );
    const [noLabel] = buildPerpSvgAxisParts([{ x: 100, align: 'end', label: '' }]);
    expect(noLabel.includes('<text')).toBe(false);
    expect(noLabel.includes('x2="100.0"')).toBe(true);
  });

  it('renders a candle body + wick + volume histogram with known coordinates', () => {
    const bar = {
      xCenter: 93,
      xLeft: 39.06,
      width: 107.88,
      color: '#00ec97',
      yHigh: 71.6,
      yLow: 152,
      bodyTop: 98.4,
      bodyHeight: 26.8,
      volume: { y: 178, height: 18 }
    };
    expect(buildPerpSvgBarParts([bar])).toEqual([
      '<line x1="93.0" y1="71.6" x2="93.0" y2="152.0" stroke="#00ec97" stroke-width="1" />' +
      '<rect x="39.1" y="98.4" width="107.9" height="26.8" fill="#00ec97" rx="0.8" />' +
      '<rect x="39.1" y="178.0" width="107.9" height="18.0" fill="#00ec97" fill-opacity="0.45" rx="0.6" />'
    ]);
    const noVol = buildPerpSvgBarParts([{ ...bar, volume: null }])[0];
    expect(noVol.includes('fill-opacity')).toBe(false);
  });

  it('renders MA polylines from the style table (stroke width 1.15, round joins)', () => {
    expect(buildPerpSvgMaParts([{ color: '#f59e0b', points: [{ x: 93, y: 98.4 }, { x: 267, y: 125.24 }] }])).toEqual([
      '<polyline fill="none" stroke="#f59e0b" stroke-width="1.15" stroke-linejoin="round" stroke-linecap="round" points="93.0,98.4 267.0,125.2" />'
    ]);
  });

  it('renders extreme price pins with escaped text and anchor alignment', () => {
    expect(buildPerpSvgExtremePinPart({ x: 93.46, y: 26, align: 'start', text: '← 120.00' })).toBe(
      '<text x="93.5" y="26.0" text-anchor="start" fill="#e2e8f0" font-size="8.5" font-weight="600" font-family="ui-monospace, monospace">← 120.00</text>'
    );
    expect(buildPerpSvgExtremePinPart(null)).toBe('');
  });

  it('renders the zone separator and the mark-price dashed line only when a mark exists', () => {
    expect(buildPerpSvgMarkParts({ zoneSeparator: { x2: 354 }, markLine: null })).toEqual([
      '<line x1="6" y1="156" x2="354.0" y2="156" stroke="rgba(255,255,255,0.06)" stroke-width="0.8" />'
    ]);
    expect(buildPerpSvgMarkParts({ zoneSeparator: { x2: 354 }, markLine: { y: 71.6, x2: 354 } })).toEqual([
      '<line x1="6" y1="156" x2="354.0" y2="156" stroke="rgba(255,255,255,0.06)" stroke-width="0.8" />',
      '<line x1="6" y1="71.6" x2="354.0" y2="71.6" stroke="#00ec97" stroke-dasharray="3 2" stroke-width="0.95" stroke-opacity="0.85" />'
    ]);
  });

  it('renders the crosshair group with time/price bubble text, and nothing during overscan', () => {
    const crosshair = {
      visible: true,
      x: 93,
      y: 98.4,
      yTop: 18,
      yBottom: 196,
      timeText: '11/14 12:00',
      priceText: '105.00',
      xPill: { x: 64, y: 198, width: 58, height: 14, textX: 93, textY: 208 },
      yPill: { x: 292, y: 91.4, width: 62, height: 14, textX: 323, textY: 101.4 }
    };
    const html = buildPerpSvgCrosshairPart({ overscanStyle: null, crosshair });
    expect(html.startsWith('<g id="perp-chart-crosshair" class="perp-chart-crosshair" display="inline" style="display:inline;">')).toBe(true);
    expect(html.includes('data-ch="v" x1="93.0" y1="18" x2="93.0" y2="196"')).toBe(true);
    expect(html.includes('data-ch="h" x1="6" y1="98.4" x2="354" y2="98.4"')).toBe(true);
    expect(html.includes('<circle data-ch="dot" cx="93.0" cy="98.4" r="3"')).toBe(true);
    expect(html.includes('data-ch="xpill-bg" x="64.0" y="198" width="58" height="14"')).toBe(true);
    expect(html.includes('>11/14 12:00</text>')).toBe(true);
    expect(html.includes('data-ch="ypill-txt" x="323" y="101.4"')).toBe(true);
    expect(html.includes('>105.00</text>')).toBe(true);
    expect(html.endsWith('</g>')).toBe(true);

    const hidden = buildPerpSvgCrosshairPart({ overscanStyle: null, crosshair: { ...crosshair, visible: false } });
    expect(hidden.includes('display="none" style="display:none;"')).toBe(true);

    expect(buildPerpSvgCrosshairPart({ overscanStyle: { widthPct: 102, marginLeftPct: 1 }, crosshair })).toBe('');
  });

  it('renders transparent hit targets with candle index and event action', () => {
    expect(buildPerpSvgHitParts([{ x: 6, width: 174, height: 216, idx: 0 }])).toEqual([
      '<rect x="6.0" y="0" width="174.0" height="216" fill="transparent" pointer-events="all" class="perp-candle-hit" data-action="inspect-perp-candle" data-candle-idx="0" />'
    ]);
  });

  it('builds root attrs for normal and overscan (percent style) viewports', () => {
    expect(buildPerpSvgRootAttrs({ width: 360, height: 216, overscanStyle: null })).toEqual({
      viewBox: '0 0 360 216',
      preserveAspectRatio: 'xMidYMin meet',
      className: 'perp-chart-svg',
      style: ''
    });
    const overscan = buildPerpSvgRootAttrs({
      width: 360,
      height: 216,
      viewBoxWidth: 369.6,
      overscanStyle: { widthPct: 102.66666666666667, marginLeftPct: 7.5 }
    });
    expect(overscan.viewBox).toBe('0 0 369.6 216');
    expect(overscan.style).toBe('width:102.6667%;max-width:none;height:100%;margin-left:-7.5000%;');
  });
});

describe('perps SVG markup composition', () => {
  it('serializePerpSvgMarkup equals the joined fragments (old layer assembles the same bytes)', () => {
    const scene = buildPerpSvgScene({ candles: CLOCK_CANDLES, market: { markPx: 118 }, selectedIdx: 1 });
    expect(scene.empty).toBe(false);
    const f = buildPerpSvgFragments(scene);
    const joined = f.openTag + f.parts.join('') + f.closeTag;
    expect(serializePerpSvgMarkup(scene)).toBe(joined);
    expect(joined.startsWith('<svg viewBox="0 0 360 216" preserveAspectRatio="xMidYMin meet" class="perp-chart-svg">')).toBe(true);
    expect(joined.endsWith('</svg>')).toBe(true);
  });

  it('serializes every layer in the legacy order: legend, grid, axis, candles, MA, pins, mark, crosshair, hits', () => {
    const scene = buildPerpSvgScene({ candles: CLOCK_CANDLES, market: { markPx: 118 }, selectedIdx: 1 });
    const html = serializePerpSvgMarkup(scene);
    const order = [
      'MA5:',
      'rgba(255,255,255,0.06)" stroke-dasharray="2 3"',
      '<line x1="93.0" y1="18" x2="93.0" y2="196"',
      'fill-opacity="0.45"',
      '<polyline fill="none"',
      '#e2e8f0',
      'stroke-dasharray="3 2"',
      'id="perp-chart-crosshair"',
      'data-candle-idx="0"'
    ].map((needle) => html.indexOf(needle));
    expect(order.every((idx) => idx >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('omits crosshair + hit targets during overscan while widening the viewBox', () => {
    const candles = Array.from({ length: 120 }, (_, i) => candle(i));
    const scene = buildPerpSvgScene({
      candles,
      visibleCount: 48,
      offsetFromEnd: 30,
      renderOpts: { interactive: true, overscan: 24 }
    });
    const html = serializePerpSvgMarkup(scene);
    expect(html.includes('id="perp-chart-crosshair"')).toBe(false);
    expect(html.includes('perp-candle-hit')).toBe(false);
    expect(html.includes('style="width:')).toBe(true);
    expect(html.includes('max-width:none;height:100%;margin-left:-')).toBe(true);
  });
});

describe('perps crosshair overlay attrs (incremental update path)', () => {
  it('returns formatted attribute objects whose values match the serialized crosshair group', () => {
    const layout = buildPerpCrosshairLayout({
      candles: CLOCK_CANDLES,
      visibleCount: 48,
      offsetFromEnd: 0,
      selectedIdx: 1,
      interval: '15m'
    });
    expect(layout.visible).toBe(true);
    const overlay = buildPerpCrosshairOverlayAttrs(layout);
    expect(overlay.visible).toBe(true);
    expect(overlay.display).toBe('inline');
    expect(overlay.parts.map((p) => p.key)).toEqual(['v', 'h', 'dot', 'xpill-bg', 'xpill-txt', 'ypill-bg', 'ypill-txt']);

    // 与整组序列化逐字段对齐：同一个十字线，增量 setAttribute 与首帧 SVG 不可能错位。
    const scene = buildPerpSvgScene({ candles: CLOCK_CANDLES, market: { markPx: 118 }, selectedIdx: 1 });
    const html = serializePerpSvgMarkup(scene);
    for (const part of overlay.parts) {
      const tagRe = new RegExp(`<[a-z]+ data-ch="${part.key}"([^>]*)>`);
      const m = html.match(tagRe);
      expect(m, `serialized crosshair must contain data-ch="${part.key}"`).toBeTruthy();
      const serialized = {};
      for (const attr of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) serialized[attr[1]] = attr[2];
      for (const [key, value] of Object.entries(part.attrs)) {
        expect(serialized[key], `data-ch="${part.key}" ${key}`).toBe(String(value));
      }
    }
    const xText = overlay.parts.find((p) => p.key === 'xpill-txt');
    const yText = overlay.parts.find((p) => p.key === 'ypill-txt');
    expect(xText.text).toBe('2026/11/14 12:15');
    expect(yText.text).toBe('100.00');
    expect(html.includes(`>${xText.text}</text>`)).toBe(true);
    expect(html.includes(`>${yText.text}</text>`)).toBe(true);
  });

  it('reports invisible layouts without emitting any parts', () => {
    expect(buildPerpCrosshairOverlayAttrs({ visible: false })).toEqual({ visible: false, parts: [] });
    expect(buildPerpCrosshairOverlayAttrs(null)).toEqual({ visible: false, parts: [] });
    const outOfRange = buildPerpCrosshairLayout({ candles: CLOCK_CANDLES, visibleCount: 48, offsetFromEnd: 0, selectedIdx: 9 });
    expect(buildPerpCrosshairOverlayAttrs(outOfRange).visible).toBe(false);
  });

  it('keeps the un-formatted y/width fields raw (matching legacy setAttribute output)', () => {
    const layout = {
      visible: true,
      vLine: { x1: 93.04, x2: 93.04, y1: 18, y2: 196 },
      hLine: { x1: 6, x2: 354, y1: 98.44, y2: 98.44 },
      dot: { cx: 93.04, cy: 98.44 },
      xPillBg: { x: 64.04, y: 198, width: 58 },
      xPillText: { x: 93.04, y: 208 },
      yPillBg: { y: 91.44 },
      yPillText: { y: 101.44 },
      timeText: 'T',
      priceText: 'P'
    };
    const parts = buildPerpCrosshairOverlayAttrs(layout).parts;
    expect(parts[0].attrs).toEqual({ x1: '93.0', x2: '93.0', y1: 18, y2: 196 });
    expect(parts[1].attrs).toEqual({ x1: 6, x2: 354, y1: '98.4', y2: '98.4' });
    expect(parts[3].attrs).toEqual({ x: '64.0', y: 198, width: 58 });
    expect(parts[5].attrs).toEqual({ y: '91.4' });
    expect(parts[6].attrs).toEqual({ y: '101.4' });
  });

  it('exposes the shared style table values used by every template', () => {
    expect(PERP_SVG_STYLES.maLine.strokeWidth).toBe('1.15');
    expect(PERP_SVG_STYLES.crosshair.stroke).toBe('#38bdf8');
    expect(PERP_SVG_STYLES.hitTarget.action).toBe('inspect-perp-candle');
  });
});
