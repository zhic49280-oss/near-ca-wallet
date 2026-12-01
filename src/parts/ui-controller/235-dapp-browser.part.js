  // ==================== Native In-App DApp Browser ====================
  // 薄接线层：编排与裁决在 Domain（domain/wallet/dapp-browser-flow.mjs + dapp-*），
  // 原生壳桥与持久化在 Infra（infra/dapp-*），面板渲染由 Preact 独占（NearCAFramework）。
  // 安全红线：签名请求一律经 Domain 授权裁决后走 buildWcPorts（Chains wc-signer），UI 与 Domain 不触碰私钥。

  const DAPP_CONN_STORAGE_KEY = 'near_ca_dapp_connections_v1';
  const DAPP_DISCONN_STORAGE_KEY = 'near_ca_dapp_disconnected_v1';
  let _dappDomain = null; let _dappInfra = null; let _dappBridge = null;
  let _dappAccountDiscovery = null; let _dappStore = null; let _dappFlow = null;
  let _lastDappStorageRef = typeof localStorage !== 'undefined' ? localStorage : null;
  let _launchingDApp = false;
  const _dappSession = {
    chainFilter: 'ALL', activeEvmChainKey: 'eth', connectedOrigins: new Set(), disconnectedOrigins: new Set(),
    pendingApproval: null, boundPlugin: null, nativeOpen: false, currentUrl: '', currentOrigin: ''
  };

  function dappBridgedModule(pickBridged, partPaths, isUsable) {
    const bridged = pickBridged();
    if (bridged && isUsable(bridged)) return bridged;
    const merged = {};
    (partPaths || []).forEach((relPath) => { const mod = safeRequire(relPath); if (mod) Object.assign(merged, mod); });
    return isUsable(merged) ? merged : null;
  }

  function getDappDomain() {
    if (_dappDomain) return _dappDomain;
    const dappParts = ['dapp-policy', 'dapp-connections', 'dapp-context', 'dapp-results', 'dapp-accounts', 'dapp-browser-flow']
      .map((name) => `./domain/wallet/${name}.mjs`);
    _dappDomain = dappBridgedModule(
      () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution ? globalThis.NearCAExecution.dappBrowser : null),
      dappParts,
      (mod) => typeof mod.sanitizeDappUrl === 'function' && typeof mod.createDappBrowserFlow === 'function'
    );
    return _dappDomain;
  }

  function getDappInfra() {
    if (_dappInfra) return _dappInfra;
    const infraParts = ['dapp-native-bridge', 'dapp-storage', 'dapp-account-discovery'].map((name) => `./infra/${name}.mjs`);
    _dappInfra = dappBridgedModule(
      () => (typeof getInfra === 'function' ? getInfra() : null),
      infraParts,
      (mod) => typeof mod.createNativeDappBridge === 'function' && typeof mod.createDappOriginStore === 'function'
    );
    return _dappInfra;
  }

  function nativeBridge() {
    const infra = _dappBridge ? null : getDappInfra();
    if (infra) _dappBridge = infra.createNativeDappBridge({ host: typeof window !== 'undefined' ? window : globalThis });
    return _dappBridge;
  }

  function dappCodecs() {
    const source = ((typeof getInfra === 'function' ? getInfra() : null) || {}).crypto || getCrypto() || {};
    return {
      base64ToBytes: source.base64ToBytes, bytesToBase64: source.bytesToBase64,
      bytesToBase58: source.base58Encode, base58ToBytes: source.base58Decode
    };
  }

  function dappStore(forceReload) {
    const infra = getDappInfra();
    const storage = typeof localStorage !== 'undefined' ? localStorage : null;
    if (forceReload || !_dappStore || storage !== _lastDappStorageRef) {
      _lastDappStorageRef = storage;
      _dappStore = infra && typeof infra.createDappOriginStore === 'function'
        ? infra.createDappOriginStore({ storage, connectedKey: DAPP_CONN_STORAGE_KEY, disconnectedKey: DAPP_DISCONN_STORAGE_KEY })
        : null;
    }
    return _dappStore;
  }

  function getDappAccountDiscovery() {
    if (_dappAccountDiscovery) return _dappAccountDiscovery;
    const infra = getDappInfra();
    if (!infra || typeof infra.createDappAccountDiscovery !== 'function') return null;
    _dappAccountDiscovery = infra.createDappAccountDiscovery({ fetchImpl: typeof fetch === 'function' ? fetch : null, timeoutMs: 3500 });
    return _dappAccountDiscovery;
  }

  function isDappLocalDevHost() {
    const host = typeof location !== 'undefined' && location ? String(location.hostname || '') : '';
    return getDappDomain().isLoopbackHostname(host);
  }

  function getActiveDAppWallet() {
    try { return getState()?.getActiveWallet?.() || null; } catch (_) { return null; }
  }
  function getActiveDAppWalletId() {
    try { const w = getActiveDAppWallet(); return String((w && w.id) || getState()?.activeWalletId || ''); } catch (_) { return ''; }
  }
  function dappWalletView(w) {
    if (!w) return null;
    const contracts = typeof getContracts === 'function' ? getContracts() : null;
    const evmAddress = contracts?.resolveWalletEvmSender?.(w) || w.mpcEvmAddress || w.evmAddress || '';
    const nearCreds = contracts?.getWalletNearSignerCredentials?.(w) || { accountId: w.nearNamedAccount || w.nearAddress || '', publicKeyStr: w.nearPublicKey || '' };
    return {
      id: w.id ? String(w.id) : '', evmAddress: String(evmAddress || ''), solAddress: String(w.solAddress || ''),
      nearNamedAccount: String(w.nearNamedAccount || ''),
      nearAccountId: String(nearCreds.accountId || w.nearNamedAccount || w.nearAddress || ''),
      nearPublicKey: String(nearCreds.publicKeyStr || w.nearPublicKey || ''),
      discoveredNearAccounts: Array.isArray(w.discoveredNearAccounts) ? w.discoveredNearAccounts.slice() : [],
      hasMnemonic: Boolean(w.mnemonic)
    };
  }

  // ==================== 渲染：Preact 面板独占（本分片不拼 HTML） ====================
  function mountDappPanel(containerEl, mountName, props) {
    if (!containerEl) return false;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) ||
      (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    const mount = fw && typeof fw[mountName] === 'function' ? fw[mountName] : null;
    return mount ? Boolean(mount(containerEl, Object.assign({ isEn: getState().lang === 'en' }, props))) : false;
  }

  function renderDAppConnectedSection() {
    const connected = dappFlow().getConnectedOriginsView();
    const sec = $('dapp-connected-section');
    if (!sec) return;
    sec.classList.toggle('hidden', connected.length === 0);
    mountDappPanel(sec, 'mountDAppBookmarksPanel', { mode: 'connected', connected });
  }

  function renderDAppCatalog() {
    renderDAppConnectedSection();
    if (!getDAppBrowser()) return;
    const view = dappFlow().getCatalogView();
    mountDappPanel($('dapp-filter-bar'), 'mountDAppBookmarksPanel', { mode: 'filters', chainFilter: view.chainFilter });
    mountDappPanel($('dapp-catalog-list'), 'mountDAppBookmarksPanel', { mode: 'catalog', catalog: view.catalog, chainFilter: view.chainFilter });
  }

  function renderDAppApproveSheet(detailsOverride) {
    const details = detailsOverride || (_dappSession.pendingApproval && _dappSession.pendingApproval.details);
    if (!details) return;
    mountDappPanel($('dapp-approve-body'), 'mountDAppApprovePanel', {
      origin: details.origin || '--', chainLabel: details.chainLabel || details.namespace || '--',
      method: details.method || '--', account: details.account || '--', summary: details.summary || '--',
      isHighRisk: Boolean(details.isHighRisk), riskWarning: details.riskWarning || '',
      approving: false, onConfirm: confirmDAppApproval, onReject: rejectDAppApproval
    });
  }

  function closeDAppApprovalSheet() {
    const approveSheet = $('sheet-dapp-approve');
    if (approveSheet && approveSheet.classList.contains('open')) {
      approveSheet.classList.remove('open');
      approveSheet.setAttribute('aria-hidden', 'true');
    }
    const backdrop = $('sheet-backdrop');
    if (backdrop && !(typeof document !== 'undefined' && document.querySelector('.bottom-sheet.open'))) {
      backdrop.classList.remove('open');
    }
    if (typeof syncSheetScrollLock === 'function') syncSheetScrollLock();
  }

  async function confirmBlindSignDialog(details) {
    if (typeof showConfirmDialogAsync !== 'function') return false;
    return showConfirmDialogAsync(
      t(
        `此请求要求对原始摘要进行高危盲签（eth_sign），可能导致资产被盗：\n${String((details && details.summary) || '')}\n\n仅在完全信任该应用时继续。`,
        `This request asks for high-risk blind signing (eth_sign), which can drain your assets:\n${String((details && details.summary) || '')}\n\nContinue only if you fully trust this DApp.`
      ),
      {
        danger: true, title: t('⚠️ 高危盲签二次确认', '⚠️ High-Risk Blind Sign'),
        confirmText: t('确认盲签', 'Confirm Blind Sign'), cancelText: t('拒绝', 'Reject')
      }
    );
  }

  function dappFlow() {
    if (_dappFlow) return _dappFlow;
    _dappFlow = getDappDomain().createDappBrowserFlow({
      session: _dappSession,
      getWalletId: getActiveDAppWalletId,
      getWalletView: () => dappWalletView(getActiveDAppWallet()),
      getOriginStore: dappStore,
      getBridge: nativeBridge,
      getAccountDiscovery: getDappAccountDiscovery,
      getCodecs: dappCodecs,
      getEvmChains: () => (getContracts() || {}).EVM_CHAINS || null,
      getCatalog: () => (getDAppBrowser() || {}).DAPP_CATALOG || [],
      isLocalDevHost: isDappLocalDevHost,
      ensureBridgeListeners: ensureDAppBridgeListeners,
      ensureSigningKeys: () => {
        const w = getActiveDAppWallet(); const fn = getContracts()?.ensureWalletSigningKeysAsync;
        return w && typeof fn === 'function' ? fn(w) : Promise.resolve();
      },
      discoverNearAccountsByPublicKey: (pk) => getContracts()?.discoverNearAccountsByPublicKeyAsync?.(pk) || Promise.resolve([]),
      onNearAccountHydrated: ({ namedAccount, discovered, checked }) => {
        const st = getState(); const w = getActiveDAppWallet();
        if (!w) return;
        w.nearNamedAccount = namedAccount; w.discoveredNearAccounts = discovered;
        if (checked) w._nearAccountChecked = true;
        st?.saveWalletsDebounced?.();
      },
      decodeEvmApprovalCalldata: (data) => getDAppBrowser()?.decodeEvmApprovalCalldata?.(data || '') || null,
      buildSigningPorts: ({ confirmRequest, toNearOutcome }) => {
        const wallet = getActiveDAppWallet(); const built = buildWcPorts(wallet);
        const basePorts = (built && built.ports) || {}; const contracts = getContracts();
        return {
          evmChains: (built && built.evmChains) || [],
          ports: Object.assign({}, basePorts, {
            confirmRequest,
            sendNearTransactions: async (plan) => {
              const raw = await basePorts.sendNearTransactions(plan);
              return Array.isArray(raw) ? raw.map((item, i) => toNearOutcome(item, plan.txs[i])) : toNearOutcome(raw, plan.txs[0]);
            },
            sendEvmTransaction: async (plan) => (await contracts.sendEvmContractCall({
              wallet, mode: 'auto', chainKey: plan.chainKey, to: plan.to, data: plan.data, value: plan.valueWei, gasLimit: plan.gasLimit
            }))?.txHash || ''
          })
        };
      },
      executeReadOnlyRpc: ({ request, origin, url, title, activeEvmChainKey, hooks }) => {
        const ctx = getDappDomain().buildReadOnlyDappContext({
          contracts: getContracts(), codecs: dappCodecs(), wallet: getActiveDAppWallet(),
          origin, url, title, activeEvmChainKey, hooks
        });
        return getDAppBrowser().handleDAppRpcRequest({ ...request, origin, url }, ctx);
      },
      buildInjectedScript: (cfg) => getDAppBrowser()?.buildInjectedProviderScript?.(cfg) || '',
      verifySecurityAuth: () => verifySecurityAuthAsync(getActiveDAppWallet(), t('批准 DApp 请求', 'Approve DApp request')),
      ui: {
        renderConnectedSection: renderDAppConnectedSection,
        renderCatalog: renderDAppCatalog,
        toast: (zh, en) => showToast(t(zh, en)),
        toastError: (err, zh, en) => showToast(toUserFriendlyError(err, zh, en)),
        hasApproveSheet: () => typeof document !== 'undefined' && Boolean($('sheet-dapp-approve')),
        isApproveSheetOpen: () => Boolean($('sheet-dapp-approve')?.classList?.contains('open')),
        renderApproveSheet: renderDAppApproveSheet,
        openApproveSheet: () => openSheet('sheet-dapp-approve'),
        closeApproveSheet: closeDAppApprovalSheet,
        confirmBlindSign: confirmBlindSignDialog,
        setUrlInput: (val) => { if ($('dapp-url-input')) $('dapp-url-input').value = val; },
        closeAllSheets: () => closeAllSheets(),
        openWebFallback: (url) => {
          if (typeof window !== 'undefined' && typeof window.open === 'function') {
            window.open(url, '_blank', 'noopener,noreferrer');
            showToast(t('已在新窗口打开（原生 App 内可自动注入多链钱包）', 'Opened in new tab (native App enables full wallet injection)'));
          }
        },
        onLaunchStateChange: (launching) => { _launchingDApp = Boolean(launching); }
      }
    });
    return _dappFlow;
  }

  function ensureDAppBridgeListeners() {
    const bridge = nativeBridge();
    if (!bridge || !bridge.available()) return;
    const plugin = bridge.plugin();
    if (_dappSession.boundPlugin === plugin) return;
    _dappSession.boundPlugin = plugin;
    bridge.addListener('bridgeMessage', (ev) => { handleIncomingNativeBridgePayload(ev).catch(() => {}); });
    bridge.addListener('pageChanged', (ev) => { dappFlow().handlePageChanged(ev); });
    bridge.addListener('browserClosed', () => { dappFlow().handleBrowserClosed(); });
    const onNativeWcUri = (ev) => {
      const rawUri = typeof ev === 'string' ? ev : ((ev && (ev.uri || ev.url)) || '');
      if (rawUri && typeof handleIncomingWcDeepLink === 'function') {
        handleIncomingWcDeepLink(rawUri, { fromNativeDAppBrowser: true }).catch(() => {});
      }
    };
    bridge.addListener('wcUri', onNativeWcUri);
    bridge.addListener('deepLink', onNativeWcUri);
  }

  function disconnectDAppOrigin(origin) { return dappFlow().disconnectOrigin(origin); }
  function disconnectAllDAppOrigins() { return dappFlow().disconnectAllOrigins(); }
  function clearDAppWalletConnections(walletId) { return dappFlow().clearWalletConnections(walletId); }
  function syncDAppSessionForWallet(nextWallet) { return dappFlow().syncForWallet(dappWalletView(nextWallet)); }
  function setDAppCatalogFilter(chainFilter) { return dappFlow().setCatalogFilter(chainFilter); }
  function openDAppBrowserSheet() { ensureDAppBridgeListeners(); renderDAppCatalog(); openSheet('sheet-dapp-browser'); }
  function confirmDAppApproval() { return dappFlow().confirmApproval(); }
  function rejectDAppApproval() { return dappFlow().rejectApproval(); }
  function handleIncomingNativeBridgePayload(rawEvent) { return dappFlow().handleIncomingBridgePayload(rawEvent); }
  function launchDAppUrl(rawUrl) { return dappFlow().launchUrl(rawUrl); }
  function openDAppFromInput() { const input = $('dapp-url-input'); launchDAppUrl(input ? input.value : '').catch(() => {}); }
