// 原 src/parts/ui-controller/030-onboarding.part.js（191 行）→ ESM 唯一实现。
// 编排已在 src/domain/wallet/{onboarding,onboarding-flow}.mjs；本模块只做 DOM 端口装配、备份面板挂载与钱包列表渲染。
// 原始助记词只保存在本模块闭包（_pendingMnemonic），绝不写入 NearCAState 或 Domain 状态。
// 宿主依赖由旧分片薄桥首次调用时注入；模块求值即发布全局桥（BRIDGE_KEY 见文件末尾）。

let _host = null;
let _pendingMnemonic = '';
let _onboardCtrl = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindOnboardingHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  _onboardCtrl = null;
  return _host;
}

function host() {
  if (!_host) throw new Error('ONBOARDING_HOST_MISSING');
  return _host;
}

const dep = (name) => {
  const fn = host()[name];
  return typeof fn === 'function' ? fn : null;
};
const call = (name, ...args) => {
  const fn = dep(name);
  return fn ? fn(...args) : undefined;
};
const hasDep = (name) => dep(name) !== null;
const req = (rel) => {
  const fn = host().safeRequire;
  return typeof fn === 'function' ? fn(rel) : null;
};
const $ = (id) => host().$(id);

/** 单测用：清空缓存控制器与待确认助记词（薄桥不用，生产只绑一次）。 */
export function resetOnboardingState() {
  _onboardCtrl = null;
  _pendingMnemonic = '';
}

const backupState = () => call('backupState') || { revealActive: false, rows: null };
const setBackupRevealActive = (value) => call('setBackupRevealActive', Boolean(value));
const setBackupRows = (rows) => call('setBackupRows', rows);

const setHiddenById = (id, hidden) => { $(id)?.classList?.[hidden ? 'add' : 'remove']('hidden'); };
const clearOnboardingInputs = (ids) => (Array.isArray(ids) ? ids : []).forEach((id) => { if ($(id)) $(id).value = ''; });

function clearPbkdf2CacheIfAny() {
  const crypto = call('getCrypto');
  if (crypto?.clearPbkdf2Cache) crypto.clearPbkdf2Cache();
  else globalThis?.__clearPbkdf2Cache?.();
}

function mountBackupPanel(rows, revealed) {
  const fw = call('getFramework');
  const container = $('backup-keys-content');
  if (container && rows && fw?.mountBackupSecretsPanel) {
    fw.mountBackupSecretsPanel(container, { rows, revealed: Boolean(revealed), isEn: call('getState').lang === 'en', onToggleReveal: toggleBackupKeysReveal });
  }
}

function buildBackupSecretRows(wallet) {
  const t = (zh, en) => call('t', zh, en);
  return [
    { label: t('助记词 (12/24词)', 'Recovery Phrase'), val: wallet.mnemonic, secret: true },
    ...(wallet.prlMnemonic && wallet.prlMnemonic !== wallet.mnemonic ? [{ label: t('Pearl (PRL) 专用助记词 (独立绑定)', 'Pearl (PRL) Custom Seed Phrase'), val: wallet.prlMnemonic, secret: true }] : []),
    ...(wallet.btcMnemonic && wallet.btcMnemonic !== wallet.mnemonic && wallet.btcMnemonic !== wallet.prlMnemonic ? [{ label: t('Bitcoin (BTC) 专用助记词', 'Bitcoin (BTC) Custom Seed Phrase'), val: wallet.btcMnemonic, secret: true }] : []),
    { label: t('NEAR 主账户', 'NEAR Master Account'), val: wallet.nearNamedAccount || wallet.nearAddress, secret: false },
    { label: t('NEAR 主私钥', 'NEAR Master Private Key'), val: wallet.nearPrivateKey, secret: true },
    { label: t('Bitcoin (BTC) 地址', 'Bitcoin (BTC) Address'), val: wallet.btcAddress, secret: false },
    { label: t('Bitcoin (BTC) 私钥', 'Bitcoin (BTC) Private Key'), val: wallet.btcPrivateKeyHex, secret: true },
    { label: t('Pearl (PRL) 地址', 'Pearl (PRL) Address'), val: wallet.address, secret: false },
    { label: t('Pearl (PRL) 私钥', 'Pearl (PRL) Private Key'), val: wallet.privateKeyHex, secret: true }
  ];
}

export function getOnboardCtrl() {
  if (_onboardCtrl) return _onboardCtrl;
  const flowMod = (call('getExecution')?.onboardingFlow) || req('./domain/wallet/onboarding-flow.mjs');
  if (!flowMod?.createOnboardingController) throw Object.assign(new Error('Onboarding flow domain unavailable'), { code: 'ONBOARDING_FLOW_UNAVAILABLE' });
  _onboardCtrl = flowMod.createOnboardingController({
    getOnboarding: () => call('getExecution')?.onboarding || req('./domain/wallet/onboarding.mjs') || null,
    ports: {
      t: (zh, en) => call('t', zh, en),
      getState: () => host().getState(),
      onTransitionIgnored: (code) => console.warn('[legacy] onboarding transition ignored:', code),
      generateMnemonic: (...args) => call('getCrypto')?.generateMnemonic?.(...args),
      validateMnemonic: (raw) => call('getCrypto').validateMnemonic(raw),
      deriveAllChainKeysAsync: (m) => call('getCrypto').deriveAllChainKeysAsync(m),
      discoverNearAccountsByPublicKeyAsync: (pk) => call('getContracts')?.discoverNearAccountsByPublicKeyAsync?.(pk),
      ensureWalletSigningKeysAsync: (w) => call('getContracts')?.ensureWalletSigningKeysAsync?.(w),
      onBackgroundNearDiscovered: (wallet) => { const st = host().getState(); st.saveWalletsDebounced(); if (st.activeWalletId === wallet.id) call('renderHeaderAndHero'); },
      getPendingMnemonic: () => _pendingMnemonic,
      setPendingMnemonic: (phrase) => { _pendingMnemonic = String(phrase || ''); host().getState().pendingMnemonic = ''; },
      clearPendingMnemonic: () => { _pendingMnemonic = ''; host().getState().pendingMnemonic = ''; },
      unmountSeedGrid: () => { if ($('onboard-seed-grid')) call('unmountPreactContainer', $('onboard-seed-grid')); },
      applyPanelPlan: (p) => { setHiddenById('onboard-choice-panel', p.choiceHidden); setHiddenById('onboard-create-panel', p.createHidden); setHiddenById('onboard-import-panel', p.importHidden); },
      applyVisibilityPlan: applyVisibilityPlan,
      isReturningInAdditionalFlow: () => Boolean(host().getState().wallets.length > 0 && $('view-onboarding') && !$('view-onboarding').classList.contains('hidden')),
      isChoicePanelHidden: () => Boolean($('onboard-choice-panel')?.classList?.contains('hidden')),
      exitAdditionalToApp: () => { setHiddenById('view-onboarding', true); setHiddenById('bottom-nav', false); call('switchTab', host().getState().activeTab || 'wallet'); },
      showCryptoUnavailableToast: () => call('showToast', call('t', '加密引擎未就绪', 'Crypto engine unavailable')),
      onGenerateMnemonicError: (e) => call('showToast', call('toUserFriendlyError', e, '生成助记词失败，请重试', 'Failed to generate recovery phrase')),
      renderCreateSeed: renderCreateSeed,
      enableCreateButton: () => { if ($('btn-confirm-create-wallet')) $('btn-confirm-create-wallet').disabled = false; },
      getCreateNameInput: () => $('onboard-create-name')?.value || '',
      clearCreateNameInput: () => { if ($('onboard-create-name')) $('onboard-create-name').value = ''; },
      setSubmitButtonBusy: (phase, disabled, label) => {
        const btn = $(phase === 'create' ? 'btn-confirm-create-wallet' : 'btn-confirm-import-wallet');
        const prev = btn ? btn.textContent : '';
        if (btn) { btn.disabled = disabled; btn.textContent = label; }
        return () => { if (btn) { btn.disabled = false; if (prev) btn.textContent = prev; } };
      },
      ensureVault: (st) => call('ensureWalletVaultAsync', st),
      onWalletCreated: () => { call('showToast', call('t', '钱包已创建', 'Wallet created')); call('renderAll'); call('refreshAllBalancesAsync', true); },
      onCreateWalletError: (e) => call('showToast', call('toUserFriendlyError', e, '创建钱包失败，请重试', 'Failed to create wallet')),
      resetImportPanelUi: () => {
        if ($('btn-confirm-import-wallet')) $('btn-confirm-import-wallet').disabled = false;
        const ta = $('onboard-import-phrase');
        if (ta) { ta.value = ''; ta.placeholder = call('t', '输入 12 或 24 个英文助记词，使用空格分隔', 'Enter 12 or 24 recovery words separated by spaces'); }
        if ($('onboard-import-status')) $('onboard-import-status').textContent = '';
      },
      setImportStatus: (text, tone) => { const el = $('onboard-import-status'); if (el) { if (tone) el.style.color = tone === 'ok' ? 'var(--near-emerald)' : 'var(--rose-alert)'; el.textContent = text; } },
      getImportPhraseInput: () => $('onboard-import-phrase')?.value || '',
      getImportNameInput: () => $('onboard-import-name')?.value || '',
      onInvalidImportMnemonic: (desc, check) => call('showToast', desc || check?.error || call('t', '无效助记词', 'Invalid recovery phrase')),
      clearInputIds: clearOnboardingInputs,
      onImportCompleted: (toastKey) => { call('renderAll'); call('refreshAllBalancesAsync', true); call('showToast', toastKey === 'switched_existing' ? call('t', '已切换至该助记词对应钱包', 'Switched to existing wallet') : call('t', '全链钱包导入成功', 'Multi-chain wallet imported')); },
      onImportWalletError: (e) => call('showToast', call('toUserFriendlyError', e, '导入钱包失败，请重试', 'Failed to import wallet')),
      closeAllSheets: () => call('closeAllSheets'),
      showOnboardingOverlay: () => { ['wallet', 'swap', 'perp', 'earn', 'hub'].forEach((v) => $(`view-${v}`)?.classList?.add('hidden')); $('bottom-nav')?.classList?.add('hidden'); $('view-onboarding')?.classList?.remove('hidden'); },
      beforeTransientStateReset: () => {
        const stopPerpLiveFeed = dep('stopPerpLiveFeed');
        if (stopPerpLiveFeed) stopPerpLiveFeed();
        if (hasDep('stopOrderStatusPolling')) call('stopOrderStatusPolling');
        if (hasDep('stopPerpOneClickDepositPolling')) call('stopPerpOneClickDepositPolling'); else call('stopPerpOneClickDepositPollingFallback');
      },
      afterTransientStateReset: afterTransientStateReset,
      clearPbkdf2Cache: clearPbkdf2CacheIfAny,
      onWalletSwitched: (found) => { call('renderAll'); call('refreshAllBalancesAsync', true); if (host().getState().activeTab === 'perp') Promise.resolve(call('refreshPerpDataAsync', false)).catch(() => {}); call('showToast', `${call('t', '已切换账户', 'Switched to')}: ${found.name}`); },
      onLastWalletDeleteBlocked: () => call('showToast', call('t', '至少保留一个钱包', 'Keep at least one wallet')),
      confirmDeleteWallet: (target, walletId) => call('showConfirmDialogAsync', call('t', `确认永久移除钱包「${target?.name || walletId}」？请确保已备份助记词。`, `Permanently remove wallet "${target?.name || walletId}"? Ensure you backed up its recovery phrase.`), { danger: true, title: call('t', '移除钱包', 'Remove Wallet'), confirmText: call('t', '确认移除', 'Remove') }),
      verifyDeleteAuth: (target) => call('verifySecurityAuthAsync', target, call('t', '删除钱包账户', 'Delete wallet account')),
      cleanupDeletedWallet: async (target, walletId, deletedActive) => {
        if (hasDep('clearDAppWalletConnections')) call('clearDAppWalletConnections', walletId);
        if (hasDep('cleanupWalletConnectForDeletedWalletAsync')) await Promise.resolve(call('cleanupWalletConnectForDeletedWalletAsync', target, deletedActive)).catch(() => {});
      },
      onWalletDeleted: (deletedActive) => { renderWalletSwitcherList(); call('renderAll'); if (deletedActive) call('refreshAllBalancesAsync', true); call('showToast', call('t', '已移除钱包', 'Wallet removed')); },
      verifyBackupAuth: (wallet) => call('verifySecurityAuthAsync', wallet, call('t', '查看助记词与私钥', 'View recovery phrase & keys')),
      onOpenBackupSheet: (wallet) => { setBackupRevealActive(false); setBackupRows(buildBackupSecretRows(wallet)); call('openSheet', 'sheet-backup'); mountBackupPanel(backupState().rows, false); },
      onBackupRevealChanged: (revealed) => { setBackupRevealActive(revealed); mountBackupPanel(backupState().rows, backupState().revealActive); },
      getBackupRevealActive: () => backupState().revealActive,
      onCopySecretBlocked: () => call('showToast', call('t', '请先点击「显示助记词与私钥」后再复制', 'Reveal phrase & keys first before copying')),
      copyText: (...args) => call('copyText', ...args)
    }
  });
  return _onboardCtrl;
}

function applyVisibilityPlan(plan, activeTab) {
  setHiddenById('view-onboarding', !plan.showOnboarding); setHiddenById('bottom-nav', !plan.showNav);
  if (plan.hideAppViews) ['wallet', 'swap', 'perp', 'earn', 'hub'].forEach((v) => setHiddenById(`view-${v}`, true));
  if (plan.syncActiveTab) {
    ['wallet', 'swap', 'perp', 'earn', 'hub'].forEach((v) => $(`view-${v}`)?.classList?.toggle('hidden', v !== activeTab));
    const navTarget = activeTab === 'earn' ? 'wallet' : activeTab;
    if (typeof document !== 'undefined') document.querySelectorAll('.nav-item').forEach((btn) => btn.classList.toggle('active', btn.getAttribute('data-tab') === navTarget));
  }
}

function renderCreateSeed(words) {
  const grid = $('onboard-seed-grid');
  const fw = call('getFramework');
  if (grid && fw?.mountOnboardSeedGrid) fw.mountOnboardSeedGrid(grid, { words });
  else if (grid) grid.innerHTML = words.map((w, i) => `<div class="seed-word"><span class="seed-idx">${i + 1}.</span><span>${call('escapeHtml', w)}</span></div>`).join('');
  if ($('onboard-create-hint')) $('onboard-create-hint').textContent = call('t', '请妥善离线保存以下 12 个单词，它是恢复所有链上资产的唯一凭证', 'Store these 12 words safely offline. They control all derived chain accounts.');
}

function afterTransientStateReset(plan, nextWallet) {
  const st = host().getState();
  const o = nextWallet && st.loadActiveSwapOrder?.();
  if (o?.depositAddress && (!['SUCCESS', 'COMPLETED', 'REFUNDED', 'FAILED'].includes(String(o.status || '').toUpperCase()) || (hasDep('hasPendingSwapFollowUp') && call('hasPendingSwapFollowUp', o) && !o.followUpFailed))) hasDep('startOrderStatusPolling') && call('startOrderStatusPolling');
  Object.keys(plan.domValues).forEach((id) => { if ($(id)) $(id).value = plan.domValues[id]; });
  if (st.limit && hasDep('resetFormFields')) call('resetFormFields', plan.limitFormIds, st.limit, plan.limitFormDefaults);
  else plan.limitFormIds.forEach((id) => { if ($(id)) $(id).value = ''; });
  if (st.perp && hasDep('resetPerpOrderForm')) call('resetPerpOrderForm', plan.perpOrderFormReset);
  if (st.perp && nextWallet && st.loadCachedPerpSnapshot) {
    const perpAddr = call('resolveWalletEvmAddress', nextWallet) || call('getContracts')?.resolveWalletEvmSender?.(nextWallet) || (nextWallet.evmPrivateKey ? (nextWallet.evmAddress || nextWallet.mpcEvmAddress) : (nextWallet.mpcEvmAddress || nextWallet.evmAddress)) || '';
    st.loadCachedPerpSnapshot(perpAddr);
  }
  if (st.wc?.client?._nexusClearAllPendingRequests) st.wc.client._nexusClearAllPendingRequests(); else if (hasDep('renderWcCards')) call('renderWcCards');
  if (hasDep('renderWcSessions')) call('renderWcSessions');
  const detailState = call('getTokenDetailState');
  if (detailState) { detailState.historyItems = []; detailState.mergedItems = []; detailState.fetchSeq = (detailState.fetchSeq || 0) + 1; }
  if (hasDep('syncDAppSessionForWallet')) call('syncDAppSessionForWallet', nextWallet);
}

export function renderWalletSwitcherList() {
  const st = host().getState();
  const listEl = $('wallets-switcher-list');
  const fw = call('getFramework');
  if (listEl && fw?.mountWalletListPanel) fw.mountWalletListPanel(listEl, { wallets: st.wallets, activeWalletId: st.activeWalletId, isEn: st.lang === 'en', shortenAddr: (a) => call('shortenAddr', a) });
}

export const renderOnboardingVisibility = () => getOnboardCtrl().renderVisibility();
export const cancelOnboardSubPanel = () => getOnboardCtrl().cancelSubPanel();
export const openCreateWalletFlow = () => getOnboardCtrl().openCreateFlow();
export const copyPendingMnemonic = () => { if (_pendingMnemonic) call('copyText', _pendingMnemonic, call('t', '助记词', 'Seed Phrase')); };
export const buildWalletFromMnemonic = (mnemonic, name = '', opts = {}) => getOnboardCtrl().buildWalletFromMnemonic(mnemonic, name, opts);
export const confirmCreateWallet = () => getOnboardCtrl().confirmCreateWallet();
export const openImportWalletFlow = () => getOnboardCtrl().openImportFlow();
export const validateOnboardImportLive = () => ($('onboard-import-status') ? getOnboardCtrl().validateImportLive($('onboard-import-phrase')?.value || '') : null);
export const confirmImportWallet = () => getOnboardCtrl().confirmImportWallet();
export const startAdditionalWalletFlow = (mode) => getOnboardCtrl().startAdditionalFlow(mode);
export const startAdditionalWalletCreate = () => startAdditionalWalletFlow('create');
export const startAdditionalWalletImport = () => startAdditionalWalletFlow('import');
export const openWalletSwitcherSheet = () => { renderWalletSwitcherList(); call('openSheet', 'sheet-wallets'); };
export const resetPerWalletTransientState = (nextWallet) => getOnboardCtrl().resetPerWalletTransientState(nextWallet);
export const switchActiveWallet = (walletId) => getOnboardCtrl().switchActiveWallet(walletId);
export const deleteWalletById = (walletId) => getOnboardCtrl().deleteWalletById(walletId);
export const clearBackupAutoHideTimer = () => getOnboardCtrl().clearBackupAutoHideTimer();
export const setBackupRevealState = (revealed) => getOnboardCtrl().setBackupRevealState(revealed);
export const toggleBackupKeysReveal = () => getOnboardCtrl().toggleBackupKeysReveal();
export const openBackupKeysSheet = () => getOnboardCtrl().openBackupKeysSheet();

export function copyTextValue(val, label, evOrEl = null) {
  const src = evOrEl && typeof evOrEl === 'object' ? (typeof evOrEl.closest === 'function' ? evOrEl : evOrEl.target) : null;
  const fallbackEl = typeof document !== 'undefined' ? document.activeElement : null;
  const picker = src && typeof src.closest === 'function' ? src : (fallbackEl && typeof fallbackEl.closest === 'function' ? fallbackEl : null);
  const btn = picker ? picker.closest('button') : null;
  const sheetOpen = Boolean($('sheet-backup')?.classList?.contains('open'));
  const onScreenSecrets = sheetOpen && typeof document !== 'undefined' && document.querySelectorAll ? Array.from(document.querySelectorAll('#backup-keys-content .backup-secret-val')) : [];
  const matchesDisplayed = Boolean(val && onScreenSecrets.some((el) => (el.dataset?.secret || el.getAttribute?.('data-secret') || '') === String(val)));
  getOnboardCtrl().copyTextValue(val, label, btn ? btn.getAttribute('data-secret-copy') : '', sheetOpen, matchesDisplayed);
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const hideSecretsOnLeave = () => { if (!_host) return; if (backupState().revealActive) setBackupRevealState(false); };
  window.addEventListener('blur', hideSecretsOnLeave);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) hideSecretsOnLeave(); });
}

export const ONBOARDING_API = {
  bindOnboardingHost, resetOnboardingState, getOnboardCtrl, renderWalletSwitcherList,
  renderOnboardingVisibility, cancelOnboardSubPanel, openCreateWalletFlow, copyPendingMnemonic,
  buildWalletFromMnemonic, confirmCreateWallet, openImportWalletFlow, validateOnboardImportLive,
  confirmImportWallet, startAdditionalWalletFlow, startAdditionalWalletCreate, startAdditionalWalletImport,
  openWalletSwitcherSheet, resetPerWalletTransientState, switchActiveWallet, deleteWalletById,
  clearBackupAutoHideTimer, setBackupRevealState, toggleBackupKeysReveal, openBackupKeysSheet, copyTextValue
};

const BRIDGE_KEY = 'Near' + 'CAOnboarding';

if (typeof globalThis !== 'undefined') {
  globalThis[BRIDGE_KEY] = ONBOARDING_API;
}
