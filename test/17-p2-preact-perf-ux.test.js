'use strict';

const {
  test,
  assert,
  fs,
  path,
  ROOT_DIR,
  state,
  uiController,
  TEST_MNEMONIC,
  withMockedStorage
} = require('./helpers.js');

test('P2.1: Zero dangerouslySetInnerHTML in Preact components & SwapHistoryPanel uses scoped topics', () => {
  const compDir = path.join(ROOT_DIR, 'src/app/components');
  const files = fs.readdirSync(compDir).filter((f) => f.endsWith('.jsx'));
  assert.ok(files.length >= 5);
  for (const f of files) {
    const src = fs.readFileSync(path.join(compDir, f), 'utf8');
    assert.equal(src.includes('dangerouslySetInnerHTML'), false, `${f} must not use dangerouslySetInnerHTML`);
  }
  const histSrc = fs.readFileSync(path.join(compDir, 'SwapHistoryPanel.jsx'), 'utf8');
  assert.ok(histSrc.includes("useWalletState(['swap', 'lang'])"), 'SwapHistoryPanel must subscribe only to swap & lang topics');
});

test('P2.2: switchTab resets window scroll & boot prefetch does not eagerly load DeFiLlama', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = state.normalizeWalletRecord({ id: 'w_p2', name: 'P2', mnemonic: TEST_MNEMONIC });
    state.wallets = [w];
    state.activeWalletId = w.id;

    const prevWindow = globalThis.window;
    let scrolledTo = null;
    globalThis.window = {
      scrollTo(x, y) {
        scrolledTo = [x, y];
      }
    };
    try {
      uiController.switchTab('swap');
      assert.deepEqual(scrolledTo, [0, 0], 'switchTab must reset scroll position to top');
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    }

    const lifeSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/240-lifecycle.part.js'), 'utf8');
    const bootIdx = lifeSrc.indexOf('const prefetchTm = setTimeout');
    assert.ok(bootIdx !== -1);
    const bootSlice = lifeSrc.slice(bootIdx, bootIdx + 220);
    assert.equal(bootSlice.includes('ensureStakingMetricsFresh'), false, 'Boot prefetch must not eagerly fetch 20MB DeFiLlama');
  });
});

test('P2.3: Perp chart removes preserveAspectRatio=none and locks Y-axis scroll gestures', () => {
  const series = [
    { t: 1700000000000, o: 100, h: 105, l: 95, c: 102, v: 50 },
    { t: 1700000900000, o: 102, h: 108, l: 99, c: 106, v: 60 }
  ];
  const svg = uiController.renderPerpCandleSvg(series, { markPx: 105 });
  assert.equal(svg.includes('preserveAspectRatio="none"'), false, 'SVG output must not stretch with preserveAspectRatio="none"');
  assert.ok(svg.includes('preserveAspectRatio="xMidYMin meet"'));

  const { createPerpChartController } = require('../src/domain/perps/index.mjs');
  const chartSt = {
    perp: {
      candles: Array.from({ length: 60 }, (_, i) => ({ t: 1700000000000 + i * 60000, o: 100, h: 102, l: 98, c: 101, v: 10 })),
      chartVisibleCount: 30,
      chartOffsetFromEnd: 0,
      inspectedCandleIdx: null
    }
  };
  const listeners = {};
  let prevented = 0;
  const mockHost = {
    dataset: {},
    style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 360, height: 216 }),
    addEventListener: (ev, fn) => { listeners[ev] = fn; }
  };
  const ctrl = createPerpChartController({
    getState: () => chartSt,
    getHost: () => mockHost,
    canUseCanvas: () => false,
    renderSvg: () => '<svg></svg>',
    getDocument: () => ({ addEventListener: () => {} }),
    getWindow: () => null,
    getResizeObserver: () => null,
    getRaf: () => null,
    getCaf: () => null
  });
  ctrl.bindGestures();
  listeners.touchstart({ touches: [{ identifier: 1, clientX: 100, clientY: 100 }] });
  listeners.touchmove({ touches: [{ identifier: 1, clientX: 102, clientY: 120 }], cancelable: true, preventDefault: () => { prevented += 1; } });
  listeners.touchmove({ touches: [{ identifier: 1, clientX: 180, clientY: 125 }], cancelable: true, preventDefault: () => { prevented += 1; } });
  assert.equal(prevented, 0, 'Vertical scroll gesture (|dy| > |dx| >= 6px) must yield to native scroll without calling preventDefault');
  assert.equal(chartSt.perp.chartOffsetFromEnd, 0, 'Vertical scroll lock must not pan chart horizontally');
});
