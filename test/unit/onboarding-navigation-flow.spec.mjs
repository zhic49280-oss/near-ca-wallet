import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { findSecretLeaks } from '../../src/domain/wallet/secret-scan.ts';
import {
  BACKUP_REVEAL_AUTO_HIDE_MS,
  resolveGeneratedWordList,
  buildWalletRecordPayload,
  isBackupSecretBlocked,
  applyWalletSwitchResetToState,
  createOnboardingController
} from '../../src/domain/wallet/onboarding-flow.ts';
import {
  SHEET_SCROLL_RESET_TARGETS,
  createNavigationState,
  computeVisualViewportVars,
  computeNextLanguage,
  applySheetStateClearToState,
  createNavigationController
} from '../../src/domain/wallet/navigation-flow.ts';

const require = createRequire(import.meta.url);
const validateRealMnemonic = require('../../src/app-bundle.js').infra.crypto.validateMnemonic;
const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

function createMockWalletState(wallets = []) {
  return {
    wallets,
    activeWalletId: wallets[0]?.id || null,
    activeTab: 'wallet',
    lang: 'zh',
    pendingMnemonic: '',
    expandedSymbol: 'BTC',
    swap: { quoteData: { id: 'q1' }, recipientAddress: '0xr', amountIn: '5', activeOrder: { depositAddress: 'dep' }, panelMode: 'market' },
    mining: { minerAddress: '', telemetry: { ok: true }, sweepQuote: { a: 1 }, _boundWalletId: 'old' },
    limit: { ordersActive: [1], ordersHistory: [2], evmAllowanceRaw: '10', dclStorageRegistered: true, amountIn: '3', targetRate: '2', errorMsg: 'err', pickerSide: 'from' },
    perp: { account: { equity: 10 }, lastAccountSyncTs: 123, oneClickDepositStatus: 'pending', fundingQuote: { q: 1 }, fundingQuoteError: 'e', fundingQuoting: true, inspectedCandleIdx: 4, subView: 'trade' },
    staking: { amountIn: '9', filter: '' },
    send: { recipient: 'alice.near', amount: '1', detectedNetwork: 'near', quote: { fee: 1 } },
    wc: { pendingProposal: { id: 1 }, pendingRequest: { id: 2 } },
    txModal: { currentItem: { hash: '0x1' } },
    getActiveWallet() { return this.wallets.find((w) => w.id === this.activeWalletId) || null; },
    normalizeWalletRecord(rec) { return { ...rec }; },
    setLanguage(l) { this.lang = l; },
    saveWallets: vi.fn(),
    saveWalletsDebounced: vi.fn()
  };
}

function makeFakeDerived(tag = '1') {
  return {
    nearAddress: `near_addr_${tag}`,
    nearPublicKey: `ed25519:pk_${tag}`,
    nearPrivateKey: `ed25519:sk_${tag}`,
    nearPrivateSeedHex: `seed_${tag}`,
    mpcEvmAddress: `0xmpc_${tag}`,
    evmAddress: `0xevm_${tag}`,
    solAddress: `sol_${tag}`,
    pearlAddress: `prl_${tag}`,
    pearlPrivateKeyHex: `prl_sk_${tag}`,
    pearlTweakedPrivateKeyHex: `prl_tw_${tag}`,
    btcAddress: `bc1q_${tag}`,
    btcPrivateKeyHex: `btc_sk_${tag}`,
    btcTweakedPrivateKeyHex: `btc_tw_${tag}`
  };
}

describe('Domain · onboarding-flow 编排与安全红线', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('resolveGeneratedWordList & buildWalletRecordPayload 正确整理词汇与多链字段', () => {
    expect(resolveGeneratedWordList('  one   two  three ')).toEqual(['one', 'two', 'three']);
    expect(resolveGeneratedWordList([' one ', '', 'two'])).toEqual(['one', 'two']);

    const rec = buildWalletRecordPayload({ derived: makeFakeDerived('a'), name: ' ', walletCount: 2, id: 'w3', mnemonic: TEST_MNEMONIC });
    expect(rec.id).toBe('w3');
    expect(rec.name).toBe('Account 3');
    expect(rec.nearAddress).toBe('near_addr_a');
    expect(rec.address).toBe('prl_a');
    expect(rec.btcAddress).toBe('bc1q_a');
  });

  it('创建钱包：助记词严格通过注入端口生成与派生，不进入 Domain/钱包 State，且先 ensureVault 后 saveWallets', async () => {
    const st = createMockWalletState([]);
    const events = [];
    let pendingClosure = '';
    const ctrl = createOnboardingController({
      ports: {
        t: (zh) => zh,
        getState: () => st,
        generateMnemonic: vi.fn(() => TEST_MNEMONIC),
        deriveAllChainKeysAsync: vi.fn(async (m) => { events.push(['derive', m === TEST_MNEMONIC]); return makeFakeDerived('c1'); }),
        discoverNearAccountsByPublicKeyAsync: vi.fn(async () => ['alice.near']),
        ensureWalletSigningKeysAsync: vi.fn(async () => {}),
        onBackgroundNearDiscovered: vi.fn(),
        getPendingMnemonic: () => pendingClosure,
        setPendingMnemonic: (p) => { pendingClosure = p; st.pendingMnemonic = ''; },
        clearPendingMnemonic: () => { pendingClosure = ''; st.pendingMnemonic = ''; },
        unmountSeedGrid: vi.fn(),
        applyPanelPlan: vi.fn(),
        renderCreateSeed: vi.fn(),
        enableCreateButton: vi.fn(),
        getCreateNameInput: () => 'Main Vault',
        clearCreateNameInput: vi.fn(),
        setSubmitButtonBusy: () => () => events.push('restoreBtn'),
        ensureVault: vi.fn(async () => { events.push('ensureVault'); }),
        onWalletCreated: () => events.push('onWalletCreated'),
        beforeTransientStateReset: vi.fn(),
        afterTransientStateReset: vi.fn()
      }
    });
    st.saveWallets = vi.fn(() => { events.push('saveWallets'); });

    expect(ctrl.openCreateFlow()).toBe(true);
    expect(ctrl.getFlowState()).toEqual({ step: 'create', isAddingAdditionalWallet: false });
    // 红线：Domain 状态与钱包 State 不得存原始助记词
    expect(st.pendingMnemonic).toBe('');
    expect(JSON.stringify(ctrl.getFlowState())).not.toContain('abandon');
    expect(findSecretLeaks(ctrl.getFlowState())).toEqual([]);

    const ok = await ctrl.confirmCreateWallet();
    expect(ok).toBe(true);
    expect(pendingClosure).toBe('');
    expect(st.pendingMnemonic).toBe('');
    expect(st.wallets).toHaveLength(1);
    expect(st.activeWalletId).toBe(st.wallets[0].id);
    expect(st.activeTab).toBe('wallet');

    // 红线：必须先 await ensureVault 再 saveWallets
    const vaultIdx = events.indexOf('ensureVault');
    const saveIdx = events.indexOf('saveWallets');
    expect(vaultIdx).toBeGreaterThan(-1);
    expect(saveIdx).toBeGreaterThan(vaultIdx);

    // 后台命名账户发现补齐
    await vi.runAllTicks();
    expect(st.wallets[0].nearNamedAccount).toBe('alice.near');
  });

  it('创建钱包：保险柜不可用（ensureVault=false）→ 不落盘、回滚 state、报稳定 code', async () => {
    const st = createMockWalletState([]);
    const events = [];
    let pendingClosure = TEST_MNEMONIC;
    const ctrl = createOnboardingController({
      ports: {
        t: (zh) => zh,
        getState: () => st,
        generateMnemonic: vi.fn(() => TEST_MNEMONIC),
        deriveAllChainKeysAsync: vi.fn(async () => makeFakeDerived('c2')),
        discoverNearAccountsByPublicKeyAsync: vi.fn(async () => []),
        ensureWalletSigningKeysAsync: vi.fn(async () => {}),
        onBackgroundNearDiscovered: vi.fn(),
        getPendingMnemonic: () => pendingClosure,
        setPendingMnemonic: (p) => { pendingClosure = p; },
        clearPendingMnemonic: () => { pendingClosure = ''; },
        unmountSeedGrid: vi.fn(),
        applyPanelPlan: vi.fn(),
        renderCreateSeed: vi.fn(),
        enableCreateButton: vi.fn(),
        getCreateNameInput: () => 'No Vault',
        clearCreateNameInput: vi.fn(),
        setSubmitButtonBusy: () => () => {},
        ensureVault: vi.fn(async () => false),
        onWalletCreated: () => events.push('created'),
        onCreateWalletError: (e) => events.push(['error', e && e.code]),
        beforeTransientStateReset: vi.fn(),
        afterTransientStateReset: vi.fn()
      }
    });
    st.saveWallets = vi.fn(() => { events.push('saveWallets'); });

    ctrl.openCreateFlow();
    const ok = await ctrl.confirmCreateWallet();

    expect(ok).toBe(false);
    // 红线：没有保险柜就不落盘，且刚加入的钱包必须回滚
    expect(st.saveWallets).not.toHaveBeenCalled();
    expect(st.wallets).toHaveLength(0);
    expect(st.activeWalletId).toBe(null);
    expect(events).toContainEqual(['error', 'WALLET_SAVE_BLOCKED_VAULT_NOT_READY']);
    expect(events).not.toContain('created');
  });

  it('导入钱包：同助记词直接切换不重复派生；新助记词走派生 + await ensureVault + saveWallets', async () => {
    const existing = { id: 'w_old', name: 'Old', mnemonic: TEST_MNEMONIC, nearAddress: 'near_old', address: 'prl_old' };
    const st = createMockWalletState([existing]);
    const events = [];
    const derive = vi.fn(async () => makeFakeDerived('new'));
    const ensureVault = vi.fn(async () => { events.push('ensureVault'); });
    st.saveWallets = vi.fn(() => { events.push('saveWallets'); });

    let phraseInput = TEST_MNEMONIC;
    let nameInput = 'Renamed';
    const ctrl = createOnboardingController({
      ports: {
        t: (zh) => zh,
        getState: () => st,
        validateMnemonic: validateRealMnemonic,
        deriveAllChainKeysAsync: derive,
        discoverNearAccountsByPublicKeyAsync: async () => [],
        getImportPhraseInput: () => phraseInput,
        getImportNameInput: () => nameInput,
        clearInputIds: vi.fn(),
        setImportStatus: vi.fn(),
        onInvalidImportMnemonic: vi.fn(),
        onImportCompleted: (key) => events.push(['imported', key]),
        setSubmitButtonBusy: () => () => {},
        ensureVault,
        beforeTransientStateReset: vi.fn(),
        afterTransientStateReset: vi.fn()
      }
    });

    // 同助记词去重切换
    expect(await ctrl.confirmImportWallet()).toBe(true);
    expect(derive).not.toHaveBeenCalled();
    expect(ensureVault).not.toHaveBeenCalled();
    expect(existing.name).toBe('Renamed');
    expect(events).toContainEqual(['imported', 'switched_existing']);

    // 换用新助记词（模拟新词输入），走真实派生 + ensureVault + saveWallets
    const ALT_MNEMONIC = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
    phraseInput = ALT_MNEMONIC;
    nameInput = 'Second';
    events.length = 0;
    expect(await ctrl.confirmImportWallet()).toBe(true);
    expect(derive).toHaveBeenCalledTimes(1);
    expect(st.wallets).toHaveLength(2);
    expect(events.indexOf('ensureVault')).toBeLessThan(events.indexOf('saveWallets'));
    expect(events).toContainEqual(['imported', 'imported']);
  });

  it('删除钱包：最后一个拒绝；删当前钱包交接 activeWalletId 并触发双清', async () => {
    const w1 = { id: 'w1', name: 'One', address: 'prl1' };
    const w2 = { id: 'w2', name: 'Two', address: 'prl2' };
    const st = createMockWalletState([w1]);
    const blocked = vi.fn();
    const cleaned = vi.fn();
    const ctrl = createOnboardingController({
      ports: {
        t: (zh) => zh,
        getState: () => st,
        onLastWalletDeleteBlocked: blocked,
        confirmDeleteWallet: async () => true,
        verifyDeleteAuth: async () => true,
        clearPbkdf2Cache: vi.fn(),
        cleanupDeletedWallet: cleaned,
        onWalletDeleted: vi.fn(),
        beforeTransientStateReset: vi.fn(),
        afterTransientStateReset: vi.fn()
      }
    });

    expect(await ctrl.deleteWalletById('w1')).toBe(false);
    expect(blocked).toHaveBeenCalledTimes(1);

    st.wallets = [w1, w2];
    st.activeWalletId = 'w1';
    expect(await ctrl.deleteWalletById('w1')).toBe(true);
    expect(st.wallets.map((w) => w.id)).toEqual(['w2']);
    expect(st.activeWalletId).toBe('w2');
    expect(st.swap.amountIn).toBe('');
    expect(st.limit.targetRate).toBe('');
    expect(cleaned).toHaveBeenCalledWith(w1, 'w1', true);
  });

  it('备份揭秘 30s 自动隐藏与未揭秘复制拦截', async () => {
    const st = createMockWalletState([{ id: 'w1', name: 'W1', mnemonic: TEST_MNEMONIC }]);
    const copyText = vi.fn();
    const blocked = vi.fn();
    const reveals = [];
    const ctrl = createOnboardingController({
      ports: {
        t: (zh) => zh,
        getState: () => st,
        verifyBackupAuth: async () => true,
        onOpenBackupSheet: vi.fn(),
        onBackupRevealChanged: (v) => reveals.push(v),
        onCopySecretBlocked: blocked,
        copyText
      }
    });

    expect(await ctrl.openBackupKeysSheet()).toBe(true);
    expect(ctrl.isBackupRevealActive()).toBe(false);
    // 未揭秘时拦截敏感复制
    expect(ctrl.copyTextValue(TEST_MNEMONIC, 'Phrase', '1', true, true)).toBe(false);
    expect(blocked).toHaveBeenCalledTimes(1);
    expect(copyText).not.toHaveBeenCalled();

    // 揭秘后允许复制，30 秒后自动隐藏
    ctrl.toggleBackupKeysReveal();
    expect(ctrl.isBackupRevealActive()).toBe(true);
    expect(ctrl.copyTextValue(TEST_MNEMONIC, 'Phrase', '1', true, true)).toBe(true);
    expect(copyText).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(BACKUP_REVEAL_AUTO_HIDE_MS);
    expect(ctrl.isBackupRevealActive()).toBe(false);
    expect(reveals).toEqual([true, false]);
    expect(isBackupSecretBlocked({ buttonSecretAttr: '1', isRevealActive: false })).toBe(true);
    expect(isBackupSecretBlocked({ buttonSecretAttr: '1', isRevealActive: true })).toBe(false);
  });

  it('applyWalletSwitchResetToState 重置瞬时表单并清空 txModal', () => {
    const st = createMockWalletState([]);
    applyWalletSwitchResetToState(st, {
      expandedSymbol: null,
      swap: { quoteData: null, recipientAddress: '', amountIn: '', activeOrder: null },
      mining: { minerAddress: 'prlX', telemetry: null, sweepQuote: null, _boundWalletId: 'wX' },
      limit: { amountIn: '', targetRate: '', errorMsg: '' },
      perp: { account: null, fundingQuote: null },
      wc: { pendingProposal: null, pendingRequest: null }
    });
    expect(st.expandedSymbol).toBeNull();
    expect(st.swap.amountIn).toBe('');
    expect(st.limit.targetRate).toBe('');
    expect(st.perp.account).toBeNull();
    expect(st.txModal.currentItem).toBeNull();
  });
});

describe('Domain · navigation-flow 导航、返回栈、面板与 7px 触摸死区', () => {
  it('computeVisualViewportVars & computeNextLanguage 计算准确', () => {
    expect(computeVisualViewportVars({ viewportHeight: 500, offsetTop: 20, innerHeight: 800 })).toEqual({ vvHeightPx: 500, kbInsetPx: 280 });
    expect(computeVisualViewportVars({ viewportHeight: 0, innerHeight: 844 })).toEqual({ vvHeightPx: 844, kbInsetPx: 0 });
    expect(computeNextLanguage('zh')).toEqual({ nextLang: 'en', toastText: 'Switched to English' });
    expect(computeNextLanguage('en')).toEqual({ nextLang: 'zh', toastText: '已切换为中文' });
  });

  it('createSheetDragSession 严格遵守 7px 触摸死区、横向取消与 72-120px 关闭阈值', () => {
    const ctrl = createNavigationController({ state: createNavigationState() });
    const session = ctrl.createSheetDragSession();

    session.touchStart(10, 20);
    // 6.5px (< 7px) 忽略，不拦默认滑动
    const dead = session.touchMove(10, 26.5);
    expect(dead).toEqual({ action: 'ignore', preventDefault: false, offsetPx: 0 });
    expect(session.isDragging()).toBe(false);

    // >= 7px 向下触发拖动
    const start = session.touchMove(10, 30);
    expect(start).toEqual({ action: 'start', started: true, preventDefault: true, offsetPx: 10 });
    expect(session.isDragging()).toBe(true);

    // 超过 160px 进入阻尼区间（160 + 40 * 0.35 = 174）
    const move = session.touchMove(10, 220);
    expect(move.offsetPx).toBeCloseTo(174, 5);
    const end = session.touchEnd(360);
    expect(end).toEqual({ action: 'dismiss', dismiss: true, lastDy: 174, threshold: 90 });

    // 横向滑动取消手势
    session.touchStart(0, 0);
    expect(session.touchMove(25, 10)).toEqual({ action: 'cancel', preventDefault: false, offsetPx: 0 });
    expect(session.isActive()).toBe(false);
  });

  it('switchTab / goBackTab / openSheet / closeAllSheets / toggleLanguage 全链路编排', () => {
    const st = createMockWalletState([{ id: 'w1' }]);
    const scrollWrites = [];
    const scrollRestores = [];
    const tabApplies = [];
    const langChanges = [];
    let bodyLocked = false;
    let hasOpenSheet = false;

    const ctrl = createNavigationController({
      ports: {
        getState: () => st,
        readSheetScrollTops: () => [0, 145],
        writeSheetScrollTop: (id, top) => scrollWrites.push([id, top]),
        readScrollLockSnapshot: () => ({ hasOpenSheet, wasLocked: bodyLocked, scrollY: 320, htmlScrollTop: 0, bodyScrollTop: 0 }),
        applyBodyScrollLock: (locked) => { bodyLocked = locked; },
        restoreScrollY: (y) => scrollRestores.push(y),
        updateVisualViewportVars: vi.fn(),
        bindGlobalSheetGuards: vi.fn(),
        prepareOpenSheet: () => { hasOpenSheet = true; return true; },
        schedulePostOpenScrollRestore: vi.fn(),
        performCloseAllSheets: () => { hasOpenSheet = false; },
        onRequireOnboarding: vi.fn(),
        applyTabTransition: (plan) => tabApplies.push(plan.activeTab),
        applyLanguageChange: (next, toast) => { st.setLanguage(next); langChanges.push([next, toast]); }
      }
    });

    ctrl.switchTab('wallet');
    ctrl.switchTab('perp');
    ctrl.switchTab('swap');
    expect(tabApplies).toEqual(['wallet', 'perp', 'swap']);
    // 离开 perp 时清空 K 线检视下标
    expect(st.perp.inspectedCandleIdx).toBeNull();
    expect(ctrl.goBackTab()).toBe(true);
    expect(st.activeTab).toBe('perp');
    expect(ctrl.goBackTab()).toBe(true);
    expect(st.activeTab).toBe('wallet');
    expect(ctrl.goBackTab()).toBe(false);

    // 面板滚动保存/恢复与双清
    expect(ctrl.saveSheetScrollPosition('sheet-token-detail')).toBe(145);
    ctrl.openSheet('sheet-token-detail', { restoreScroll: true });
    expect(bodyLocked).toBe(true);
    expect(scrollWrites).toContainEqual(['sheet-token-detail', 145]);

    const sharedPositionsRef = ctrl.state.sheetScrollPositions;
    ctrl.closeAllSheets();
    expect(ctrl.state.sheetScrollPositions).toBe(sharedPositionsRef);
    expect(Object.keys(sharedPositionsRef)).toHaveLength(0);
    expect(bodyLocked).toBe(false);
    expect(scrollRestores).toEqual([320]);
    expect(st.send.recipient).toBe('');
    expect(st.perp.marketSearch).toBe('');

    expect(ctrl.toggleLanguage()).toBe('en');
    expect(langChanges).toEqual([['en', 'Switched to English']]);
    expect(SHEET_SCROLL_RESET_TARGETS['sheet-token-detail']).toEqual(['#sheet-token-detail .sheet-body']);
    applySheetStateClearToState(null, null);
  });
});
