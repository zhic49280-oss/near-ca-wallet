  // ==================== Onboarding & Multi-Wallet ====================
  // 编排已下沉至 src/domain/wallet/{onboarding,onboarding-flow}.mjs；
  // 原始助记词仅保存在本局部闭包（_pendingMnemonic），绝不写入 NearCAState 或 Domain 状态。

  let _pendingMnemonic = '';
  let _onboardCtrl = null;
  let _backupRevealActive = false;
  let _lastBackupRows = null;

  const setHiddenById = (id, hidden) => { $(id)?.classList?.[hidden ? 'add' : 'remove']('hidden'); };
  const clearOnboardingInputs = (ids) => (Array.isArray(ids) ? ids : []).forEach((id) => { if ($(id)) $(id).value = ''; });
  function clearPbkdf2CacheIfAny() {
    const crypto = getCrypto();
    if (crypto?.clearPbkdf2Cache) crypto.clearPbkdf2Cache();
    else globalThis?.__clearPbkdf2Cache?.();
  }
  function mountBackupPanel(rows, revealed) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || globalThis?.NearCAFramework;
    const container = $('backup-keys-content');
    if (container && rows && fw?.mountBackupSecretsPanel) {
      fw.mountBackupSecretsPanel(container, { rows, revealed: Boolean(revealed), isEn: getState().lang === 'en', onToggleReveal: toggleBackupKeysReveal });
    }
  }
  function buildBackupSecretRows(wallet) {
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
  function getOnboardCtrl() {
    if (_onboardCtrl) return _onboardCtrl;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const flowMod = (host?.NearCAExecution?.onboardingFlow) || safeRequire('./domain/wallet/onboarding-flow.mjs');
    if (!flowMod?.createOnboardingController) throw Object.assign(new Error('Onboarding flow domain unavailable'), { code: 'ONBOARDING_FLOW_UNAVAILABLE' });
    _onboardCtrl = flowMod.createOnboardingController({
      getOnboarding: () => (host?.NearCAExecution?.onboarding) || safeRequire('./domain/wallet/onboarding.mjs') || null,
      ports: {
        t, getState,
        onTransitionIgnored: (code) => console.warn('[legacy] onboarding transition ignored:', code),
        generateMnemonic: (...args) => getCrypto()?.generateMnemonic?.(...args),
        validateMnemonic: (raw) => getCrypto().validateMnemonic(raw),
        deriveAllChainKeysAsync: (m) => getCrypto().deriveAllChainKeysAsync(m),
        discoverNearAccountsByPublicKeyAsync: (pk) => getContracts()?.discoverNearAccountsByPublicKeyAsync?.(pk),
        ensureWalletSigningKeysAsync: (w) => getContracts()?.ensureWalletSigningKeysAsync?.(w),
        onBackgroundNearDiscovered: (wallet) => { const st = getState(); st.saveWalletsDebounced(); if (st.activeWalletId === wallet.id) renderHeaderAndHero(); },
        getPendingMnemonic: () => _pendingMnemonic,
        setPendingMnemonic: (phrase) => { _pendingMnemonic = String(phrase || ''); getState().pendingMnemonic = ''; },
        clearPendingMnemonic: () => { _pendingMnemonic = ''; getState().pendingMnemonic = ''; },
        unmountSeedGrid: () => { if ($('onboard-seed-grid')) unmountPreactContainer($('onboard-seed-grid')); },
        applyPanelPlan: (p) => { setHiddenById('onboard-choice-panel', p.choiceHidden); setHiddenById('onboard-create-panel', p.createHidden); setHiddenById('onboard-import-panel', p.importHidden); },
        applyVisibilityPlan: (plan, activeTab) => {
          setHiddenById('view-onboarding', !plan.showOnboarding); setHiddenById('bottom-nav', !plan.showNav);
          if (plan.hideAppViews) ['wallet', 'swap', 'perp', 'earn', 'hub'].forEach((v) => setHiddenById(`view-${v}`, true));
          if (plan.syncActiveTab) {
            ['wallet', 'swap', 'perp', 'earn', 'hub'].forEach((v) => $(`view-${v}`)?.classList?.toggle('hidden', v !== activeTab));
            const navTarget = activeTab === 'earn' ? 'wallet' : activeTab;
            if (typeof document !== 'undefined') document.querySelectorAll('.nav-item').forEach((btn) => btn.classList.toggle('active', btn.getAttribute('data-tab') === navTarget));
          }
        },
        isReturningInAdditionalFlow: () => Boolean(getState().wallets.length > 0 && $('view-onboarding') && !$('view-onboarding').classList.contains('hidden')),
        isChoicePanelHidden: () => Boolean($('onboard-choice-panel')?.classList?.contains('hidden')),
        exitAdditionalToApp: () => { setHiddenById('view-onboarding', true); setHiddenById('bottom-nav', false); switchTab(getState().activeTab || 'wallet'); },
        showCryptoUnavailableToast: () => showToast(t('加密引擎未就绪', 'Crypto engine unavailable')),
        onGenerateMnemonicError: (e) => showToast(toUserFriendlyError(e, '生成助记词失败，请重试', 'Failed to generate recovery phrase')),
        renderCreateSeed: (words) => {
          const grid = $('onboard-seed-grid');
          const fw = (typeof window !== 'undefined' && window.NearCAFramework) || host?.NearCAFramework;
          if (grid && fw?.mountOnboardSeedGrid) fw.mountOnboardSeedGrid(grid, { words });
          else if (grid) grid.innerHTML = words.map((w, i) => `<div class="seed-word"><span class="seed-idx">${i + 1}.</span><span>${escapeHtml(w)}</span></div>`).join('');
          if ($('onboard-create-hint')) $('onboard-create-hint').textContent = t('请妥善离线保存以下 12 个单词，它是恢复所有链上资产的唯一凭证', 'Store these 12 words safely offline. They control all derived chain accounts.');
        },
        enableCreateButton: () => { if ($('btn-confirm-create-wallet')) $('btn-confirm-create-wallet').disabled = false; },
        getCreateNameInput: () => $('onboard-create-name')?.value || '',
        clearCreateNameInput: () => { if ($('onboard-create-name')) $('onboard-create-name').value = ''; },
        setSubmitButtonBusy: (phase, disabled, label) => {
          const btn = $(phase === 'create' ? 'btn-confirm-create-wallet' : 'btn-confirm-import-wallet');
          const prev = btn ? btn.textContent : '';
          if (btn) { btn.disabled = disabled; btn.textContent = label; }
          return () => { if (btn) { btn.disabled = false; if (prev) btn.textContent = prev; } };
        },
        ensureVault: (st) => ensureWalletVaultAsync(st),
        onWalletCreated: () => { showToast(t('钱包已创建', 'Wallet created')); renderAll(); refreshAllBalancesAsync(true); },
        onCreateWalletError: (e) => showToast(toUserFriendlyError(e, '创建钱包失败，请重试', 'Failed to create wallet')),
        resetImportPanelUi: () => {
          if ($('btn-confirm-import-wallet')) $('btn-confirm-import-wallet').disabled = false;
          const ta = $('onboard-import-phrase');
          if (ta) { ta.value = ''; ta.placeholder = t('输入 12 或 24 个英文助记词，使用空格分隔', 'Enter 12 or 24 recovery words separated by spaces'); }
          if ($('onboard-import-status')) $('onboard-import-status').textContent = '';
        },
        setImportStatus: (text, tone) => { const el = $('onboard-import-status'); if (el) { if (tone) el.style.color = tone === 'ok' ? 'var(--near-emerald)' : 'var(--rose-alert)'; el.textContent = text; } },
        getImportPhraseInput: () => $('onboard-import-phrase')?.value || '',
        getImportNameInput: () => $('onboard-import-name')?.value || '',
        onInvalidImportMnemonic: (desc, check) => showToast(desc || check?.error || t('无效助记词', 'Invalid recovery phrase')),
        clearInputIds: clearOnboardingInputs,
        onImportCompleted: (toastKey) => { renderAll(); refreshAllBalancesAsync(true); showToast(toastKey === 'switched_existing' ? t('已切换至该助记词对应钱包', 'Switched to existing wallet') : t('全链钱包导入成功', 'Multi-chain wallet imported')); },
        onImportWalletError: (e) => showToast(toUserFriendlyError(e, '导入钱包失败，请重试', 'Failed to import wallet')),
        closeAllSheets,
        showOnboardingOverlay: () => { ['wallet', 'swap', 'perp', 'earn', 'hub'].forEach((v) => $(`view-${v}`)?.classList?.add('hidden')); $('bottom-nav')?.classList?.add('hidden'); $('view-onboarding')?.classList?.remove('hidden'); },
        beforeTransientStateReset: () => {
          if (typeof stopPerpLiveFeed === 'function') stopPerpLiveFeed();
          if (typeof stopOrderStatusPolling === 'function') stopOrderStatusPolling();
          if (typeof stopPerpOneClickDepositPolling === 'function') stopPerpOneClickDepositPolling(); else host?.NearCAUI?.stopPerpOneClickDepositPolling?.();
        },
        afterTransientStateReset: (plan, nextWallet) => {
          const st = getState();
          const o = nextWallet && st.loadActiveSwapOrder?.();
          if (o?.depositAddress && (!['SUCCESS', 'COMPLETED', 'REFUNDED', 'FAILED'].includes(String(o.status || '').toUpperCase()) || (typeof hasPendingSwapFollowUp === 'function' && hasPendingSwapFollowUp(o) && !o.followUpFailed))) typeof startOrderStatusPolling === 'function' && startOrderStatusPolling();
          Object.keys(plan.domValues).forEach((id) => { if ($(id)) $(id).value = plan.domValues[id]; });
          if (st.limit && typeof resetFormFields === 'function') resetFormFields(plan.limitFormIds, st.limit, plan.limitFormDefaults);
          else plan.limitFormIds.forEach((id) => { if ($(id)) $(id).value = ''; });
          if (st.perp && typeof resetPerpOrderForm === 'function') resetPerpOrderForm(plan.perpOrderFormReset);
          if (st.perp && nextWallet && st.loadCachedPerpSnapshot) {
            const perpAddr = (typeof resolveWalletEvmAddress === 'function' && resolveWalletEvmAddress(nextWallet)) || getContracts()?.resolveWalletEvmSender?.(nextWallet) || (nextWallet.evmPrivateKey ? (nextWallet.evmAddress || nextWallet.mpcEvmAddress) : (nextWallet.mpcEvmAddress || nextWallet.evmAddress)) || '';
            st.loadCachedPerpSnapshot(perpAddr);
          }
          if (st.wc?.client?._nexusClearAllPendingRequests) st.wc.client._nexusClearAllPendingRequests(); else if (typeof renderWcCards === 'function') renderWcCards();
          if (typeof renderWcSessions === 'function') renderWcSessions();
          if (typeof _tokenDetailState !== 'undefined' && _tokenDetailState) { _tokenDetailState.historyItems = []; _tokenDetailState.mergedItems = []; _tokenDetailState.fetchSeq = (_tokenDetailState.fetchSeq || 0) + 1; }
          if (typeof syncDAppSessionForWallet === 'function') syncDAppSessionForWallet(nextWallet);
        },
        clearPbkdf2Cache: clearPbkdf2CacheIfAny,
        onWalletSwitched: (found) => { renderAll(); refreshAllBalancesAsync(true); if (getState().activeTab === 'perp') refreshPerpDataAsync(false).catch(() => {}); showToast(`${t('已切换账户', 'Switched to')}: ${found.name}`); },
        onLastWalletDeleteBlocked: () => showToast(t('至少保留一个钱包', 'Keep at least one wallet')),
        confirmDeleteWallet: (target, walletId) => showConfirmDialogAsync(t(`确认永久移除钱包「${target?.name || walletId}」？请确保已备份助记词。`, `Permanently remove wallet "${target?.name || walletId}"? Ensure you backed up its recovery phrase.`), { danger: true, title: t('移除钱包', 'Remove Wallet'), confirmText: t('确认移除', 'Remove') }),
        verifyDeleteAuth: (target) => verifySecurityAuthAsync(target, t('删除钱包账户', 'Delete wallet account')),
        cleanupDeletedWallet: async (target, walletId, deletedActive) => {
          if (typeof clearDAppWalletConnections === 'function') clearDAppWalletConnections(walletId);
          if (typeof cleanupWalletConnectForDeletedWalletAsync === 'function') await cleanupWalletConnectForDeletedWalletAsync(target, deletedActive).catch(() => {});
        },
        onWalletDeleted: (deletedActive) => { renderWalletSwitcherList(); renderAll(); if (deletedActive) refreshAllBalancesAsync(true); showToast(t('已移除钱包', 'Wallet removed')); },
        verifyBackupAuth: (wallet) => verifySecurityAuthAsync(wallet, t('查看助记词与私钥', 'View recovery phrase & keys')),
        onOpenBackupSheet: (wallet) => { _backupRevealActive = false; _lastBackupRows = buildBackupSecretRows(wallet); openSheet('sheet-backup'); mountBackupPanel(_lastBackupRows, false); },
        onBackupRevealChanged: (revealed) => { _backupRevealActive = Boolean(revealed); mountBackupPanel(_lastBackupRows, _backupRevealActive); },
        getBackupRevealActive: () => _backupRevealActive,
        onCopySecretBlocked: () => showToast(t('请先点击「显示助记词与私钥」后再复制', 'Reveal phrase & keys first before copying')),
        copyText
      }
    });
    return _onboardCtrl;
  }

  function renderWalletSwitcherList() {
    const st = getState();
    const listEl = $('wallets-switcher-list');
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || globalThis?.NearCAFramework;
    if (listEl && fw?.mountWalletListPanel) fw.mountWalletListPanel(listEl, { wallets: st.wallets, activeWalletId: st.activeWalletId, isEn: st.lang === 'en', shortenAddr });
  }
  const renderOnboardingVisibility = () => getOnboardCtrl().renderVisibility();
  const cancelOnboardSubPanel = () => getOnboardCtrl().cancelSubPanel();
  const openCreateWalletFlow = () => getOnboardCtrl().openCreateFlow();
  const copyPendingMnemonic = () => { if (_pendingMnemonic) copyText(_pendingMnemonic, t('助记词', 'Seed Phrase')); };
  const buildWalletFromMnemonic = (mnemonic, name = '', opts = {}) => getOnboardCtrl().buildWalletFromMnemonic(mnemonic, name, opts);
  const confirmCreateWallet = () => getOnboardCtrl().confirmCreateWallet();
  const openImportWalletFlow = () => getOnboardCtrl().openImportFlow();
  const validateOnboardImportLive = () => ($('onboard-import-status') ? getOnboardCtrl().validateImportLive($('onboard-import-phrase')?.value || '') : null);
  const confirmImportWallet = () => getOnboardCtrl().confirmImportWallet();
  const startAdditionalWalletFlow = (mode) => getOnboardCtrl().startAdditionalFlow(mode);
  const startAdditionalWalletCreate = () => startAdditionalWalletFlow('create');
  const startAdditionalWalletImport = () => startAdditionalWalletFlow('import');
  const openWalletSwitcherSheet = () => { renderWalletSwitcherList(); openSheet('sheet-wallets'); };
  const resetPerWalletTransientState = (nextWallet) => getOnboardCtrl().resetPerWalletTransientState(nextWallet);
  const switchActiveWallet = (walletId) => getOnboardCtrl().switchActiveWallet(walletId);
  const deleteWalletById = (walletId) => getOnboardCtrl().deleteWalletById(walletId);
  const clearBackupAutoHideTimer = () => getOnboardCtrl().clearBackupAutoHideTimer();
  const setBackupRevealState = (revealed) => getOnboardCtrl().setBackupRevealState(revealed);
  const toggleBackupKeysReveal = () => getOnboardCtrl().toggleBackupKeysReveal();
  const openBackupKeysSheet = () => getOnboardCtrl().openBackupKeysSheet();

  function copyTextValue(val, label, evOrEl = null) {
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
    const hideSecretsOnLeave = () => { if (_backupRevealActive) setBackupRevealState(false); };
    window.addEventListener('blur', hideSecretsOnLeave);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) hideSecretsOnLeave(); });
  }
