// 接线测试（真实执行，不读全局桥）：
// - store/onboarding：通过 createOnboardingFeature(ports) 直接装配真实模块，断言流程状态机 / 助记词分类 / 双清计划来自 Domain。
// - store/tx-flow-ui：通过 createTxFlowUi(ports) + PanelSlot 登记装配真实模块，断言步骤条状态机委托 Domain。
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import * as onboardingDomain from '../../src/domain/wallet/onboarding.mjs';
import * as txFlowDomain from '../../src/domain/wallet/tx-flow.mjs';
import * as txFlowPlanDomain from '../../src/domain/wallet/tx-flow-plan.mjs';
import * as stateCore from '../../src/app/store/state-core.mjs';
import { resetFormFields } from '../../src/app/store/dom.mjs';
import { createOnboardingFeature } from '../../src/app/store/onboarding.mjs';
import { createTxFlowUi } from '../../src/app/store/tx-flow-ui.mjs';
import { registerPanelSlot } from '../../src/app/store/useWalletStore.js';
import { crypto as infraCrypto } from '../../src/infra/crypto/index.mjs';

const require = createRequire(import.meta.url);
const calls = { plan: 0, visibility: 0, classify: 0, submitPlan: 0, switchReset: 0, removal: 0, stepState: 0, stepUpdate: 0, mode: 0, view: 0 };
const mounts = { txFlow: [] };
const domMap = new Map();

function makeClassList(el) {
  return {
    add: (...n) => n.forEach((x) => el._classes.add(x)),
    remove: (...n) => n.forEach((x) => el._classes.delete(x)),
    toggle: (name, force) => {
      const on = force === undefined ? !el._classes.has(name) : Boolean(force);
      if (on) el._classes.add(name); else el._classes.delete(name);
      return on;
    },
    contains: (name) => el._classes.has(name)
  };
}

function makeElement(id, tag = 'div') {
  const el = {
    id,
    tagName: String(tag).toUpperCase(),
    value: '',
    textContent: '',
    placeholder: '',
    disabled: false,
    style: {},
    dataset: {},
    _classes: new Set(),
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
  return el;
}

function element(id, tag = 'div') {
  if (!domMap.has(id)) domMap.set(id, makeElement(id, tag));
  return domMap.get(id);
}

const domIds = [
  'view-onboarding', 'bottom-nav', 'view-wallet', 'view-swap', 'view-perp', 'view-earn', 'view-hub',
  'onboard-choice-panel', 'onboard-create-panel', 'onboard-import-panel',
  'onboard-create-name', 'onboard-import-phrase', 'onboard-import-name', 'onboard-import-status',
  'onboard-seed-grid', 'btn-confirm-import-wallet', 'btn-confirm-create-wallet',
  'sheet-tx-flow', 'tx-flow-backdrop', 'sheet-backup', 'backup-keys-content',
  'swap-amount-in', 'swap-recipient-input', 'mining-address-input', 'limit-amount-in', 'limit-target-rate', 'toast'
];

let onboardApi;
let state;
let txPart;
let unregisterTxFlowSlot = () => {};
let spiedTxFlowDomain;

function installDom() {
  for (const id of domIds) element(id);
  globalThis.document = {
    hidden: false,
    activeElement: null,
    documentElement: { lang: 'en', classList: makeClassList({ _classes: new Set() }) },
    body: { classList: makeClassList({ _classes: new Set() }), appendChild() {} },
    getElementById: (id) => domMap.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => makeElement('', tag),
    createElementNS: (ns, tag) => makeElement('', tag),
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
}

function makeTestState() {
  return {
    lang: 'zh',
    currentLang: 'zh',
    activeTab: 'wallet',
    activeWalletId: null,
    wallets: [],
    pendingMnemonic: '',
    expandedSymbol: null,
    swap: { amountIn: '', quoteData: null, recipientAddress: '', activeOrder: null },
    limit: { amountIn: '', targetRate: '', errorMsg: '', pickerSide: null },
    staking: { amountIn: '' },
    perp: { account: null, fundingQuote: null },
    mining: { minerAddress: '', telemetry: null, sweepQuote: null },
    send: { recipient: '', amount: '', detectedNetwork: null, quote: null },
    wc: { pendingProposal: null, pendingRequest: null },
    txModal: { currentItem: null },
    getActiveWallet() { return this.wallets.find((w) => w.id === this.activeWalletId) || null; },
    normalizeWalletRecord: stateCore.normalizeWalletRecord,
    saveWallets() {},
    saveWalletsDebounced() {}
  };
}

function buildSpiedTxFlowDomain() {
  return Object.assign({}, txFlowDomain, txFlowPlanDomain, {
    transitionTxFlow: (st, action) => { calls.mode += 1; return txFlowDomain.transitionTxFlow(st, action); },
    createTxFlowStepperState: (args) => { calls.stepState += 1; return txFlowDomain.createTxFlowStepperState(args); },
    applyTxFlowStepUpdate: (...args) => { calls.stepUpdate += 1; return txFlowDomain.applyTxFlowStepUpdate(...args); },
    buildTxFlowStepperView: (st) => { calls.view += 1; return txFlowDomain.buildTxFlowStepperView(st); }
  });
}

function loadTxFlowPart() {
  return createTxFlowUi({
    $: (id) => domMap.get(id) || null,
    getState: () => state,
    t: (zh) => zh,
    shortenAddr: (addr) => String(addr || '').slice(0, 6),
    getWalletDefaultRecipientForChain: () => '0xrecipient',
    isDirectOneClickQuote: () => false,
    getExplorerTxUrl: (chain, hash) => `https://explorer/${chain}/${hash}`,
    toUserFriendlyError: (err) => String(err),
    getTxFlowDomain: () => spiedTxFlowDomain,
    pushPanelProps: (slotId, props) => { if (slotId === 'sheet-tx-flow') mounts.txFlow.push(props); return true; }
  });
}

beforeAll(() => {
  installDom();
  require('../../bip39-wordlist.js');
  state = makeTestState();
  spiedTxFlowDomain = buildSpiedTxFlowDomain();
  onboardApi = createOnboardingFeature({
    $: (id) => element(id),
    getState: () => state,
    getCrypto: () => infraCrypto,
    getContracts: () => ({}),
    t: (zh) => zh,
    showToast: (msg) => { element('toast').textContent = String(msg); },
    toUserFriendlyError: (err) => String(err),
    escapeHtml: (s) => String(s),
    shortenAddr: (a) => String(a || ''),
    unmountPreactContainer: () => {},
    copyText: () => {},
    openSheet: () => {},
    closeAllSheets: () => {},
    switchTab: (tab) => { state.activeTab = tab; },
    renderAll: () => {},
    renderHeaderAndHero: () => {},
    refreshAllBalancesAsync: async () => {},
    ensureWalletVaultAsync: async () => ({}),
    verifySecurityAuthAsync: async () => true,
    showConfirmDialogAsync: async () => true,
    resetFormFields,
    clearDAppWalletConnections: () => {},
    syncDAppSessionForWallet: () => {},
    getFramework: () => ({
      mountOnboardSeedGrid: () => {},
      mountBackupSecretsPanel: () => {},
      mountWalletListPanel: () => {}
    }),
    backupState: () => ({ revealActive: false, rows: null }),
    setBackupRevealActive: () => {},
    setBackupRows: () => {},
    getTokenDetailState: () => null
  });
  // 单根 Preact 应用里 `#sheet-tx-flow` 是 PanelSlot；登记后 hasMountTarget 才为 true（与真实 App 一致）。
  unregisterTxFlowSlot = registerPanelSlot('sheet-tx-flow');
  txPart = loadTxFlowPart();
});

afterAll(() => {
  unregisterTxFlowSlot();
  delete globalThis.BIP39_WORDLIST;
  delete globalThis.document;
  delete globalThis.window;
  delete globalThis.localStorage;
});

describe('接线 · store/onboarding → Domain', () => {
  it('导入面板显隐来自 Domain 计划（三块面板互斥，输入框清空）', () => {
    onboardApi.openImportWalletFlow();
    expect(element('onboard-choice-panel').classList.contains('hidden')).toBe(true);
    expect(element('onboard-create-panel').classList.contains('hidden')).toBe(true);
    expect(element('onboard-import-panel').classList.contains('hidden')).toBe(false);
    expect(element('onboard-import-phrase').value).toBe('');
  });

  it('实时校验走 Domain 分类：合法 → 绿色 + 词数文案', () => {
    element('onboard-import-phrase').value = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const res = onboardApi.validateOnboardImportLive();
    expect(res.valid).toBe(true);
    expect(element('onboard-import-status').textContent).toContain('有效 12 词助记词');
    expect(element('onboard-import-status').style.color).toBe('var(--near-emerald)');
  });

  it('少词输入 → 红色词数错误（Domain 判定，不落钱包）', () => {
    element('onboard-import-phrase').value = 'abandon abandon about';
    onboardApi.validateOnboardImportLive();
    expect(element('onboard-import-status').textContent).toContain('检测到 3 个单词');
    expect(element('onboard-import-status').style.color).toBe('var(--rose-alert)');
  });

  it('返回选择面板 = Domain back 转换；追加钱包入口 = startAdditional', () => {
    onboardApi.cancelOnboardSubPanel();
    expect(element('onboard-choice-panel').classList.contains('hidden')).toBe(false);
    onboardApi.startAdditionalWalletImport();
    expect(element('view-onboarding').classList.contains('hidden')).toBe(false);
    expect(element('bottom-nav').classList.contains('hidden')).toBe(true);
  });

  it('切换钱包：双清计划来自 Domain，金额/委托价/收款地址全部清空', () => {
    const w1 = state.normalizeWalletRecord({ id: 'w_a', name: 'A', address: 'prlA' });
    const w2 = state.normalizeWalletRecord({ id: 'w_b', name: 'B', address: 'prlB' });
    state.wallets = [w1, w2];
    state.activeWalletId = w1.id;
    state.swap.amountIn = '99';
    state.limit.amountIn = '7';
    state.limit.targetRate = '3.5';
    element('swap-amount-in').value = '99';
    element('swap-recipient-input').value = '0xr';
    element('limit-amount-in').value = '7';
    element('limit-target-rate').value = '3.5';
    onboardApi.switchActiveWallet(w2.id);
    expect(state.activeWalletId).toBe(w2.id);
    expect(state.swap.amountIn).toBe('');
    expect(state.limit.amountIn).toBe('');
    expect(state.limit.targetRate).toBe('');
    expect(element('swap-amount-in').value).toBe('');
    expect(element('swap-recipient-input').value).toBe('');
    expect(element('limit-amount-in').value).toBe('');
    expect(element('limit-target-rate').value).toBe('');
    expect(element('mining-address-input').value).toBe('prlB');
  });

  it('只剩一个钱包时不移除（Domain 判定，不动 state）', () => {
    const only = state.normalizeWalletRecord({ id: 'w_only', name: 'Only' });
    state.wallets = [only];
    state.activeWalletId = only.id;
    onboardApi.deleteWalletById('w_only');
    expect(state.wallets.length).toBe(1);
  });
});

describe('接线 · store/tx-flow-ui → Domain', () => {
  it('步骤条状态/视图来自 Domain，setStep 走 Domain 更新并生成 explorer 链接', () => {
    mounts.txFlow.length = 0;
    const stepper = txPart.createTxStepperController('正在执行兑换', [{ title: 'a' }, { title: 'b' }]);
    expect(calls.stepState).toBeGreaterThan(0);
    expect(calls.view).toBeGreaterThan(0);
    expect(mounts.txFlow.length).toBe(1);
    expect(mounts.txFlow[0]).toMatchObject({ open: true, mode: 'stepper' });
    expect(mounts.txFlow[0].stepper.steps.map((s) => s.title)).toEqual(['a', 'b']);
    expect(txPart.isTxFlowBusy()).toBe(true);

    stepper.setStep(0, 'done', { txHash: '0xabc', chain: 'eth' });
    expect(calls.stepUpdate).toBeGreaterThan(0);
    const last = mounts.txFlow[mounts.txFlow.length - 1].stepper;
    expect(last.steps[0].status).toBe('done');
    expect(last.steps[0].explorerUrl).toBe('https://explorer/eth/0xabc');
  });

  it('越界索引被忽略（不抛错、不改状态）', () => {
    const stepper = txPart.createTxStepperController('T', [{ title: 'a' }]);
    const prevStatus = mounts.txFlow[mounts.txFlow.length - 1].stepper.steps[0].status;
    expect(() => stepper.setStep(5, 'done')).not.toThrow();
    expect(mounts.txFlow[mounts.txFlow.length - 1].stepper.steps[0].status).toBe(prevStatus);
  });

  it('终态后 setStep 被 Domain 拒绝，旧层只留痕不崩溃', () => {
    const stepper = txPart.createTxStepperController('T', [{ title: 'a' }]);
    stepper.finish(true, { text: 'ok', doneTitle: '完成' });
    expect(txPart.isTxFlowBusy()).toBe(false);
    expect(() => stepper.setStep(0, 'active')).not.toThrow();
    const last = mounts.txFlow[mounts.txFlow.length - 1].stepper;
    expect(last.finished).toBe(true);
    expect(last.steps[0].status).toBe('pending');
  });

  it('执行中的步骤条不被新预览顶掉（Domain 拒绝 → 按取消处理）', async () => {
    txPart.createTxStepperController('运行中', [{ title: 'a' }]);
    const accepted = await txPart.openTxPreviewModalAsync({ title: '新交易' });
    expect(accepted).toBe(false);
    expect(txPart.isTxFlowBusy()).toBe(true);
    expect(mounts.txFlow[mounts.txFlow.length - 1].mode).toBe('stepper');
    txPart.closeTxFlowModal();
    expect(txPart.isTxFlowBusy()).toBe(false);
  });

  it('关闭后可再开预览，取消 = resolve(false)，确认 = resolve(true)', async () => {
    const cancelled = txPart.openTxPreviewModalAsync({ title: '确认兑换' });
    let last = mounts.txFlow[mounts.txFlow.length - 1];
    expect(last).toMatchObject({ open: true, mode: 'preview' });
    last.onCancel();
    expect(await cancelled).toBe(false);

    const confirmed = txPart.openTxPreviewModalAsync({ title: '确认兑换' });
    last = mounts.txFlow[mounts.txFlow.length - 1];
    last.onConfirm();
    expect(await confirmed).toBe(true);
    txPart.closeTxFlowModal();
  });

  it('链名/金额格式化与预览计划委托 Domain（080/151/164 仍可直接调用）', () => {
    expect(txPart.getTxFlowChainName('hood')).toBe('Robinhood Chain');
    expect(txPart.formatTxFlowUsd(3.5)).toBe('≈ $3.50');
    expect(txPart.formatTxFlowNum(0)).toBe('--');
    const plan = txPart.buildSwapTxFlowPlan({
      wallet: { name: 'Main', nearAddress: 'near1' },
      fromToken: { symbol: 'NEAR', blockchain: 'near' },
      toToken: { symbol: 'USDC', blockchain: 'near' },
      amtStr: '10'
    });
    expect(plan.steps).toHaveLength(1);
    expect(plan.previewConfig.subtitle).toBe('NEAR → USDC');
    expect(plan.previewConfig.slippageText).toBe('1.00%');
  });
});
