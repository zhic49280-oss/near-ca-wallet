// 真实行为测试：020-navigation → src/app/store/navigation.mjs（legacy 分片只剩薄桥）。
// 直接调用真实模块 + 真实 Domain（src/domain/wallet/navigation-flow.mjs + src/domain/ui/navigation.mjs），
// 断言面板开合/滚动锁/语言切换与跨分片共享状态（_sendCrossQuoteTimer / resetFormFields / 备份态 / DApp 审批）的真实接线。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bindNavigationHost, resetNavigationState, resolveNavFlowMod, openSheet, closeAllSheets, switchTab, goBackTab,
  toggleLanguage, getNavCtrl, saveSheetScrollPosition, applySheetScrollPosition, updateVisualViewportVars,
  NAVIGATION_API
} from '../../src/app/store/navigation.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
// 与旧分片同一解析基准：拼接产物 src/<name>.js 所在目录。
const safeRequire = createRequire(path.join(ROOT, 'src', 'ui-controller.js'));
const navigationFlow = safeRequire('./domain/wallet/navigation-flow.mjs');
const uiNav = safeRequire('./domain/ui/navigation.mjs');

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
    scrollTop: 0,
    style: {},
    attrs: {},
    listeners: [],
    classList: makeClassList(),
    querySelector() { return null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    addEventListener(ev, fn) { this.listeners.push(ev, fn); }
  };
}

const SHEET_IDS = ['sheet-backdrop', 'sheet-send', 'sheet-wallets', 'sheet-receive', 'send-route-preview',
  'send-tx-receipt', 'btn-confirm-send', 'backup-keys-content', 'onboard-import-phrase',
  'view-wallet', 'view-swap', 'view-perp', 'view-earn', 'view-hub', 'bottom-nav'];

function buildEnv({ hasWallet = true } = {}) {
  const dom = new Map(SHEET_IDS.map((id) => [id, makeEl(id)]));
  const wallet = hasWallet ? { id: 'w_nav', nearNamedAccount: 'alice.near' } : null;
  const state = {
    activeTab: 'wallet',
    lang: 'zh',
    swap: { panelMode: 'market', quoteData: null, amountIn: '' },
    perp: { inspectedCandleIdx: 3, subView: 'trade' },
    staking: { pools: [], updatedAt: 0, loading: false },
    getActiveWallet: () => wallet,
    setLanguage(next) { this.lang = next; }
  };
  const calls = {
    resetFormFields: [], dismissed: [], toasts: [], renderEarnView: 0, ensureStaking: [], renderWalletView: 0,
    clearCrossQuoteTimer: 0, resetBackupState: 0, onboardingRequired: 0, unmounted: [], renderAll: 0
  };
  const shared = { backupRevealActive: true, scrollPositions: null };
  const dappSession = { pendingApproval: { resolve: (v) => calls.dismissed.push(`dapp:${v}`) } };
  const framework = { clearPanelProps: (slot) => calls.dismissed.push(`slot:${slot}`) };
  const host = {
    $: (id) => dom.get(id) || null,
    getState: () => state,
    safeRequire,
    showToast: (msg) => calls.toasts.push(String(msg)),
    renderAll: () => { calls.renderAll += 1; },
    getExecution: () => null,
    getFramework: () => framework,
    dismissConfirmDialog: null,
    closeTxFlowModal: null,
    isTxFlowBusy: null,
    stopQrScannerStream: null,
    rejectDAppApproval: null,
    clearBackupAutoHideTimer: null,
    unmountPreactContainer: (el) => calls.unmounted.push(el && el.id),
    resetFormFields: (ids) => calls.resetFormFields.push(ids),
    renderOnboardingVisibility: () => { calls.onboardingRequired += 1; },
    stopPerpChartMotion: null,
    stopPerpLiveFeed: null,
    setSwapPanelMode: null,
    scheduleSwapQuote: null,
    renderPerpView: null,
    refreshPerpDataAsync: null,
    renderEarnView: () => { calls.renderEarnView += 1; },
    ensureStakingMetricsFresh: (ms) => calls.ensureStaking.push(ms),
    renderHubView: null,
    renderWalletView: () => { calls.renderWalletView += 1; },
    dapp: () => dappSession,
    clearContactsPickerTarget: () => { calls.clearContactsPickerTarget = true; },
    resetBackupState: () => { shared.backupRevealActive = false; calls.resetBackupState += 1; },
    clearCrossQuoteTimer: () => { calls.clearCrossQuoteTimer += 1; },
    isLangRenderBound: () => true,
    setSheetScrollPositions: (v) => { shared.scrollPositions = v; }
  };
  return { dom, state, wallet, calls, shared, host, framework, dappSession };
}

/** 最小 DOM 宿主：模块的 doc()/win() 走 globalThis.document / window（与浏览器分支同一段代码）。 */
function installDom(env) {
  const cssVars = {};
  const bodyClass = makeClassList();
  const htmlClass = makeClassList();
  const sheets = () => Array.from(env.dom.values()).filter((el) => String(el.id).startsWith('sheet-'));
  const documentStub = {
    body: { classList: bodyClass, scrollTop: 0 },
    documentElement: { classList: htmlClass, scrollTop: 0, style: { setProperty: (k, v) => { cssVars[k] = v; } } },
    activeElement: null,
    hidden: false,
    querySelectorAll(sel) {
      if (sel === '.bottom-sheet.open') return sheets().filter((el) => el.classList.contains('open'));
      if (sel === '.bottom-sheet.auth-top') return [];
      if (sel === '.bottom-sheet') return sheets();
      if (sel === '.nav-item') return [];
      return [];
    },
    addEventListener() {}
  };
  const windowStub = {
    innerHeight: 800,
    scrollY: 120,
    visualViewport: { height: 640, offsetTop: 0, addEventListener() {} },
    scrollTo() {},
    addEventListener() {}
  };
  globalThis.document = documentStub;
  globalThis.window = windowStub;
  return { cssVars, bodyClass, htmlClass, documentStub, windowStub };
}

let env;
let domEnv;

beforeEach(() => {
  resetNavigationState();
  env = buildEnv();
  domEnv = installDom(env);
  bindNavigationHost(env.host);
});

afterEach(() => {
  delete globalThis.document;
  delete globalThis.window;
  resetNavigationState();
  bindNavigationHost(null);
});

describe('navigation ESM · 模块契约与 fail-closed', () => {
  it('不再发布宿主全局桥（surface 静态 import），API 形状与旧分片一致', () => {
    expect(globalThis['Near' + 'CANavigation']).toBeUndefined();
    for (const name of ['openSheet', 'closeAllSheets', 'switchTab', 'goBackTab', 'toggleLanguage', 'syncSheetScrollLock', 'bindSheetHandleDrag']) {
      expect(typeof NAVIGATION_API[name]).toBe('function');
    }
  });

  it('未注入宿主时显式报错（不静默返回假成功）', () => {
    bindNavigationHost(null);
    expect(() => openSheet('sheet-send')).toThrow('NAVIGATION_HOST_MISSING');
  });

  it('Domain 规则走静态 import：宿主不提供 safeRequire/getExecution 也能切换 Tab 与开面板', () => {
    const bareHost = { ...env.host, safeRequire: undefined, getExecution: undefined };
    bindNavigationHost(bareHost);
    expect(resolveNavFlowMod().computeNextLanguage('zh')).toEqual(navigationFlow.computeNextLanguage('zh'));
    openSheet('sheet-wallets');
    expect(env.dom.get('sheet-wallets').classList.contains('open')).toBe(true);
    expect(getNavCtrl().state.sheetScrollPositions).toBe(env.shared.scrollPositions);
  });
});

describe('navigation ESM · 面板开合走真实 Domain 计划', () => {
  it('openSheet 打开面板并共享 sheetScrollPositions 引用；关闭其它面板', () => {
    env.dom.get('sheet-send').classList.add('open');
    openSheet('sheet-wallets');
    expect(env.dom.get('sheet-wallets').classList.contains('open')).toBe(true);
    expect(env.dom.get('sheet-wallets').getAttribute('aria-hidden')).toBe('false');
    expect(env.dom.get('sheet-send').classList.contains('open')).toBe(false);
    expect(env.dom.get('sheet-backdrop').classList.contains('open')).toBe(true);
    const ctrl = getNavCtrl();
    expect(env.shared.scrollPositions).toBe(ctrl.state.sheetScrollPositions);
  });

  it('openSheet 不存在的面板返回 undefined 且不写 open', () => {
    expect(openSheet('sheet-does-not-exist')).toBeUndefined();
  });

  it('openSheet 打开面板时按 Domain 计划锁定页面滚动', () => {
    openSheet('sheet-send');
    expect(domEnv.bodyClass.contains('sheet-scroll-locked')).toBe(true);
    expect(getNavCtrl().state.lockedScrollY).toBe(120);
  });

  it('saveSheetScrollPosition / applySheetScrollPosition 走 Domain 取舍（取最大值 + 下限裁剪）', () => {
    env.dom.get('sheet-send').scrollTop = 41;
    expect(saveSheetScrollPosition('sheet-send')).toBe(41);
    expect(getNavCtrl().state.sheetScrollPositions['sheet-send']).toBe(41);
    applySheetScrollPosition('sheet-send', -7);
    expect(env.dom.get('sheet-send').scrollTop).toBe(uiNav.clampSheetScrollTop(-7));
  });

  it('closeAllSheets：关闭面板/解锁滚动/清报价定时器/重置备份态/按 Domain 字段表重置表单/释放 DApp 审批', () => {
    openSheet('sheet-send');
    saveSheetScrollPosition('sheet-send');

    closeAllSheets();

    const ctrl = getNavCtrl();
    expect(Object.keys(ctrl.state.sheetScrollPositions).length).toBe(0);
    expect(env.calls.clearCrossQuoteTimer).toBe(1);
    expect(env.calls.resetBackupState).toBe(1);
    expect(env.shared.backupRevealActive).toBe(false);
    expect(env.calls.resetFormFields).toEqual([uiNav.resolveSheetResetFields()]);
    expect(env.calls.dismissed).toContain('dapp:false');
    expect(env.dom.get('sheet-send').classList.contains('open')).toBe(false);
    expect(env.dom.get('sheet-backdrop').classList.contains('open')).toBe(false);
    expect(domEnv.bodyClass.contains('sheet-scroll-locked')).toBe(false);
    expect(env.calls.unmounted).toContain('backup-keys-content');
    expect(env.calls.unmounted).toContain('send-tx-receipt');
  });

  it('关闭时清掉发送路由摘要面板槽（与 Preact 单源渲染不冲突）', () => {
    openSheet('sheet-send');
    closeAllSheets();
    expect(env.calls.dismissed).toContain('slot:send-route-preview');
  });
});

describe('navigation ESM · 切换 Tab / 语言 / 视口', () => {
  it('switchTab("earn") 应用 Domain 可见性计划并触发 Earn 渲染与质押指标 TTL', () => {
    switchTab('earn');
    expect(env.state.activeTab).toBe('earn');
    expect(env.dom.get('view-earn').classList.contains('hidden')).toBe(false);
    expect(env.dom.get('view-wallet').classList.contains('hidden')).toBe(true);
    expect(env.calls.renderEarnView).toBe(1);
    expect(env.calls.ensureStaking).toEqual([300_000]);
    expect(getNavCtrl().state.tabStack).toContain('earn');
  });

  it('无钱包时 switchTab 只要求走引导，不改 activeTab', () => {
    const noWalletEnv = buildEnv({ hasWallet: false });
    bindNavigationHost(noWalletEnv.host);
    switchTab('swap');
    expect(noWalletEnv.state.activeTab).toBe('wallet');
    expect(noWalletEnv.calls.onboardingRequired).toBe(1);
  });

  it('goBackTab 回到上一 Tab（Domain 栈：wallet → earn → swap 后退回 earn）', () => {
    switchTab('wallet');
    switchTab('earn');
    switchTab('swap');
    expect(goBackTab()).toBe(true);
    expect(env.state.activeTab).toBe('earn');
    expect(goBackTab()).toBe(true);
    expect(env.state.activeTab).toBe('wallet');
    expect(goBackTab()).toBe(false); // 栈只剩 wallet：不再退
  });

  it('toggleLanguage 走 Domain 计划：zh→en 并 toast 双语提示', () => {
    expect(toggleLanguage()).toBe('en');
    expect(env.state.lang).toBe('en');
    const expected = navigationFlow.computeNextLanguage('zh');
    expect(env.calls.toasts[0]).toBe(expected.toastText);
  });

  it('updateVisualViewportVars 写入 Domain 计算的 --nexus-vv-height / --nexus-kb-inset', () => {
    updateVisualViewportVars();
    const expected = navigationFlow.computeVisualViewportVars({ viewportHeight: 640, offsetTop: 0, innerHeight: 800 });
    expect(domEnv.cssVars['--nexus-vv-height']).toBe(`${expected.vvHeightPx}px`);
    expect(domEnv.cssVars['--nexus-kb-inset']).toBe(`${expected.kbInsetPx}px`);
  });
});
