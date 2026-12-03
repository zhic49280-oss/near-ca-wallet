// 接线测试：加载真实 ESM 模块（wallet-host / swap-exec-ui / main），断言
// 四个页面分片真的把「聚合 / 搜索筛选排序 / 换币清金额 / 收款视图」交给 Domain，
// 自己只剩视图模型推送；DOM 写入归 Preact 面板，旧层不再写 innerHTML。
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const capturedSlots = { asset: [], picker: [], pills: [] };
let slotsRegistered = true;

vi.mock('../../src/app/store/useWalletStore.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    isPanelSlotRegistered: vi.fn((slotId) => slotsRegistered && [
      'home-unified-asset-list',
      'token-picker-list',
      'token-picker-chains',
      'token-picker-favorites',
      'token-picker-more-chains'
    ].includes(slotId)),
    setPanelProps: vi.fn((slotId, props) => {
      if (slotId === 'home-unified-asset-list') capturedSlots.asset.push(props);
      else if (slotId === 'token-picker-list') capturedSlots.picker.push(props);
      else if (slotId && slotId.startsWith('token-picker-')) capturedSlots.pills.push(props);
    })
  };
});

const htmlWrites = [];

function makeClassList(el) {
  return {
    add: (...n) => n.forEach((x) => el._classes.add(x)),
    remove: (...n) => n.forEach((x) => el._classes.delete(x)),
    toggle: (name, force) => {
      const on = force === undefined ? !el._classes.has(name) : Boolean(force);
      if (on) el._classes.add(name);
      else el._classes.delete(name);
      return on;
    },
    contains: (name) => el._classes.has(name)
  };
}

const domMap = new Map();

function makeElement(id, tag = 'div') {
  const el = {
    id,
    tagName: String(tag).toUpperCase(),
    value: '',
    textContent: '',
    _innerHTML: '',
    disabled: false,
    dataset: {},
    children: [],
    style: {},
    _classes: new Set(),
    appendChild(c) { el.children.push(c); return c; },
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    removeAttribute() {},
    getAttribute() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { width: 343, height: 24, top: 0, left: 0 }; },
    closest() { return null; },
    focus() {},
    click() {}
  };
  el.classList = makeClassList(el);
  Object.defineProperty(el, 'innerHTML', {
    configurable: true,
    get() { return el._innerHTML; },
    set(v) {
      htmlWrites.push(`${id || el.tagName}:${String(v).slice(0, 24)}`);
      el._innerHTML = v;
    }
  });
  return el;
}

function element(id, tag = 'div') {
  if (!domMap.has(id)) domMap.set(id, makeElement(id, tag));
  return domMap.get(id);
}

let walletHost;
let swapExecUi;
let state;
let assetVmSpy;

beforeAll(async () => {
  for (const id of [
    'home-unified-asset-list', 'hero-total-usd', 'hero-near-id', 'btn-hero-register-near',
    'header-wc-dot', 'hub-wc-count-badge',
    'token-picker-search', 'token-picker-list', 'token-picker-chains',
    'token-picker-favorites', 'token-picker-more-chains',
    'receive-network-pills', 'receive-addr-label', 'receive-addr-value', 'receive-qr-container',
    'swap-amount-in', 'swap-amount-out', 'sheet-token-picker', 'sheet-receive', 'toast'
  ]) element(id);

  globalThis.document = {
    hidden: false,
    activeElement: null,
    documentElement: { lang: 'en', classList: makeClassList({ _classes: new Set() }) },
    body: { classList: makeClassList({ _classes: new Set() }), appendChild() {} },
    getElementById: (id) => domMap.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => makeElement('', tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text || ''), childNodes: [] }),
    addEventListener() {},
    removeEventListener() {}
  };
  globalThis.window = globalThis;
  globalThis.localStorage = {
    _data: new Map(),
    getItem(k) { return this._data.has(k) ? this._data.get(k) : null; },
    setItem(k, v) { this._data.set(k, String(v)); },
    removeItem(k) { this._data.delete(k); },
    key() { return null; },
    get length() { return this._data.size; }
  };

  const tokenList = await import('../../src/domain/wallet/token-list.mjs');
  assetVmSpy = vi.spyOn(tokenList, 'buildAssetListViewModel');

  await import('../../src/app/main.jsx');
  const stateMod = await import('../../src/app/store/state-surface.mjs');
  state = stateMod.state;
  walletHost = await import('../../src/app/store/wallet-host.mjs');
  swapExecUi = await import('../../src/app/store/swap-exec-ui.mjs');

  delete globalThis.__NEARCA_RECEIVE_PANEL__;
  state.initState();
  state.lang = 'zh';

  const wallet = {
    id: 'w_pages_wiring',
    name: 'Pages',
    nearNamedAccount: '',
    nearAddress: 'b'.repeat(64),
    evmAddress: '0x1111111111111111111111111111111111111111',
    address: 'prl1pages',
    solAddress: 'SoLPAGES111',
    btcAddress: 'bc1qpages',
    nativeBalances: { near: 12.5, prl: 100, sol: 3.2 },
    nearNep141Balances: { 'prl.omft.near': { raw: '5000000000', formatted: 50 } },
    splBalances: {},
    erc20Balances: {}
  };
  state.wallets = [wallet];
  state.activeWalletId = wallet.id;
  state.liveTokens = [{ symbol: 'PRL', blockchain: 'near', price: 0.42 }];
  // 本 hook 只搭环境（伪 DOM + import 整个 app 外壳），不含断言。
  // 全量并行（261 个 worker）再叠加多路构建时，入口 import 会超过默认 10s；
  // 放宽到 30s 只影响环境搭建，不放宽任何用例等待条件。
}, 30_000);

afterAll(() => {
  vi.restoreAllMocks();
  delete globalThis.document;
  delete globalThis.window;
  delete globalThis.localStorage;
});

describe('接线 · 四个页面分片 → Domain / Preact', () => {
  it('050 首页资产列表：视图模型来自 Domain，props 原样推给 Preact，innerHTML 0 次', () => {
    const vm = walletHost.renderUnifiedAssetList();
    expect(assetVmSpy).toHaveBeenCalled();
    expect(vm.mainGroups.some((g) => g.symbolKey === 'PRL')).toBe(true);
    expect(capturedSlots.asset.length).toBeGreaterThan(0);
    const props = capturedSlots.asset[capturedSlots.asset.length - 1];
    expect(props.mainGroups).toBe(vm.mainGroups);
    expect(props.dustGroups).toBe(vm.dustGroups);
    expect(props.dustTotalUsd).toBe(vm.dustTotalUsd);
    expect(props.formatBal).toBeTypeOf('function');
    expect(htmlWrites).toEqual([]);
  });

  it('140 换币选择器：行/胶囊来自 Domain，旧层不写 innerHTML', () => {
    state.swap.pickerSide = 'from';
    state.limit.pickerSide = null;
    state.swap.pickerChainFilter = 'all';
    state.swap.pickerShowMoreChains = false;
    element('token-picker-search').value = 'prl';
    const vm = swapExecUi.renderTokenPickerList();
    expect(vm.rows.length).toBeGreaterThan(0);
    expect(vm.rows.every((r) => String(r.tok.symbol).toLowerCase().includes('prl'))).toBe(true);
    const listProps = capturedSlots.picker[capturedSlots.picker.length - 1];
    expect(listProps.rows).toBe(vm.rows);
    expect(listProps.showFavoriteBtn).toBeUndefined();
    const chainProps = capturedSlots.pills.find((p) => p.kind === 'chains');
    expect(chainProps.items[0].chain).toBe('all');
    expect(chainProps.items.every((i) => i.isMoreToggle || i.chain)).toBe(true);
    expect(htmlWrites).toEqual([]);
    element('token-picker-search').value = '';
  });

  it('140 换币清金额在 Domain 收敛：planSwapTokenSelect 生效，金额/旧报价/DOM 输入三清', () => {
    state.swap.fromAssetId = 'nep141:wrap.near';
    state.swap.toAssetId = 'nep141:sol.omft.near';
    state.swap.amountIn = '42';
    state.swap.quoteData = { amountOut: '7' };
    state.swap.amountOut = '7';
    state.swap._isMaxSweep = true;
    state.swap.pickerSide = 'from';
    element('swap-amount-in').value = '42';

    swapExecUi.selectSwapToken('nep141:sol.omft.near'); // 选中项正是当前目标币 → 自动翻转

    // swap-state 静态 import Domain：下面「翻转 + 金额/旧报价/DOM 三清」即 planSwapTokenSelect 的真实行为。
    expect(state.swap.fromAssetId).toBe('nep141:sol.omft.near');
    expect(state.swap.toAssetId).toBe('nep141:wrap.near');
    expect(state.swap.amountIn).toBe('');
    expect(state.swap.quoteData).toBeNull();
    expect(state.swap.amountOut).toBe('');
    expect(state.swap._isMaxSweep).toBe(false);
    expect(element('swap-amount-in').value).toBe('');
  });

  it('140 限价换币同样走 Domain（planLimitTokenSelect），清金额 + 目标价 + 派生缓存', () => {
    state.limit.pickerSide = 'from';
    state.limit.sellContract = 'wrap.near';
    state.limit.buyContract = 'usdc.near';
    state.limit.amountIn = '5';
    state.limit.targetRate = '1.1';
    state.limit.poolInfo = { id: 7 };
    state.limit.evmAllowanceFailed = true;

    swapExecUi.selectSwapToken('usdc.near');

    expect(state.limit.amountIn).toBe('');
    expect(state.limit.targetRate).toBe('');
    expect(state.limit.poolInfo).toBeNull();
    expect(state.limit.evmAllowanceFailed).toBe(false);
    expect(state.limit.solUnavailable).toBe(false);
    expect(state.limit.errorMsg).toBe('');
    expect(state.limit.pickerSide).toBe(null);
  });

  it('090 收款：视图模型来自 Domain，地址/胶囊推给 Preact，旧层不写文本节点', () => {
    const vm = walletHost.openReceiveSheet('near');
    expect(vm.mode).toBe('address');
    expect(vm.selectedNetwork).toBe('near');
    expect(vm.options.map((o) => o.key)).toEqual(['near', 'evm', 'sol', 'btc', 'prl', 'qtc']);
    expect(vm.addrText).toBe('b'.repeat(64));
    expect(vm.qrText).toBe('b'.repeat(64));
    expect(vm.drawQr).toBeTypeOf('function');
    const pillsProps = capturedSlots.pills.filter((p) => p.kind === 'pills');
    expect(pillsProps.length).toBe(0); // 收款胶囊走 PanelSlot，不走 mountTokenPickerPills
    expect(element('receive-addr-value').textContent).toBe('');
    expect(element('receive-addr-label').textContent).toBe('');
    expect(htmlWrites).toEqual([]);
  });

  it('缺 Preact 桥时不回退 innerHTML（同时不伪造数据）', () => {
    slotsRegistered = false;
    try {
      const vm = walletHost.renderUnifiedAssetList();
      expect(vm.mainGroups.length).toBeGreaterThan(0);
      swapExecUi.renderTokenPickerList();
      expect(htmlWrites).toEqual([]);
    } finally {
      slotsRegistered = true;
    }
  });
});
