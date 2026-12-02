// 接线测试：加载真实拼接产物 src/ui-controller.js（与浏览器同一份代码），断言
// 050/140/070/090 四个分片真的把「聚合 / 搜索筛选排序 / 换币清金额 / 收款视图」交给 Domain，
// 自己只剩视图模型推送；DOM 写入归 Preact 面板，旧层不再写 innerHTML。
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const htmlWrites = [];
const mounts = { asset: [], picker: [], pills: [], failures: [] };
const bridgeCalls = { assetVm: 0, pickerRows: 0, swapSelect: 0, limitSelect: 0 };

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

let ui;
let state;

beforeAll(() => {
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
    // F4 之后产物自带真实 Preact 面板槽（main.jsx 同款），假 DOM 需提供 createElementNS 才能渲染。
    createElementNS: (ns, tag) => makeElement('', tag),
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

  state = require('../../src/app-bundle.js').state;
  require('../../src/app-bundle.js').intents;
  require('../../src/app-bundle.js').contracts;

  const tokenList = require('../../src/domain/wallet/token-list.mjs');
  const tokenPicker = require('../../src/domain/wallet/token-picker.mjs');
  const formState = require('../../src/domain/swap/form-state.mjs');
  const limitSelect = require('../../src/domain/limit/token-select.mjs');
  const catalog = require('../../src/domain/swap/catalog.mjs');
  const buttonState = require('../../src/domain/swap/button-state.mjs');
  const receiveDomain = require('../../src/domain/wallet/receive-addresses.mjs');

  globalThis.NearCAExecution = Object.assign({}, globalThis.NearCAExecution || {}, {
    tokenList: Object.assign({}, tokenList, {
      buildAssetListViewModel: (wallet, deps) => {
        bridgeCalls.assetVm += 1;
        return tokenList.buildAssetListViewModel(wallet, deps);
      }
    }),
    tokenPicker: Object.assign({}, tokenPicker, {
      buildPickerRows: (args) => {
        bridgeCalls.pickerRows += 1;
        return tokenPicker.buildPickerRows(args);
      }
    }),
    // 100 的 getSwapDomain() 只认带 buildSwapTokenCatalog + evaluateSwapButtonState 的桥。
    swap: Object.assign({}, catalog, buttonState, formState, {
      planSwapTokenSelect: (args) => {
        bridgeCalls.swapSelect += 1;
        return formState.planSwapTokenSelect(args);
      }
    }),
    limitUi: Object.assign({}, limitSelect, {
      planLimitTokenSelect: (args) => {
        bridgeCalls.limitSelect += 1;
        return limitSelect.planLimitTokenSelect(args);
      }
    })
  });

  globalThis.NearCAFramework = {
    ...receiveDomain,
    mountAssetList: (el, props) => { mounts.asset.push(props); return true; },
    mountTokenPicker: (el, props) => { mounts.picker.push(props); return true; },
    mountTokenPickerPills: (el, props) => { mounts.pills.push(props); return true; },
    render: () => {}
  };
  if (typeof globalThis.window !== 'undefined') globalThis.window.NearCAFramework = globalThis.NearCAFramework;

  ui = require('../../src/app-bundle.js').ui;
  // 假 DOM 下不让真实 Preact 面板槽渲染：删掉产物发布的面板桥，模块走「缺桥不写 DOM」分支（断言不变）。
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
});

afterAll(() => {
  delete globalThis.document;
  delete globalThis.window;
  delete globalThis.localStorage;
  delete globalThis.NearCAFramework;
  delete globalThis.NearCAExecution;
});

describe('接线 · 四个页面分片 → Domain / Preact', () => {
  it('050 首页资产列表：视图模型来自 Domain，props 原样推给 Preact，innerHTML 0 次', () => {
    const vm = ui.renderUnifiedAssetList();
    expect(bridgeCalls.assetVm).toBeGreaterThan(0);
    expect(vm.mainGroups.some((g) => g.symbolKey === 'PRL')).toBe(true);
    expect(mounts.asset.length).toBeGreaterThan(0);
    const props = mounts.asset[mounts.asset.length - 1];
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
    const vm = ui.renderTokenPickerList();
    // token-picker 已静态 import src/domain/tokens/picker.mjs（不再经 execution 全局包装），
    // 因此以真实 Domain 产出的行/胶囊断言，计数器 bridgeCalls.pickerRows 不再适用。
    expect(vm.rows.length).toBeGreaterThan(0);
    expect(vm.rows.every((r) => String(r.tok.symbol).toLowerCase().includes('prl'))).toBe(true);
    const listProps = mounts.picker[mounts.picker.length - 1];
    expect(listProps.rows).toBe(vm.rows);
    expect(listProps.showFavoriteBtn).toBeUndefined();
    const chainProps = mounts.pills.find((p) => p.kind === 'chains');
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

    globalThis.selectSwapToken('nep141:sol.omft.near'); // 选中项正是当前目标币 → 自动翻转

    // swap-state 已下沉为 src/app/store/swap-state.mjs 并静态 import Domain，不再经可插桩的
    // NearCAExecution.swap 桥；下面「翻转 + 金额/旧报价/DOM 三清」即 planSwapTokenSelect 的真实行为。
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

    globalThis.selectSwapToken('usdc.near');

    // 限价选择器已静态 import src/domain/tokens/picker.mjs → src/domain/limit/token-select.mjs，
    // 不再经 execution 全局包装；以真实 Domain 的表单/派生缓存清理结果断言。
    // 合约对翻转的精确断言在 Domain 侧（swap-token-select.spec：planLimitTokenSelect 已知答案）；
    // 这里断言分片真的按 Domain 补丁清空了表单与派生缓存（夹具合约 id 会被 renderLimitOrderView 归一，故不断言它们）。
    expect(state.limit.amountIn).toBe('');
    expect(state.limit.targetRate).toBe('');
    expect(state.limit.poolInfo).toBeNull();
    expect(state.limit.evmAllowanceFailed).toBe(false);
    expect(state.limit.solUnavailable).toBe(false);
    expect(state.limit.errorMsg).toBe('');
    expect(state.limit.pickerSide).toBe(null);
  });

  it('090 收款：视图模型来自 Domain，地址/胶囊推给 Preact，旧层不写文本节点', () => {
    const vm = ui.openReceiveSheet('near');
    expect(vm.mode).toBe('address');
    expect(vm.selectedNetwork).toBe('near');
    expect(vm.options.map((o) => o.key)).toEqual(['near', 'evm', 'sol', 'btc', 'prl', 'qtc']);
    expect(vm.addrText).toBe('b'.repeat(64));
    expect(vm.qrText).toBe('b'.repeat(64));
    expect(vm.drawQr).toBeTypeOf('function');
    const pillsProps = mounts.pills.filter((p) => p.kind === 'pills');
    expect(pillsProps.length).toBe(0); // 收款胶囊走 PanelSlot，不走 mountTokenPickerPills
    expect(element('receive-addr-value').textContent).toBe('');
    expect(element('receive-addr-label').textContent).toBe('');
    expect(htmlWrites).toEqual([]);
  });

  it('缺 Preact 桥时不回退 innerHTML（同时不伪造数据）', () => {
    const saved = globalThis.NearCAFramework.mountAssetList;
    const savedPicker = globalThis.NearCAFramework.mountTokenPicker;
    delete globalThis.NearCAFramework.mountAssetList;
    delete globalThis.NearCAFramework.mountTokenPicker;
    try {
      const vm = ui.renderUnifiedAssetList();
      expect(vm.mainGroups.length).toBeGreaterThan(0);
      ui.renderTokenPickerList();
      expect(htmlWrites).toEqual([]);
    } finally {
      globalThis.NearCAFramework.mountAssetList = saved;
      globalThis.NearCAFramework.mountTokenPicker = savedPicker;
    }
  });
});
