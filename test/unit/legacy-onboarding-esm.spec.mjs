// 真实行为测试：onboarding → src/app/store/onboarding.mjs（工厂 + 真实 Domain）。
// 直接调用真实模块 + 真实 Domain（src/domain/wallet/{onboarding,onboarding-flow}.mjs），断言：
// 1) 引导可见性/创建流程走 Domain 计划；2) 原始助记词只在模块闭包，绝不进 NearCAState；
// 3) 备份面板（reveal 前后复制权限）与钱包列表挂载真实接线；4) 未注入宿主时 fail-closed，Domain 静态可用。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOnboardingFeature } from '../../src/app/store/onboarding.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const safeRequire = createRequire(path.join(ROOT, 'src', 'ui-controller.js'));
const onboardingDomain = safeRequire('./domain/wallet/onboarding.mjs');

// 兼容原测试调用形态：bind 时新建工厂实例；reset 时按同一 host 重建（清空闭包内的助记词/控制器）。
let _boundHost = null;
let _feature = null;

function bindOnboardingHost(host) {
  _boundHost = host && typeof host === 'object' ? host : null;
  _feature = _boundHost ? createOnboardingFeature(_boundHost) : null;
  return _feature;
}

function resetOnboardingState() {
  _feature = _boundHost ? createOnboardingFeature(_boundHost) : null;
}

function api() {
  if (!_feature) throw new Error('ONBOARDING_HOST_MISSING');
  return _feature;
}

const getOnboardCtrl = () => api().getOnboardCtrl();
const renderOnboardingVisibility = () => api().renderOnboardingVisibility();
const openCreateWalletFlow = () => api().openCreateWalletFlow();
const cancelOnboardSubPanel = () => api().cancelOnboardSubPanel();
const copyPendingMnemonic = () => api().copyPendingMnemonic();
const openBackupKeysSheet = () => api().openBackupKeysSheet();
const toggleBackupKeysReveal = () => api().toggleBackupKeysReveal();
const copyTextValue = (...args) => api().copyTextValue(...args);
const openWalletSwitcherSheet = () => api().openWalletSwitcherSheet();
const renderWalletSwitcherList = () => api().renderWalletSwitcherList();

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

function makeClassList() {
  const classes = new Set();
  return {
    add: (...names) => names.forEach((n) => classes.add(n)),
    remove: (...names) => names.forEach((n) => classes.delete(n)),
    contains: (n) => classes.has(n),
    toggle: (n, force) => {
      const next = force === undefined ? !classes.has(n) : Boolean(force);
      if (next) classes.add(n); else classes.delete(n);
      return next;
    }
  };
}

function makeEl(id, tag = 'div') {
  return {
    id,
    tagName: tag.toUpperCase(),
    value: '',
    textContent: '',
    disabled: false,
    placeholder: '',
    innerHTML: '',
    style: {},
    attrs: {},
    classList: makeClassList(),
    querySelector() { return null; },
    setAttribute(k, v) { this.attrs[k] = String(v); }
  };
}

const IDS = ['view-onboarding', 'view-wallet', 'view-swap', 'view-perp', 'view-earn', 'view-hub', 'bottom-nav',
  'onboard-choice-panel', 'onboard-create-panel', 'onboard-import-panel', 'onboard-seed-grid', 'onboard-create-hint',
  'onboard-create-name', 'onboard-import-phrase', 'onboard-import-status', 'onboard-import-name',
  'btn-confirm-create-wallet', 'btn-confirm-import-wallet', 'sheet-backup', 'backup-keys-content',
  'wallets-switcher-list', 'sheet-wallets'];

const WALLET = {
  id: 'w_onboard',
  name: 'Primary',
  mnemonic: MNEMONIC,
  prlMnemonic: '',
  btcMnemonic: '',
  nearNamedAccount: 'alice.near',
  nearAddress: 'alice.near',
  nearPrivateKey: 'ed25519:near-secret',
  btcAddress: 'bc1qexample',
  btcPrivateKeyHex: 'ff00ff00',
  address: 'prl1example',
  privateKeyHex: 'deadbeef'
};

function buildEnv({ hasWallet = false } = {}) {
  const dom = new Map(IDS.map((id) => [id, makeEl(id)]));
  const wallet = hasWallet ? { ...WALLET } : null;
  const toasts = [];
  const opened = [];
  const copied = [];
  const mounted = { seedGrid: [], backupPanel: [], walletList: [] };
  const state = {
    lang: 'zh',
    activeTab: 'wallet',
    activeWalletId: wallet ? wallet.id : null,
    wallets: wallet ? [wallet] : [],
    pendingMnemonic: '',
    swap: {}, perp: {}, limit: null, wc: null,
    getActiveWallet: () => wallet,
    saveWallets() {},
    saveWalletsDebounced() {}
  };
  const host = {
    $: (id) => dom.get(id) || null,
    getState: () => state,
    getCrypto: () => ({
      generateMnemonic: () => MNEMONIC,
      validateMnemonic: () => ({ valid: true }),
      deriveAllChainKeysAsync: async () => ({ nearAddress: 'alice.near', nearPublicKey: 'ed25519:pub', evmAddress: '0xabc', solAddress: 'So1abc' })
    }),
    getContracts: () => ({ ensureWalletSigningKeysAsync: async () => ({}) }),
    safeRequire,
    t: (zh) => zh,
    showToast: (msg) => toasts.push(String(msg)),
    toUserFriendlyError: (err, zh) => (err && err.message) || zh,
    escapeHtml: (s) => String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])),
    shortenAddr: (a) => String(a || ''),
    unmountPreactContainer: () => {},
    copyText: (val, label) => { copied.push([val, label]); },
    openSheet: (id) => { opened.push(id); dom.get(id)?.classList.add('open'); },
    closeAllSheets: () => {},
    switchTab: (tab) => { state.activeTab = tab; },
    renderAll: () => {},
    renderHeaderAndHero: () => {},
    refreshAllBalancesAsync: async () => {},
    ensureWalletVaultAsync: async () => ({}),
    verifySecurityAuthAsync: async () => true,
    showConfirmDialogAsync: async () => true,
    resetFormFields: () => {},
    clearDAppWalletConnections: () => {},
    syncDAppSessionForWallet: () => {},
    getExecution: () => null,
    getFramework: () => ({
      mountOnboardSeedGrid: (el, { words }) => { mounted.seedGrid.push(words.length); },
      mountBackupSecretsPanel: (el, props) => { mounted.backupPanel.push(props); },
      mountWalletListPanel: (el, props) => { mounted.walletList.push(props); }
    }),
    stopPerpLiveFeed: null,
    stopOrderStatusPolling: null,
    stopPerpOneClickDepositPolling: null,
    stopPerpOneClickDepositPollingFallback: () => {},
    hasPendingSwapFollowUp: null,
    startOrderStatusPolling: null,
    resetPerpOrderForm: null,
    resolveWalletEvmAddress: null,
    renderWcCards: null,
    renderWcSessions: null,
    refreshPerpDataAsync: null,
    cleanupWalletConnectForDeletedWalletAsync: null,
    getTokenDetailState: () => null,
    backupState: () => ({ revealActive: state._backupRevealActive === true, rows: state._backupRows || null }),
    setBackupRevealActive: (v) => { state._backupRevealActive = Boolean(v); },
    setBackupRows: (rows) => { state._backupRows = rows; }
  };
  return { dom, state, wallet, host, toasts, opened, copied, mounted };
}

let env;

beforeEach(() => {
  resetOnboardingState();
  env = buildEnv();
  bindOnboardingHost(env.host);
});

afterEach(() => {
  resetOnboardingState();
  bindOnboardingHost(null);
});

describe('onboarding ESM · 模块契约与 fail-closed', () => {
  it('createOnboardingFeature 返回与旧 API 同形的实例方法，且不再发布旧全局桥', () => {
    expect(globalThis['Near' + 'CAOnboarding']).toBeUndefined();
    const feature = bindOnboardingHost(env.host);
    for (const name of ['renderOnboardingVisibility', 'openCreateWalletFlow', 'confirmCreateWallet',
      'openImportWalletFlow', 'confirmImportWallet', 'copyTextValue', 'openBackupKeysSheet', 'switchActiveWallet']) {
      expect(typeof feature[name]).toBe('function');
    }
  });

  it('未注入宿主时显式报错（不静默返回假成功）', () => {
    bindOnboardingHost(null);
    expect(() => renderOnboardingVisibility()).toThrow('ONBOARDING_HOST_MISSING');
  });

  it('Domain 是静态 import：控制器始终可用，不再依赖 getExecution/safeRequire 出口', () => {
    bindOnboardingHost(env.host);
    expect(typeof onboardingDomain.buildOnboardingVisibilityPlan).toBe('function');
    expect(getOnboardCtrl().getFlowState().step).toBeTruthy();
  });
});

describe('onboarding ESM · 引导可见性走真实 Domain 计划', () => {
  it('无钱包：显示引导、隐藏底部导航与全部应用视图', () => {
    renderOnboardingVisibility();
    expect(env.dom.get('view-onboarding').classList.contains('hidden')).toBe(false);
    expect(env.dom.get('bottom-nav').classList.contains('hidden')).toBe(true);
    for (const v of ['wallet', 'swap', 'perp', 'earn', 'hub']) {
      expect(env.dom.get(`view-${v}`).classList.contains('hidden')).toBe(true);
    }
    expect(env.dom.get('onboard-choice-panel').classList.contains('hidden')).toBe(false);
    expect(env.dom.get('onboard-create-panel').classList.contains('hidden')).toBe(true);
  });

  it('已有钱包：隐藏引导、显示底部导航并同步当前 Tab', () => {
    const withWallet = buildEnv({ hasWallet: true });
    bindOnboardingHost(withWallet.host);
    renderOnboardingVisibility();
    expect(withWallet.dom.get('view-onboarding').classList.contains('hidden')).toBe(true);
    expect(withWallet.dom.get('bottom-nav').classList.contains('hidden')).toBe(false);
    expect(withWallet.dom.get('view-wallet').classList.contains('hidden')).toBe(false);
    expect(withWallet.dom.get('view-swap').classList.contains('hidden')).toBe(true);
  });
});

describe('onboarding ESM · 创建钱包：助记词只在模块闭包（绝不进 NearCAState）', () => {
  it('openCreateWalletFlow 生成 12 词并渲染种子网格，State 中不出现助记词', () => {
    expect(openCreateWalletFlow()).toBe(true);

    expect(env.mounted.seedGrid).toEqual([12]);
    expect(env.dom.get('btn-confirm-create-wallet').disabled).toBe(false);
    expect(env.dom.get('onboard-create-panel').classList.contains('hidden')).toBe(false);
    expect(env.dom.get('onboard-create-hint').textContent).toContain('12 个单词');
    // 红线：NearCAState 只允许空串占位，任何字段都不能出现助记词。
    expect(env.state.pendingMnemonic).toBe('');
    expect(JSON.stringify(env.state)).not.toContain('abandon');
  });

  it('copyPendingMnemonic 复制闭包里的助记词；cancelOnboardSubPanel 后清空不再复制', () => {
    openCreateWalletFlow();
    copyPendingMnemonic();
    expect(env.copied).toEqual([[MNEMONIC, '助记词']]);

    cancelOnboardSubPanel();
    copyPendingMnemonic();
    expect(env.copied.length).toBe(1);
    expect(JSON.stringify(env.state)).not.toContain('abandon');
  });

  it('生成助记词抛错时只给出用户可见 toast，不渲染假种子、不落 State', () => {
    bindOnboardingHost({ ...env.host, getCrypto: () => ({ generateMnemonic: () => { throw new Error('CSPRNG unavailable'); } }) });
    expect(openCreateWalletFlow()).toBe(false);
    expect(env.mounted.seedGrid).toEqual([]);
    expect(env.toasts.join('|')).toContain('CSPRNG unavailable');
    expect(JSON.stringify(env.state)).not.toContain('abandon');
  });
});

describe('onboarding ESM · 备份面板与钱包列表', () => {
  it('openBackupKeysSheet：先鉴权再开面板，行含助记词/私钥且默认未展开', async () => {
    const withWallet = buildEnv({ hasWallet: true });
    bindOnboardingHost(withWallet.host);
    resetOnboardingState();

    expect(await openBackupKeysSheet()).toBe(true);

    expect(withWallet.opened).toContain('sheet-backup');
    expect(withWallet.mounted.backupPanel.length).toBe(1);
    const panel = withWallet.mounted.backupPanel[0];
    expect(panel.revealed).toBe(false);
    const labels = panel.rows.map((r) => r.label);
    expect(labels.join('|')).toContain('助记词');
    expect(panel.rows.some((r) => r.val === MNEMONIC && r.secret === true)).toBe(true);
    expect(panel.rows.some((r) => r.val === WALLET.nearPrivateKey && r.secret === true)).toBe(true);
  });

  it('reveal 前禁止复制、reveal 后允许复制（Domain 判定 + 跨分片 reveal 状态接线）', async () => {
    const withWallet = buildEnv({ hasWallet: true });
    bindOnboardingHost(withWallet.host);
    resetOnboardingState();
    await openBackupKeysSheet();

    // 屏幕上已展示该密钥（复制按钮 data-secret-copy="1"）：reveal 前必须拦截。
    const secretBtn = { getAttribute: (k) => (k === 'data-secret-copy' ? '1' : null) };
    const clickTarget = { closest: (sel) => (sel === 'button' ? secretBtn : null) };
    copyTextValue(MNEMONIC, '助记词', clickTarget);
    expect(withWallet.copied).toEqual([]);
    expect(withWallet.toasts.join('|')).toContain('显示助记词与私钥');

    toggleBackupKeysReveal();
    expect(withWallet.state._backupRevealActive).toBe(true);
    expect(withWallet.mounted.backupPanel.at(-1).revealed).toBe(true);

    copyTextValue(MNEMONIC, '助记词', clickTarget);
    expect(withWallet.copied).toEqual([[MNEMONIC, '助记词']]);
  });

  it('openWalletSwitcherSheet 渲染钱包列表并打开 sheet-wallets', () => {
    const withWallet = buildEnv({ hasWallet: true });
    bindOnboardingHost(withWallet.host);
    resetOnboardingState();

    openWalletSwitcherSheet();

    expect(withWallet.mounted.walletList.length).toBe(1);
    expect(withWallet.mounted.walletList[0].wallets.map((w) => w.id)).toEqual([WALLET.id]);
    expect(withWallet.mounted.walletList[0].isEn).toBe(false);
    expect(withWallet.opened).toContain('sheet-wallets');
  });

  it('renderWalletSwitcherList 在缺框架时静默降级（不写假 DOM）', () => {
    const withWallet = buildEnv({ hasWallet: true });
    bindOnboardingHost({ ...withWallet.host, getFramework: () => null });
    resetOnboardingState();
    expect(() => renderWalletSwitcherList()).not.toThrow();
    expect(withWallet.dom.get('wallets-switcher-list').innerHTML).toBe('');
  });

  it('Domain 的 createOnboardingController 在真实模块上可用（不复制 Domain 逻辑）', () => {
    expect(typeof onboardingDomain.buildOnboardingVisibilityPlan).toBe('function');
    expect(getOnboardCtrl().getFlowState().step).toBeTruthy();
  });
});
