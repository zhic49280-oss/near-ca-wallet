// Domain 层 · 钱包创建、导入、切换、删除与备份面板流程编排。
// 依赖规则：只依赖同层 ./onboarding.mjs（或注入的 onboarding 端口），严禁 import UI / Chains / Infra。
// 安全红线：
// 1. 助记词生成与多链密钥派生严格经由注入的 crypto / chain 端口完成；
// 2. Domain 状态与 NearCAState 绝不保存原始助记词或私钥；
// 3. 创建与导入落盘前必须先执行 await ensureVault() 再 saveWallets()。

import * as defaultOnboarding from './onboarding.mjs';

export const BACKUP_REVEAL_AUTO_HIDE_MS = 30_000;
export const IMPORT_NEAR_DISCOVERY_TIMEOUT_MS = 1500;

/** 把生成的助记词（数组或空格分隔字符串）整理为展示用词数组。 */
export function resolveGeneratedWordList(rawGenerated) {
  if (Array.isArray(rawGenerated)) return rawGenerated.map((w) => String(w || '').trim()).filter(Boolean);
  return String(rawGenerated || '').trim().split(/\s+/).filter(Boolean);
}

/** 构造用于归一化的钱包记录载荷（仅做字段映射，不持久化到 Domain 状态）。 */
export function buildWalletRecordPayload({ derived = {}, name = '', walletCount = 0, id = '', mnemonic = '' } = {}) {
  const idx = Number(walletCount) + 1;
  return {
    id: id || `near_ca_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: String(name || '').trim() || `Account ${idx}`,
    mnemonic: String(mnemonic || '').trim(),
    nearNamedAccount: '',
    nearAddress: derived.nearAddress,
    nearPublicKey: derived.nearPublicKey,
    nearPrivateKey: derived.nearPrivateKey,
    nearPrivateSeedHex: derived.nearPrivateSeedHex,
    mpcEvmAddress: derived.mpcEvmAddress || derived.evmAddress,
    evmAddress: derived.evmAddress,
    solAddress: derived.solAddress,
    solPublicKey: derived.solAddress,
    address: derived.pearlAddress,
    privateKeyHex: derived.pearlPrivateKeyHex,
    tweakedPrivateKeyHex: derived.pearlTweakedPrivateKeyHex,
    btcAddress: derived.btcAddress,
    btcPrivateKeyHex: derived.btcPrivateKeyHex,
    btcTweakedPrivateKeyHex: derived.btcTweakedPrivateKeyHex
  };
}

/** 未显式揭秘备份页时，拦截对屏幕敏感值的复制操作。 */
export function isBackupSecretBlocked({ buttonSecretAttr = '', isRevealActive = false, hasValue = false, isBackupSheetOpen = false, matchesDisplayedSecret = false } = {}) {
  if (isRevealActive) return false;
  if (buttonSecretAttr === '1') return true;
  return Boolean(hasValue && isBackupSheetOpen && matchesDisplayedSecret);
}

function assignPatch(target, patch) {
  if (!target || !patch) return;
  for (const k of Object.keys(patch)) target[k] = patch[k];
}

/** 把 Domain 双清计划写回钱包瞬时状态对象（不包含任何偏好或密钥）。 */
export function applyWalletSwitchResetToState(st, plan) {
  if (!st || !plan) return;
  st.expandedSymbol = plan.expandedSymbol;
  if (st.swap) assignPatch(st.swap, plan.swap);
  if (st.mining) assignPatch(st.mining, plan.mining);
  if (st.limit) assignPatch(st.limit, plan.limit);
  if (st.perp) assignPatch(st.perp, plan.perp);
  if (st.wc) assignPatch(st.wc, plan.wc);
  if (st.txModal) st.txModal.currentItem = null;
}

/** 创建钱包创建/导入/多钱包管理编排控制器。 */
export function createOnboardingController({ getOnboarding = () => defaultOnboarding, ports = {} } = {}) {
  const callPort = (name, ...args) => (typeof ports[name] === 'function' ? ports[name](...args) : undefined);
  const stateOf = () => callPort('getState') || null;
  const obCall = (name, ...args) => {
    const injected = typeof getOnboarding === 'function' ? getOnboarding() : null;
    const fn = (injected && typeof injected[name] === 'function' ? injected[name] : null)
      || (typeof defaultOnboarding[name] === 'function' ? defaultOnboarding[name] : null);
    if (typeof fn !== 'function') throw Object.assign(new Error(`Onboarding domain unavailable: ${name}`), { code: 'ONBOARDING_DOMAIN_UNAVAILABLE' });
    return fn(...args);
  };

  let _flow = null;
  let _busy = false;
  let _deletingBusy = false;
  let _backupOpening = false;
  let _backupRevealActive = false;
  let _backupAutoHideTimer = null;

  const flow = () => (_flow = _flow || obCall('createOnboardingFlow'));
  const safeTransition = (action) => {
    try { return action(); } catch (e) { callPort('onTransitionIgnored', (e && e.code) || ''); return null; }
  };
  const translate = (zh, en) => { const res = callPort('t', zh, en); return res === undefined ? zh : res; };

  function applyPanels(step) {
    const plan = obCall('buildOnboardingPanelPlan', step);
    callPort('applyPanelPlan', plan);
    return plan;
  }

  function describeMnemonicCode(raw, result) {
    const wordCount = obCall('countMnemonicWords', raw);
    const check = obCall('classifyMnemonicValidation', result, { wordCount });
    return { check, text: obCall('describeMnemonicCheck', check, translate) };
  }

  function renderVisibility() {
    const st = stateOf();
    const hasWallet = Boolean(st && typeof st.getActiveWallet === 'function' ? st.getActiveWallet() : callPort('hasActiveWallet'));
    const plan = obCall('buildOnboardingVisibilityPlan', { hasWallet, isAddingAdditionalWallet: Boolean(flow().isAddingAdditionalWallet) });
    const activeTab = plan.syncActiveTab ? obCall('resolveAppTab', st ? st.activeTab : callPort('getActiveTab')) : null;
    if (plan.syncActiveTab && st) st.activeTab = activeTab;
    callPort('applyVisibilityPlan', plan, activeTab);
    if (plan.resetSubPanel) cancelSubPanel();
    return plan;
  }

  function cancelSubPanel() {
    callPort('clearPendingMnemonic');
    callPort('unmountSeedGrid');
    if (callPort('isReturningInAdditionalFlow')) {
      if (callPort('isChoicePanelHidden')) {
        safeTransition(() => flow().back());
        applyPanels(flow().step);
        return;
      }
      safeTransition(() => flow().cancel());
      callPort('exitAdditionalToApp');
      return;
    }
    safeTransition(() => flow().cancel());
    applyPanels('choice');
  }

  async function buildWalletFromMnemonic(mnemonic, name = '', { awaitDiscoveryMs = 0 } = {}) {
    if (typeof ports.deriveAllChainKeysAsync !== 'function') {
      throw Object.assign(new Error('Crypto engine unavailable'), { code: 'CRYPTO_ENGINE_UNAVAILABLE' });
    }
    const st = stateOf();
    const derived = await ports.deriveAllChainKeysAsync(mnemonic);
    const rawRecord = buildWalletRecordPayload({ derived, name, walletCount: st && Array.isArray(st.wallets) ? st.wallets.length : 0, mnemonic });
    const normalized = (st && typeof st.normalizeWalletRecord === 'function' ? st.normalizeWalletRecord(rawRecord) : null) || rawRecord;
    if (typeof ports.discoverNearAccountsByPublicKeyAsync !== 'function' || !derived.nearPublicKey) return normalized;

    const discovery = Promise.resolve(ports.discoverNearAccountsByPublicKeyAsync(derived.nearPublicKey)).catch(() => []);
    const applyDiscovered = async (discovered) => {
      if (!Array.isArray(discovered) || discovered.length === 0 || normalized.nearNamedAccount) return false;
      normalized.nearNamedAccount = discovered[0];
      normalized.discoveredNearAccounts = discovered;
      if (!String(name || '').trim()) normalized.name = discovered[0];
      if (typeof ports.ensureWalletSigningKeysAsync === 'function') await Promise.resolve(ports.ensureWalletSigningKeysAsync(normalized)).catch(() => {});
      return true;
    };

    if (awaitDiscoveryMs > 0) {
      let timer = null;
      const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), awaitDiscoveryMs); if (timer && typeof timer.unref === 'function') timer.unref(); });
      const discovered = await Promise.race([discovery, timeout]);
      if (timer) clearTimeout(timer);
      await applyDiscovered(discovered);
      return normalized;
    }
    discovery.then(async (discovered) => { if (await applyDiscovered(discovered)) callPort('onBackgroundNearDiscovered', normalized); }).catch(() => {});
    return normalized;
  }

  function openCreateFlow() {
    if (typeof ports.generateMnemonic !== 'function') { callPort('showCryptoUnavailableToast'); return false; }
    let rawGenerated;
    try { rawGenerated = ports.generateMnemonic(12); } catch (e) { callPort('onGenerateMnemonicError', e); return false; }
    const words = resolveGeneratedWordList(rawGenerated);
    // 助记词只保存在调用方局部闭包，不存入 Domain 状态或 NearCAState。
    callPort('setPendingMnemonic', words.join(' '));
    callPort('renderCreateSeed', words);
    safeTransition(() => flow().openCreate());
    applyPanels(flow().step);
    callPort('enableCreateButton');
    return true;
  }

  async function confirmCreateWallet() {
    if (_busy) return false;
    const phrase = callPort('getPendingMnemonic');
    if (!phrase) return false;
    const st = stateOf();
    const name = callPort('getCreateNameInput') || '';
    _busy = true;
    const busyPlan = obCall('buildOnboardingSubmitButtonPlan', 'create');
    const restoreBtn = callPort('setSubmitButtonBusy', 'create', busyPlan.disabled, obCall('describeOnboardingSubmitLabel', busyPlan, translate));
    try {
      const wallet = await buildWalletFromMnemonic(phrase, name);
      if (st) { st.wallets.push(wallet); st.activeWalletId = wallet.id; st.pendingMnemonic = ''; }
      callPort('clearPendingMnemonic');
      callPort('unmountSeedGrid');
      callPort('clearCreateNameInput');
      resetPerWalletTransientState(wallet);
      flow().reset();
      if (st) st.activeTab = 'wallet';
      await callPort('ensureVault', st);
      if (st && typeof st.saveWallets === 'function') st.saveWallets(); else callPort('saveWallets');
      callPort('onWalletCreated');
      return true;
    } catch (e) {
      callPort('onCreateWalletError', e);
      return false;
    } finally {
      _busy = false;
      if (typeof restoreBtn === 'function') restoreBtn();
    }
  }

  function openImportFlow() {
    safeTransition(() => flow().openImport());
    applyPanels(flow().step);
    callPort('resetImportPanelUi');
  }

  function validateImportLive(raw) {
    const phrase = String(raw || '').trim();
    if (!phrase) { callPort('setImportStatus', '', ''); return null; }
    const res = callPort('validateMnemonic', phrase);
    const { check, text } = describeMnemonicCode(phrase, res);
    callPort('setImportStatus', text, check.tone);
    return res;
  }

  async function confirmImportWallet() {
    if (_busy) return false;
    const st = stateOf();
    const raw = String(callPort('getImportPhraseInput') || '').trim();
    const name = callPort('getImportNameInput') || '';
    const submitPlan = (args) => obCall('buildImportSubmitPlan', args);
    const check = callPort('validateMnemonic', raw);
    if (!check || !check.valid) {
      callPort('onInvalidImportMnemonic', check ? describeMnemonicCode(raw, check).text : '', check);
      return false;
    }
    const normalizedPhrase = check.words.join(' ');
    const preExisting = st && Array.isArray(st.wallets) ? st.wallets.find((w) => w && w.mnemonic && String(w.mnemonic).trim() === normalizedPhrase) : null;
    if (preExisting) {
      const plan = submitPlan({ existingByMnemonic: true });
      if (String(name || '').trim()) preExisting.name = String(name).trim();
      st.activeWalletId = preExisting.id;
      callPort('clearInputIds', plan.clearInputIds);
      resetPerWalletTransientState(preExisting);
      st.saveWallets();
      flow().reset();
      st.activeTab = 'wallet';
      callPort('onImportCompleted', plan.toastKey);
      return true;
    }
    _busy = true;
    const busyPlan = obCall('buildOnboardingSubmitButtonPlan', 'import');
    const restoreBtn = callPort('setSubmitButtonBusy', 'import', busyPlan.disabled, obCall('describeOnboardingSubmitLabel', busyPlan, translate));
    try {
      const wallet = await buildWalletFromMnemonic(normalizedPhrase, name, { awaitDiscoveryMs: IMPORT_NEAR_DISCOVERY_TIMEOUT_MS });
      const existing = st && Array.isArray(st.wallets) ? st.wallets.find((w) => w.nearAddress && w.nearAddress === wallet.nearAddress) : null;
      const plan = submitPlan({ existingByAddress: Boolean(existing) });
      const activeTarget = plan.action === 'switch_existing' && existing ? existing : wallet;
      if (plan.action === 'switch_existing' && existing) {
        if (String(name || '').trim()) existing.name = String(name).trim();
        st.activeWalletId = existing.id;
      } else if (st) {
        st.wallets.push(wallet);
        st.activeWalletId = wallet.id;
      }
      callPort('clearInputIds', plan.clearInputIds);
      resetPerWalletTransientState(activeTarget);
      await callPort('ensureVault', st);
      if (st && typeof st.saveWallets === 'function') st.saveWallets(); else callPort('saveWallets');
      flow().reset();
      if (st) st.activeTab = 'wallet';
      callPort('onImportCompleted', plan.toastKey);
      return true;
    } catch (e) {
      callPort('onImportWalletError', e);
      return false;
    } finally {
      _busy = false;
      if (typeof restoreBtn === 'function') restoreBtn();
    }
  }

  function startAdditionalFlow(mode) {
    callPort('closeAllSheets');
    safeTransition(() => flow().startAdditional(mode));
    callPort('showOnboardingOverlay');
    if (mode === 'create') openCreateFlow();
    else openImportFlow();
  }

  function resetPerWalletTransientState(nextWallet) {
    const st = stateOf();
    const plan = obCall('buildWalletSwitchResetPlan', {
      hasWallet: Boolean(nextWallet),
      walletId: (nextWallet && nextWallet.id) || '',
      walletAddress: (nextWallet && nextWallet.address) || ''
    });
    callPort('beforeTransientStateReset', plan, nextWallet);
    applyWalletSwitchResetToState(st, plan);
    callPort('afterTransientStateReset', plan, nextWallet);
    return plan;
  }

  function switchActiveWallet(walletId) {
    const st = stateOf();
    const found = st && Array.isArray(st.wallets) ? st.wallets.find((w) => w.id === walletId) : null;
    if (!found) return false;
    callPort('clearPbkdf2Cache');
    st.activeWalletId = found.id;
    resetPerWalletTransientState(found);
    st.saveWallets();
    callPort('closeAllSheets');
    callPort('onWalletSwitched', found);
    return true;
  }

  async function deleteWalletById(walletId) {
    if (_deletingBusy) return false;
    const st = stateOf();
    const plan = obCall('planWalletRemoval', { wallets: st ? st.wallets : [], activeWalletId: st ? st.activeWalletId : null, walletId });
    if (!plan.allowed) {
      if (plan.reason === 'last_wallet') callPort('onLastWalletDeleteBlocked');
      return false;
    }
    const target = (st.wallets || []).find((w) => w && w.id === walletId) || null;
    _deletingBusy = true;
    try {
      if (!(await callPort('confirmDeleteWallet', target, walletId))) return false;
      if (target && !(await callPort('verifyDeleteAuth', target))) return false;
      const recheck = obCall('planWalletRemoval', { wallets: st.wallets, activeWalletId: st.activeWalletId, walletId });
      if (!recheck.allowed) return false;
      callPort('clearPbkdf2Cache');
      st.wallets = st.wallets.filter((w) => w.id !== walletId);
      await callPort('cleanupDeletedWallet', target, walletId, Boolean(recheck.deletedActive));
      if (recheck.deletedActive) {
        st.activeWalletId = recheck.nextActiveWalletId;
        resetPerWalletTransientState(st.wallets[0] || null);
      }
      st.saveWallets();
      callPort('onWalletDeleted', Boolean(recheck.deletedActive));
      return true;
    } finally {
      _deletingBusy = false;
    }
  }

  function clearBackupAutoHideTimer() {
    if (_backupAutoHideTimer) { clearTimeout(_backupAutoHideTimer); _backupAutoHideTimer = null; }
  }

  function setBackupRevealState(revealed) {
    _backupRevealActive = Boolean(revealed);
    clearBackupAutoHideTimer();
    if (_backupRevealActive && typeof setTimeout === 'function') {
      _backupAutoHideTimer = setTimeout(() => setBackupRevealState(false), BACKUP_REVEAL_AUTO_HIDE_MS);
      if (_backupAutoHideTimer && typeof _backupAutoHideTimer.unref === 'function') _backupAutoHideTimer.unref();
    }
    callPort('onBackupRevealChanged', _backupRevealActive);
  }

  function toggleBackupKeysReveal() { setBackupRevealState(!_backupRevealActive); }

  async function openBackupKeysSheet() {
    if (_backupOpening) return false;
    const st = stateOf();
    const wallet = st && typeof st.getActiveWallet === 'function' ? st.getActiveWallet() : null;
    if (!wallet) return false;
    _backupOpening = true;
    try {
      if (!(await callPort('verifyBackupAuth', wallet))) return false;
      if (typeof ports.ensureWalletSigningKeysAsync === 'function') await Promise.resolve(ports.ensureWalletSigningKeysAsync(wallet)).catch(() => {});
      st.saveWallets();
      clearBackupAutoHideTimer();
      _backupRevealActive = false;
      callPort('onOpenBackupSheet', wallet);
      return true;
    } finally {
      _backupOpening = false;
    }
  }

  function copyTextValue(val, label, buttonSecretAttr, isBackupSheetOpen, matchesDisplayedSecret) {
    const revealed = typeof ports.getBackupRevealActive === 'function' ? Boolean(ports.getBackupRevealActive()) : _backupRevealActive;
    if (isBackupSecretBlocked({ buttonSecretAttr, isRevealActive: revealed, hasValue: Boolean(val), isBackupSheetOpen: Boolean(isBackupSheetOpen), matchesDisplayedSecret: Boolean(matchesDisplayedSecret) })) {
      callPort('onCopySecretBlocked');
      return false;
    }
    if (val) { callPort('copyText', val, label); return true; }
    return false;
  }

  return {
    getFlowState: () => ({ step: flow().step, isAddingAdditionalWallet: flow().isAddingAdditionalWallet }),
    isBackupRevealActive: () => _backupRevealActive,
    renderVisibility, cancelSubPanel, buildWalletFromMnemonic, openCreateFlow, confirmCreateWallet,
    openImportFlow, validateImportLive, confirmImportWallet, startAdditionalFlow,
    resetPerWalletTransientState, switchActiveWallet, deleteWalletById,
    clearBackupAutoHideTimer, setBackupRevealState, toggleBackupKeysReveal, openBackupKeysSheet, copyTextValue
  };
}
