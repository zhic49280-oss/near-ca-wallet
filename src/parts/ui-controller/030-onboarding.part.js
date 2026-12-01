  // ==================== Onboarding & Multi-Wallet ====================
  //
  // 首屏「创建 / 导入钱包」的流程状态机、面板显隐计划、助记词结构分类与导入落点判定
  // 全部在 Domain（src/domain/wallet/onboarding.mjs，唯一实现）。本层只保留：
  // - DOM 写入 / 双语文案 / toast；
  // - crypto 引擎调用（助记词原文只在本作用域内流转，绝不进 Domain 返回值）；
  // - 钱包落盘与派生编排（Chains / Vault）。
  let _onboardingDomain = null;
  function onboardingDomainFn(name) {
    if (_onboardingDomain === null) {
      _onboardingDomain = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.onboarding)
        || safeRequire('./domain/wallet/onboarding.mjs') || null;
      if (!_onboardingDomain) console.warn('[legacy] onboarding domain bridge unavailable (NearCAExecution.onboarding / src/domain/wallet/onboarding.mjs)');
    }
    const fn = _onboardingDomain ? _onboardingDomain[name] : null;
    if (typeof fn !== 'function') {
      const err = new Error(`Onboarding domain unavailable: ${name}`);
      err.code = 'ONBOARDING_DOMAIN_UNAVAILABLE';
      throw err;
    }
    return fn;
  }

  // 用户动作走 Domain 状态机（createOnboardingFlow）；非法转换由 Domain 拒绝，这里只留痕并保持原状态。
  // 延迟创建：旧单测会在没有 require / 桥接的沙箱里加载本分片，模块顶层绝不触碰 Domain。
  let _onboardFlow = null;
  function onboardFlow() { return (_onboardFlow = _onboardFlow || onboardingDomainFn('createOnboardingFlow')()); }
  function safeOnboard(action) {
    try { return action(); } catch (e) { console.warn('[legacy] onboarding transition ignored:', (e && e.code) || ''); return null; }
  }

  function setHiddenById(id, hidden) {
    const el = $(id);
    if (el) el.classList[hidden ? 'add' : 'remove']('hidden');
  }

  function applyOnboardPanels(step) {
    const plan = onboardingDomainFn('buildOnboardingPanelPlan')(step);
    setHiddenById('onboard-choice-panel', plan.choiceHidden);
    setHiddenById('onboard-create-panel', plan.createHidden);
    setHiddenById('onboard-import-panel', plan.importHidden);
  }

  function clearOnboardingInputs(ids) {
    (Array.isArray(ids) ? ids : []).forEach((elId) => { const el = $(elId); if (el) el.value = ''; });
  }

  // 助记词结论码 → 双语提示的唯一实现在 Domain（t 注入）；这里只把原文词汇数一并传下去。
  function describeMnemonicCode(raw, result) {
    const check = onboardingDomainFn('classifyMnemonicValidation')(result, { wordCount: onboardingDomainFn('countMnemonicWords')(raw) });
    return { check, text: onboardingDomainFn('describeMnemonicCheck')(check, t) };
  }

  function renderOnboardingVisibility() {
    const st = getState();
    const plan = onboardingDomainFn('buildOnboardingVisibilityPlan')({
      hasWallet: Boolean(st.getActiveWallet()),
      isAddingAdditionalWallet: Boolean(onboardFlow().isAddingAdditionalWallet)
    });

    setHiddenById('view-onboarding', !plan.showOnboarding);
    setHiddenById('bottom-nav', !plan.showNav);

    if (plan.hideAppViews) {
      ['wallet', 'swap', 'perp', 'earn', 'hub'].forEach((v) => {
        const el = $(`view-${v}`);
        if (el) el.classList.add('hidden');
      });
    }
    if (plan.resetSubPanel) {
      cancelOnboardSubPanel();
    } else if (plan.syncActiveTab) {
      const active = (st.activeTab = onboardingDomainFn('resolveAppTab')(st.activeTab));
      ['wallet', 'swap', 'perp', 'earn', 'hub'].forEach((v) => {
        const el = $(`view-${v}`);
        if (el) el.classList.toggle('hidden', v !== active);
      });
      if (typeof document !== 'undefined') {
        const navTarget = active === 'earn' ? 'wallet' : active;
        document.querySelectorAll('.nav-item').forEach((btn) => {
          btn.classList.toggle('active', btn.getAttribute('data-tab') === navTarget);
        });
      }
    }
  }

  function cancelOnboardSubPanel() {
    const st = getState();
    st.pendingMnemonic = '';
    const grid = $('onboard-seed-grid');
    if (grid) unmountPreactContainer(grid);
    if (st.wallets.length > 0 && $('view-onboarding') && !$('view-onboarding').classList.contains('hidden')) {
      const choice = $('onboard-choice-panel');
      if (choice && choice.classList.contains('hidden')) {
        // 从创建/导入面板「返回」：只回到选择面板，仍处于追加钱包流程。
        safeOnboard(() => onboardFlow().back());
        applyOnboardPanels(onboardFlow().step);
        return;
      }
      safeOnboard(() => onboardFlow().cancel());
      setHiddenById('view-onboarding', true);
      setHiddenById('bottom-nav', false);
      switchTab(st.activeTab || 'wallet');
      return;
    }
    safeOnboard(() => onboardFlow().cancel());
    applyOnboardPanels('choice');
  }

  function openCreateWalletFlow() {
    const crypto = getCrypto();
    const st = getState();
    if (!crypto || typeof crypto.generateMnemonic !== 'function') {
      showToast(t('加密引擎未就绪', 'Crypto engine unavailable'));
      return;
    }
    let rawGenerated;
    try {
      rawGenerated = crypto.generateMnemonic(12);
    } catch (e) {
      showToast(toUserFriendlyError(e, '生成助记词失败，请重试', 'Failed to generate recovery phrase'));
      return;
    }
    const words = Array.isArray(rawGenerated)
      ? rawGenerated
      : String(rawGenerated || '').trim().split(/\s+/).filter(Boolean);
    st.pendingMnemonic = words.join(' ');
    const grid = $('onboard-seed-grid');
    if (grid) {
      const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
      if (fw && typeof fw.mountOnboardSeedGrid === 'function') {
        fw.mountOnboardSeedGrid(grid, { words });
      } else {
        grid.innerHTML = words
          .map((w, i) => `<div class="seed-word"><span class="seed-idx">${i + 1}.</span><span>${escapeHtml(w)}</span></div>`)
          .join('');
      }
    }
    const hintEl = $('onboard-create-hint');
    if (hintEl) hintEl.textContent = t('请妥善离线保存以下 12 个单词，它是恢复所有链上资产的唯一凭证', 'Store these 12 words safely offline. They control all derived chain accounts.');
    safeOnboard(() => onboardFlow().openCreate());
    applyOnboardPanels(onboardFlow().step);
    const createBtn = $('btn-confirm-create-wallet');
    if (createBtn) createBtn.disabled = false;
  }

  function copyPendingMnemonic() {
    const st = getState();
    if (st.pendingMnemonic) copyText(st.pendingMnemonic, t('助记词', 'Seed Phrase'));
  }

  async function buildWalletFromMnemonic(mnemonic, name = '', { awaitDiscoveryMs = 0 } = {}) {
    const crypto = getCrypto();
    const contracts = getContracts();
    const st = getState();
    const derived = await crypto.deriveAllChainKeysAsync(mnemonic);
    const idx = st.wallets.length + 1;
    const wallet = st.normalizeWalletRecord({
      id: `near_ca_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: String(name || '').trim() || `Account ${idx}`,
      mnemonic: String(mnemonic).trim(),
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
    });
    // 关联 .near 命名账户发现：导入时必须等到（最多 1.5s 竞速），创建时后台补齐不阻塞首屏。
    if (!contracts || typeof contracts.discoverNearAccountsByPublicKeyAsync !== 'function' || !derived.nearPublicKey) return wallet;
    const discovery = contracts.discoverNearAccountsByPublicKeyAsync(derived.nearPublicKey).catch(() => []);
    const applyDiscovered = async (discovered) => {
      if (!Array.isArray(discovered) || discovered.length === 0 || wallet.nearNamedAccount) return false;
      wallet.nearNamedAccount = discovered[0];
      wallet.discoveredNearAccounts = discovered;
      if (!String(name || '').trim()) wallet.name = discovered[0];
      await contracts.ensureWalletSigningKeysAsync(wallet).catch(() => {});
      return true;
    };
    if (awaitDiscoveryMs > 0) {
      await applyDiscovered(await Promise.race([discovery, new Promise((resolve) => setTimeout(() => resolve(null), awaitDiscoveryMs))]));
      return wallet;
    }
    discovery.then(async (discovered) => {
      if (!(await applyDiscovered(discovered))) return;
      st.saveWalletsDebounced();
      if (st.activeWalletId === wallet.id) renderHeaderAndHero();
    }).catch(() => {});
    return wallet;
  }

  let _onboardingBusy = false;

  async function confirmCreateWallet() {
    if (_onboardingBusy) return;
    const st = getState();
    const phrase = st.pendingMnemonic;
    if (!phrase) return;
    const name = $('onboard-create-name')?.value || '';
    _onboardingBusy = true;
    const btn = $('btn-confirm-create-wallet');
    const prevBtnText = btn ? btn.textContent : '';
    const busy = onboardingDomainFn('buildOnboardingSubmitButtonPlan')('create');
    if (btn) {
      btn.disabled = busy.disabled;
      btn.textContent = onboardingDomainFn('describeOnboardingSubmitLabel')(busy, t);
    }
    try {
      const wallet = await buildWalletFromMnemonic(phrase, name);
      st.wallets.push(wallet);
      st.activeWalletId = wallet.id;
      st.pendingMnemonic = '';
      const grid = $('onboard-seed-grid');
      if (grid) unmountPreactContainer(grid);
      if ($('onboard-create-name')) $('onboard-create-name').value = '';
      resetPerWalletTransientState(wallet);
      onboardFlow().reset();
      st.activeTab = 'wallet';
      await ensureWalletVaultAsync(st);
      st.saveWallets();
      showToast(t('钱包已创建', 'Wallet created'));
      renderAll();
      refreshAllBalancesAsync(true);
    } catch (e) {
      showToast(toUserFriendlyError(e, '创建钱包失败，请重试', 'Failed to create wallet'));
    } finally {
      _onboardingBusy = false;
      if (btn) {
        btn.disabled = false;
        if (prevBtnText) btn.textContent = prevBtnText;
      }
    }
  }

  function openImportWalletFlow() {
    safeOnboard(() => onboardFlow().openImport());
    applyOnboardPanels(onboardFlow().step);
    const importBtn = $('btn-confirm-import-wallet');
    if (importBtn) importBtn.disabled = false;
    const ta = $('onboard-import-phrase');
    if (ta) {
      ta.value = '';
      ta.placeholder = t('输入 12 或 24 个英文助记词，使用空格分隔', 'Enter 12 or 24 recovery words separated by spaces');
    }
    const status = $('onboard-import-status');
    if (status) status.textContent = '';
  }

  function validateOnboardImportLive() {
    const crypto = getCrypto();
    const phrase = ($('onboard-import-phrase')?.value || '').trim();
    const statusEl = $('onboard-import-status');
    if (!statusEl) return null;
    if (!phrase) {
      statusEl.textContent = '';
      return null;
    }
    const res = crypto.validateMnemonic(phrase);
    const { check, text } = describeMnemonicCode(phrase, res);
    statusEl.style.color = check.tone === 'ok' ? 'var(--near-emerald)' : 'var(--rose-alert)';
    statusEl.textContent = text;
    return res;
  }

  async function confirmImportWallet() {
    if (_onboardingBusy) return;
    const crypto = getCrypto();
    const st = getState();
    const raw = ($('onboard-import-phrase')?.value || '').trim();
    const name = $('onboard-import-name')?.value || '';
    const submitPlan = onboardingDomainFn('buildImportSubmitPlan');

    const check = crypto.validateMnemonic(raw);
    if (!check.valid) {
      showToast(describeMnemonicCode(raw, check).text || check.error || t('无效助记词', 'Invalid recovery phrase'));
      return;
    }
    const normalizedPhrase = check.words.join(' ');
    const preExisting = st.wallets.find((w) => w && w.mnemonic && String(w.mnemonic).trim() === normalizedPhrase);
    if (preExisting) {
      if (String(name || '').trim()) preExisting.name = String(name).trim();
      st.activeWalletId = preExisting.id;
      clearOnboardingInputs(submitPlan({ existingByMnemonic: true }).clearInputIds);
      resetPerWalletTransientState(preExisting);
      st.saveWallets();
      onboardFlow().reset();
      st.activeTab = 'wallet';
      renderAll();
      refreshAllBalancesAsync(true);
      showToast(t('已切换至该助记词对应钱包', 'Switched to existing wallet'));
      return;
    }
    _onboardingBusy = true;
    const btn = $('btn-confirm-import-wallet');
    const prevBtnText = btn ? btn.textContent : '';
    const busy = onboardingDomainFn('buildOnboardingSubmitButtonPlan')('import');
    if (btn) {
      btn.disabled = busy.disabled;
      btn.textContent = onboardingDomainFn('describeOnboardingSubmitLabel')(busy, t);
    }
    try {
      const wallet = await buildWalletFromMnemonic(normalizedPhrase, name, { awaitDiscoveryMs: 1500 });
      const existing = st.wallets.find((w) => w.nearAddress && w.nearAddress === wallet.nearAddress);
      const plan = submitPlan({ existingByAddress: Boolean(existing) });
      let activeTarget = wallet;
      if (plan.action === 'switch_existing') {
        if (String(name || '').trim()) existing.name = String(name).trim();
        st.activeWalletId = existing.id;
        activeTarget = existing;
        showToast(t('已切换至该助记词对应钱包', 'Switched to existing wallet'));
      } else {
        st.wallets.push(wallet);
        st.activeWalletId = wallet.id;
        showToast(t('全链钱包导入成功', 'Multi-chain wallet imported'));
      }
      clearOnboardingInputs(plan.clearInputIds);
      resetPerWalletTransientState(activeTarget);
      await ensureWalletVaultAsync(st);
      st.saveWallets();
      onboardFlow().reset();
      st.activeTab = 'wallet';
      renderAll();
      refreshAllBalancesAsync(true);
    } catch (e) {
      showToast(toUserFriendlyError(e, '导入钱包失败，请重试', 'Failed to import wallet'));
    } finally {
      _onboardingBusy = false;
      if (btn) {
        btn.disabled = false;
        if (prevBtnText) btn.textContent = prevBtnText;
      }
    }
  }

  function startAdditionalWalletFlow(mode) {
    closeAllSheets();
    safeOnboard(() => onboardFlow.startAdditional(mode));
    ['wallet', 'swap', 'perp', 'earn', 'hub'].forEach((v) => $(`view-${v}`)?.classList.add('hidden'));
    $('bottom-nav')?.classList.add('hidden');
    $('view-onboarding')?.classList.remove('hidden');
    if (mode === 'create') openCreateWalletFlow();
    else openImportWalletFlow();
  }

  function startAdditionalWalletCreate() {
    startAdditionalWalletFlow('create');
  }

  function startAdditionalWalletImport() {
    startAdditionalWalletFlow('import');
  }

  function openWalletSwitcherSheet() {
    renderWalletSwitcherList();
    openSheet('sheet-wallets');
  }

  function renderWalletSwitcherList() {
    const st = getState();
    const listEl = $('wallets-switcher-list');
    if (!listEl) return;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.mountWalletListPanel === 'function') {
      fw.mountWalletListPanel(listEl, {
        wallets: st.wallets,
        activeWalletId: st.activeWalletId,
        isEn: st.lang === 'en',
        shortenAddr
      });
    }
  }

  // 每块瞬时表单清成什么由 Domain 计划给出（buildWalletSwitchResetPlan）；这里只负责写回与副作用调用。
  function assignPatch(target, patch) {
    if (!target || !patch) return;
    Object.keys(patch).forEach((k) => { target[k] = patch[k]; });
  }

  function resetPerWalletTransientState(nextWallet) {
    const st = getState();
    const plan = onboardingDomainFn('buildWalletSwitchResetPlan')({
      hasWallet: Boolean(nextWallet),
      walletId: (nextWallet && nextWallet.id) || '',
      walletAddress: (nextWallet && nextWallet.address) || ''
    });
    st.expandedSymbol = plan.expandedSymbol;
    if (typeof stopPerpLiveFeed === 'function') stopPerpLiveFeed();
    if (st.swap) {
      assignPatch(st.swap, plan.swap);
      if (typeof stopOrderStatusPolling === 'function') stopOrderStatusPolling();
      if (nextWallet && typeof st.loadActiveSwapOrder === 'function') {
        const resumedOrder = st.loadActiveSwapOrder();
        if (resumedOrder && resumedOrder.depositAddress) {
          const upper = String(resumedOrder.status || '').toUpperCase();
          const pendingFollow = typeof hasPendingSwapFollowUp === 'function' && hasPendingSwapFollowUp(resumedOrder) && !resumedOrder.followUpFailed;
          if ((!['SUCCESS', 'COMPLETED', 'REFUNDED', 'FAILED'].includes(upper) || pendingFollow) && typeof startOrderStatusPolling === 'function') {
            startOrderStatusPolling();
          }
        }
      }
    }
    if (st.mining) assignPatch(st.mining, plan.mining);
    Object.keys(plan.domValues).forEach((id) => {
      const el = $(id);
      if (el) el.value = plan.domValues[id];
    });
    if (st.limit) {
      assignPatch(st.limit, plan.limit);
      if (typeof resetFormFields === 'function') {
        resetFormFields(plan.limitFormIds, st.limit, plan.limitFormDefaults);
      } else {
        assignPatch(st.limit, plan.limitFormDefaults);
        plan.limitFormIds.forEach((id) => { const el = $(id); if (el) el.value = ''; });
      }
    }
    if (st.perp) {
      if (typeof stopPerpOneClickDepositPolling === 'function') {
        stopPerpOneClickDepositPolling();
      } else if (typeof globalThis !== 'undefined' && globalThis.NearCAUI && typeof globalThis.NearCAUI.stopPerpOneClickDepositPolling === 'function') {
        globalThis.NearCAUI.stopPerpOneClickDepositPolling();
      }
      assignPatch(st.perp, plan.perp);
      if (typeof resetPerpOrderForm === 'function') resetPerpOrderForm(plan.perpOrderFormReset);
      if (nextWallet && typeof st.loadCachedPerpSnapshot === 'function') {
        const contracts = typeof getContracts === 'function' ? getContracts() : null;
        const perpAddr = (typeof resolveWalletEvmAddress === 'function' && resolveWalletEvmAddress(nextWallet))
          || (contracts && typeof contracts.resolveWalletEvmSender === 'function' ? contracts.resolveWalletEvmSender(nextWallet) : '')
          || (nextWallet.evmPrivateKey ? (nextWallet.evmAddress || nextWallet.mpcEvmAddress) : (nextWallet.mpcEvmAddress || nextWallet.evmAddress))
          || '';
        st.loadCachedPerpSnapshot(perpAddr);
      }
    }
    if (st.wc) {
      assignPatch(st.wc, plan.wc);
      if (st.wc.client && typeof st.wc.client._nexusClearAllPendingRequests === 'function') {
        st.wc.client._nexusClearAllPendingRequests();
      } else if (typeof renderWcCards === 'function') {
        renderWcCards();
      }
      if (typeof renderWcSessions === 'function') renderWcSessions();
    }
    if (st.txModal) st.txModal.currentItem = null;
    if (typeof _tokenDetailState !== 'undefined' && _tokenDetailState) {
      _tokenDetailState.historyItems = [];
      _tokenDetailState.mergedItems = [];
      _tokenDetailState.fetchSeq = (_tokenDetailState.fetchSeq || 0) + 1;
    }
    if (typeof syncDAppSessionForWallet === 'function') syncDAppSessionForWallet(nextWallet);
  }

  function clearPbkdf2CacheIfAny() {
    const crypto = getCrypto();
    if (crypto && typeof crypto.clearPbkdf2Cache === 'function') crypto.clearPbkdf2Cache();
    else if (typeof globalThis !== 'undefined' && typeof globalThis.__clearPbkdf2Cache === 'function') globalThis.__clearPbkdf2Cache();
  }

  function switchActiveWallet(walletId) {
    const st = getState();
    const found = st.wallets.find((w) => w.id === walletId);
    if (!found) return;
    clearPbkdf2CacheIfAny();
    st.activeWalletId = found.id;
    resetPerWalletTransientState(found);
    st.saveWallets();
    closeAllSheets();
    renderAll();
    refreshAllBalancesAsync(true);
    if (st.activeTab === 'perp') {
      refreshPerpDataAsync(false).catch(() => {});
    }
    showToast(`${t('已切换账户', 'Switched to')}: ${found.name}`);
  }

  let _deletingWalletBusy = false;

  async function deleteWalletById(walletId) {
    if (_deletingWalletBusy) return;
    const st = getState();
    const planRemoval = onboardingDomainFn('planWalletRemoval');
    const plan = planRemoval({ wallets: st.wallets, activeWalletId: st.activeWalletId, walletId });
    if (!plan.allowed) {
      if (plan.reason === 'last_wallet') showToast(t('至少保留一个钱包', 'Keep at least one wallet'));
      return;
    }
    const target = st.wallets.find((w) => w.id === walletId);
    _deletingWalletBusy = true;
    try {
      const delMsg = t(
        `确认永久移除钱包「${target?.name || walletId}」？请确保已备份助记词。`,
        `Permanently remove wallet "${target?.name || walletId}"? Ensure you backed up its recovery phrase.`
      );
      const confirmed = await showConfirmDialogAsync(delMsg, {
        danger: true,
        title: t('移除钱包', 'Remove Wallet'),
        confirmText: t('确认移除', 'Remove')
      });
      if (!confirmed) return;
      if (target && !(await verifySecurityAuthAsync(target, t('删除钱包账户', 'Delete wallet account')))) return;
      // 二次确认期间状态可能已变（其它设备/并发删除）：重新判定，绝不再删到最后一个钱包。
      const recheck = planRemoval({ wallets: st.wallets, activeWalletId: st.activeWalletId, walletId });
      if (!recheck.allowed) return;
      clearPbkdf2CacheIfAny();
      st.wallets = st.wallets.filter((w) => w.id !== walletId);
      if (typeof clearDAppWalletConnections === 'function') clearDAppWalletConnections(walletId);
      if (typeof cleanupWalletConnectForDeletedWalletAsync === 'function') {
        await cleanupWalletConnectForDeletedWalletAsync(target, recheck.deletedActive).catch(() => {});
      }
      if (recheck.deletedActive) {
        st.activeWalletId = recheck.nextActiveWalletId;
        resetPerWalletTransientState(st.wallets[0] || null);
      }
      st.saveWallets();
      renderWalletSwitcherList();
      renderAll();
      if (recheck.deletedActive) refreshAllBalancesAsync(true);
      showToast(t('已移除钱包', 'Wallet removed'));
    } finally {
      _deletingWalletBusy = false;
    }
  }

  let _backupRevealActive = false;
  let _backupAutoHideTimer = null;
  let _lastBackupRows = null;

  function clearBackupAutoHideTimer() {
    if (_backupAutoHideTimer) {
      clearTimeout(_backupAutoHideTimer);
      _backupAutoHideTimer = null;
    }
  }

  // 备份面板唯一挂载点：显示/隐藏切换与首次打开共用同一份 props，避免两处漂移。
  function mountBackupPanel(rows, revealed) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const container = $('backup-keys-content');
    if (!container || !rows || !fw || typeof fw.mountBackupSecretsPanel !== 'function') return;
    fw.mountBackupSecretsPanel(container, {
      rows,
      revealed: Boolean(revealed),
      isEn: getState().lang === 'en',
      onToggleReveal: toggleBackupKeysReveal
    });
  }

  function setBackupRevealState(revealed) {
    _backupRevealActive = Boolean(revealed);
    clearBackupAutoHideTimer();
    if (_backupRevealActive && typeof setTimeout === 'function') {
      _backupAutoHideTimer = setTimeout(() => {
        setBackupRevealState(false);
      }, 30000);
    }
    mountBackupPanel(_lastBackupRows, _backupRevealActive);
  }

  function toggleBackupKeysReveal() {
    setBackupRevealState(!_backupRevealActive);
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const hideSecretsOnLeave = () => {
      if (_backupRevealActive) setBackupRevealState(false);
    };
    window.addEventListener('blur', hideSecretsOnLeave);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) hideSecretsOnLeave();
      });
    }
  }

  let _backupSheetOpening = false;

  async function openBackupKeysSheet() {
    if (_backupSheetOpening) return;
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet) return;
    _backupSheetOpening = true;
    try {
      if (!(await verifySecurityAuthAsync(wallet, t('查看助记词与私钥', 'View recovery phrase & keys')))) return;
      await contracts.ensureWalletSigningKeysAsync(wallet).catch(() => {});
      st.saveWallets();

      const rows = [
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

      clearBackupAutoHideTimer();
      _backupRevealActive = false;
      _lastBackupRows = rows;
      openSheet('sheet-backup');
      mountBackupPanel(rows, false);
    } finally {
      _backupSheetOpening = false;
    }
  }

  function copyTextValue(val, label, evOrEl = null) {
    const src = evOrEl && typeof evOrEl === 'object' ? (typeof evOrEl.closest === 'function' ? evOrEl : evOrEl.target) : null;
    const fallbackEl = typeof document !== 'undefined' ? document.activeElement : null;
    const picker = src && typeof src.closest === 'function' ? src : (fallbackEl && typeof fallbackEl.closest === 'function' ? fallbackEl : null);
    const btn = picker ? picker.closest('button') : null;
    const sheetOpen = Boolean($('sheet-backup')?.classList?.contains('open'));
    const onScreenSecrets = sheetOpen && typeof document !== 'undefined' && typeof document.querySelectorAll === 'function'
      ? Array.from(document.querySelectorAll('#backup-keys-content .backup-secret-val'))
      : [];
    const isUnrevealedBackupSecret = Boolean(!_backupRevealActive && val && sheetOpen && onScreenSecrets.some(
      (el) => (el.dataset?.secret || el.getAttribute?.('data-secret') || '') === String(val)
    ));
    if ((btn && btn.getAttribute('data-secret-copy') === '1' && !_backupRevealActive) || isUnrevealedBackupSecret) {
      showToast(t('请先点击「显示助记词与私钥」后再复制', 'Reveal phrase & keys first before copying'));
      return;
    }
    if (val) copyText(val, label);
  }

