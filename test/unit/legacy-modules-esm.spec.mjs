// 060/061 · 090 · 170 · 210 五片 ESM 化的真实行为测试。
// 口径：调用真实模块函数、断言运行结果（端口被谁调用、state 写回、视图模型内容、失败时是否 `--`），
// 不做「读源码找字符串」的检查；旧分片薄桥的整链接线另有 token-detail-flow.spec / earn-limit-ui-wiring.spec
// 与 E2E 92/93/94 覆盖。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as tokenDetail from '../../src/app/legacy/modules/token-detail.mjs';
import { createReceiveFeature } from '../../src/domain/wallet/receive.mjs';
import { deriveAllChainKeysAsync } from '../../src/infra/crypto/derive.mjs';
import { createNearStorageReclaimController } from '../../src/chains/near/storage.mjs';
import * as earn from '../../src/app/store/earn.mjs';

const BRIDGE_KEYS = ['Near' + 'CATokenDetail', 'Near' + 'CAReceive', 'Near' + 'CAEarn'];
const saved = {};

beforeEach(() => {
  for (const key of [...BRIDGE_KEYS, 'Near' + 'CAFramework', 'Near' + 'CAExecution', '__NEARCA_RECEIVE_PANEL__', '__NEARCA_TOKEN_DETAIL_SHEET__', 'document']) {
    saved[key] = Object.prototype.hasOwnProperty.call(globalThis, key) ? globalThis[key] : undefined;
  }
});

afterEach(() => {
  for (const key of Object.keys(saved)) {
    if (saved[key] === undefined) delete globalThis[key];
    else globalThis[key] = saved[key];
  }
  vi.restoreAllMocks();
});

function fakeElement(id, attributes = {}) {
  const classes = new Set();
  const el = {
    id,
    value: '',
    textContent: '',
    disabled: false,
    dataset: {},
    getAttribute: (k) => (k in attributes ? attributes[k] : null),
    setAttribute: (k, v) => { attributes[k] = v; },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c)))
    }
  };
  let html = '';
  Object.defineProperty(el, 'innerHTML', { configurable: true, get: () => html, set: (v) => { html = v; } });
  return el;
}

const t = (zh, en) => (en === undefined ? zh : en);
const formatBal = (v, d) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '--' : `${Number(v).toFixed(d || 2)}`);

describe('ESM 模块：迁移后不再发布旧全局桥，未注入端口 fail-closed', () => {
  it('token-detail 仍发布 globalThis[计算键]；earn 已下沉 store，旧桥不存在', () => {
    expect(globalThis[BRIDGE_KEYS[0]]).toBe(tokenDetail.TOKEN_DETAIL_API);
    expect(globalThis[BRIDGE_KEYS[2]]).toBeUndefined();
    expect(typeof earn.EARN_API.getEarnCtrl).toBe('function');
    expect(typeof globalThis[BRIDGE_KEYS[0]].openTokenDetailSheet).toBe('function');
    expect(typeof earn.getEarnCtrl).toBe('function');
    // receive 已迁入 src/domain/wallet/receive.mjs，不再有 legacy 模块/全局桥。
    expect(globalThis[BRIDGE_KEYS[1]]).toBeUndefined();
    // near-storage 已迁入 Chains（createNearStorageReclaimController），不再发布旧全局桥。
    expect(globalThis['Near' + 'CANearStorage']).toBeUndefined();
  });

  it('未注入端口时抛 HOST_MISSING，不静默跑空', () => {
    const receive = createReceiveFeature({});
    earn.bindEarnHost(null);
    tokenDetail.bindTokenDetailHost(null);
    expect(() => receive.renderReceiveSheet()).toThrow(/RECEIVE_HOST_MISSING/);
    expect(() => earn.renderEarnView()).toThrow(/EARN_HOST_MISSING/);
    expect(() => tokenDetail.openTokenDetailSheet('PRL')).toThrow(/TOKEN_DETAIL_HOST_MISSING/);
  });
});

describe('receive（Domain）· 收款视图模型与 QTC 编排', () => {
  function setup({ network = 'near', wallet = { id: 'w1', nearNamedAccount: 'bob.near' } } = {}) {
    const state = {
      receive: { selectedNetwork: network },
      lang: 'en',
      getActiveWallet: () => wallet,
      saveWallets: vi.fn()
    };
    const opened = [];
    const toasts = [];
    const copied = [];
    const pushed = [];
    const qr = [];
    const intents = {
      QTC_ORIGIN_ASSET_ID: 'nep141:qtc.omft.near',
      QTC_NEAR_ASSET_ID: '1cs_v1:near:nep141:qtc.omft.near',
      requestCrossChainDepositAddress: vi.fn(async () => ({ ok: true, depositAddress: 'qtc-addr-1' }))
    };
    globalThis['__NEARCA_RECEIVE_PANEL__'] = { apply: (vm) => pushed.push(vm) };
    const feature = createReceiveFeature({
      $: () => null,
      getState: () => state,
      getIntents: () => intents,
      t,
      showToast: (m) => toasts.push(m),
      toUserFriendlyError: (err, zh, en) => en,
      copyText: (text, label) => copied.push([text, label]),
      openSheet: (id) => opened.push(id),
      renderQrInto: (...args) => qr.push(args),
      getPanelBridge: () => globalThis['__NEARCA_RECEIVE_PANEL__'] || null
    });
    return { state, opened, toasts, copied, pushed, qr, intents, wallet, feature };
  }

  it('地址就绪时推 address 模型，二维码走共享画布端口', () => {
    const ctx = setup();
    const vm = ctx.feature.openReceiveSheet('NEAR');
    expect(ctx.state.receive.selectedNetwork).toBe('near');
    expect(ctx.opened).toEqual(['sheet-receive']);
    expect(ctx.pushed.at(-1)).toMatchObject({ mode: 'address', addrText: 'bob.near', qrText: 'bob.near', qrSize: 172 });
    expect(vm).toBe(ctx.pushed.at(-1));
    ctx.pushed.at(-1).drawQr('x', 10);
    expect(ctx.qr).toEqual([['receive-qr-container', 'x', 10]]);
  });

  it('地址缺失时不写 0、不写占位地址：模型留空由面板渲染 `--`', () => {
    const ctx = setup({ wallet: { id: 'w1' } });
    ctx.feature.openReceiveSheet('near');
    const vm = ctx.pushed.at(-1);
    expect(vm.mode).toBe('qtc-error');
    expect(vm.addrText).toBe('');
    expect(vm.qrText).toBe('');
    expect(JSON.stringify(vm)).not.toContain('"0"');
  });

  it('QTC 存款地址缺失 → qtc-loading 模型；拿到地址后写回钱包并重绘', async () => {
    const wallet = { id: 'w1', nearNamedAccount: 'bob.near' };
    const ctx = setup({ network: 'qtc', wallet });
    ctx.feature.openReceiveSheet('qtc');
    expect(ctx.pushed.at(-1).mode).toBe('qtc-loading');
    await new Promise((r) => setTimeout(r, 0));
    expect(ctx.pushed.at(-1)).toMatchObject({ mode: 'address', addrText: 'qtc-addr-1' });
    expect(ctx.intents.requestCrossChainDepositAddress).toHaveBeenCalledTimes(1);
    expect(wallet.qtcDepositAddress).toBe('qtc-addr-1');
    expect(ctx.state.saveWallets).toHaveBeenCalledTimes(1);
    expect(ctx.intents.requestCrossChainDepositAddress.mock.calls[0][0]).toMatchObject({
      originAsset: 'nep141:qtc.omft.near', destinationAsset: '1cs_v1:near:nep141:qtc.omft.near', nearAccountId: 'bob.near'
    });
  });

  it('复制地址：地址为空（错误态）时不写剪贴板', () => {
    const ctx = setup({ wallet: { id: 'w1' } });
    ctx.feature.copyReceiveAddress();
    expect(ctx.copied).toEqual([]);
  });

  it('收款地址与真实地址派生逐链对照（NEAR hex / EVM EIP-55 / SOL base58 / BTC·PRL taproot）', async () => {
    const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const keys = await deriveAllChainKeysAsync(MNEMONIC);
    const wallet = {
      id: 'w-derived',
      nearAddress: keys.nearAddress,
      nearNamedAccount: '',
      evmPrivateKey: keys.nearPrivateKey,
      evmAddress: keys.evmAddress,
      mpcEvmAddress: keys.mpcEvmAddress,
      solAddress: keys.solAddress,
      btcAddress: keys.btcAddress,
      address: keys.pearlAddress
    };
    const ctx = setup({ wallet });
    const options = ctx.feature.resolveReceiveNetworkOptions(wallet);
    const byKey = Object.fromEntries(options.map((o) => [o.key, o.addr]));

    // NEAR 地址是 ed25519 公钥 hex（派生实现同源）
    expect(byKey.near).toBe(keys.nearAddress);
    expect(byKey.near).toMatch(/^[0-9a-f]{64}$/);
    // 本地 EVM 私钥存在时优先 wallet.evmAddress，必须是 EIP-55 校验和格式且等于派生结果
    expect(byKey.evm).toBe(keys.evmAddress);
    expect(byKey.evm).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(byKey.evm).toMatch(/[A-F]/);
    // Solana base58（32 字节公钥编码）
    expect(byKey.sol).toBe(keys.solAddress);
    expect(byKey.sol).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    // BTC / PRL 都是 taproot（bech32m，不同 HRP 前缀）
    expect(byKey.btc).toBe(keys.btcAddress);
    expect(byKey.btc.startsWith('bc1p')).toBe(true);
    expect(byKey.prl).toBe(keys.pearlAddress);
    expect(byKey.prl.startsWith('prl1p')).toBe(true);
  });
});

describe('NEAR 存储押金 · 扫描/选择/回收编排（Chains createNearStorageReclaimController）', () => {
  function setup({ accounts = [], scanImpl, wallet = { id: 'w1', nearNamedAccount: 'bob.near' } } = {}) {
    const state = { lang: 'en', getActiveWallet: () => wallet };
    const pushes = [];
    const opened = [];
    const toasts = [];
    const executed = [];
    const steps = [];
    const contracts = {
      scanNearReclaimableStorageAsync: scanImpl || vi.fn(async () => ({ accounts })),
      executeNearStorageReclaim: vi.fn(async (args) => { executed.push(args); return { txHashes: ['HASH1'], reclaimedCount: args.contracts.length }; })
    };
    const stepper = {
      setStep: (i, st, extra) => steps.push([i, st, extra || null]),
      finish: (ok, msg) => steps.push(['finish', ok, msg])
    };
    const ctrl = createNearStorageReclaimController({
      $: () => null,
      getState: () => state,
      getContracts: () => contracts,
      t,
      showToast: (m) => toasts.push(m),
      toUserFriendlyError: (err, zh, en) => en,
      shortenAddr: (a) => `${a.slice(0, 4)}…`,
      openSheet: (id) => opened.push(id),
      pushPanel: (extra) => { pushes.push(extra); return true; },
      refreshAllBalancesAsync: vi.fn(),
      openTxPreviewModalAsync: vi.fn(async () => true),
      verifySecurityAuthAsync: vi.fn(async () => true),
      closeTxFlowModal: vi.fn(),
      createTxStepperController: () => stepper
    });
    return { state, pushes, opened, toasts, executed, steps, contracts, ctrl };
  }

  const ACCOUNTS = [
    { contractId: 'a.near', isEmpty: true, depositNear: 0.25 },
    { contractId: 'b.near', isEmpty: false, depositNear: 0.5 },
    { contractId: 'c.near', isEmpty: true, depositNear: 0.125 }
  ];

  it('打开即扫描：结果推面板，只有空合约默认勾选', async () => {
    const ctx = setup({ accounts: ACCOUNTS });
    ctx.ctrl.openNearStorageReclaimSheet();
    expect(ctx.opened).toEqual(['sheet-near-storage']);
    expect(ctx.pushes[0]).toMatchObject({ accounts: [], loading: true });
    await new Promise((r) => setTimeout(r, 0));
    const snap = ctx.ctrl.getNearStoragePanelState();
    expect(snap.accounts).toHaveLength(3);
    expect(snap.selectedContracts.sort()).toEqual(['a.near', 'c.near']);
    expect(snap.errorMsg).toBe('');
  });

  it('勾选/取消只改选择态并重推视图模型', async () => {
    const ctx = setup({ accounts: ACCOUNTS });
    ctx.ctrl.openNearStorageReclaimSheet();
    await new Promise((r) => setTimeout(r, 0));
    ctx.ctrl.toggleNearStorageItem('b.near', true);
    ctx.ctrl.toggleNearStorageItem('a.near', false);
    expect(ctx.ctrl.getNearStoragePanelState().selectedContracts.sort()).toEqual(['b.near', 'c.near']);
    expect(ctx.pushes.length).toBe(4);
  });

  it('回收只提交「空 + 已勾选」的合约，成功后 toast 带哈希与新扫描', async () => {
    const ctx = setup({ accounts: ACCOUNTS });
    ctx.ctrl.openNearStorageReclaimSheet();
    await new Promise((r) => setTimeout(r, 0));
    await ctx.ctrl.executeNearStorageReclaimUI();
    expect(ctx.executed).toHaveLength(1);
    expect(ctx.executed[0].contracts.map((c) => c.contractId).sort()).toEqual(['a.near', 'c.near']);
    expect(ctx.steps[0]).toEqual([0, 'active', null]);
    expect(ctx.steps.find((s) => s[0] === 'finish')[1]).toBe(true);
    expect(ctx.toasts.at(-1)).toContain('Reclaimed +0.37500 NEAR');
    expect(ctx.contracts.scanNearReclaimableStorageAsync).toHaveBeenCalledTimes(2);
  });

  it('扫描失败只写错误文案、清空列表，不回填假数据', async () => {
    const ctx = setup({ scanImpl: vi.fn(async () => { throw new Error('timeout'); }) });
    ctx.ctrl.openNearStorageReclaimSheet();
    await new Promise((r) => setTimeout(r, 0));
    const snap = ctx.ctrl.getNearStoragePanelState();
    expect(snap.errorMsg).toBe('Scan failed');
    expect(snap.accounts).toEqual([]);
    expect(ctx.pushes.at(-1)).toMatchObject({ accounts: [] });
  });

  it('无 NEAR 账户时不打开面板，只给提示', () => {
    const ctx = setup({ wallet: null });
    ctx.ctrl.openNearStorageReclaimSheet();
    expect(ctx.opened).toEqual([]);
    expect(ctx.toasts.at(-1)).toContain('not available for this account');
  });

  it('缺宿主端口时 fail-closed：直接抛 NEAR_STORAGE_HOST_MISSING', () => {
    const ctrl = createNearStorageReclaimController({ t: (zh) => zh });
    expect(() => ctrl.getNearStoragePanelState()).not.toThrow();
    expect(() => ctrl.openNearStorageReclaimSheet()).toThrow('NEAR_STORAGE_HOST_MISSING:getState');
  });
});

describe('061 token-detail · 视图模型推送与活动写回端口', () => {
  it('openTokenDetailSheet 把 state/弹窗/取数端口交给 Domain 控制器，页面零 innerHTML', async () => {
    const ds = { symbolKey: '', chainFilter: 'all', historyLoading: false, partial: false, historyItems: [], fetchSeq: 0 };
    const wallet = { id: 'w1', nearNamedAccount: 'bob.near' };
    const merged = [{ txHash: 'h1' }];
    const openSheet = vi.fn();
    const pushed = [];
    const htmlWrites = [];
    const el = fakeElement('sheet-token-detail');
    const innerHTMLDesc = Object.getOwnPropertyDescriptor(el, 'innerHTML');
    Object.defineProperty(el, 'innerHTML', { get: innerHTMLDesc.get, set: (v) => { htmlWrites.push(v); } });

    const domain = {
      getMergedTokenHistoryItems: vi.fn(() => merged),
      createTokenDetailController: vi.fn((ports) => ({
        openTokenDetailSheet: (sym, cf) => {
          expect(ports.getDetailState()).toBe(ds);
          expect(typeof ports.renderTokenDetailSheet).toBe('function');
          expect(typeof ports.fetchTokenDetailHistoryAsync).toBe('function');
          ports.getDetailState().symbolKey = String(sym).toUpperCase();
          ports.getDetailState().chainFilter = cf;
          ports.openSheet('sheet-token-detail');
        },
        setTokenDetailChain: vi.fn(),
        openTokenDetailPool: vi.fn(),
        openAllTokenHistorySheet: vi.fn(),
        openAllMiningPayoutHistorySheet: vi.fn(),
        navigateBackFromTxHistory: vi.fn(),
        navigateBackFromTxDetail: vi.fn(),
        openTxDetailSheet: vi.fn()
      })),
      recordWalletActivity: vi.fn(() => true)
    };
    globalThis['Near' + 'CAExecution'] = { tokenDetail: domain };

    tokenDetail.bindTokenDetailHost({
      $: (id) => (id === 'sheet-token-detail' ? el : null),
      getState: () => ({ lang: 'en', getActiveWallet: () => wallet, txModal: {} }),
      getTokens: () => ({ getChainMeta: () => ({ name: 'NEAR', shortName: 'NEAR' }) }),
      getContracts: () => ({}),
      getDetailState: () => ds,
      getLastMergedItems: () => merged,
      setLastMergedItems: vi.fn(),
      getLastMiningPayouts: () => [],
      t,
      formatBal,
      openSheet,
      closeAllSheets: vi.fn(),
      switchTab: vi.fn(),
      selectStakingPool: vi.fn(),
      ensureStakingMetricsFresh: vi.fn(),
      clearSheetScrollPositions: vi.fn(),
      saveSheetScrollPosition: vi.fn()
    });

    tokenDetail.openTokenDetailSheet('prl', 'near');
    expect(ds.symbolKey).toBe('PRL');
    expect(ds.chainFilter).toBe('near');
    expect(openSheet).toHaveBeenCalledWith('sheet-token-detail');
    expect(htmlWrites).toEqual([]);
  });

  it('recordWalletActivity 只在 Domain 真正记录后通知 Preact 换币历史（hooks.onRecorded）', () => {
    const onRecorded = vi.fn();
    const saveWallets = vi.fn();
    const domain = {
      getMergedTokenHistoryItems: vi.fn(() => []),
      recordWalletActivity: vi.fn((wallet, activity, hooks) => { hooks.saveWallets(); hooks.onRecorded(); return true; })
    };
    globalThis['Near' + 'CAExecution'] = { tokenDetail: domain };
    tokenDetail.bindTokenDetailHost({
      getState: () => ({ saveWallets }),
      t
    });
    tokenDetail.recordWalletActivity({ id: 'w1' }, { type: 'send' }, { onRecorded });
    expect(domain.recordWalletActivity).toHaveBeenCalledTimes(1);
    expect(saveWallets).toHaveBeenCalledTimes(1);
    expect(onRecorded).toHaveBeenCalledTimes(1);
  });
});

describe('170 earn · 渲染编排走 Domain 计划 + 面板端口', () => {
  function plan() {
    return {
      activeFilter: 'all',
      searchQuery: '',
      posItems: [],
      poolViews: [{ id: 'p1' }],
      filteredPools: [{ id: 'p1', name: 'LiNEAR', inSymbol: 'NEAR', outSymbol: 'LiNEAR' }],
      activePool: { id: 'p1', name: 'LiNEAR', inSymbol: 'NEAR', outSymbol: 'LiNEAR', isLockConvert: false },
      avail: 12.5,
      lockDays: 181,
      unitRateText: '0.98 LiNEAR/NEAR',
      lockupNotice: ''
    };
  }

  function setup() {
    const els = new Map();
    const getEl = (id) => {
      if (!els.has(id)) els.set(id, fakeElement(id));
      return els.get(id);
    };
    const ctrl = {
      buildRenderPlan: vi.fn(() => plan()),
      syncPoolsSwr: vi.fn(),
      setFilter: vi.fn(),
      handleSearch: vi.fn(),
      selectLockTier: vi.fn(),
      selectPool: vi.fn(),
      setMaxAmount: vi.fn(),
      updateEstimatedOut: vi.fn(),
      executeStake: vi.fn(),
      executePositionAction: vi.fn()
    };
    const renderPoolsList = vi.fn();
    const createEarnController = vi.fn(() => ctrl);
    earn.bindEarnHost({
      $: getEl,
      getState: () => ({ lang: 'en', staking: { selectedPoolId: 'p1', loading: false, lockDays: 181 } }),
      getContracts: () => ({}),
      getTokens: () => ({ getChainMeta: () => null }),
      t,
      formatBal,
      escapeHtml: (s) => String(s),
      shortenAddr: (a) => a,
      isValidHttpsUrl: () => true,
      earnUiFn: (name) => (name === 'createEarnController' ? createEarnController : undefined),
      getPoolIconUrl: () => '',
      formatPoolTvlDisplay: () => '$1.2M',
      formatPoolApyText: () => '8.80%',
      formatPoolStakersText: () => '1,234',
      formatLockTierLabel: () => '181d',
      setHtmlIfChanged: vi.fn(),
      openSheet: vi.fn(),
      showToast: vi.fn(),
      refreshAllBalancesAsync: vi.fn(async () => {}),
      recordWalletActivity: vi.fn(),
      ensureEthersLoaded: vi.fn(),
      getTxFlowChainName: (c) => String(c).toUpperCase(),
      verifySecurityAuthAsync: vi.fn(async () => true),
      renderTokenDetailSheet: vi.fn(),
      renderPoolsList
    });
    return { els: getEl, ctrl, renderPoolsList, createEarnController };
  }

  it('renderEarnView 用 Domain 计划填文案并把池列表交给面板端口', () => {
    const ctx = setup();
    earn.renderEarnView();
    expect(ctx.renderPoolsList).toHaveBeenCalledTimes(1);
    const [, passedPlan, , buildPoolView] = ctx.renderPoolsList.mock.calls[0];
    expect(passedPlan.activePool.id).toBe('p1');
    expect(typeof buildPoolView).toBe('function');
    expect(ctx.els('earn-selected-title').textContent).toBe('LiNEAR (NEAR ➔ LiNEAR)');
    expect(ctx.els('earn-avail-balance').textContent).toBe('12.50000 NEAR');
    expect(ctx.els('earn-live-apy').textContent).toBe('8.80%');
    expect(ctx.els('earn-tvl-val').textContent).toBe('$1.2M');
    expect(ctx.els('earn-stakers-val').textContent).toBe('1,234');
    expect(ctx.els('earn-live-rate').textContent).toBe('0.98 LiNEAR/NEAR');
    expect(ctx.ctrl.updateEstimatedOut).toHaveBeenCalledTimes(1);
  });

  it('控制器单例：getEarnCtrl 复用同一实例，动作全部转发到 Domain 控制器', () => {
    const ctx = setup();
    const ctrlA = earn.getEarnCtrl();
    const ctrlB = earn.getEarnCtrl();
    expect(ctrlA).toBe(ctrlB);
    expect(ctx.createEarnController).toHaveBeenCalledTimes(1);
    earn.setEarnPoolFilter('featured');
    earn.handleEarnPoolSearch('near', true);
    earn.selectEarnLockTier(91);
    earn.selectStakingPool('p2');
    earn.setEarnMaxAmount();
    earn.updateEarnEstimatedOut();
    earn.executeSelectedStake();
    earn.executeEarnPositionAction('claim', 'p1', 1, null);
    expect(ctx.ctrl.setFilter).toHaveBeenCalledWith('featured');
    expect(ctx.ctrl.handleSearch).toHaveBeenCalledWith('near', true);
    expect(ctx.ctrl.selectLockTier).toHaveBeenCalledWith(91);
    expect(ctx.ctrl.selectPool).toHaveBeenCalledWith('p2');
    expect(ctx.ctrl.setMaxAmount).toHaveBeenCalledTimes(1);
    expect(ctx.ctrl.updateEstimatedOut).toHaveBeenCalledTimes(1);
    expect(ctx.ctrl.executeStake).toHaveBeenCalledTimes(1);
    expect(ctx.ctrl.executePositionAction).toHaveBeenCalledWith('claim', 'p1', 1, null);
  });

  it('Domain 控制器缺失时 fail-closed（不静默返回空计划）', () => {
    earn.bindEarnHost({ $: () => null, getState: () => ({ lang: 'en' }), t, earnUiFn: () => undefined });
    expect(() => earn.getEarnCtrl()).toThrow(/Earn controller unavailable/);
  });
});
