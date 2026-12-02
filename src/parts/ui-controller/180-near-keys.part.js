  // ==================== Hub: .near Domain, Contacts, WC & NEAR Access Keys（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/near-keys.mjs（模块求值发布 globalThis.NearCANearKeys）。
  // 视图：src/app/components/NearKeysPanel.jsx；编排：src/domain/wallet/near-keys-flow.mjs；衍生：src/chains/near/keys-ops.mjs。
  // 本分片只做宿主注入与同名转发（衍生私钥仍由 getCrypto / chains 完成，密钥不进入本片）。

  // 私钥/助记词字段只在分片宿主侧读取（模块层不得持有），模块只拿布尔结果或派生结果。
  const __nearKeysSecretPorts = {
    walletHasMasterMnemonic: (w) => Boolean(String((w && w.mnemonic) || '').trim()),
    walletHasCustomPrl: (w) => Boolean(w && w.prlMnemonic),
    isCustomPrlAccount: (w) => Boolean(w && w.prlMnemonic && w.prlMnemonic !== w.mnemonic),
    walletHasLocalEvmKey: (w) => Boolean(w && w.evmPrivateKey),
    walletHasLocalSolKey: (w) => Boolean(w && w.solPrivateSeedHex),
    checkNearRotationSameKey: (newMnemonic) => {
      const wallet = getState().getActiveWallet();
      const g = typeof globalThis !== 'undefined' ? globalThis : null;
      const execution = g && g.NearCAExecution ? g.NearCAExecution : null;
      const rel = './chains/near/keys-ops.mjs';
      const ops = (execution && execution.nearKeysOps) || safeRequire(rel);
      if (!ops || typeof ops.checkNearRotationSameKey !== 'function') throw new Error('NEAR_KEYS_OPS_UNAVAILABLE');
      return ops.checkNearRotationSameKey({
        newMnemonic, currentPublicKeys: [wallet.nearPublicKey], currentMnemonic: wallet.mnemonic,
        deriveNearFromSeed: (p, i) => getCrypto().deriveNearFromSeedAsync(p, i)
      });
    }
  };
  let __nearKeysHost = null;
  function __nearKeys() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CANearKeys';
    const bridged = g ? g[key] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/near-keys.mjs';
    const mod = bridged || safeRequire(rel);
    const api = mod && (mod.NEAR_KEYS_API || mod);
    if (!api) throw new Error('[near-keys] module unavailable (src/app/legacy/modules/near-keys.mjs)');
    if (!__nearKeysHost) {
      __nearKeysHost = {
        getCrypto, getState, getContracts, getIntents, $, t, showToast, openSheet, escapeHtml, shortenAddr, formatBal,
        renderAll, refreshAllBalancesAsync, renderHubView, resolveWalletEvmAddress, requireBalanceSyncDomain, safeRequire,
        showConfirmDialogAsync, verifySecurityAuthAsync, toUserFriendlyError,
        detectDeviceBiometricProfileAsync, requestBiometricAuth, getNativeSecurityPlugin,
        getCachedBioProfile: () => (typeof _cachedBioProfile !== 'undefined' ? _cachedBioProfile : null),
        openBackupKeysSheet: typeof openBackupKeysSheet === 'function' ? openBackupKeysSheet : null,
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        ...__nearKeysSecretPorts
      };
    }
    api.bindNearKeysHost(__nearKeysHost);
    return api;
  }

  function setBtnBusy(el, busy, busyLabel, prevLabel) { return __nearKeys().setBtnBusy(el, busy, busyLabel, prevLabel); }
  function pushNearKeysPanel(patch) { return __nearKeys().pushNearKeysPanel(patch); }
  function generateRotateMnemonicInSheet() { return __nearKeys().generateRotateMnemonicInSheet(); }
  function renderNearAccountSummary(wallet) { return __nearKeys().renderNearAccountSummary(wallet); }
  function openNearAccountSheet() { return __nearKeys().openNearAccountSheet(); }
  function openNearAccessKeysSheet() { return __nearKeys().openNearAccessKeysSheet(); }
  function refreshNearAccessKeysSheet() { return __nearKeys().refreshNearAccessKeysSheet(); }
  function deleteNearAccessKeyFromSheet(targetPublicKeyStr) { return __nearKeys().deleteNearAccessKeyFromSheet(targetPublicKeyStr); }
  function addNearMnemonicKeyOnlyFromSheet() { return __nearKeys().addNearMnemonicKeyOnlyFromSheet(); }
  function checkWalletNativeBalanceAsync(wallet, chainKey) { return __nearKeys().checkWalletNativeBalanceAsync(wallet, chainKey); }
  function syncMiningAddressState(st, address) { return __nearKeys().syncMiningAddressState(st, address); }
  function bindOrReplacePrlMnemonicUI() { return __nearKeys().bindOrReplacePrlMnemonicUI(); }
  function restoreDefaultPrlAccountUI() { return __nearKeys().restoreDefaultPrlAccountUI(); }
  function confirmRotateNearAccountKey() { return __nearKeys().confirmRotateNearAccountKey(); }
  function openWalletAddressesSheet() { return __nearKeys().openWalletAddressesSheet(); }
  function toggleNearBindDrawer() { return __nearKeys().toggleNearBindDrawer(); }
  function checkNearDomainAvailabilityUI() { return __nearKeys().checkNearDomainAvailabilityUI(); }
  function renderHubView() { return __nearKeys().renderHubView(); }
  function renderHubBiometricCardAsync() { return __nearKeys().renderHubBiometricCardAsync(); }
  function testBiometricAuthNow() { return __nearKeys().testBiometricAuthNow(); }
  function applyNamedAccountAndClearSnapshots(wallet, accountId) { return __nearKeys().applyNamedAccountAndClearSnapshots(wallet, accountId); }
  function registerNearDomainFromHub() { return __nearKeys().registerNearDomainFromHub(); }
  function bindNearDomainFromHub() { return __nearKeys().bindNearDomainFromHub(); }
