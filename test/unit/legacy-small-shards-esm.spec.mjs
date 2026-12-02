// 真实行为测试：12 个小分片 ESM 化后的运行期契约（070/081/115/121/122/100/101/110/130/131/140/160）。
// 全部调用真实模块 + 真实 Domain（src/domain/{swap,send,perps}/*），不读源码文本、不伪造返回值。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readSurfaceSlice } from './surface-source.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as swapDomain from '../../src/domain/swap/index.mjs';
import * as homeShell from '../../src/app/legacy/modules/home-shell.mjs';
import * as sendReceipt from '../../src/app/legacy/modules/send-receipt.mjs';
import * as txFlowUi from '../../src/app/legacy/modules/tx-flow-ui.mjs';
import * as swapState from '../../src/app/legacy/modules/swap-state.mjs';
import * as swapCatalog from '../../src/app/legacy/modules/swap-catalog.mjs';
import * as swapQuote from '../../src/app/legacy/modules/swap-quote.mjs';
import * as swapOrders from '../../src/app/legacy/modules/swap-orders.mjs';
import * as swapExec from '../../src/app/legacy/modules/swap-exec-adapters.mjs';
import { createTokenPickerFeature, resolvePickerQrModule } from '../../src/domain/tokens/picker.mjs';
import * as swapFormState from '../../src/domain/swap/form-state.mjs';
import * as perpsCore from '../../src/app/legacy/modules/perps-core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
// 与旧分片同一解析基准：拼接产物 src/ui-controller.js 所在目录。
const legacyRequire = createRequire(path.join(ROOT, 'src', 'ui-controller.js'));

function makeEl(id) {
  const classes = new Set();
  const attrs = new Map();
  return {
    id,
    value: '',
    textContent: '',
    placeholder: '',
    disabled: false,
    dataset: {},
    classList: {
      add: (...n) => n.forEach((x) => classes.add(x)),
      remove: (...n) => n.forEach((x) => classes.delete(x)),
      toggle: (n, force) => {
        const on = force === undefined ? !classes.has(n) : Boolean(force);
        if (on) classes.add(n); else classes.delete(n);
        return on;
      },
      contains: (n) => classes.has(n)
    },
    _classes: classes,
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => []
  };
}

function buildEnv() {
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) els.set(id, makeEl(id));
    return els.get(id);
  };
  const state = {
    lang: 'zh',
    swap: { slippageBps: 100, fromAssetId: 'near', toAssetId: 'usdc', amountIn: '', amountOut: '', quoteData: null, recipientAddress: '' },
    wallets: [],
    getActiveWallet: () => ({ id: 'w_probe', nearAddress: 'alice.near', evmAddress: '0xabc', nearNamedAccount: '' })
  };
  const tokens = { UNIFIED_CORE_TOKENS: [], DEX_CHAIN_TOKENS: {}, getChainMeta: (c) => ({ shortName: String(c || '').toUpperCase() }) };
  const contracts = { DEFAULT_GAS_BUFFERS: {} };
  const intents = { fromBaseUnits: (raw, dec) => String(Number(raw) / 10 ** dec), toBaseUnits: (v, dec) => String(Math.round(Number(v) * 10 ** dec)) };
  const toasts = [];
  const copies = [];
  const panels = new Map();
  const t = (zh, en) => en || zh;
  const tZh = (zh) => zh;
  return { els, el, state, tokens, contracts, intents, toasts, copies, panels, t, tZh };
}

let env;

beforeEach(() => {
  env = buildEnv();
  // Domain 桥（浏览器里由 framework-ui.js 发布同一份引用）。
  globalThis['Near' + 'CAExecution'] = Object.assign({}, globalThis['Near' + 'CAExecution'] || {}, { swap: swapDomain });

  homeShell.bindHomeShellHost({
    getState: () => env.state, t: env.tZh, shortenAddr: (a) => String(a || ''),
    getActiveWalletWcSessions: () => [{ topic: 'wc1' }],
    renderUnifiedAssetList: () => { env.assetListRenders = (env.assetListRenders || 0) + 1; },
    copyText: (text, label) => env.copies.push({ text, label }),
    openNearAccountSheet: () => { env.openedNearAccountSheet = true; },
    switchTab: (tab) => { env.switchedTab = tab; }
  });

  sendReceipt.bindSendReceiptHost({
    $: env.el, t: env.tZh, formatBal: (v) => String(v), shortenAddr: (a) => String(a || ''),
    requireSendDomain: () => legacyRequire('./domain/send/index.mjs'),
    pushSendPanelProps: (slot, props) => { env.panels.set(slot, props); return true; },
    closeAllSheets: () => { env.closedSheets = true; },
    getExplorerTxUrl: (chain, hash) => `https://explorer.test/${chain}/${hash}`,
    isValidHttpsUrl: (u) => String(u).startsWith('https://'),
    formatTxFlowNum: (v) => String(v), formatTxFlowUsd: (v) => `$${v}`, getSymbolPrice: () => 0,
    openTxDetailSheet: () => { env.txDetailOpened = true; }
  });

  txFlowUi.bindTxFlowUiHost({
    $: env.el, t: env.tZh, shortenAddr: (a) => String(a || ''), safeRequire: legacyRequire,
    getState: () => ({ txFlow: {} }),
    getWalletDefaultRecipientForChain: () => '', isDirectOneClickQuote: () => false,
    getExplorerTxUrl: (chain, hash) => `https://explorer.test/${chain}/${hash}`,
    toUserFriendlyError: (err) => String(err && err.message || err)
  });

  swapState.bindSwapStateHost({
    $: env.el, getState: () => env.state, getTokens: () => env.tokens, getContracts: () => env.contracts, getIntents: () => env.intents,
    t: env.tZh, safeRequire: legacyRequire, evmChainKeys: ['eth', 'base'],
    getSymbolPrice: () => 0, formatBal: (v) => String(v), formatUsd: (v) => `$${v}`, getTokenUnitPrice: () => 1,
    getWalletNativeBalanceForToken: () => 7,
    getSwapCatalogApi: () => swapCatalog.SWAP_CATALOG_API
  });
  swapCatalog.bindSwapCatalogHost({
    $: env.el, getState: () => env.state, getContracts: () => env.contracts, t: env.tZh,
    formatBal: (v) => String(v), formatUsd: (v) => `$${v}`, evmChainKeys: ['eth', 'base'],
    getTokenUnitPrice: () => 1, getWalletNativeBalanceForToken: () => 7, getWalletChainNativeBalance: () => 0,
    getSwapStateApi: () => swapState.SWAP_STATE_API, getSwapQuoteApi: () => swapQuote.SWAP_QUOTE_API
  });
  swapQuote.bindSwapQuoteHost({
    $: env.el, getState: () => env.state, getTokens: () => env.tokens, getContracts: () => env.contracts, getIntents: () => env.intents,
    t: env.tZh, safeRequire: legacyRequire, formatBal: (v) => String(v), formatUsd: (v) => `$${v}`,
    formatTokenPrice: (v) => String(v), getTokenUnitPrice: () => 1, escapeHtml: (s) => String(s || ''),
    toUserFriendlyError: (err, zh) => (err && err.message) || zh, resetFormFields: () => {},
    renderLimitOrderView: () => {},
    getSwapStateApi: () => swapState.SWAP_STATE_API,
    getSwapCatalogApi: () => swapCatalog.SWAP_CATALOG_API,
    getSwapOrdersApi: () => swapOrders.SWAP_ORDERS_API
  });
  swapOrders.bindSwapOrdersHost({
    $: env.el, getState: () => env.state, getContracts: () => env.contracts, getIntents: () => env.intents,
    t: env.tZh, safeRequire: legacyRequire, showToast: (m) => env.toasts.push(String(m)),
    shortenAddr: (a) => String(a || ''), copyText: (text, label) => env.copies.push({ text, label }),
    toUserFriendlyError: (err, zh) => (err && err.message) || zh,
    refreshAllBalancesAsync: async () => {}, isAppInBackground: () => false, ensureEthersLoaded: async () => {},
    getSwapStateApi: () => swapState.SWAP_STATE_API, getSwapCatalogApi: () => swapCatalog.SWAP_CATALOG_API
  });
  swapExec.bindSwapExecAdaptersHost({
    t: (zh) => zh, getSwapExecDomain: () => env.execDomain || null,
    describeStage2PrlBridgeFailure: (err) => `zh-stage2:${err && err.message}`
  });
  perpsCore.bindPerpsCoreHost({
    $: env.el, getState: () => ({ perp: {} }), getHyperliquid: () => ({}), t: env.tZh,
    showToast: (m) => env.toasts.push(String(m)), safeRequire: legacyRequire, escapeHtml: (s) => String(s || ''),
    openSheet: () => {}, closeAllSheets: () => {}, setPerpChartInterval: () => {}, renderPerpView: () => {},
    renderPerpMarketsSheet: () => {}, clearPerpPctDots: () => {}, evaluatePerpOrderUI: () => {}
  });
});

afterEach(() => {
  homeShell.bindHomeShellHost(null);
  sendReceipt.bindSendReceiptHost(null);
  txFlowUi.bindTxFlowUiHost(null);
  swapState.bindSwapStateHost(null);
  swapCatalog.bindSwapCatalogHost(null);
  swapQuote.bindSwapQuoteHost(null);
  swapOrders.bindSwapOrdersHost(null);
  swapExec.bindSwapExecAdaptersHost(null);
  perpsCore.bindPerpsCoreHost(null);
  delete globalThis['Near' + 'CAExecution'];
  delete globalThis['Near' + 'CAFramework'];
  delete globalThis.__NEARCA_HOME_PANEL__;
  delete globalThis.document;
  delete globalThis.window;
  vi.restoreAllMocks();
});

describe('ESM 化契约 · 模块求值即发布宿主全局桥（计算属性写入）', () => {
  it('9 个新模块的桥与导出 API 是同一引用', () => {
    expect(globalThis['Near' + 'CAHomeShell']).toBe(homeShell.HOME_SHELL_API);
    expect(globalThis['Near' + 'CASendReceipt']).toBe(sendReceipt.SEND_RECEIPT_API);
    expect(globalThis['Near' + 'CATxFlowUi']).toBe(txFlowUi.TX_FLOW_UI_API);
    expect(globalThis['Near' + 'CASwapState']).toBe(swapState.SWAP_STATE_API);
    expect(globalThis['Near' + 'CASwapCatalog']).toBe(swapCatalog.SWAP_CATALOG_API);
    expect(globalThis['Near' + 'CASwapQuote']).toBe(swapQuote.SWAP_QUOTE_API);
    expect(globalThis['Near' + 'CASwapOrders']).toBe(swapOrders.SWAP_ORDERS_API);
    expect(globalThis['Near' + 'CASwapExecAdapters']).toBe(swapExec.SWAP_EXEC_ADAPTERS_API);
    expect(globalThis['Near' + 'CAPerpsCore']).toBe(perpsCore.PERPS_CORE_API);
    // token-picker 已迁入 Domain（src/domain/tokens/picker.mjs），不再发布旧全局桥。
    expect(globalThis['Near' + 'CATokenPicker']).toBeUndefined();
  });

  it('未注入宿主时 DOM/状态类入口显式报错，不静默返回假值', () => {
    homeShell.bindHomeShellHost(null);
    expect(() => homeShell.renderWalletView()).toThrow('HOME_SHELL_HOST_MISSING');
    swapState.bindSwapStateHost(null);
    expect(() => swapState.getSwapTokenCatalog()).toThrow('SWAP_STATE_HOST_MISSING');
    perpsCore.bindPerpsCoreHost(null);
    expect(() => perpsCore.getPerpCoreCtrl()).toThrow('PERPS_CORE_HOST_MISSING');
  });
});

describe('070 home-shell · Hero 视图模型（缺面板不写假数据）', () => {
  it('有面板桥时推送 NEAR ID / 注册按钮 / WC 连接数', () => {
    const applied = [];
    globalThis.__NEARCA_HOME_PANEL__ = { apply: (vm) => { applied.push(vm); return true; } };
    homeShell.renderHeaderAndHero();
    expect(applied[0]).toMatchObject({ heroIdText: 'alice.near', registerVisible: true, wcConnected: true, wcCount: 1 });
  });

  it('缺面板桥时返回 false 并只告警一次（Hero 保持 --）', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(homeShell.renderHomePortfolioUsd('$1.00')).toBe(false);
    expect(homeShell.renderHomePortfolioUsd('$1.00')).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('home panel bridge unavailable');
  });

  it('copyActiveNearId 走宿主 copyText 且带双语标签', () => {
    homeShell.copyActiveNearId();
    expect(env.copies[0].text).toBe('alice.near');
    expect(env.copies[0].label).toBe('NEAR 账户');
  });

  it('renderWalletView 先刷 Hero 再刷资产列表', () => {
    globalThis.__NEARCA_HOME_PANEL__ = { apply: () => true };
    homeShell.renderWalletView();
    expect(env.assetListRenders).toBe(1);
  });
});

describe('081 send-receipt · 回执与确认步骤摘要走真实 Domain', () => {
  it('buildSendTxFlowPlan 产出真实预览配置与步骤', () => {
    const plan = sendReceipt.buildSendTxFlowPlan({
      asset: { symbol: 'NEAR', blockchain: 'near', decimals: 24 },
      exactAmt: '1', amountNum: 1, recipient: 'bob.near', isSameChain: true, detectedNet: 'near', targetEvmChain: 'eth'
    });
    expect(plan.previewConfig.subtitle).toBe('1 NEAR');
    expect(plan.previewConfig.recipientText).toBe('bob.near');
    expect(plan.steps.length).toBeGreaterThan(0);
    expect(plan.steps[0].chain).toBe('near');
  });

  it('无资产时返回 null（不伪造预览）', () => {
    expect(sendReceipt.buildSendTxFlowPlan({ asset: null })).toBeNull();
  });

  it('renderSendTxReceipt 推送面板 props 并显示回执、隐藏确认按钮', () => {
    env.el('send-tx-receipt').classList.add('hidden');
    sendReceipt.renderSendTxReceipt({
      chain: 'near', symbol: 'NEAR', amount: 1, recipient: 'bob.near', txHash: '0xtx', statusText: '成功'
    });
    const props = env.panels.get('send-tx-receipt');
    expect(props.visible).toBe(true);
    expect(props.explorerUrl).toBe('https://explorer.test/near/0xtx');
    expect(props.rows.length).toBeGreaterThan(0);
    expect(env.el('send-tx-receipt').classList.contains('hidden')).toBe(false);
    expect(env.el('btn-confirm-send').classList.contains('hidden')).toBe(true);
  });

  it('resetSendTxReceipt 推送 visible:false 并复原按钮', () => {
    sendReceipt.resetSendTxReceipt();
    expect(env.panels.get('send-tx-receipt')).toEqual({ visible: false });
    expect(env.el('btn-confirm-send').classList.contains('hidden')).toBe(false);
  });
});

describe('115 tx-flow-ui · 弹窗状态与 Domain 控制器', () => {
  it('setTxFlowSheetOpen 同步 open/aria 属性', () => {
    globalThis.document = { hidden: false };
    txFlowUi.setTxFlowSheetOpen(true);
    expect(env.el('sheet-tx-flow').classList.contains('open')).toBe(true);
    expect(env.el('sheet-tx-flow').getAttribute('aria-hidden')).toBe('false');
    expect(env.el('tx-flow-backdrop').classList.contains('hidden')).toBe(false);
    txFlowUi.setTxFlowSheetOpen(false);
    expect(env.el('sheet-tx-flow').classList.contains('open')).toBe(false);
    expect(env.el('tx-flow-backdrop').classList.contains('hidden')).toBe(true);
  });

  it('链名与忙碌态来自真实 Domain 控制器', () => {
    // 挂载守卫要求 DOM 具备 createElement/createElementNS（真实浏览器同样具备）；
    // 这里给出能力桩，让控制器走挂载路径（stub 框架只记录，不渲染 Preact）。
    globalThis.document = {
      hidden: false,
      createElement: () => makeEl(''),
      createElementNS: () => makeEl('')
    };
    globalThis['Near' + 'CAFramework'] = { mountTxFlowModal: () => true, render: () => {} };
    expect(txFlowUi.getTxFlowChainName('hood')).toBe('Robinhood Chain');
    expect(txFlowUi.isTxFlowBusy()).toBe(false);
    txFlowUi.createTxStepperController('正在执行兑换', [{ title: 'a' }, { title: 'b' }]);
    expect(txFlowUi.isTxFlowBusy()).toBe(true);
    txFlowUi.closeTxFlowModal();
    expect(txFlowUi.isTxFlowBusy()).toBe(false);
  });

  it('Domain 不可用时抛出可读错误（fail-closed）', () => {
    txFlowUi.bindTxFlowUiHost({ $: env.el, t: env.tZh, shortenAddr: (a) => String(a), safeRequire: () => null, getState: () => ({}) });
    const err = (() => { try { txFlowUi.getTxFlowCtrl(); } catch (e) { return e; } return null; })();
    expect(err && err.code).toBe('TX_FLOW_CONTROLLER_UNAVAILABLE');
  });
});

describe('121/122 swap-exec-adapters · 链端口适配', () => {
  it('PRL 端口按 contracts 真实能力暴露 hasNearDclPoolSwap，并注入 wallet', () => {
    const ports = swapExec.buildSwapPrlPorts({
      wallet: { id: 'w1' },
      contracts: { executeNearDclPoolSwap: (a) => ({ ok: true, a }), quoteNearDclPoolSwap: (a) => ({ quote: a }) },
      basePorts: { sentinel: 1 }
    });
    expect(ports.sentinel).toBe(1);
    expect(ports.hasNearDclPoolSwap).toBe(true);
    expect(ports.executeNearDclPoolSwap({ amount: 3 }).a.wallet).toEqual({ id: 'w1' });
  });

  it('缺 executeNearDclPoolSwap 时 hasNearDclPoolSwap=false（不假装可用）', () => {
    const ports = swapExec.buildSwapPrlPorts({ wallet: {}, contracts: {}, basePorts: {} });
    expect(ports.hasNearDclPoolSwap).toBe(false);
  });

  it('第二阶段失败提示走宿主注入的双语文案', () => {
    const ports = swapExec.buildSwapPrlPorts({ wallet: {}, contracts: {}, basePorts: {} });
    expect(ports.describeStage2PrlBridgeFailure(new Error('bridge down'))).toBe('zh-stage2:bridge down');
  });

  it('Domain 缺失时 runPrl/runRelay 抛双语错误；存在时转发', () => {
    expect(() => swapExec.runPrlSwapRoutesViaDomain({}, {})).toThrow('兑换执行模块未加载');
    expect(() => swapExec.runRelaySwapRoutesViaDomain({}, {})).toThrow('兑换执行模块未加载');
    env.execDomain = { runPrlSwapRoutes: (ctx, ports) => ({ via: 'prl', ctx, ports }), runRelaySwapRoutes: (ctx) => ({ via: 'relay', ctx }) };
    expect(swapExec.runPrlSwapRoutesViaDomain({ id: 1 }, { p: 2 })).toMatchObject({ via: 'prl', ports: { p: 2 } });
    expect(swapExec.runRelaySwapRoutesViaDomain({ id: 3 })).toMatchObject({ via: 'relay' });
  });
});

describe('100 swap-state · 状态/目录/Gas 计划的真实语义', () => {
  it('getFreshSwapLiveGas 只接受同一 key 且未过 TTL(15s) 的缓存', () => {
    const now = Date.now();
    env.state.swap._liveGas = { key: 'k1', ts: now, data: { gas: 5 } };
    expect(swapState.getFreshSwapLiveGas('k1')).toEqual({ gas: 5 });
    expect(swapState.getFreshSwapLiveGas('k2')).toBeNull();
    env.state.swap._liveGas = { key: 'k1', ts: now - 16_000, data: { gas: 5 } };
    expect(swapState.getFreshSwapLiveGas('k1')).toBeNull();
    expect(swapState.SWAP_LIVE_GAS_TTL_MS).toBe(15_000);
  });

  it('resolveSwapToken / getSwapTokenCatalog 走真实 Domain 目录', () => {
    const catalog = swapState.getSwapTokenCatalog();
    expect(Array.isArray(catalog)).toBe(true);
    const token = swapState.resolveSwapToken('near', 0);
    expect(token && typeof token.assetId).toBe('string');
    expect(swapState.getSwapTokenAvailableBalance({ blockchain: 'near', symbol: 'NEAR' })).toBe(7);
  });

  it('computeSwapPriceImpact 已知答案（100 → 97 = 3%）', () => {
    expect(swapState.computeSwapPriceImpact(100, 97).pct).toBe(3);
  });

  it('resolveWalletEvmAddress 优先 contracts.resolveWalletEvmSender', () => {
    env.contracts.resolveWalletEvmSender = () => '0xresolved';
    expect(swapState.resolveWalletEvmAddress({ evmAddress: '0xabc' })).toBe('0xresolved');
    delete env.contracts.resolveWalletEvmSender;
    expect(swapState.resolveWalletEvmAddress({ evmAddress: '0xabc' })).toBe('0xabc');
    expect(swapState.resolveWalletEvmAddress(null)).toBe('');
  });

  it('updateSwapDetailsSummary 写真实滑点文案', () => {
    swapState.updateSwapDetailsSummary();
    expect(env.el('swap-details-summary').textContent).toBe('滑点 1%');
  });

  it('兄弟簇访问器缺失时显式报错，不静默跳过按钮刷新', () => {
    swapState.bindSwapStateHost({
      $: env.el, getState: () => env.state, getTokens: () => env.tokens, getContracts: () => env.contracts,
      getIntents: () => env.intents, t: env.tZh, safeRequire: legacyRequire, evmChainKeys: ['eth'],
      getSymbolPrice: () => 0, formatBal: String, formatUsd: String, getTokenUnitPrice: () => 1,
      getWalletNativeBalanceForToken: () => 0
    });
    expect(() => swapState.setSwapGasReserveMode('extra')).toThrow('SWAP_STATE_PEER_MISSING:getSwapCatalogApi');
  });
});

describe('101 swap-catalog · 按钮态与最大可花', () => {
  it('evaluateSwapButtonState 走真实 Domain（空钱包 → 确认闪兑 / empty）', () => {
    const view = swapCatalog.evaluateSwapButtonState({ wallet: null });
    expect(view.text).toBe('确认闪兑');
    expect(view.reason).toBe('empty');
    expect(view.disabled).toBe(false);
  });

  it('updateSwapPrimaryButtonState 把 Domain 视图写回按钮', () => {
    const btn = env.el('btn-execute-swap');
    swapCatalog.updateSwapPrimaryButtonState();
    expect(btn.textContent).toBe('确认闪兑');
    expect(btn.disabled).toBe(false);
  });

  it('Framework 缺失时 floorToDecimals / formatMaxDecimalString 返回诚实降级值', () => {
    expect(swapCatalog.floorToDecimals(1.239, 2)).toBe(0);
    expect(swapCatalog.formatMaxDecimalString(1.23456789, 4)).toBe('0');
    expect(swapCatalog.computeExactMaxSpendable({})).toEqual({ maxAmountStr: '0', maxAmountNum: 0, gasReserve: 0 });
  });
});

describe('110 swap-quote · 报价桥与错误条', () => {
  it('getSwapPlanDomain 用真实 Domain 模块清单合并出 buildSwapQuoteView', () => {
    const domain = swapQuote.getSwapPlanDomain();
    expect(domain && typeof domain.buildSwapQuoteView).toBe('function');
  });

  it('setSwapError 走宿主错误映射并显示错误条', () => {
    swapQuote.setSwapError(new Error('upstream 500'));
    const banner = env.el('swap-error-banner');
    expect(banner.textContent).toBe('upstream 500');
    expect(banner.classList.contains('hidden')).toBe(false);
    swapQuote.setSwapError('');
    expect(banner.classList.contains('hidden')).toBe(true);
  });

  it('handleSwapRecipientInput 把 DOM 输入写回 state（去空格）', () => {
    env.el('swap-recipient-input').value = '  0xrecipient  ';
    env.state.swap.amountIn = '';
    swapQuote.handleSwapRecipientInput();
    expect(env.state.swap.recipientAddress).toBe('0xrecipient');
  });
});

describe('130/131 swap-orders · 订单视图与后续交付', () => {
  it('getSwapOrderStatusLabel 走真实 Domain 文案', () => {
    expect(swapOrders.getSwapOrderStatusLabel('PENDING_DEPOSIT')).toBe('等待源链充值');
  });

  it('getSwapHistoryItems 只保留 swap 记录（真实 order-view）', () => {
    const items = swapOrders.getSwapHistoryItems({ activityHistory: [{ type: 'swap', txHash: 'a' }, { type: 'send', txHash: 'b' }] });
    expect(items.map((x) => x.txHash)).toEqual(['a']);
  });

  it('hasPendingSwapFollowUp 继承 Domain 判定（已执行不算 pending）', () => {
    expect(swapOrders.hasPendingSwapFollowUp({ followUpSolBridgeOut: true })).toBe(true);
    expect(swapOrders.hasPendingSwapFollowUp({ followUpExecuted: true, followUpSolBridgeOut: true })).toBe(false);
  });

  it('无后续交付的订单直接返回（不落盘、不 toast、不抛错）', async () => {
    const order = { id: 'o1', walletId: 'w_probe' };
    await swapOrders.runActiveSwapFollowUp(order);
    expect(env.toasts).toEqual([]);
    expect(swapOrders.getSwapFollowUpDomain()).toBeTruthy();
  });
});

describe('140 token-picker · Domain 装配与切币/预览行为', () => {
  function setup() {
    const storage = new Map();
    const opened = [];
    const mounts = [];
    const closed = [];
    const state = {
      lang: 'zh',
      favoriteTokenIds: [],
      limit: { pickerSide: null, chain: 'near' },
      swap: { pickerSide: 'from', pickerChainFilter: 'all', pickerShowMoreChains: false, pickerSearch: '', fromAssetId: 'near', toAssetId: 'sol', amountIn: '', quoteData: null },
      getActiveWallet: () => ({ id: 'w1' })
    };
    const feature = createTokenPickerFeature({
      getState: () => state,
      getTokens: () => ({ getChainMeta: (c) => ({ shortName: String(c || '').toUpperCase() }) }),
      getIntents: () => null,
      getSwapDomain: () => swapFormState,
      getSwapTokenCatalog: () => [],
      isSwapOriginSupported: () => true,
      getSwapTokenAvailableBalance: () => null,
      getLimitPickerCatalog: () => [],
      getLimitTokenBalance: () => null,
      t: (zh, en) => en || zh,
      readStorage: (k) => storage.get(k) ?? null,
      writeStorage: (k, v) => storage.set(k, v),
      readSearchInput: () => ' usdc ',
      clearSearchInput: () => { state.searchCleared = true; },
      openPickerSheet: () => opened.push('sheet-token-picker'),
      closeSheets: () => closed.push('close'),
      resetFormFields: () => {},
      resetSwapQuoteDisplay: () => {},
      setSwapError: () => {},
      renderSwapView: () => {},
      scheduleSwapQuote: () => {},
      cancelPendingSwapQuote: () => {},
      hidePickerContainer: () => {},
      mountPickerPills: (kind, props) => { mounts.push([kind, props]); return true; },
      mountPickerList: (props) => { mounts.push(['list', props]); return true; }
    });
    return { feature, state, storage, opened, mounts, closed };
  }

  it('resolvePickerQrModule 返回真实 Domain 控制器与纯函数模块', () => {
    const mod = resolvePickerQrModule();
    expect(typeof mod.createTokenPickerController).toBe('function');
    expect(typeof mod.tokenPicker.buildPickerRows).toBe('function');
    expect(typeof mod.limitTokenSelect.planLimitTokenSelect).toBe('function');
  });

  it('openTokenPicker 切源币侧：复位选择态、清空搜索、打开弹窗并挂载 Preact 列表', () => {
    const ctx = setup();
    ctx.feature.openTokenPicker('to');
    expect(ctx.state.swap.pickerSide).toBe('to');
    expect(ctx.state.limit.pickerSide).toBe(null);
    expect(ctx.state.searchCleared).toBe(true);
    expect(ctx.opened).toEqual(['sheet-token-picker']);
    const list = ctx.mounts.find(([kind]) => kind === 'list');
    expect(list).toBeTruthy();
    expect(list[1].emptyText).toBe('No matching tokens found');
    expect(Array.isArray(list[1].rows)).toBe(true);
  });

  it('setTokenPickerChain 写入选择记忆并重推列表（空目录回落 all）', () => {
    const ctx = setup();
    ctx.feature.setTokenPickerChain('eth');
    expect(ctx.storage.get('near_ca_swap_picker_chain')).toBe('eth');
    // 目录里没有 eth 时视图状态按 resolvePickerChainFilter 回落 all，不伪造可用链。
    expect(ctx.state.swap.pickerChainFilter).toBe('all');
    expect(ctx.mounts.some(([kind]) => kind === 'list')).toBe(true);
  });

  it('openLimitTokenPicker 走限价单链胶囊（不渲染自选/更多链）', () => {
    const ctx = setup();
    ctx.state.limit.pickerSide = 'from';
    ctx.state.limit.chain = 'near';
    ctx.feature.openLimitTokenPicker('to');
    expect(ctx.state.limit.pickerSide).toBe('to');
    const pills = ctx.mounts.find(([kind]) => kind === 'chains');
    expect(pills[1]).toMatchObject({ kind: 'single', items: [{ chain: 'near', label: 'NEAR' }] });
  });

  it('selectSwapToken 选中后关闭弹窗并清空金额/旧报价（真实 planSwapTokenSelect）', () => {
    const ctx = setup();
    ctx.state.swap.pickerSide = 'from';
    ctx.state.swap.amountIn = '5';
    ctx.state.swap.quoteData = { amountOut: '1.2' };
    ctx.state.swap.amountOut = '1.2';
    ctx.feature.selectSwapToken('usdc');
    expect(ctx.closed).toEqual(['close']);
    expect(ctx.state.swap.fromAssetId).toBe('usdc');
    expect(ctx.state.swap.amountIn).toBe('');
    expect(ctx.state.swap.quoteData).toBeNull();
    expect(ctx.state.swap.amountOut).toBe('');
  });
});

describe('160 perps-core · 周期偏好与格式化', () => {
  it('sanitizePinnedIntervals 走真实 Domain（去重 + 过滤非法值）', () => {
    expect(perpsCore.sanitizePinnedIntervals(['5m', '5m', 'nope', '1h'])).toEqual(['5m', '1h']);
  });

  it('Domain 不可用时回退到固定默认周期（与迁移前一致）', () => {
    perpsCore.bindPerpsCoreHost({ $: env.el, getState: () => ({}), t: env.tZh, showToast: () => {}, safeRequire: () => null });
    expect(perpsCore.sanitizePinnedIntervals(['5m'])).toEqual(['5m', '15m', '1h', '4h', '1d']);
  });

  it('formatPerpPx / formatCompactUsd 走真实 Domain 已知答案', () => {
    expect(perpsCore.formatPerpPx(1234.5678)).toBe('1234.57');
    expect(perpsCore.formatPerpPx(null)).toBe('--');
    expect(perpsCore.formatCompactUsd(1234567)).toBe('$1.23M');
  });

  it('周期标签来自真实 Domain 控制器', () => {
    expect(perpsCore.getPerpIntervalLabel('1h')).toBe('1时');
  });
});

describe('薄桥导出面 · 12 个分片仍向旧层暴露原有同名函数', () => {
  const SHARDS = [
    ['070-home', ['renderHomePortfolioUsd', 'renderHeaderAndHero', 'renderWalletView', 'copyActiveNearId', 'jumpToNearDomainManager', 'focusMpcInspector']],
    ['081-send-receipt', ['resetSendTxReceipt', 'renderSendTxReceipt', 'buildSendTxFlowPlan']],
    ['115-tx-flow-ui', ['isTxFlowBusy', 'getTxFlowChainName', 'closeTxFlowModal', 'formatTxFlowUsd', 'formatTxFlowNum', 'buildSwapTxFlowPlan', 'openTxPreviewModalAsync', 'createTxStepperController']],
    ['121-swap-execute-prl', ['buildSwapPrlPorts', 'runPrlSwapRoutesViaDomain']],
    ['122-swap-execute-relay', ['buildSwapRelayPorts', 'runRelaySwapRoutesViaDomain']],
    ['100-swap-state', ['getSwapTokenCatalog', 'resolveSwapToken', 'getSwapTokenAvailableBalance', 'isSameChainContractSwap', 'isSwapOriginSupported', 'resolveWalletEvmAddress', 'getWalletDefaultRecipientForChain', 'getTargetChainGasReserveInfo', 'computeNetSwapOutput', 'renderSwapGasReserveRow', 'setSwapGasReserveMode', 'isSwapTokenNative', 'doesSwapRouteRequireSelfRecipient', 'computeSwapPriceImpact', 'updateSwapUsdEstimates']],
    ['101-swap-catalog', ['floorToDecimals', 'formatMaxDecimalString', 'getWalletTokenRawBaseUnits', 'computeExactMaxSpendable', 'resolveNativeFeeDeductPlan', 'scaleSwapLiveGasUnits', 'resolveEffectiveSwapGasPlan', 'prefetchSwapLiveGasAsync', 'reconcileSwapLiveGasBeforeSignAsync', 'isSwapMaxSweepActive', 'evaluateSwapButtonState', 'updateSwapPrimaryButtonState', 'applySwapMaxSpendableFix', 'isStablecoinSymbol', 'toggleSwapRateOrientation']],
    ['110-swap-quote', ['getSwapPlanDomain', 'warnSwapDomainFallback', 'renderSwapView', 'setSwapSlippage', 'handleSwapRecipientInput', 'resetSwapQuoteDisplay', 'handleSwapAmountInput', 'setSwapMaxAmount', 'fetchLiveSwapQuoteAsync', 'clearSwapAmountAndQuote', 'flipSwapTokens', 'scheduleSwapQuote', 'setSwapError']],
    ['130-swap-orders', ['getSwapOrderStatusLabel', 'getSwapHistoryItems', 'renderSwapHistoryCard', 'renderSwapOrderCard', 'copySwapOrderDeposit', 'hasPendingSwapFollowUp', 'resumeActiveSwapFollowUp', 'refreshActiveSwapOrderStatus', 'submitSwapOrderTxHash', 'stopOrderStatusPolling', 'startOrderStatusPolling', 'clearActiveSwapOrder']],
    ['131-swap-orders-followup', ['getSwapFollowUpDomain', 'runActiveSwapFollowUp']],
    ['140-token-picker', ['openTokenPicker', 'openLimitTokenPicker', 'setTokenPickerChain', 'toggleTokenPickerMoreChains', 'toggleFavoriteSwapToken', 'renderTokenPickerList', 'selectSwapToken']],
    ['160-perps-core', ['getPerpsDomain', 'perpDomainFn', 'sanitizePinnedIntervals', 'loadPerpIntervalPrefs', 'savePerpIntervalPrefs', 'getPerpIntervalLabel', 'openPerpIntervalSheet', 'togglePerpIntervalEditMode', 'handlePerpIntervalPick', 'getPerpFavoriteCoins', 'togglePerpFavorite', 'formatPerpDisplayPair', 'getSelectedPerpMarket', 'formatPerpPx', 'syncPerpInputUnitUI', 'evaluatePerpOrderState', 'formatCompactUsd', 'updatePerpTpSlEstimateTooltip']]
  ];

  // F4：分片文本已并入 surface 模块（一模块多片）；函数声明必须存在（120 在 121 之前调用，靠 function 提升）。
  // F4：分片文本已并入 surface 模块（一模块多片）；同名转发必须是模块真实导出的函数。
  const SURFACE_OF = {
    '070-home': 'wallet', '081-send-receipt': 'send', '115-tx-flow-ui': 'swap',
    '121-swap-execute-prl': 'swap-exec', '122-swap-execute-relay': 'swap-exec',
    '100-swap-state': 'swap', '101-swap-catalog': 'swap', '110-swap-quote': 'swap',
    '130-swap-orders': 'swap-exec', '131-swap-orders-followup': 'swap-exec',
    '140-token-picker': 'swap-exec', '160-perps-core': 'perps'
  };
  it.each(SHARDS)('%s 的同名转发函数全部存在', async (file, names) => {
    const mod = await import(`../../src/app/legacy/surface/${SURFACE_OF[file]}.mjs`);
    for (const name of names) expect(typeof mod[name], `${file}:${name}`).toBe('function');
  });

  it('070 薄桥调用后真实到达模块 + 宿主（Hero 视图模型）', () => {
    const src = readSurfaceSlice('wallet', 'Header & Home Wallet Rendering');
    const applied = [];
    const factory = new Function(
      'getState', 't', 'shortenAddr', 'getActiveWalletWcSessions', 'renderUnifiedAssetList', 'copyText', 'openNearAccountSheet', 'switchTab', 'safeRequire',
      `${src}\nreturn { renderHeaderAndHero, copyActiveNearId };`
    );
    const api = factory(
      () => ({ getActiveWallet: () => ({ nearNamedAccount: 'bob.near' }), wc: {} }),
      (zh) => zh, (a) => String(a), () => [], () => {},
      (text) => applied.push(text), () => {}, () => {}, legacyRequire
    );
    expect(api.renderHeaderAndHero()).toBeUndefined();
    api.copyActiveNearId();
    expect(applied[0]).toBe('bob.near');
  });

  it('121/122 薄桥调用后真实到达模块（PRL 端口能力探测）', () => {
    const src121 = readSurfaceSlice('swap-exec', 'Swap Execute Core');
    const src122 = readSurfaceSlice('swap-exec', 'Swap Execute Core');
    const mk = (src, names) => new Function('t', 'toUserFriendlyError', 'getSwapExecDomain', 'safeRequire', `${src}\nreturn { ${names.join(', ')} };`)(
      (zh) => zh, (e, zh) => (e && e.message) || zh, () => null, legacyRequire
    );
    const api = Object.assign(
      mk(src121, ['buildSwapPrlPorts', 'runPrlSwapRoutesViaDomain']),
      mk(src122, ['buildSwapRelayPorts', 'runRelaySwapRoutesViaDomain'])
    );
    const prl = api.buildSwapPrlPorts({ wallet: { id: 'w' }, contracts: {}, basePorts: {} });
    const relay = api.buildSwapRelayPorts({ wallet: { id: 'w' }, intents: {}, contracts: {}, basePorts: {} });
    expect(prl.hasNearDclPoolSwap).toBe(false);
    expect(relay.hasExecuteEvmRawSteps).toBe(false);
    expect(typeof prl.describeStage2PrlBridgeFailure).toBe('function');
  });
});

