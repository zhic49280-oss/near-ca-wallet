  // ==================== Hub: .near Domain, MPC v1.signer, Contacts, WC ====================

  // ==================== NEAR Access Keys & Key Rotation Sheet ====================
  // 视图唯一实现：src/app/components/NearKeysPanel.jsx（账户摘要、状态徽标、引导/注册/换钥卡显隐、密钥行、
  // 权限标签、删除按钮）。本分片只保留事件编排与链上请求：RPC → Domain(src/domain/wallet/near-keys.mjs) → 推 props。
  // 桥缺失时（Node 旧测试 / 无 Preact 的极旧 WebView）走 renderNearKeysPanelFallback 兜底：与面板互斥，
  // 浏览器里 #near-keys-list 只有 Preact 一棵子树，旧分片零 innerHTML 写入。

  let _nearKeysView = null;
  let _nearKeysViewWarned = false;
  let _nearKeysPanelWarned = false;
  let _nearKeysPanelState = { keys: [], loading: false, unactivated: null, busyKey: '', errorMsg: '', summary: null, namedAccount: '', domainAvailability: null };

  function requireNearKeysView(feature) {
    if (!_nearKeysView) {
      _nearKeysView = (globalThis.NearCAExecution && globalThis.NearCAExecution.nearKeysView) || safeRequire('./domain/wallet/near-keys.mjs') || null;
      if (!_nearKeysView && !_nearKeysViewWarned) {
        _nearKeysViewWarned = true;
        console.warn('[legacy] NEAR keys domain bridge unavailable (NearCAExecution.nearKeysView / src/domain/wallet/near-keys.mjs); NEAR key UI will fail explicitly');
      }
    }
    if (_nearKeysView) return _nearKeysView;
    const err = new Error(t('NEAR 密钥模块不可用，请更新应用后重试', 'NEAR key module unavailable; please update the app'));
    err.code = 'NEAR_KEYS_DOMAIN_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  /** 推 props 到 Preact 面板（账户区 + 密钥列表的唯一写入口；浏览器里旧分片不再直写这些节点）。 */
  function pushNearKeysPanel(patch = {}) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const listEl = $('near-keys-list');
    Object.assign(_nearKeysPanelState, patch);
    const view = { ..._nearKeysPanelState, isEn: getState().lang === 'en', shortenAddr };
    if (listEl && fw && typeof fw.mountNearKeysPanel === 'function') return Boolean(fw.mountNearKeysPanel(listEl, view));
    if (!_nearKeysPanelWarned) {
      _nearKeysPanelWarned = true;
      console.warn('[legacy] Preact NEAR keys panel unavailable; legacy fallback render in use (Node tests / ancient WebView only)');
    }
    renderNearKeysPanelFallback(view);
    return false;
  }

  /** 兜底渲染：仅当 Preact 桥缺失（Node 旧测试 / 极旧 WebView）时执行，与面板互斥，绝不双渲染。 */
  function renderNearKeysPanelFallback(view) {
    const summary = view.summary || null;
    const status = typeof view.unactivated === 'boolean'
      ? requireNearKeysView('renderNearAccessKeys').nearAccountKeyStatusBadge({ namedAccount: view.namedAccount, unactivated: view.unactivated, t })
      : null;
    const text = (id, val) => { const el = val === null || val === undefined ? null : $(id); if (el) el.textContent = val; };
    const toggle = (id, show) => { if (show !== null && show !== undefined) $(id)?.classList.toggle('hidden', !show); };
    text('near-keys-account-id', summary ? summary.accountLabel : null);
    text('near-acct-balance-val', summary ? summary.balanceText : null);
    text('near-acct-status-badge', status ? status.text : null);
    const badge = status ? $('near-acct-status-badge') : null;
    if (badge) badge.className = status.className;
    toggle('near-acct-unactivated-guide', status ? status.showGuide : (summary ? summary.showGuide : null));
    toggle('hub-near-domain-card', status ? status.showRegisterCard : (summary ? summary.showRegisterCard : null));
    toggle('near-keys-rotate-card', Boolean(status && status.showRotateCard));
    const avail = view.domainAvailability;
    const availEl = avail ? $('near-domain-avail-status') : null;
    if (availEl) {
      availEl.classList.toggle('hidden', avail.visible === false);
      if (avail.visible !== false) { availEl.style.color = avail.color; availEl.textContent = avail.text; }
    }
    const listEl = $('near-keys-list');
    if (!listEl || view.loading || view.errorMsg || view.unactivated === true) return;
    listEl.innerHTML = view.keys.map((k) => `<div class="ios-glass-card flex items-center justify-between gap-2" style="padding:10px 12px;"><div class="min-w-0 flex-1"><div class="flex items-center gap-1" style="flex-wrap:wrap;"><span class="badge ${k.isFull ? 'badge-emerald' : 'badge-cyan'}">${escapeHtml(k.permissionLabel)}</span>${k.isCurrent ? `<span class="ca-badge">${t('当前使用', 'In Use')}</span>` : ''}</div><div class="mono" style="font-size:11px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;margin-top:4px;">${escapeHtml(shortenAddr(k.publicKey, 14, 8))}</div></div>${k.canDelete ? `<button type="button" class="btn-danger" data-action="delete-near-key" data-pk="${escapeHtml(k.publicKey)}">${t('删除', 'Delete')}</button>` : ''}</div>`).join('');
  }

  function generateRotateMnemonicInSheet() {
    const crypto = getCrypto();
    if (!crypto || typeof crypto.generateMnemonic !== 'function') return;
    const words = crypto.generateMnemonic(12);
    const phrase = Array.isArray(words) ? words.join(' ') : String(words || '').trim();
    if ($('near-keys-rotate-mnemonic')) {
      $('near-keys-rotate-mnemonic').value = phrase;
    }
  }

  function renderNearAccountSummary(wallet) {
    if (!wallet) return;
    const summary = requireNearKeysView('renderNearAccountSummary').nearAccountSummaryDisplay({ wallet, formatBal, shortenAddr, t });
    pushNearKeysPanel({ summary });
  }

  async function openNearAccountSheet() {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return;
    // 重置为「激活状态未知」：徽标与换钥卡保持隐藏，引导/注册卡按 summary 落（与原直写顺序等价）。
    pushNearKeysPanel({ unactivated: null, namedAccount: wallet.nearNamedAccount || '', domainAvailability: { visible: false, text: '', color: '' } });
    renderNearAccountSummary(wallet);
    if ($('hub-near-domain-input')) $('hub-near-domain-input').value = '';
    if ($('near-keys-rotate-mnemonic')) $('near-keys-rotate-mnemonic').value = '';
    if ($('hub-near-bind-auth-input')) $('hub-near-bind-auth-input').value = '';
    $('near-bind-drawer')?.classList.add('hidden');
    openSheet('sheet-near-account');
    await refreshNearAccessKeysSheet();
  }

  async function openNearAccessKeysSheet() {
    return openNearAccountSheet();
  }

  async function refreshNearAccessKeysSheet() {
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !contracts) return;
    const creds = contracts.getWalletNearSignerCredentials(wallet);
    const accountId = creds.accountId;
    renderNearAccountSummary(wallet);
    pushNearKeysPanel({ loading: true, unactivated: null, errorMsg: '', keys: [], busyKey: '', namedAccount: wallet.nearNamedAccount || '' });

    const refreshBtn = $('btn-refresh-near-keys');
    const prevRefreshTxt = refreshBtn ? refreshBtn.textContent : '';
    if (refreshBtn) {
      refreshBtn.disabled = true;
      refreshBtn.textContent = t('刷新中...', 'Refreshing...');
    }

    try {
      const res = await contracts.fetchNearAccessKeysAsync(accountId);
      const view = requireNearKeysView('renderNearAccessKeys');
      const unactivated = !res.exists || res.keys.length === 0;
      if (unactivated) {
        pushNearKeysPanel({ loading: false, unactivated: true, keys: [] });
        return;
      }
      const normalized = view.normalizeNearKeysForDisplay({
        keys: res.keys,
        currentPublicKeys: [creds.publicKeyStr, creds.publicKeyHandleStr],
        t
      });
      _lastNearKeysNormalized = normalized.items;
      pushNearKeysPanel({ loading: false, unactivated: false, keys: normalized.items, busyKey: _deletingNearAccessKey, namedAccount: wallet.nearNamedAccount || '' });
    } catch (e) {
      pushNearKeysPanel({ loading: false, unactivated: null, keys: [], errorMsg: toUserFriendlyError(e, '查询失败', 'Query failed') });
    } finally {
      if (refreshBtn) {
        refreshBtn.disabled = false;
        if (prevRefreshTxt) refreshBtn.textContent = prevRefreshTxt;
      }
    }
  }

  let _nearKeyActionBusy = false;
  let _deletingNearAccessKey = '';
  let _lastNearKeysNormalized = [];

  function renderNearKeysBusyState(busyKey) {
    if (_lastNearKeysNormalized.length === 0) return;
    pushNearKeysPanel({ keys: _lastNearKeysNormalized, loading: false, unactivated: false, busyKey: busyKey || '' });
  }

  /** 删除前置本地校验（红线）：删自己 / 删最后一把 full-access 必须在任何 RPC 与确认弹窗之前拒绝；返回空串=可删。 */
  function resolveNearKeyDeleteBlockage(targetPublicKeyStr) {
    const target = String(targetPublicKeyStr || '').trim();
    const rows = Array.isArray(_lastNearKeysNormalized) ? _lastNearKeysNormalized : [];
    if (!target) return t('请选择要删除的访问密钥', 'Select an access key to delete');
    if (rows.length === 0) return t('密钥列表尚未加载，请先刷新后再删除', 'Key list not loaded yet; refresh before deleting');
    const row = rows.find((k) => String(k.publicKey || '') === target || String(k.keyHandle || '') === target);
    if (!row) return t('未找到该访问密钥，请刷新后重试', 'Access key not found; refresh and retry');
    if (row.isCurrent) return t('不能删除当前钱包正在使用的密钥', 'Cannot delete the key currently in use by this wallet');
    if (row.isFull && rows.filter((k) => k.isFull).length <= 1) return t('必须至少保留一把完全权限密钥，已阻止删除', 'At least one full-access key must remain; deletion blocked');
    return '';
  }

  async function deleteNearAccessKeyFromSheet(targetPublicKeyStr) {
    if (_nearKeyActionBusy) return;
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !contracts) return;
    const blocked = resolveNearKeyDeleteBlockage(targetPublicKeyStr);
    if (blocked) { showToast(blocked); return; }
    _nearKeyActionBusy = true;
    _deletingNearAccessKey = String(targetPublicKeyStr || '');
    renderNearKeysBusyState(_deletingNearAccessKey);
    try {
      const confirmed = await showConfirmDialogAsync(
        requireNearKeysView('deleteConfirmText').nearKeyDeleteConfirmText({
          publicKey: targetPublicKeyStr,
          shortenAddr: (pk) => shortenAddr(pk, 10, 8),
          t
        }),
        {
          danger: true,
          title: t('高危操作：删除访问密钥', 'Danger: Delete Access Key'),
          confirmText: t('确认删除', 'Delete Key')
        }
      );
      if (!confirmed) return;
      if (!(await verifySecurityAuthAsync(wallet, t('删除 NEAR 访问密钥', 'Delete NEAR Access Key')))) return;
      showToast(t('正在提交删除密钥请求...', 'Removing key on-chain...'));
      const res = await contracts.deleteNearAccessKeyAsync({ wallet, targetPublicKeyStr });
      showToast(`✅ ${t('密钥已删除', 'Key deleted')}: ${shortenAddr(res.txHash, 8, 6)}`);
      await refreshNearAccessKeysSheet();
    } catch (e) {
      showToast(toUserFriendlyError(e, '删除密钥失败', 'Failed to delete key'));
    } finally {
      _nearKeyActionBusy = false;
      _deletingNearAccessKey = '';
      renderNearKeysBusyState('');
    }
  }

  async function addNearMnemonicKeyOnlyFromSheet() {
    if (_nearKeyActionBusy) return;
    const st = getState();
    const crypto = getCrypto();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !contracts || !crypto) return;
    const rawPhrase = ($('near-keys-rotate-mnemonic')?.value || '').trim();
    const check = crypto.validateMnemonic(rawPhrase);
    if (!check.valid) {
      showToast(check.error || t('请先生成或输入有效助记词', 'Generate or enter a valid mnemonic'));
      return;
    }
    _nearKeyActionBusy = true;
    const addBtn = $('btn-near-keys-add-only');
    const prevAddText = addBtn ? addBtn.textContent : '';
    if (addBtn) {
      addBtn.disabled = true;
      addBtn.textContent = t('添加中...', 'Adding...');
    }
    try {
      if (!(await verifySecurityAuthAsync(wallet, t('为 NEAR 账户添加新密钥', 'Add New Key to NEAR Account')))) return;
      showToast(t('正在添加新密钥...', 'Adding new key on-chain...'));
      const res = await contracts.rotateNearAccountKeyAsync({
        wallet,
        newMnemonic: check.words.join(' '),
        upgradeToMlDsa65: false,
        deleteOldKey: false
      });
      showToast(`✅ ${t('已添加新密钥（旧密钥保留有效）', 'New key added (old key kept)')}: ${shortenAddr(res.addTxHash, 8, 6)}`);
      if ($('near-keys-rotate-mnemonic')) $('near-keys-rotate-mnemonic').value = '';
      await refreshNearAccessKeysSheet();
    } catch (e) {
      showToast(toUserFriendlyError(e, '添加密钥失败', 'Failed to add key'));
    } finally {
      _nearKeyActionBusy = false;
      if (addBtn) {
        addBtn.disabled = false;
        if (prevAddText) addBtn.textContent = prevAddText;
      }
    }
  }

  async function checkWalletPrlBalanceBeforeOverwriteAsync(wallet) {
    if (!wallet) return null;
    const contracts = getContracts();
    const cached = wallet.nativeBalances && typeof wallet.nativeBalances.prl === 'number'
      ? wallet.nativeBalances.prl
      : (typeof wallet.balance === 'number' ? wallet.balance : null);
    const fetchLive = wallet.address && contracts && typeof contracts.fetchPearlNativeBalance === 'function'
      ? () => contracts.fetchPearlNativeBalance(wallet.address)
      : null;
    return requireBalanceSyncDomain('prlBalanceCheck').resolveCachedOrLiveBalance({ cachedBalance: cached, fetchLive });
  }

  async function checkWalletBtcBalanceBeforeOverwriteAsync(wallet) {
    if (!wallet) return null;
    const contracts = getContracts();
    const cached = wallet.nativeBalances && typeof wallet.nativeBalances.btc === 'number'
      ? wallet.nativeBalances.btc
      : (typeof wallet.btcBalance === 'number' ? wallet.btcBalance : null);
    const fetchLive = wallet.btcAddress && contracts && typeof contracts.fetchBitcoinNativeBalance === 'function'
      ? () => contracts.fetchBitcoinNativeBalance(wallet.btcAddress)
      : null;
    return requireBalanceSyncDomain('btcBalanceCheck').resolveCachedOrLiveBalance({ cachedBalance: cached, fetchLive });
  }

  async function bindOrReplacePrlMnemonicUI() {
    if (_nearKeyActionBusy) return;
    const st = getState();
    const crypto = getCrypto();
    const wallet = st.getActiveWallet();
    if (!wallet || !crypto) return;
    const rawPhrase = ($('prl-bind-mnemonic-input')?.value || '').trim();
    const check = crypto.validateMnemonic(rawPhrase);
    if (!check.valid) {
      showToast(check.error || t('请输入有效的 12 或 24 词助记词', 'Enter a valid 12 or 24-word mnemonic'));
      return;
    }
    const cleanPhrase = check.words.join(' ');
    _nearKeyActionBusy = true;
    const btn = typeof document !== 'undefined'
      ? document.querySelector('#sheet-wallet-addresses button[onclick*="bindOrReplacePrlMnemonicUI"], #sheet-wallet-addresses button.btn-primary')
      : null;
    const prevBtnTxt = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = t('处理中...', 'Processing...'); }
    try {
      const derivedPrl = await crypto.derivePearlFromSeedAsync(cleanPhrase, "m/86'/808276'/0'/0/0", true);
      if (!derivedPrl || !derivedPrl.address) {
        throw new Error(t('PRL 地址派生失败', 'Failed to derive PRL address'));
      }
      if (derivedPrl.address === wallet.address) {
        showToast(t('当前已是该 PRL 账户', 'Already using this PRL account'));
        return;
      }
      const oldPrlBal = await checkWalletPrlBalanceBeforeOverwriteAsync(wallet);
      if (oldPrlBal === null || oldPrlBal > 0) {
        const msg = oldPrlBal === null
          ? t(
              `无法确认当前 PRL 账户 (${shortenAddr(wallet.address)}) 余额，更换前请确认已备份原助记词。是否继续更换？`,
              `Unable to verify balance of current PRL account (${shortenAddr(wallet.address)}). Ensure you have backed up its recovery phrase before switching. Continue?`
            )
          : t(
              `当前 PRL 账户 (${shortenAddr(wallet.address)}) 仍有 ${formatBal(oldPrlBal, 4)} PRL 余额，更换前请确认已备份原助记词。是否继续更换？`,
              `Current PRL account (${shortenAddr(wallet.address)}) holds ${formatBal(oldPrlBal, 4)} PRL. Ensure you have backed up its recovery phrase before switching. Continue?`
            );
        if (!(await showConfirmDialogAsync(msg, { danger: true, title: t('更换 PRL 账户', 'Switch PRL Account') }))) return;
      }
      if (!(await verifySecurityAuthAsync(wallet, t('绑定 / 更换 PRL 挖矿账户', 'Bind / Switch PRL Mining Account')))) return;

      const mainMnemonic = String(wallet.mnemonic || '').trim();
      wallet.prlMnemonic = cleanPhrase === mainMnemonic ? '' : cleanPhrase;
      wallet.address = derivedPrl.address;
      wallet.privateKeyHex = derivedPrl.privateKeyHex;
      wallet.tweakedPrivateKeyHex = derivedPrl.tweakedPrivateKeyHex;
      if (wallet.nativeBalances && typeof wallet.nativeBalances === 'object') {
        wallet.nativeBalances.prl = null;
      }
      wallet.balance = null;
      if (st.mining) {
        st.mining.minerAddress = derivedPrl.address;
        st.mining.telemetry = null;
        st.mining._boundWalletId = wallet.id;
      }
      if ($('mining-address-input')) $('mining-address-input').value = derivedPrl.address;
      if ($('prl-bind-mnemonic-input')) $('prl-bind-mnemonic-input').value = '';
      st.saveWallets();
      renderAll();
      showToast(`✅ ${t('已绑定 PRL 账户', 'PRL account bound')}: ${shortenAddr(derivedPrl.address, 8, 6)}`);
      refreshAllBalancesAsync(true);
    } catch (e) {
      showToast(toUserFriendlyError(e, 'PRL 账户绑定失败', 'Failed to bind PRL account'));
    } finally {
      _nearKeyActionBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = prevBtnTxt; }
    }
  }

  async function restoreDefaultPrlAccountUI() {
    if (_nearKeyActionBusy) return;
    const st = getState();
    const crypto = getCrypto();
    const wallet = st.getActiveWallet();
    if (!wallet || !crypto) return;
    const mainMnemonic = String(wallet.mnemonic || '').trim();
    if (!mainMnemonic) {
      showToast(t('当前钱包缺少主助记词，无法恢复默认派生', 'Master phrase unavailable to restore default PRL account'));
      return;
    }
    if (!wallet.prlMnemonic) {
      showToast(t('当前已是默认派生 PRL 账户', 'Already using default derived PRL account'));
      return;
    }
    _nearKeyActionBusy = true;
    const btn = $('btn-prl-restore-default');
    const prevBtnTxt = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = t('处理中...', 'Processing...'); }
    try {
      const oldPrlBal = await checkWalletPrlBalanceBeforeOverwriteAsync(wallet);
      if (oldPrlBal === null || oldPrlBal > 0) {
        const msg = oldPrlBal === null
          ? t(
              `无法确认当前独立绑定的 PRL 账户 (${shortenAddr(wallet.address)}) 余额，恢复默认前请确认已备份该 PRL 助记词。是否继续？`,
              `Unable to verify balance of current custom PRL account (${shortenAddr(wallet.address)}). Ensure you have backed up its phrase before restoring default. Continue?`
            )
          : t(
              `当前独立绑定的 PRL 账户 (${shortenAddr(wallet.address)}) 仍有 ${formatBal(oldPrlBal, 4)} PRL 余额，恢复默认前请确认已备份该 PRL 助记词。是否继续？`,
              `Current custom PRL account (${shortenAddr(wallet.address)}) holds ${formatBal(oldPrlBal, 4)} PRL. Ensure you have backed up its phrase before restoring default. Continue?`
            );
        if (!(await showConfirmDialogAsync(msg, { danger: true, title: t('更换 PRL 账户', 'Switch PRL Account') }))) return;
      }
      if (!(await verifySecurityAuthAsync(wallet, t('恢复默认派生 PRL 账户', 'Restore Default PRL Account')))) return;
      const derivedPrl = await crypto.derivePearlFromSeedAsync(mainMnemonic, "m/86'/808276'/0'/0/0", true);
      wallet.prlMnemonic = '';
      wallet.address = derivedPrl.address;
      wallet.privateKeyHex = derivedPrl.privateKeyHex;
      wallet.tweakedPrivateKeyHex = derivedPrl.tweakedPrivateKeyHex;
      if (wallet.nativeBalances && typeof wallet.nativeBalances === 'object') {
        wallet.nativeBalances.prl = null;
      }
      wallet.balance = null;
      if (st.mining) {
        st.mining.minerAddress = derivedPrl.address;
        st.mining.telemetry = null;
        st.mining._boundWalletId = wallet.id;
      }
      if ($('mining-address-input')) $('mining-address-input').value = derivedPrl.address;
      st.saveWallets();
      renderAll();
      showToast(`✅ ${t('已恢复默认派生 PRL 账户', 'Restored default PRL account')}: ${shortenAddr(derivedPrl.address, 8, 6)}`);
      refreshAllBalancesAsync(true);
    } catch (e) {
      showToast(toUserFriendlyError(e, '恢复默认 PRL 账户失败', 'Failed to restore default PRL account'));
    } finally {
      _nearKeyActionBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = prevBtnTxt; }
    }
  }

  async function confirmRotateNearAccountKey() {
    if (_nearKeyActionBusy) return;
    const st = getState();
    const crypto = getCrypto();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !contracts || !crypto) return;
    const rawPhrase = ($('near-keys-rotate-mnemonic')?.value || '').trim();
    const check = crypto.validateMnemonic(rawPhrase);
    if (!check.valid) {
      showToast(check.error || t('请先生成或输入有效助记词', 'Generate or enter a valid mnemonic'));
      return;
    }

    _nearKeyActionBusy = true;
    const rotBtn = $('btn-near-keys-rotate-confirm');
    const prevRotText = rotBtn ? rotBtn.textContent : '';
    if (rotBtn) {
      rotBtn.disabled = true;
      rotBtn.textContent = t('检查中...', 'Checking...');
    }
    try {
      const oldMnemonic = String(wallet.mnemonic || '').trim();
      const hasCustomPrl = Boolean(wallet.prlMnemonic && wallet.prlMnemonic !== oldMnemonic);
      const hasCustomBtc = Boolean(wallet.btcMnemonic && wallet.btcMnemonic !== oldMnemonic);
      const hasLocalEvmKey = Boolean(wallet.evmPrivateKey || wallet.legacyEvmMnemonic);
      const hasLocalSolKey = Boolean(wallet.solPrivateSeedHex || wallet.legacySolMnemonic);
      const [prlBal, btcBal] = await Promise.all([
        hasCustomPrl ? Promise.resolve(0) : checkWalletPrlBalanceBeforeOverwriteAsync(wallet),
        hasCustomBtc ? Promise.resolve(0) : checkWalletBtcBalanceBeforeOverwriteAsync(wallet)
      ]);
      const hasLegacyEvmOrSol = Boolean(oldMnemonic && (hasLocalEvmKey || hasLocalSolKey) && (
        (hasLocalEvmKey && (
          (wallet.nativeBalances && (Number(wallet.nativeBalances.eth) > 0 || Number(wallet.nativeBalances.base) > 0 || Number(wallet.nativeBalances.arb) > 0 || Number(wallet.nativeBalances.bsc) > 0)) ||
          (wallet.erc20Balances && Object.keys(wallet.erc20Balances).length > 0)
        )) ||
        (hasLocalSolKey && (
          (wallet.nativeBalances && Number(wallet.nativeBalances.sol) > 0) ||
          (wallet.splBalances && Object.keys(wallet.splBalances).length > 0)
        ))
      ));
      if ((prlBal === null || prlBal > 0 || btcBal === null || btcBal > 0 || hasLegacyEvmOrSol) && oldMnemonic) {
        const assetNotes = [];
        if (prlBal === null) assetNotes.push(t('PRL (未知/弱网)', 'PRL (unknown/offline)'));
        else if (prlBal > 0) assetNotes.push(`PRL (${formatBal(prlBal, 4)})`);
        if (btcBal === null) assetNotes.push(t('BTC (未知/弱网)', 'BTC (unknown/offline)'));
        else if (btcBal > 0) assetNotes.push(`BTC (${formatBal(btcBal, 6)})`);
        if (hasLegacyEvmOrSol) assetNotes.push('EVM / Solana');
        const warnMsg = t(
          `检测到原助记词下的 ${assetNotes.join('、')} 账户仍有资产或记录。更换 NEAR 助记词后，系统将自动保留原助记词/私钥用于继续管理这些资产，请务必备份原助记词。是否继续更换？`,
          `Detected assets/history in ${assetNotes.join(', ')} under your current phrase. Your old phrase/keys will be preserved for those assets; please ensure it is backed up. Continue?`
        );
        if (!(await showConfirmDialogAsync(warnMsg, { danger: true, title: t('更换 NEAR 助记词', 'Rotate NEAR Phrase') }))) return;
      }

      if (!(await verifySecurityAuthAsync(wallet, t('更换 NEAR 控制助记词', 'Rotate NEAR Control Mnemonic')))) return;
      if (rotBtn) rotBtn.textContent = t('更换中...', 'Rotating...');

      // Pre-check local storage writability and pre-derive new keys before irreversible on-chain key deletion
      const newPhrase = check.words.join(' ');
      if (typeof st.saveWallets === 'function' && !st.saveWallets()) {
        throw new Error(t('本地存储空间不足，无法安全保存新助记词，已取消更换', 'Local storage write failed; aborted key rotation for safety'));
      }

      if (typeof contracts.ensureWalletSigningKeysAsync === 'function') {
        await contracts.ensureWalletSigningKeysAsync(wallet).catch(() => {});
      }
      showToast(t('正在更换链上密钥...', 'Rotating key on-chain...'));
      const res = await contracts.rotateNearAccountKeyAsync({
        wallet,
        newMnemonic: newPhrase,
        upgradeToMlDsa65: false,
        deleteOldKey: true
      });
      if (oldMnemonic && oldMnemonic !== newPhrase) {
        if (!wallet.legacyEvmMnemonic && hasLocalEvmKey) wallet.legacyEvmMnemonic = oldMnemonic;
        if (!wallet.legacySolMnemonic && hasLocalSolKey) wallet.legacySolMnemonic = oldMnemonic;
      }
      wallet.mnemonic = res.newDerived.mnemonic || newPhrase;
      wallet.accountType = 'standard';
      wallet.nearPublicKey = res.newDerived.nearPublicKey;
      wallet.nearPrivateKey = res.newDerived.nearPrivateKey;
      wallet.nearPrivateSeedHex = res.newDerived.nearPrivateSeedHex;

      if (!hasCustomPrl) {
        if ((prlBal === null || prlBal > 0) && oldMnemonic && oldMnemonic !== wallet.mnemonic) {
          wallet.prlMnemonic = oldMnemonic;
        } else {
          const newPrl = await crypto.derivePearlFromSeedAsync(wallet.mnemonic, "m/86'/808276'/0'/0/0", true);
          wallet.address = newPrl.address;
          wallet.privateKeyHex = newPrl.privateKeyHex;
          wallet.tweakedPrivateKeyHex = newPrl.tweakedPrivateKeyHex;
          if (wallet.nativeBalances && typeof wallet.nativeBalances === 'object') wallet.nativeBalances.prl = null;
          wallet.balance = null;
          if (st.mining) {
            st.mining.minerAddress = newPrl.address;
            st.mining.telemetry = null;
          }
          if ($('mining-address-input')) $('mining-address-input').value = newPrl.address;
        }
      }

      if (!hasCustomBtc) {
        if ((btcBal === null || btcBal > 0) && oldMnemonic && oldMnemonic !== wallet.mnemonic) {
          wallet.btcMnemonic = oldMnemonic;
        } else {
          const newBtc = await crypto.deriveBitcoinFromSeedAsync(wallet.mnemonic, "m/86'/0'/0'/0/0", true);
          wallet.btcAddress = newBtc.address;
          wallet.btcPrivateKeyHex = newBtc.privateKeyHex;
          wallet.btcTweakedPrivateKeyHex = newBtc.tweakedPrivateKeyHex;
          if (wallet.nativeBalances && typeof wallet.nativeBalances === 'object') wallet.nativeBalances.btc = null;
        }
      }

      const savedOk = st.saveWallets();
      if (savedOk === false) {
        showToast(t('链上密钥已更换，但本地写入失败！请立即在备份弹窗复制保存新助记词', 'On-chain key rotated, but local save failed! Copy your new phrase immediately'));
        if (typeof openBackupKeysSheet === 'function') openBackupKeysSheet();
      }
      showToast(`✅ ${t('助记词与链上密钥已更换', 'Mnemonic & on-chain key rotated')}: ${shortenAddr(res.deleteTxHash || res.addTxHash, 8, 6)}`);
      if ($('near-keys-rotate-mnemonic')) $('near-keys-rotate-mnemonic').value = '';
      renderAll();
      await refreshNearAccessKeysSheet();
    } catch (e) {
      showToast(toUserFriendlyError(e, '更换密钥失败', 'Key rotation failed'));
    } finally {
      _nearKeyActionBusy = false;
      if (rotBtn) {
        rotBtn.disabled = false;
        if (prevRotText) rotBtn.textContent = prevRotText;
      }
    }
  }

  function openWalletAddressesSheet() {
    renderHubView();
    openSheet('sheet-wallet-addresses');
  }

  function toggleNearBindDrawer() {
    $('near-bind-drawer')?.classList.toggle('hidden');
  }

  async function checkNearDomainAvailabilityUI() {
    const contracts = getContracts();
    const domain = ($('hub-near-domain-input')?.value || '').trim().toLowerCase();
    if (!contracts || typeof contracts.checkNearAccountAvailability !== 'function') return;
    const chkBtn = $('btn-check-near-domain');
    const prevChkTxt = chkBtn ? chkBtn.textContent : '';
    if (chkBtn) {
      chkBtn.disabled = true;
      chkBtn.textContent = t('检测中...', 'Checking...');
    }
    pushNearKeysPanel({ domainAvailability: { visible: true, text: t('正在检测域名...', 'Checking availability...'), color: 'var(--text-secondary)' } });
    try {
      const res = await contracts.checkNearAccountAvailability(domain);
      const availView = requireNearKeysView('domainAvailabilityStatus').nearDomainAvailabilityStatus({ result: res, t });
      pushNearKeysPanel({ domainAvailability: { visible: true, text: availView.text, color: availView.color } });
    } catch (e) {
      pushNearKeysPanel({ domainAvailability: { visible: true, text: toUserFriendlyError(e, '检测失败', 'Check failed'), color: 'var(--rose-alert)' } });
    } finally {
      if (chkBtn) {
        chkBtn.disabled = false;
        if (prevChkTxt) chkBtn.textContent = prevChkTxt;
      }
    }
  }

  function renderHubView() {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return;
    if (typeof st.recomputeWalletMpcAddresses === 'function') {
      st.recomputeWalletMpcAddresses(wallet);
    }

    const nearDisplay = wallet.nearNamedAccount || shortenAddr(wallet.nearAddress, 10, 8) || '--';
    const hubIdentityName = $('hub-identity-name');
    const nextIdentityName = wallet.name || 'Nexus Wallet';
    if (hubIdentityName && hubIdentityName.textContent !== nextIdentityName) hubIdentityName.textContent = nextIdentityName;
    const hubIdentityNearId = $('hub-identity-near-id');
    if (hubIdentityNearId && hubIdentityNearId.textContent !== nearDisplay) hubIdentityNearId.textContent = nearDisplay;
    const nearStatusBadge = $('hub-near-status-badge');
    if (nearStatusBadge) {
      const nextBadgeText = wallet.nearNamedAccount ? t('已命名 .near', 'Named .near') : t('基础账户', 'Standard');
      if (nearStatusBadge.textContent !== nextBadgeText) nearStatusBadge.textContent = nextBadgeText;
      const nextBadgeClass = wallet.nearNamedAccount ? 'badge badge-emerald' : 'badge badge-cyan';
      if (nearStatusBadge.className !== nextBadgeClass) nearStatusBadge.className = nextBadgeClass;
    }
    const hubNearMenuSub = $('hub-near-menu-sub');
    if (hubNearMenuSub) {
      const nextMenuSub = wallet.nearNamedAccount
        ? wallet.nearNamedAccount
        : t('注册 .near / 链上密钥管理', 'Register .near / Manage Keys');
      if (hubNearMenuSub.textContent !== nextMenuSub) hubNearMenuSub.textContent = nextMenuSub;
    }

    const wcCount = st.wc.client ? Object.keys(st.wc.client.getActiveSessions() || {}).length : 0;
    const hubWcBadge = $('hub-wc-count-badge');
    if (hubWcBadge) {
      const nextWcCount = String(wcCount);
      if (hubWcBadge.textContent !== nextWcCount) hubWcBadge.textContent = nextWcCount;
      hubWcBadge.classList.toggle('hidden', wcCount === 0);
    }

    const addrList = $('hub-addresses-list');
    if (addrList) {
      const items = [
        { k: t('NEAR 主账户', 'NEAR Master Account'), v: wallet.nearNamedAccount || wallet.nearAddress },
        { k: 'EVM (ETH / Base / ARB / OP / POL / BSC / Arc)', v: resolveWalletEvmAddress(wallet) },
        { k: 'Solana (SOL)', v: wallet.solAddress },
        { k: t('Bitcoin (BTC 主网)', 'Bitcoin (BTC Mainnet)'), v: wallet.btcAddress },
        { k: t('Pearl (PRL 主网)', 'Pearl (PRL Mainnet)'), v: wallet.address }
      ];
      const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
      if (fw && typeof fw.mountWalletAddressesPanel === 'function') {
        fw.mountWalletAddressesPanel(addrList, {
          items,
          isEn: st.lang === 'en',
          shortenAddr
        });
      } else {
        addrList.innerHTML = items.map((x) => `<div class="meta-row hub-addr-row"><span class="meta-key">${escapeHtml(x.k)}</span><div class="flex items-center gap-2" style="flex-shrink:0;"><span class="mono" style="font-size:11px;">${escapeHtml(shortenAddr(x.v, 8, 6))}</span><button type="button" class="btn-ghost-sm hub-addr-copy-btn" data-action="copy-text" data-val="${escapeHtml(x.v || '')}" data-label="${escapeHtml(x.k)}">${t('复制', 'Copy')}</button></div></div>`).join('');
      }
    }
    const isCustomPrl = Boolean(wallet.prlMnemonic && wallet.prlMnemonic !== wallet.mnemonic);
    const prlModeBadge = $('prl-bind-mode-badge');
    if (prlModeBadge) {
      prlModeBadge.textContent = isCustomPrl ? t('独立绑定', 'Custom Seed') : t('默认派生', 'Default');
      prlModeBadge.className = isCustomPrl ? 'badge badge-emerald' : 'badge badge-cyan';
    }
    const restorePrlBtn = $('btn-prl-restore-default');
    if (restorePrlBtn) {
      restorePrlBtn.classList.toggle('hidden', !isCustomPrl);
    }
    renderHubBiometricCardAsync();
  }

  async function renderHubBiometricCardAsync() {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet || !$('hub-security-bio-card')) return;
    const profile = _cachedBioProfile || await detectDeviceBiometricProfileAsync();
    const statusBadge = $('hub-bio-status-badge');
    if (statusBadge) {
      const parts = [];
      if (profile && profile.supported) {
        parts.push(profile.platform === 'ios' ? 'Face ID / Touch ID' : t('生物识别', 'Biometrics'));
      }
      if (getNativeSecurityPlugin()) parts.push(t('锁屏密码', 'Passcode'));
      statusBadge.textContent = parts.length ? parts.join(' + ') : t('未设置', 'Not set');
      statusBadge.className = parts.length ? 'badge badge-emerald' : 'badge badge-cyan';
    }
  }
  async function testBiometricAuthNow() {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return;
    const profile = await detectDeviceBiometricProfileAsync();
    const res = await requestBiometricAuth(`${t('验证设备身份', 'Verify device identity')} (${profile.deviceModel})`, wallet);
    if (res.ok) {
      await renderHubBiometricCardAsync();
      showToast(`✅ ${t('生物识别验证通过', 'Biometric check passed')} (${res.biometryType || res.method})`);
      return;
    }
    if (res.cancelled) {
      showToast(t('已取消验证', 'Verification cancelled'));
      return;
    }
    showToast(toUserFriendlyError(res && res.error, '当前环境不支持系统生物识别，建议开启系统锁屏保护', 'System biometrics unavailable; enable device screen lock in system settings'));
  }

  function clearWalletSnapshotsIfMpcChanged(wallet, { prevNearId = '', prevMpcEvm = '', prevEvm = '', prevSol = '' } = {}) {
    if (!wallet || typeof wallet !== 'object') return false;
    const st = getState();
    const nextNearId = String(wallet.nearNamedAccount || wallet.nearAddress || '').trim().toLowerCase();
    const nextMpcEvm = String(wallet.mpcEvmAddress || '').trim().toLowerCase();
    const nextEvm = String(wallet.evmAddress || '').trim().toLowerCase();
    const nextSol = String(wallet.solAddress || '').trim();

    const mpcEvmChanged = Boolean(nextMpcEvm && prevMpcEvm !== nextMpcEvm);
    const evmActiveChanged = Boolean(!wallet.evmPrivateKey && nextEvm && prevEvm !== nextEvm);
    const solChanged = Boolean(!wallet.solPrivateSeedHex && ((nextSol && prevSol !== nextSol) || (nextNearId && prevNearId !== nextNearId)));
    const nearChanged = Boolean(nextNearId && prevNearId !== nextNearId);

    if (!mpcEvmChanged && !evmActiveChanged && !solChanged && !nearChanged) return false;

    if (st && st.perp) {
      st.perp.account = null;
      st.perp.lastAccountSyncTs = 0;
    }
    wallet.qtcDepositAddress = '';
    wallet.qtcDepositAddressAt = 0;

    if (!wallet.nativeBalances || typeof wallet.nativeBalances !== 'object') {
      wallet.nativeBalances = (st && typeof st.createEmptyNativeBalances === 'function') ? st.createEmptyNativeBalances() : {};
    }
    if (nearChanged) {
      wallet.nativeBalances.near = null;
      wallet.nearNep141Balances = {};
      wallet.intentsBalances = {};
      wallet.nearStakingPositions = [];
    }
    if (!wallet.evmPrivateKey && (mpcEvmChanged || evmActiveChanged || nearChanged)) {
      for (const ck of ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc']) {
        wallet.nativeBalances[ck] = null;
      }
      wallet.erc20Balances = {};
      wallet.evmStakingPositions = [];
    }
    if (solChanged) {
      wallet.nativeBalances.sol = null;
      wallet.splBalances = {};
      wallet.solAtaMints = null;
      wallet.solStakingPositions = [];
    }
    if (st && typeof st.syncWalletCompatBalances === 'function') {
      st.syncWalletCompatBalances(wallet);
    }
    return true;
  }

  async function recomputeMpcAddressesForNamedAccount(wallet, accountId) {
    const st = getState();
    const contracts = getContracts();
    if (typeof st.recomputeWalletMpcAddresses === 'function') {
      st.recomputeWalletMpcAddresses(wallet);
    }
    const targetLower = String(accountId || '').trim().toLowerCase();
    if (wallet._mpcDerivedForNearId !== targetLower && contracts && typeof contracts.deriveMpcEvmAddressAsync === 'function') {
      wallet.mpcEvmAddress = await contracts.deriveMpcEvmAddressAsync(accountId, 'ethereum-1');
      if (!wallet.evmPrivateKey) wallet.evmAddress = wallet.mpcEvmAddress;
      else wallet.evmAddress = wallet.evmAddress || wallet.mpcEvmAddress;
    }
  }

  async function registerNearDomainFromHub() {
    if (_nearKeyActionBusy) return;
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet) return;
    if (wallet.nearNamedAccount) {
      showToast(t(`当前钱包已绑定主账户 ${wallet.nearNamedAccount}，无需重复注册`, `Account already linked to ${wallet.nearNamedAccount}`));
      renderNearAccountSummary(wallet);
      return;
    }
    const domain = ($('hub-near-domain-input')?.value || '').trim().toLowerCase();
    if (!domain) {
      showToast(t('请输入要注册的 .near 域名', 'Enter .near domain'));
      return;
    }
    _nearKeyActionBusy = true;
    const regBtn = $('btn-register-near-domain');
    const prevRegText = regBtn ? regBtn.textContent : '';
    if (regBtn) {
      regBtn.disabled = true;
      regBtn.textContent = t('注册中...', 'Registering...');
    }
    try {
      if (!(await verifySecurityAuthAsync(wallet, `${t('注册域名', 'Register domain')} ${domain}`))) return;
      const prevNearId = String(wallet.nearNamedAccount || wallet.nearAddress || '').trim().toLowerCase();
      const prevMpcEvm = String(wallet.mpcEvmAddress || '').trim().toLowerCase();
      const prevEvm = String(wallet.evmAddress || '').trim().toLowerCase();
      const prevSol = String(wallet.solAddress || '').trim();
      const res = await contracts.registerNearNamedAccountOnChain({
        wallet,
        newAccountId: domain
      });
      wallet.nearNamedAccount = res.accountId;
      await recomputeMpcAddressesForNamedAccount(wallet, res.accountId);
      clearWalletSnapshotsIfMpcChanged(wallet, { prevNearId, prevMpcEvm, prevEvm, prevSol });
      st.saveWallets();
      renderAll();
      if (res.sweptMode === 'delete_account_full_sweep') {
        showToast(`✅ ${res.accountId} ${t('无损注册成功，原账户 100% 余额与押金已归集', 'registered with 100% balance & deposit swept')}`);
      } else if (res.sweptMode === 'transfer_kept_ft') {
        showToast(`✅ ${res.accountId} ${t('注册成功，NEAR 余额已归集（保留原账户代币）', 'registered & NEAR swept (tokens preserved)')}`);
      } else {
        showToast(`✅ ${res.accountId} ${t('注册成功，全链收款地址已更新', 'registered & multi-chain addresses updated')}`);
      }
      if ($('sheet-near-account')?.classList?.contains('open')) {
        await refreshNearAccessKeysSheet();
      }
      refreshAllBalancesAsync(true);
    } catch (err) {
      showToast(toUserFriendlyError(err, '注册失败', 'Registration failed'));
    } finally {
      _nearKeyActionBusy = false;
      if (regBtn) {
        regBtn.disabled = false;
        if (prevRegText) regBtn.textContent = prevRegText;
      }
    }
  }

  async function bindNearDomainFromHub() {
    if (_nearKeyActionBusy) return;
    const st = getState();
    const crypto = getCrypto();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet) return;
    const domain = ($('hub-near-domain-input')?.value || '').trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,59}\.(near|tg)$/.test(domain)) {
      showToast(t('请输入有效的 .near / .tg 账号', 'Enter a valid .near / .tg account'));
      return;
    }
    const authSecret = ($('hub-near-bind-auth-input')?.value || '').trim();
    _nearKeyActionBusy = true;
    const bindBtn = $('btn-bind-near-domain');
    const prevBindText = bindBtn ? bindBtn.textContent : '';
    if (bindBtn) {
      bindBtn.disabled = true;
      bindBtn.textContent = t('绑定中...', 'Binding...');
    }
    try {
      if (!(await verifySecurityAuthAsync(wallet, `${t('绑定 NEAR 命名账号', 'Bind NEAR Named Account')}: ${domain}`))) return;
      await contracts.ensureWalletSigningKeysAsync(wallet);
      const creds = contracts.getWalletNearSignerCredentials(wallet);
      const targetPub = creds.publicKeyStr;
      const targetHandle = creds.publicKeyHandleStr;

      const queryKeyOnDomain = async (pk) => contracts.nearRpcPostAsync({
        jsonrpc: '2.0',
        id: 'bind-check',
        method: 'query',
        params: {
          request_type: 'view_access_key',
          finality: 'final',
          account_id: domain,
          public_key: pk
        }
      }, 8000);

      let json = await queryKeyOnDomain(targetPub);
      if ((!json || json.error || !json.result) && targetHandle) {
        json = await queryKeyOnDomain(targetHandle);
      }

      if (!json || json.error || !json.result) {
        if (!authSecret) {
          throw new Error(t('该 .near 账号尚未授权当前钱包公钥；请在下方填入该 .near 的原助记词或私钥以自动授权绑定', 'Current wallet key is not authorized on this .near account. Paste its original mnemonic or private key below to auto-authorize.'));
        }
        let parsedAuth;
        try {
          parsedAuth = requireNearKeysView('classifyNearAuthSecret').classifyNearAuthSecret(authSecret, {
            validateMnemonic: (phrase) => crypto.validateMnemonic(phrase),
            base58Decode: (b58) => crypto.base58Decode(b58),
            base58Encode: (bytes) => crypto.base58Encode(bytes)
          });
        } catch (parseErr) {
          const isKeyErr = parseErr && parseErr.code === 'NEAR_AUTH_SECRET_INVALID_PRIVATE_KEY';
          throw new Error(
            isKeyErr
              ? t('Ed25519 私钥格式无效', 'Invalid Ed25519 private key')
              : ((parseErr && parseErr.message) || t('原助记词或私钥格式无效', 'Invalid original mnemonic or private key'))
          );
        }
        let authPub = parsedAuth.authPub || '';
        let authPriv = parsedAuth.authPriv || '';
        if (parsedAuth.kind === 'mnemonic') {
          const d = await crypto.deriveNearFromSeedAsync(parsedAuth.phrase, 0);
          authPub = d.nearPublicKey;
          authPriv = d.nearPrivateKey;
        }

        showToast(t('正在授权当前钱包绑定该 .near 账号...', 'Authorizing current wallet on .near account...'));
        const intents = getIntents();
        const domainNearBal = (intents && typeof intents.fetchNearNativeBalance === 'function')
          ? await intents.fetchNearNativeBalance(domain).catch(() => null)
          : null;
        await contracts.addNearAccessKeyAsync({
          wallet: {
            accountType: 'standard',
            nearNamedAccount: domain,
            nearAddress: domain,
            nearPublicKey: authPub,
            nearPrivateKey: authPriv,
            nearBalance: domainNearBal !== null ? domainNearBal : 0
          },
          newPublicKeyStr: targetPub
        });
      }

      const prevNearId = String(wallet.nearNamedAccount || wallet.nearAddress || '').trim().toLowerCase();
      const prevMpcEvm = String(wallet.mpcEvmAddress || '').trim().toLowerCase();
      const prevEvm = String(wallet.evmAddress || '').trim().toLowerCase();
      const prevSol = String(wallet.solAddress || '').trim();
      wallet.nearNamedAccount = domain;
      await recomputeMpcAddressesForNamedAccount(wallet, domain);
      clearWalletSnapshotsIfMpcChanged(wallet, { prevNearId, prevMpcEvm, prevEvm, prevSol });
      if ($('hub-near-bind-auth-input')) $('hub-near-bind-auth-input').value = '';
      $('near-bind-drawer')?.classList.add('hidden');
      st.saveWallets();
      renderAll();
      showToast(`✅ ${t('已绑定主账户', 'Bound master account')}: ${domain}`);
      if ($('sheet-near-account')?.classList?.contains('open')) {
        await refreshNearAccessKeysSheet();
      }
      refreshAllBalancesAsync(true);
    } catch (err) {
      showToast(toUserFriendlyError(err, '绑定失败', 'Bind failed'));
    } finally {
      _nearKeyActionBusy = false;
      if (bindBtn) {
        bindBtn.disabled = false;
        if (prevBindText) bindBtn.textContent = prevBindText;
      }
    }
  }

