/** Wallet save/load/vault secret splitting persistence handlers for state-publish. */
export function createWalletPublishHandlers({
  state,
  keys,
  storage,
  localStore,
  persistJsonKey,
  walletFn,
  getWalletDomain,
  normalizeWalletRecord
}) {
  function walletCodeError(code, detail) {
    const err = new Error(`${detail || 'wallet rejected'} (${code})`);
    err.code = code;
    err.leakPaths = [];
    return err;
  }

  let _saveWalletsTimer = null;

  function saveWallets() {
    if (_saveWalletsTimer && typeof clearTimeout === 'function') {
      clearTimeout(_saveWalletsTimer);
      _saveWalletsTimer = null;
    }
    const buildPayload = walletFn('buildWalletStoragePayload');
    const decideSave = walletFn('decideWalletSave');
    const checkGuard = walletFn('checkWalletSecretGuard');
    const fw = getWalletDomain();
    const payload = buildPayload ? buildPayload({ wallets: state.wallets, activeWalletId: state.activeWalletId }) : null;
    const plan = payload && decideSave ? decideSave({
      vaultInitialized: Boolean(state.vaultInitialized),
      vaultAvailable: Boolean(state.vault),
      guardAvailable: Boolean(checkGuard && checkGuard(fw).available),
      vaultUnlocked: Boolean(state.vault && typeof state.vault.isUnlocked === 'function' && state.vault.isUnlocked()),
      secretWriteAvailable: Boolean(state.vault && typeof state.vault.writeSecretPayload === 'function')
    }) : null;
    if (!plan) {
      if (state.vaultInitialized) {
        console.error('[security] wallet save blocked: WALLET_SESSION_DOMAIN_UNAVAILABLE');
        return false;
      }
      return storage('writePlaintextWalletPayload', localStore(), { wallets: state.wallets || [], activeWalletId: state.activeWalletId })
        ?? persistJsonKey(keys.WALLETS_STORAGE_KEY, { wallets: state.wallets || [], activeWalletId: state.activeWalletId });
    }
    if (plan.allowed !== true) {
      console.error('[security] wallet save blocked:', plan.code || 'WALLET_SAVE_BLOCKED');
      return false;
    }
    if (plan.mode === 'vault') {
      try {
        const split = fw.splitWalletState(payload);
        return storage('writeVaultWalletSplit', localStore(), {
          publicState: split.publicState,
          secretPayload: split.secretPayload,
          writeSecret: plan.writeSecret === true,
          writeSecretPayload: (secret) => state.vault.writeSecretPayload(secret)
        });
      } catch (err) {
        console.error('[security] wallet split rejected, plaintext fallback skipped:', (err && err.code) || err);
        return false;
      }
    }
    return storage('writePlaintextWalletPayload', localStore(), payload) ?? persistJsonKey(keys.WALLETS_STORAGE_KEY, payload);
  }

  function saveWalletsDebounced(delayMs = 250) {
    if (typeof setTimeout !== 'function') { saveWallets(); return; }
    if (_saveWalletsTimer) clearTimeout(_saveWalletsTimer);
    _saveWalletsTimer = setTimeout(() => { _saveWalletsTimer = null; saveWallets(); }, delayMs);
  }

  function loadWallets() {
    state.walletLoadError = null;
    state.wallets = [];
    state.walletSecrets = null;
    const snap = storage('readWalletSnapshot', localStore()) || {};
    const fw = getWalletDomain();
    const planLoad = walletFn('planWalletLoad');
    const plan = planLoad ? planLoad({
      vaultInitialized: Boolean(state.vaultInitialized),
      hasVaultBlob: Boolean(snap.hasVaultBlob),
      hasPublicBlob: Boolean(snap.hasPublicBlob),
      splitAvailable: Boolean(fw && typeof fw.splitWalletState === 'function'),
      hasPrimaryBlob: snap.hasPrimaryBlob === true,
      hasLegacyBlob: snap.hasLegacyBlob === true
    }) : { source: 'rejected', code: 'WALLET_SESSION_DOMAIN_UNAVAILABLE' };
    if (plan.source === 'rejected') throw walletCodeError(plan.code, 'wallet load plan rejected');
    if (plan.source === 'vault_public') {
      const publicState = storage('splitPublicWalletState', (raw) => fw.splitWalletState(raw), snap.publicRaw);
      state.wallets = publicState ? publicState.wallets : [];
      state.activeWalletId = publicState ? publicState.activeWalletId : null;
      state.walletSecrets = null;
      return state.wallets;
    }
    const migratedFromLegacy = plan.migratedFromLegacy === true;
    const rawJson = storage('selectWalletRaw', snap, plan.source);
    let parsed = storage('parseWalletPayload', rawJson, plan.parseLegacy === true);
    if (parsed) {
      const requireGuard = walletFn('requireWalletSecretGuard');
      if (!requireGuard) throw walletCodeError('WALLET_SESSION_DOMAIN_UNAVAILABLE', 'wallet secret guard unavailable');
      requireGuard(fw);
      fw.assertNoSecretFieldLeaks(parsed, { code: 'WALLET_LEGACY_SECRETS_BLOCKED', label: 'legacy wallet state' });
    }
    const leakPaths = parsed ? fw.findSecretLeaks(parsed, { keys: false }) : [];
    if (leakPaths.length > 0) {
      state.walletSecretLeaks = leakPaths;
      console.error('[security] wallet state embeds secret values at:', leakPaths.join(', '));
      parsed = fw.scrubSecretLeaks(parsed, leakPaths);
    } else {
      state.walletSecretLeaks = null;
    }
    const buildIndex = walletFn('buildPublicWalletIndex');
    const shouldPersist = walletFn('shouldPersistAfterLoad');
    const rawList = storage('walletRecordsOf', parsed) || [];
    const index = buildIndex ? buildIndex({
      records: rawList,
      requestedActiveId: storage('requestedWalletIdOf', parsed),
      normalizeRecord: normalizeWalletRecord,
      toPublicRecord: fw.splitWalletRecord
    }) : null;
    if (!index || typeof shouldPersist !== 'function') throw walletCodeError('WALLET_SESSION_DOMAIN_UNAVAILABLE', 'wallet public index unavailable');
    state.wallets = index.wallets;
    state.activeWalletId = index.activeWalletId;
    const persist = shouldPersist({ migratedFromLegacy, selfHealed: index.selfHealed, walletCount: state.wallets.length });
    if (persist && saveWallets() && migratedFromLegacy) storage('pruneLegacyWalletBlob', localStore());
    return state.wallets;
  }

  function applyVaultSecrets(secretPayload) {
    const fw = getWalletDomain();
    if (!fw || typeof fw.mergeWalletState !== 'function' || !secretPayload) return false;
    try {
      const merged = fw.mergeWalletState({ wallets: state.wallets, activeWalletId: state.activeWalletId }, secretPayload);
      state.wallets = merged.wallets;
      state.activeWalletId = merged.activeWalletId || state.activeWalletId;
      state.walletSecrets = secretPayload;
      return true;
    } catch (_) { return false; }
  }

  function stripVaultSecrets() {
    const fw = getWalletDomain();
    if (!fw || typeof fw.splitWalletState !== 'function') return false;
    try {
      const split = fw.splitWalletState({ wallets: state.wallets, activeWalletId: state.activeWalletId });
      state.wallets = split.publicState.wallets;
      state.activeWalletId = split.publicState.activeWalletId || null;
      state.walletSecrets = null;
      return true;
    } catch (_) { return false; }
  }

  return { saveWallets, saveWalletsDebounced, loadWallets, applyVaultSecrets, stripVaultSecrets };
}
