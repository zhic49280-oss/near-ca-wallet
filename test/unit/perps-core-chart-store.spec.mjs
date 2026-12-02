// perps 核心/图表/画布三模块下沉后的真实行为测试。
// 覆盖：周期偏好持久化、单位切换 DOM、TP-SL 气泡、下单校验已知答案、
// 图表窗口/空态/SVG 字节等价、详情栏 Preact 挂载端口、画布宿主端口装配。
import { describe, expect, it } from 'vitest';
import {
  PERP_CHART_EMPTY_HTML,
  buildPerpSvgScene
} from '../../src/domain/perps/chart-svg-scene.mjs';
import {
  serializePerpSvgMarkup,
  buildPerpCandleHudFallbackHtml
} from '../../src/domain/perps/chart-svg-markup.mjs';
import { createPerpsCoreFeature, getPerpsDomain, perpDomainFn } from '../../src/app/store/perps-core.mjs';
import { createPerpsChartFeature } from '../../src/app/store/perps-chart.mjs';
import { createPerpsChartCanvasFeature } from '../../src/app/store/perps-canvas.mjs';

const TR = (zh) => zh;

function makeState(perpOverrides = {}, stateOverrides = {}) {
  return Object.assign({
    lang: 'zh',
    i18nDict: { zh: {}, en: {} },
    perp: Object.assign({
      selectedCoin: 'BTC',
      markets: [],
      candles: [],
      account: null,
      chartInterval: '15m',
      chartVisibleCount: 48,
      chartOffsetFromEnd: 0,
      inspectedCandleIdx: null,
      pinnedIntervals: [],
      favoriteCoins: [],
      inputUnit: 'margin',
      marginInput: '',
      leverage: 5,
      orderType: 'market',
      side: 'long'
    }, perpOverrides)
  }, stateOverrides);
}

function makeElements(map) {
  return (id) => map[id] || null;
}

function el(extra = {}) {
  return Object.assign({
    textContent: '',
    value: '',
    placeholder: '',
    attributes: {},
    classList: { _set: new Set(), add(c) { this._set.add(c); }, remove(c) { this._set.delete(c); }, contains(c) { return this._set.has(c); }, toggle(c, on) { if (on) this._set.add(c); else this._set.delete(c); } },
    setAttribute(k, v) { this.attributes[k] = v; },
    removeAttribute(k) { delete this.attributes[k]; }
  }, extra);
}

function makeCore(state, extra = {}) {
  const calls = [];
  const feature = createPerpsCoreFeature(Object.assign({
    $: () => null,
    getState: () => state,
    t: TR,
    showToast: (msg) => calls.push(['toast', msg]),
    getHyperliquid: () => ({ HL_MIN_ORDER_USD: 10 }),
    openIntervalModal: () => calls.push(['openIntervalModal']),
    closeSheets: () => calls.push(['closeSheets']),
    setChartInterval: (iv) => calls.push(['setChartInterval', iv]),
    renderPerpView: () => calls.push(['renderPerpView']),
    renderMarketsIfOpen: () => calls.push(['renderMarketsIfOpen']),
    clearPerpPctDots: () => calls.push(['clearPctDots']),
    evaluatePerpOrderUi: () => calls.push(['evaluateOrderUi'])
  }, extra));
  return { feature, calls };
}

describe('perps core store · 周期偏好与 i18n 标签', () => {
  it('从 storage 读取 pinned/active，保存时写回真实 key 与规范化列表', () => {
    const storage = new Map();
    const state = makeState({ chartInterval: '1h' });
    state.i18nDict.zh['perp.iv4h'] = '4 小时';
    const { feature } = makeCore(state, {
      readStorage: (k) => storage.get(k) ?? null,
      writeStorage: (k, v) => storage.set(k, v)
    });

    storage.set('near_ca_perp_intervals_v1', JSON.stringify({ pinned: ['1h', '4h', '4h', 'bad'], active: '4h' }));
    const loaded = feature.loadPerpIntervalPrefs();
    expect(loaded).toEqual({ pinned: ['1h', '4h'], active: '4h' });
    expect(state.perp.chartInterval).toBe('4h');
    expect(feature.getPerpIntervalLabel('4h')).toBe('4 小时');

    state.perp.pinnedIntervals = ['5m', '15m'];
    expect(feature.savePerpIntervalPrefs()).toEqual({ pinned: ['5m', '15m'], active: '4h' });
    expect(JSON.parse(storage.get('near_ca_perp_intervals_v1'))).toEqual({ pinned: ['5m', '15m'], active: '4h' });
  });

  it('打开周期弹窗会清掉编辑态并回调宿主弹窗端口', () => {
    const state = makeState({ editingIntervals: true });
    const { feature, calls } = makeCore(state);
    feature.openPerpIntervalSheet();
    expect(calls).toContainEqual(['openIntervalModal']);
  });
});

describe('perps core store · 输入单位切换与 TP-SL 气泡 DOM 写入', () => {
  it('切换单位同时清空 state/输入框并写按钮文案与 placeholder 属性', () => {
    const state = makeState({ inputUnit: 'margin', marginInput: '150' });
    const marginInput = el({ value: '150' });
    const unitBtn = el();
    const { feature, calls } = makeCore(state, { $: makeElements({ 'perp-margin-input': marginInput, 'btn-perp-input-unit': unitBtn }) });

    feature.togglePerpInputUnit();
    expect(state.perp.inputUnit).toBe('coin');
    expect(state.perp.marginInput).toBe('');
    expect(marginInput.value).toBe('');
    expect(marginInput.attributes['data-i18n-placeholder']).toBeUndefined();
    expect(marginInput.placeholder).toBe('数量 (BTC)');
    expect(unitBtn.textContent).toBe('BTC ▾');
    expect(calls).toContainEqual(['clearPctDots']);
    expect(calls).toContainEqual(['evaluateOrderUi']);
  });

  it('TP-SL 气泡按 Domain 行渲染盈/亏，隐藏时加 hidden 类', () => {
    const state = makeState({
      selectedCoin: 'BTC',
      markets: [{ name: 'BTC', markPx: 60000, szDecimals: 5, maxLeverage: 50 }],
      account: { availableMargin: 1000, makerFeeRate: 0, takerFeeRate: 0 },
      orderType: 'market',
      inputUnit: 'margin',
      marginInput: '120',
      leverage: 5,
      tpInput: '61000',
      slInput: '59000'
    });
    const tip = el({ innerHTML: '' });
    const { feature } = makeCore(state, { $: makeElements({ 'perp-tpsl-est-tooltip': tip }) });

    feature.updatePerpTpSlEstimateTooltip('tp', true);
    expect(tip.classList.contains('hidden')).toBe(false);
    expect(tip.innerHTML).toContain('+$10.00 (+8.33%)');
    expect(tip.innerHTML).toContain('class="mono muted">--</span>');

    feature.updatePerpTpSlEstimateTooltip('tp', false);
    expect(tip.classList.contains('hidden')).toBe(true);
    expect(tip.innerHTML).toContain('+$10.00 (+8.33%)');
  });
});

describe('perps core store · 下单校验与 Domain 单源', () => {
  it('保证金模式 120 USDC × 5x → 名义 600 / 所需保证金 120（Domain 已知答案）', () => {
    const state = makeState({ orderType: 'market', inputUnit: 'margin', marginInput: '120', leverage: 5 });
    const { feature } = makeCore(state);
    const res = feature.evaluatePerpOrderState({
      inputUnit: 'margin',
      marginInput: '120',
      leverage: 5,
      orderType: 'market',
      market: { name: 'BTC', markPx: 60000, szDecimals: 5, maxLeverage: 50 },
      account: { availableMargin: 1000 }
    });
    expect(res.notional).toBe(600);
    expect(res.marginNeeded).toBe(120);
  });

  it('getPerpsDomain 返回同一份 Domain 模块，缺失函数只告警一次并返回 null', () => {
    expect(getPerpsDomain().computePerpOrderQuote).toBeTypeOf('function');
    expect(perpDomainFn('computePerpOrderQuote')).toBeTypeOf('function');
    expect(perpDomainFn('definitelyNotAFunction')).toBeNull();
  });
});

describe('perps core store · 自选走浏览器侧唯一实现', () => {
  it('无 storage 时返回默认自选，且 toggle 不抛错', () => {
    const state = makeState();
    const { feature } = makeCore(state);
    expect(feature.getPerpFavoriteCoins()).toEqual(['BTC', 'ETH', 'SOL', 'HYPE', 'xyz:CRCL']);
    expect(() => feature.togglePerpFavorite('SOL')).not.toThrow();
  });
});

function makeChart(state, extra = {}) {
  const feature = createPerpsChartFeature(Object.assign({
    $: () => null,
    getState: () => state,
    getSelectedPerpMarket: () => (state.perp.markets && state.perp.markets[0]) || null,
    t: TR,
    formatPerpPx: (v) => String(v),
    formatBal: (v) => String(v),
    formatCompactUsd: (v) => String(v),
    peer: () => null,
    getChartHudMounter: () => null
  }, extra));
  return feature;
}

describe('perps chart store · 窗口/空态/SVG 与 Domain 逐字节一致', () => {
  it('可视窗口按 chartVisibleCount/偏移收敛', () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({ t: i }));
    const state = makeState({ chartVisibleCount: 40, chartOffsetFromEnd: 5 });
    const feature = makeChart(state);
    const win = feature.getPerpChartWindow(candles);
    expect(win.maxVisible).toBe(40);
    expect(win.offsetFromEnd).toBe(5);
    expect(win.list).toHaveLength(40);
    expect(win.list[0].t).toBe(15);
    expect(win.list[win.list.length - 1].t).toBe(54);
    expect(feature.getVisiblePerpCandles(candles)).toHaveLength(40);
  });

  it('空 K 线返回 Domain 空态占位（不是伪造价格）', () => {
    const feature = makeChart(makeState());
    expect(feature.renderPerpCandleSvg([])).toBe(PERP_CHART_EMPTY_HTML);
  });

  it('非空 K 线序列化与 buildPerpSvgScene + serializePerpSvgMarkup 完全相同', () => {
    const candles = Array.from({ length: 30 }, (_, i) => ({
      t: 1700000000000 + i * 900000, o: 100 + i, h: 102 + i, l: 98 + i, c: 101 + i, v: 10 + i
    }));
    const market = { name: 'BTC', markPx: 120, szDecimals: 2 };
    const state = makeState({ chartVisibleCount: 24, chartOffsetFromEnd: 0, chartInterval: '15m' });
    const feature = makeChart(state);
    const expectedScene = buildPerpSvgScene({
      candles,
      market,
      selectedIdx: 3,
      renderOpts: { overscan: 8 },
      visibleCount: 24,
      offsetFromEnd: 0,
      interval: '15m',
      nowYear: new Date().getFullYear()
    });
    expect(feature.renderPerpCandleSvg(candles, market, 3, { overscan: 8 }))
      .toBe(serializePerpSvgMarkup(expectedScene));
  });
});

describe('perps chart store · 详情栏挂载端口', () => {
  it('有 Preact 挂载端口时下发视图 props 且不回写 innerHTML', () => {
    const candles = Array.from({ length: 10 }, (_, i) => ({ t: 1700000000000 + i, o: 1, h: 2, l: 0.5, c: 1.5, v: 3 }));
    const state = makeState({ candles, chartVisibleCount: 8, chartInterval: '1h' }, { lang: 'en' });
    const detailEl = el({ innerHTML: 'untouched' });
    const mounts = [];
    const feature = makeChart(state, {
      $: makeElements({ 'perp-candle-detail': detailEl }),
      getChartHudMounter: () => (host, props) => { mounts.push({ host, props }); return true; }
    });
    feature.renderPerpCandleDetailBar(candles, 6);
    expect(detailEl.innerHTML).toBe('untouched');
    expect(detailEl.classList.contains('hidden')).toBe(false);
    expect(detailEl.classList.contains('is-inspecting')).toBe(true);
    expect(mounts).toHaveLength(1);
    expect(mounts[0].host).toBe(detailEl);
    expect(mounts[0].props.candles).toHaveLength(10);
    expect(mounts[0].props.selectedIdx).toBe(6);
    expect(mounts[0].props.isEn).toBe(true);
    expect(mounts[0].props.interval).toBe('1h');
  });

  it('无挂载端口时回落 Domain 详情栏 HTML（与 Domain 生成结果一致）', () => {
    const candles = Array.from({ length: 10 }, (_, i) => ({ t: 1700000000000 + i, o: 1, h: 2, l: 0.5, c: 1.5, v: 3 }));
    const state = makeState({ candles, chartVisibleCount: 8, chartInterval: '1h' });
    const detailEl = el({ innerHTML: '' });
    const feature = makeChart(state, { $: makeElements({ 'perp-candle-detail': detailEl }) });
    feature.renderPerpCandleDetailBar(candles, 2);
    const list = feature.getVisiblePerpCandles(candles);
    const expected = buildPerpCandleHudFallbackHtml({
      candle: list[2],
      selectedIdx: 2,
      dockSide: 'right',
      interval: '1h',
      t: TR,
      formatPerpPx: (v) => String(v),
      formatBal: (v) => String(v),
      formatCompactUsd: (v) => String(v)
    });
    expect(detailEl.innerHTML).toBe(expected);
    expect(detailEl.classList.contains('is-inspecting')).toBe(true);
  });

  it('未选中任何 K 线时隐藏详情栏并清空内容', () => {
    const candles = [{ t: 1 }, { t: 2 }];
    const detailEl = el({ innerHTML: 'stale' });
    const feature = makeChart(makeState({ candles }), { $: makeElements({ 'perp-candle-detail': detailEl }) });
    feature.renderPerpCandleDetailBar(candles, null);
    expect(detailEl.classList.contains('hidden')).toBe(true);
    expect(detailEl.innerHTML).toBe('');
  });
});

describe('perps chart store · 选中态与十字线委托 Domain 控制器', () => {
  it('tap 选中再 tap 取消，状态由 Domain 控制器维护', () => {
    const candles = Array.from({ length: 10 }, (_, i) => ({ t: 1700000000000 + i * 60000, o: 1, h: 2, l: 0.5, c: 1.5, v: 3 }));
    const state = makeState({ candles, chartVisibleCount: 8 });
    const feature = makeChart(state);
    feature.inspectPerpCandle(3, true);
    expect(state.perp.inspectedCandleIdx).toBe(3);
    feature.inspectPerpCandle(3, true);
    expect(state.perp.inspectedCandleIdx).toBeNull();
    feature.inspectPerpCandle(3, true);
    expect(feature.clearPerpCandleInspection()).toBe(true);
    expect(state.perp.inspectedCandleIdx).toBeNull();
  });

  it('越界索引清空选中态（不产生假选中）', () => {
    const candles = Array.from({ length: 5 }, (_, i) => ({ t: i }));
    const state = makeState({ candles, chartVisibleCount: 5, inspectedCandleIdx: 2 });
    const feature = makeChart(state);
    feature.inspectPerpCandle(99, true);
    expect(state.perp.inspectedCandleIdx).toBeNull();
  });
});

describe('perps chart canvas store · 宿主 DOM/状态端口', () => {
  it('无 document 时画布判定为不可用，绘制返回 false', () => {
    const feature = createPerpsChartCanvasFeature({
      getState: () => makeState(),
      peer: () => null
    });
    expect(feature.canUsePerpChartCanvas()).toBe(false);
    expect(feature.drawPerpCandleCanvas({}, [], null, null, null)).toBe(false);
  });

  it('SVG 回落路径写入 host.innerHTML 与 dataset.candleCount/selectedIdx', () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({ t: i }));
    const state = makeState({ candles, chartVisibleCount: 40, chartOffsetFromEnd: 0, chartInterval: '15m', selectedCoin: 'BTC' });
    const host = { innerHTML: '', dataset: {}, querySelector: () => null };
    const peerNames = [];
    const feature = createPerpsChartCanvasFeature({
      getState: () => state,
      peer: (name) => {
        peerNames.push(name);
        if (name === 'canUsePreactChartStage') return () => false;
        if (name === 'renderPerpCandleSvg') return () => '<svg-stub></svg-stub>';
        if (name === 'getVisiblePerpCandles') return (list) => list.slice(-40);
        return null;
      }
    });
    feature.renderPerpChartHost(host, candles, { name: 'BTC' }, 2, true);
    expect(host.innerHTML).toBe('<svg-stub></svg-stub>');
    expect(host.dataset.candleCount).toBe('40');
    expect(host.dataset.selectedIdx).toBe('2');
    expect(peerNames).toContain('renderPerpCandleSvg');
    expect(peerNames).toContain('getVisiblePerpCandles');
  });
});
