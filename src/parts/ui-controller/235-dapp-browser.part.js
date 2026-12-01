  // ==================== Native In-App DApp Browser ====================
  // 薄接线：规则在 Domain（domain/wallet/dapp-*.mjs：URL 策略/方法分类/授权裁决/书签连接/降权上下文/结果整形），
  // 原生壳桥与持久化在 Infra（infra/dapp-*.mjs）；本分片只留 DOM/Preact 渲染、审批弹窗、会话编排。
  // 安全红线：这里不读私钥、不调用任何本地签名原语。签名类请求一律先过 Domain 授权裁决
  // （buildDappWcInvocation → authorizeRequest），再走 WalletConnect 执行路径（wc-request → chains wc-signer）；
  // 未授权来源本地拒绝，0 次签名调用。

  const DAPP_CONN_STORAGE_KEY = 'near_ca_dapp_connections_v1';
  const DAPP_DISCONN_STORAGE_KEY = 'near_ca_dapp_disconnected_v1';

  let _dappDomain = null;
  let _dappInfra = null;
  let _dappBridge = null;
  let _dappAccountDiscovery = null;
  let _dappStore = null;
  let _lastDappStorageRef = typeof localStorage !== 'undefined' ? localStorage : null;

  /** Domain 唯一实现：浏览器取 NearCAExecution.dappBrowser，Node 旧测试 safeRequire 直连 ESM。 */
  function getDappDomain() {
    if (_dappDomain) return _dappDomain;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = host && host.NearCAExecution ? host.NearCAExecution.dappBrowser : null;
    if (bridged && typeof bridged.sanitizeDappUrl === 'function') return (_dappDomain = bridged);
    const merged = {};
    ['dapp-policy', 'dapp-connections', 'dapp-context', 'dapp-results', 'dapp-accounts'].forEach((name) => {
      const mod = safeRequire(`./domain/wallet/${name}.mjs`);
      if (mod) Object.assign(merged, mod);
    });
    _dappDomain = typeof merged.sanitizeDappUrl === 'function' ? merged : null;
    return _dappDomain;
  }

  /** Infra 唯一实现：浏览器取 NearCAInfra（构建产物已含 dapp-*），Node 走 safeRequire。 */
  function getDappInfra() {
    if (_dappInfra) return _dappInfra;
    const infra = typeof getInfra === 'function' ? getInfra() : null;
    if (infra && typeof infra.createNativeDappBridge === 'function' && typeof infra.createDappOriginStore === 'function') {
      return (_dappInfra = infra);
    }
    const merged = {};
    ['dapp-native-bridge', 'dapp-storage', 'dapp-account-discovery'].forEach((name) => {
      const mod = safeRequire(`./infra/${name}.mjs`);
      if (mod) Object.assign(merged, mod);
    });
    _dappInfra = typeof merged.createNativeDappBridge === 'function' ? merged : null;
    return _dappInfra;
  }

  function nativeBridge() {
    if (!_dappBridge) {
      const infra = getDappInfra();
      if (!infra || typeof infra.createNativeDappBridge !== 'function') return null;
      _dappBridge = infra.createNativeDappBridge({ host: typeof window !== 'undefined' ? window : globalThis });
    }
    return _dappBridge;
  }

  /** DApp 通道编码器：只暴露 base64/base58 纯编解码，不含任何签名原语。 */
  function dappCodecs() {
    const infra = typeof getInfra === 'function' ? getInfra() : null;
    const source = (infra && infra.crypto) || getCrypto() || {};
    return {
      base64ToBytes: source.base64ToBytes,
      bytesToBase64: source.bytesToBase64,
      bytesToBase58: source.base58Encode,
      base58ToBytes: source.base58Decode
    };
  }

  function dappStorageRef() {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  }

  /** 连接记录仓库（storage 引用变化时重读：原生 WebView 重建 / 测试注入内存 storage）。 */
  function dappStore() {
    const infra = getDappInfra();
    const storage = dappStorageRef();
    if (!_dappStore || storage !== _lastDappStorageRef) {
      _lastDappStorageRef = storage;
      _dappStore = infra && typeof infra.createDappOriginStore === 'function'
        ? infra.createDappOriginStore({
          storage,
          connectedKey: DAPP_CONN_STORAGE_KEY,
          disconnectedKey: DAPP_DISCONN_STORAGE_KEY
        })
        : null;
      const loaded = _dappStore ? _dappStore.load() : { connected: [], disconnected: [] };
      const state = getDappDomain().createDappConnectionState(loaded);
      _dappSession.connectedOrigins = state.connected;
      _dappSession.disconnectedOrigins = state.disconnected;
    }
    return _dappStore;
  }

  const _dappSession = {
    chainFilter: 'ALL',
    activeEvmChainKey: 'eth',
    connectedOrigins: new Set(),
    disconnectedOrigins: new Set(),
    pendingApproval: null,
    boundPlugin: null,
    nativeOpen: false,
    currentUrl: '',
    currentOrigin: ''
  };
  let _dappBridgeQueue = Promise.resolve();
  let _launchingDApp = false;

  function getActiveDAppWalletId() {
    try {
      const st = typeof getState === 'function' ? getState() : null;
      const w = st && typeof st.getActiveWallet === 'function' ? st.getActiveWallet() : null;
      if (w && w.id) return String(w.id);
      if (st && st.activeWalletId) return String(st.activeWalletId);
    } catch (_) {}
    return '';
  }

  function syncDAppStorageSetsIfChanged() {
    dappStore();
  }

  function dappConnState() {
    return { connected: _dappSession.connectedOrigins, disconnected: _dappSession.disconnectedOrigins };
  }

  function applyDappConnState(next) {
    _dappSession.connectedOrigins = next.connected;
    _dappSession.disconnectedOrigins = next.disconnected;
    const store = dappStore();
    if (store) store.save({ connected: Array.from(next.connected), disconnected: Array.from(next.disconnected) });
  }

  function dappWalletId(override) {
    return override !== undefined ? String(override || '') : getActiveDAppWalletId();
  }

  function isDAppOriginConnected(origin, namespace, walletIdOverride) {
    syncDAppStorageSetsIfChanged();
    return getDappDomain().isOriginConnected(dappConnState(), dappWalletId(walletIdOverride), namespace, origin);
  }

  function isDAppOriginDisconnected(origin, namespace, walletIdOverride) {
    syncDAppStorageSetsIfChanged();
    return getDappDomain().isOriginDisconnected(dappConnState(), dappWalletId(walletIdOverride), namespace, origin);
  }

  function setDAppOriginConnection(origin, namespace, walletIdOverride, connect) {
    syncDAppStorageSetsIfChanged();
    const domain = getDappDomain();
    const key = domain.makeDappConnectionKey(dappWalletId(walletIdOverride), namespace, origin);
    if (!key) return;
    const state = dappConnState();
    applyDappConnState(connect ? domain.markOriginConnected(state, key) : domain.markOriginDisconnected(state, key));
    renderDAppConnectedSection();
  }

  function markDAppOriginConnected(origin, namespace, walletIdOverride) {
    setDAppOriginConnection(origin, namespace, walletIdOverride, true);
  }

  function markDAppOriginDisconnected(origin, namespace, walletIdOverride) {
    setDAppOriginConnection(origin, namespace, walletIdOverride, false);
  }

  function disconnectDAppOrigin(origin) {
    syncDAppStorageSetsIfChanged();
    const clean = String(origin || '').trim();
    const wid = getActiveDAppWalletId();
    if (!clean || !wid) return;
    applyDappConnState(getDappDomain().disconnectOriginEverywhere(dappConnState(), wid, clean));
    if (_dappSession.nativeOpen && _dappSession.currentOrigin === clean) {
      emitProviderEvents(getDappDomain().buildDisconnectEvents());
    }
    renderDAppCatalog();
    showToast(t('已断开 DApp 授权', 'DApp disconnected'));
  }

  function disconnectAllDAppOrigins() {
    syncDAppStorageSetsIfChanged();
    const wid = getActiveDAppWalletId();
    if (!wid) return;
    applyDappConnState(getDappDomain().disconnectWalletOrigins(dappConnState(), wid));
    emitProviderEvents(getDappDomain().buildDisconnectEvents());
    renderDAppCatalog();
    showToast(t('已断开全部 DApp 授权', 'All DApps disconnected'));
  }

  function clearDAppWalletConnections(walletId) {
    syncDAppStorageSetsIfChanged();
    const wid = String(walletId || '').trim();
    if (!wid) return;
    applyDappConnState(getDappDomain().clearWalletConnections(dappConnState(), wid));
    cancelPendingDAppApproval();
    renderDAppConnectedSection();
  }

  function emitProviderEvents(events) {
    const bridge = nativeBridge();
    if (!_dappSession.nativeOpen || !bridge || !bridge.available()) return;
    for (const [ns, name, payload] of events || []) bridge.emitProviderEvent(ns, name, payload);
  }

  function syncDAppSessionForWallet(nextWallet) {
    cancelPendingDAppApproval();
    _dappSession.activeEvmChainKey = 'eth';
    // 强制重读：切换钱包必须按新钱包的连接记录重新裁决。
    _dappStore = null;
    syncDAppStorageSetsIfChanged();

    const contracts = typeof getContracts === 'function' ? getContracts() : null;
    const domain = getDappDomain();
    const wid = nextWallet && nextWallet.id ? String(nextWallet.id) : getActiveDAppWalletId();
    const curOrigin = _dappSession.currentOrigin;
    const connected = curOrigin ? domain.connectedNamespacesFor(dappConnState(), wid, curOrigin) : [];
    emitProviderEvents(domain.buildAccountsChangedEvents({
      evmAddress: (nextWallet && contracts && typeof contracts.resolveWalletEvmSender === 'function'
        ? contracts.resolveWalletEvmSender(nextWallet)
        : '') || (nextWallet && (nextWallet.mpcEvmAddress || nextWallet.evmAddress)) || '',
      solAddress: (nextWallet && nextWallet.solAddress) || '',
      nearAccountId: (nextWallet && (nextWallet.nearNamedAccount || nextWallet.nearAddress)) || '',
      connectedNamespaces: connected
    }));
    renderDAppConnectedSection();
  }

  function renderDAppConnectedSection() {
    const sec = $('dapp-connected-section');
    if (!sec) return;
    syncDAppStorageSetsIfChanged();
    const connectedList = getDappDomain().listConnectedOrigins(_dappSession.connectedOrigins, getActiveDAppWalletId());
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const isEn = getState().lang === 'en';
    if (fw && typeof fw.mountDAppBookmarksPanel === 'function') {
      sec.classList.toggle('hidden', connectedList.length === 0);
      fw.mountDAppBookmarksPanel(sec, { mode: 'connected', connected: connectedList, isEn });
    } else {
      sec.classList.toggle('hidden', connectedList.length === 0);
      sec.innerHTML = connectedList
        .map((item) => `<div class="dapp-connected-item" data-origin="${escapeHtml(item.origin)}"><span>${escapeHtml(item.host)}</span><span>${escapeHtml(item.badges)}</span></div>`)
        .join('');
    }
  }

  function renderDAppCatalog() {
    renderDAppConnectedSection();
    const browserMod = getDAppBrowser();
    const filterEl = $('dapp-filter-bar');
    const listEl = $('dapp-catalog-list');
    if (!browserMod) return;

    const filter = _dappSession.chainFilter || 'ALL';
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const isEn = getState().lang === 'en';
    const domain = getDappDomain();

    if (filterEl && fw && typeof fw.mountDAppBookmarksPanel === 'function') {
      fw.mountDAppBookmarksPanel(filterEl, { mode: 'filters', chainFilter: filter, isEn });
    }
    if (listEl && fw && typeof fw.mountDAppBookmarksPanel === 'function') {
      const catalog = domain.filterDappCatalog(browserMod.DAPP_CATALOG, filter);
      fw.mountDAppBookmarksPanel(listEl, { mode: 'catalog', catalog, chainFilter: filter, isEn });
    }
  }

  function setDAppCatalogFilter(chainFilter) {
    _dappSession.chainFilter = chainFilter || 'ALL';
    renderDAppCatalog();
  }

  function openDAppBrowserSheet() {
    ensureDAppBridgeListeners();
    renderDAppCatalog();
    openSheet('sheet-dapp-browser');
  }

  /** 取消当前待审批请求（切换钱包 / 删除钱包 / 关闭浏览器）：解析为拒绝，绝不静默挂起。 */
  function cancelPendingDAppApproval() {
    const pending = _dappSession.pendingApproval;
    if (!pending || typeof pending.resolve !== 'function') return false;
    _dappSession.pendingApproval = null;
    pending.resolve(false);
    return true;
  }

  function renderDAppApproveSheet() {
    if (typeof document === 'undefined' || !$('sheet-dapp-approve')) return;
    const pending = _dappSession && _dappSession.pendingApproval;
    if (!pending || !pending.details) return;
    const details = pending.details;
    const approveSheet = $('sheet-dapp-approve');
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const approveBody = approveSheet && typeof approveSheet.querySelector === 'function' ? approveSheet.querySelector('.sheet-body') : null;
    if (fw && typeof fw.mountDAppApprovePanel === 'function' && approveBody) {
      fw.mountDAppApprovePanel(approveBody, {
        origin: details.origin || '--',
        chainLabel: details.chainLabel || details.namespace || '--',
        method: details.method || '--',
        account: details.account || '--',
        summary: details.summary || '--',
        isHighRisk: Boolean(details.isHighRisk),
        riskWarning: details.riskWarning || '',
        approving: false,
        isEn: getState().lang === 'en',
        onConfirm: confirmDAppApproval,
        onReject: rejectDAppApproval
      });
    } else {
      const textFields = {
        'dapp-approve-origin': details.origin || '--',
        'dapp-approve-chain': details.chainLabel || details.namespace || '--',
        'dapp-approve-method': details.method || '--',
        'dapp-approve-account': details.account || '--',
        'dapp-approve-detail': details.summary || '--'
      };
      Object.entries(textFields).forEach(([id, value]) => {
        const el = $(id);
        if (el) el.textContent = value;
      });
      const banner = $('dapp-approve-risk-banner');
      if (banner) {
        banner.textContent = details.riskWarning || '';
        banner.classList[details.riskWarning ? 'remove' : 'add']('hidden');
      }
    }
  }

  function requestDAppApprovalAsync(details) {
    return new Promise(async (resolve) => {
      cancelPendingDAppApproval();

      if (typeof document === 'undefined' || !$('sheet-dapp-approve')) {
        resolve(false);
        return;
      }

      const bridge = nativeBridge();
      if (_dappSession.nativeOpen && bridge) {
        await bridge.setOverlayVisible(false);
        if (!_dappSession.nativeOpen) return void resolve(false);
      }

      _dappSession.pendingApproval = {
        details,
        resolve: async (accepted) => {
          _dappSession.pendingApproval = null;
          const approveSheet = $('sheet-dapp-approve');
          if (approveSheet) {
            approveSheet.classList.remove('open');
            approveSheet.setAttribute('aria-hidden', 'true');
          }
          const backdrop = $('sheet-backdrop');
          const stillOpen = typeof document !== 'undefined' && document.querySelector('.bottom-sheet.open');
          if (backdrop && !stillOpen) backdrop.classList.remove('open');
          if (typeof syncSheetScrollLock === 'function') syncSheetScrollLock();
          if (!accepted && _dappSession.nativeOpen && bridge) {
            await bridge.setOverlayVisible(true);
          }
          resolve(Boolean(accepted));
        }
      };
      renderDAppApproveSheet();
      openSheet('sheet-dapp-approve');
    });
  }

  async function confirmDAppApproval() {
    const pending = _dappSession.pendingApproval;
    if (!pending || typeof pending.resolve !== 'function') return;
    const details = pending.details || {};
    if (details.requireSecondConfirm || details.method === 'eth_sign') {
      if (typeof showConfirmDialogAsync === 'function') {
        const confirmedBlind = await showConfirmDialogAsync(
          t(
            `此请求要求对原始摘要进行高危盲签（eth_sign），可能导致资产被盗：\n${String(details.summary || '')}\n\n仅在完全信任该应用时继续。`,
            `This request asks for high-risk blind signing (eth_sign), which can drain your assets:\n${String(details.summary || '')}\n\nContinue only if you fully trust this DApp.`
          ),
          {
            danger: true,
            title: t('⚠️ 高危盲签二次确认', '⚠️ High-Risk Blind Sign'),
            confirmText: t('确认盲签', 'Confirm Blind Sign'),
            cancelText: t('拒绝', 'Reject')
          }
        );
        if (!confirmedBlind) {
          rejectDAppApproval();
          return;
        }
      } else {
        rejectDAppApproval();
        return;
      }
    }
    if (_dappSession.pendingApproval === pending && typeof pending.resolve === 'function') {
      pending.resolve(true);
    }
  }

  function rejectDAppApproval() {
    if (cancelPendingDAppApproval()) return;
    const approveSheet = $('sheet-dapp-approve');
    if (approveSheet && approveSheet.classList.contains('open')) {
      approveSheet.classList.remove('open');
      approveSheet.setAttribute('aria-hidden', 'true');
    }
    const backdrop = $('sheet-backdrop');
    const stillOpen = typeof document !== 'undefined' && document.querySelector('.bottom-sheet.open');
    if (backdrop && !stillOpen) backdrop.classList.remove('open');
    if (typeof syncSheetScrollLock === 'function') syncSheetScrollLock();
    if (_dappSession.nativeOpen) {
      const bridge = nativeBridge();
      if (bridge) bridge.setOverlayVisible(true);
    }
  }

  async function verifyDAppSecurityAuthAsync(wallet, reasonText) {
    const bridge = nativeBridge();
    if (_dappSession.nativeOpen && bridge) {
      await bridge.setOverlayVisible(false);
    }
    try {
      return await verifySecurityAuthAsync(wallet, reasonText);
    } finally {
      if (_dappSession.nativeOpen && bridge && !$('sheet-dapp-approve')?.classList?.contains('open')) await bridge.setOverlayVisible(true);
    }
  }

  function handleIncomingNativeBridgePayload(rawEvent) {
    const run = () => _processNativeBridgePayload(rawEvent);
    _dappBridgeQueue = _dappBridgeQueue.then(run, run);
    return _dappBridgeQueue;
  }

  /** 当前 EVM 链配置 / 链表（策略在 Domain，本分片只取用）。 */
  function activeDappEvmChain() {
    const contracts = getContracts();
    return getDappDomain().resolveActiveEvmChain(contracts && contracts.EVM_CHAINS, _dappSession.activeEvmChainKey);
  }

  /**
   * WalletConnect 执行端口：签名实现全部来自 230 的 buildWcPorts（Chains 的 wc-signer），
   * 本函数只补两件旧分片必须的事：DApp 审批弹窗、EVM 交易用 auto 模式发送。
   */
  function buildDappWcPorts(wallet, trusted, invocation) {
    const built = buildWcPorts(wallet);
    const basePorts = (built && built.ports) || {};
    const contracts = getContracts();
    const walletRef = getDappDomain().toDappWalletRef(wallet);
    const accountFor = (ns) => (ns === 'evm' ? walletRef.evmAddress : (ns === 'solana' ? walletRef.solAddress : walletRef.nearAccountId));
    const ports = Object.assign({}, basePorts, {
      confirmRequest: async (plan) => {
        const browserMod = getDAppBrowser();
        const approval = plan && plan.kind === 'evm_transaction' && browserMod && typeof browserMod.decodeEvmApprovalCalldata === 'function'
          ? browserMod.decodeEvmApprovalCalldata(plan.data || '')
          : null;
        const details = getDappDomain().buildApprovalDetails({
          plan,
          origin: trusted.origin,
          method: invocation.method,
          account: accountFor(invocation.namespace),
          approval
        });
        const approved = await requestDAppApprovalAsync(details);
        if (!approved) return false;
        if (!(await verifyDAppSecurityAuthAsync(wallet, t('批准 DApp 请求', 'Approve DApp request')))) return false;
        if (contracts && typeof contracts.ensureWalletSigningKeysAsync === 'function') {
          await contracts.ensureWalletSigningKeysAsync(wallet).catch(() => {});
        }
        return true;
      },
      sendNearTransactions: async (plan) => {
        const raw = await basePorts.sendNearTransactions(plan);
        const toOutcome = (item, tx) => getDappDomain().buildNearFinalExecutionOutcome({
          accountId: walletRef.nearAccountId,
          receiverId: (tx && tx.receiverId) || '',
          rawOutcome: item
        });
        return Array.isArray(raw) ? raw.map((item, i) => toOutcome(item, plan.txs[i])) : toOutcome(raw, plan.txs[0]);
      },
      sendEvmTransaction: async (plan) => {
        const res = await contracts.sendEvmContractCall({
          wallet,
          mode: 'auto',
          chainKey: plan.chainKey,
          to: plan.to,
          data: plan.data,
          value: plan.valueWei,
          gasLimit: plan.gasLimit
        });
        return (res && res.txHash) || '';
      }
    });
    return { evmChains: (built && built.evmChains) || [], ports };
  }

  /** 签名类请求：授权裁决 → WalletConnect 执行路径（未授权 = 0 次签名）。 */
  async function _executeDappSigningRequest({ msg, trusted, wallet }) {
    const domain = getDappDomain();
    const walletId = wallet && wallet.id ? String(wallet.id) : '';
    const chainCfg = activeDappEvmChain();
    const invocation = domain.buildDappWcInvocation({
      request: msg,
      origin: trusted.origin,
      url: trusted.url,
      walletRef: domain.toDappWalletRef(wallet),
      walletId,
      connectedNamespaces: domain.connectedNamespacesFor(dappConnState(), walletId, trusted.origin),
      evmChains: domain.toEvmChainList((getContracts() || {}).EVM_CHAINS),
      evmChainId: Number(chainCfg && chainCfg.chainId) || 1,
      codecs: dappCodecs()
    });
    if (!invocation.ok) {
      throw domain.dappRpcError(invocation.error.code, invocation.error.message);
    }
    const wc = requireWcDomain('dappSigningRequest');
    const { evmChains, ports } = buildDappWcPorts(wallet, trusted, invocation);
    const outcome = await wc.runWcRequest({
      event: invocation.event,
      session: invocation.session,
      walletRef: invocation.walletRef,
      mappedWalletId: invocation.mappedWalletId,
      evmChains,
      ports
    });
    if (outcome.cancelled) {
      throw domain.dappRpcError(4001, 'User rejected the request.');
    }
    if (!outcome.ok) {
      throw domain.dappRpcError(outcome.error && outcome.error.code, (outcome.error && outcome.error.message) || 'DApp request failed');
    }
    return domain.adaptDappResult({
      namespace: invocation.namespace,
      method: invocation.method,
      result: outcome.result,
      codecs: dappCodecs()
    });
  }

  /** 只读请求：交给旧 dapp-browser 解析，但上下文已降权（无签名入口、无密钥字段）。 */
  async function _executeDappReadRequest({ msg, trusted, browserMod }) {
    const domain = getDappDomain();
    const st = getState();
    const wallet = st && st.getActiveWallet ? st.getActiveWallet() : null;
    const walletId = wallet && wallet.id ? String(wallet.id) : '';
    const ctx = domain.buildReadOnlyDappContext({
      contracts: getContracts(),
      codecs: dappCodecs(),
      wallet,
      origin: trusted.origin,
      url: trusted.url,
      title: msg.title || '',
      activeEvmChainKey: _dappSession.activeEvmChainKey,
      hooks: {
        isOriginConnected: (origin, ns) => isDAppOriginConnected(origin, ns, walletId),
        isOriginDisconnected: (origin, ns) => isDAppOriginDisconnected(origin, ns, walletId),
        markOriginConnected: (origin, ns) => markDAppOriginConnected(origin, ns, walletId),
        markOriginDisconnected: (origin, ns) => markDAppOriginDisconnected(origin, ns, walletId),
        setEvmChain: (key) => { _dappSession.activeEvmChainKey = key || 'eth'; },
        onSessionChainChanged: (chainHex) => {
          const bridge = nativeBridge();
          if (bridge) bridge.emitProviderEvent('evm', 'chainChanged', chainHex);
        },
        requestApprovalAsync: requestDAppApprovalAsync,
        hydrateNearNamedAccountAsync: () => hydrateNearNamedAccountForDAppAsync(wallet, getContracts(), st, 3500)
      }
    });
    return browserMod.handleDAppRpcRequest({ ...msg, origin: trusted.origin, url: trusted.url }, ctx);
  }

  async function _processNativeBridgePayload(rawEvent) {
    const domain = getDappDomain();
    const browserMod = getDAppBrowser();
    const bridge = nativeBridge();
    if (!domain || !browserMod) return;

    let msg = rawEvent && (rawEvent.payload !== undefined ? rawEvent.payload : rawEvent);
    if (typeof msg === 'string') {
      try { msg = JSON.parse(msg); } catch (_) { return; }
    }
    if (!msg || !msg.id) return;

    const st = getState();
    const wallet = st && st.getActiveWallet ? st.getActiveWallet() : null;

    // 来源必须是原生壳上报且同源；页面自报的 msg.origin 一律忽略。
    const trusted = domain.resolveTrustedDappOrigin({
      nativeOrigin: rawEvent && typeof rawEvent === 'object' ? rawEvent.nativeOrigin : '',
      nativeUrl: rawEvent && typeof rawEvent === 'object' ? rawEvent.nativeUrl : '',
      currentOrigin: _dappSession.currentOrigin,
      currentUrl: _dappSession.currentUrl,
      nativeOpen: _dappSession.nativeOpen,
      sanitize: (raw) => domain.sanitizeDappUrl(raw, { allowHttpLocalhost: isDappLocalDevHost() })
    });
    if (!trusted) {
      if (bridge) {
        await bridge.sendResponse({ id: msg.id, error: domain.serializeDappError(domain.dappRpcError(4100, 'Untrusted DApp origin')) });
      }
      return;
    }

    const cls = domain.classifyDappMethod(msg.namespace, msg.method);
    try {
      if (cls.kind === 'unsupported') {
        throw domain.dappRpcError(4200, `Unsupported ${String(msg.namespace || '').toUpperCase()} method: ${msg.method || ''}`);
      }
      const result = cls.kind === 'sign'
        ? await _executeDappSigningRequest({ msg, trusted, wallet })
        : await _executeDappReadRequest({ msg, trusted, browserMod });
      if (bridge) await bridge.sendResponse({ id: msg.id, result: result === undefined ? null : result });
    } catch (err) {
      if (bridge) await bridge.sendResponse({ id: msg.id, error: domain.serializeDappError(err) });
    } finally {
      if (_dappSession.nativeOpen && !$('sheet-dapp-approve')?.classList?.contains('open') && bridge) {
        await bridge.setOverlayVisible(true);
      }
    }
  }

  /** http 只在本地开发（回环页面）放行；生产壳里 location 不是回环就没有这个口子。 */
  function isDappLocalDevHost() {
    // 非浏览器环境（Node 测试 / file:// 壳）拿不到 hostname → 空字符串 → 回环判定为 false。
    const host = typeof location !== 'undefined' && location ? String(location.hostname || '') : '';
    return getDappDomain().isLoopbackHostname(host);
  }

  function ensureDAppBridgeListeners() {
    const bridge = nativeBridge();
    if (!bridge || !bridge.available()) return;
    // 原生壳插件实例变了（WebView 重建 / Capacitor 代理替换）必须重绑，否则事件永久丢失。
    const plugin = bridge.plugin();
    if (_dappSession.boundPlugin === plugin) return;
    _dappSession.boundPlugin = plugin;

    bridge.addListener('bridgeMessage', (ev) => {
      handleIncomingNativeBridgePayload(ev).catch(() => {});
    });
    bridge.addListener('pageChanged', (ev) => {
      if (!ev || !ev.url) return;
      const domain = getDappDomain();
      const next = domain.resolvePageChangedState({
        url: ev.url,
        sanitize: (raw) => domain.sanitizeDappUrl(raw, { allowHttpLocalhost: isDappLocalDevHost() })
      });
      _dappSession.currentUrl = next.currentUrl;
      _dappSession.currentOrigin = next.currentOrigin;
      if ($('dapp-url-input')) {
        $('dapp-url-input').value = ev.url;
      }
    });
    bridge.addListener('browserClosed', () => {
      _dappSession.nativeOpen = false;
      _dappSession.currentUrl = '';
      _dappSession.currentOrigin = '';
      cancelPendingDAppApproval();
    });
    const onNativeWcUri = (ev) => {
      const rawUri = typeof ev === 'string' ? ev : ((ev && (ev.uri || ev.url)) || '');
      if (!rawUri) return;
      if (typeof handleIncomingWcDeepLink === 'function') {
        handleIncomingWcDeepLink(rawUri, { fromNativeDAppBrowser: true }).catch(() => {});
      }
    };
    bridge.addListener('wcUri', onNativeWcUri);
    bridge.addListener('deepLink', onNativeWcUri);
  }

  function getDappAccountDiscovery() {
    if (_dappAccountDiscovery) return _dappAccountDiscovery;
    const infra = getDappInfra();
    if (!infra || typeof infra.createDappAccountDiscovery !== 'function') return null;
    _dappAccountDiscovery = infra.createDappAccountDiscovery({
      fetchImpl: typeof fetch === 'function' ? fetch : null,
      timeoutMs: 3500
    });
    return _dappAccountDiscovery;
  }

  async function hydrateNearNamedAccountForDAppAsync(wallet, contracts, st, timeoutMs = 3500) {
    if (!wallet) return '';
    const domain = getDappDomain();
    const existing = String(wallet.nearNamedAccount || '').trim().toLowerCase();
    if (existing) return existing;

    const cached = domain.pickCachedNearAccountName(wallet.discoveredNearAccounts);
    if (cached) {
      wallet.nearNamedAccount = cached.namedAccount;
      wallet.discoveredNearAccounts = cached.discovered;
      if (st && typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced();
      return cached.namedAccount;
    }

    if (!wallet.nearPublicKey && wallet.mnemonic && contracts && typeof contracts.ensureWalletSigningKeysAsync === 'function') {
      await contracts.ensureWalletSigningKeysAsync(wallet).catch(() => {});
    }
    const rawPk = String(wallet.nearPublicKey || '').trim();
    if (!rawPk) return '';
    const pk = rawPk.startsWith('ed25519:') ? rawPk : `ed25519:${rawPk}`;
    const wid = String(wallet.id || pk);

    const discovery = getDappAccountDiscovery();
    if (!discovery || discovery.isCoolingDown(wid)) return '';

    const sources = [() => discovery.fetchFastNearAccountIds(pk)];
    if (contracts && typeof contracts.discoverNearAccountsByPublicKeyAsync === 'function') {
      sources.push(() => contracts.discoverNearAccountsByPublicKeyAsync(pk));
    }
    const lists = await discovery.discover({ sources });
    const discovered = domain.mergeNearAccountLists(lists);
    if (discovered.length > 0) {
      wallet.nearNamedAccount = discovered[0];
      wallet.discoveredNearAccounts = discovered;
      wallet._nearAccountChecked = true;
      discovery.clear(wid);
      if (st && typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced();
      return discovered[0];
    }
    discovery.markEmpty(wid);
    return '';
  }

  async function launchDAppUrl(rawUrl) {
    const domain = getDappDomain();
    const browserMod = getDAppBrowser();
    const contracts = getContracts();
    const st = getState();
    const wallet = st && st.getActiveWallet ? st.getActiveWallet() : null;
    if (!domain || !browserMod) return;

    const safeUrl = domain.sanitizeDappUrl(rawUrl, { allowHttpLocalhost: isDappLocalDevHost() });
    if (!safeUrl) {
      showToast(t('仅支持安全的 https:// DApp 网址', 'Only valid https:// DApp URLs are allowed'));
      return;
    }
    if (_launchingDApp) return;
    _launchingDApp = true;
    try {
      ensureDAppBridgeListeners();
      if (wallet && !wallet.nearNamedAccount) {
        await hydrateNearNamedAccountForDAppAsync(wallet, contracts, st, 3500).catch(() => {});
      }
      if (wallet && contracts && typeof contracts.ensureWalletSigningKeysAsync === 'function') {
        await Promise.race([
          contracts.ensureWalletSigningKeysAsync(wallet).catch(() => {}),
          new Promise((resolve) => {
            const tm = setTimeout(resolve, 5000);
            if (tm && typeof tm.unref === 'function') tm.unref();
          })
        ]);
      }

      let originUrl = '';
      try {
        originUrl = new URL(safeUrl).origin;
        if (domain.isCatalogOrigin(safeUrl, browserMod.DAPP_CATALOG)) {
          // 目录内 DApp 首次打开自动授权（用户已从书签主动进入）；显式断开过的命名空间不重连。
          const autoNamespaces = wallet && wallet.nearNamedAccount ? ['evm', 'solana', 'near'] : ['evm', 'solana'];
          autoNamespaces.forEach((ns) => {
            if (!isDAppOriginDisconnected(originUrl, ns)) {
              markDAppOriginConnected(originUrl, ns);
            }
          });
        }
      } catch (_) {}

      const chainCfg = activeDappEvmChain();
      const evmAddress = wallet && contracts && contracts.resolveWalletEvmSender
        ? contracts.resolveWalletEvmSender(wallet)
        : (wallet && wallet.evmAddress) || '';
      const nearCreds = wallet && contracts && contracts.getWalletNearSignerCredentials
        ? contracts.getWalletNearSignerCredentials(wallet)
        : { accountId: (wallet && (wallet.nearNamedAccount || wallet.nearAddress)) || '', publicKeyStr: '' };
      const connectedNamespaces = ['evm', 'solana', 'near']
        .filter((ns) => originUrl && isDAppOriginConnected(originUrl, ns));

      // 注入脚本只带「已授权的地址」，未授权命名空间注入空串（页面拿不到任何地址）。
      const injectedScript = browserMod.buildInjectedProviderScript(domain.buildInjectedProviderConfig({
        authorizedOrigin: originUrl,
        evmAddress,
        solAddress: (wallet && wallet.solAddress) || '',
        nearAccountId: nearCreds.accountId || '',
        nearPublicKey: nearCreds.publicKeyStr || '',
        chainId: chainCfg && chainCfg.chainId,
        connectedNamespaces
      }));

      const bridge = nativeBridge();
      if (bridge && bridge.available()) {
        closeAllSheets();
        _dappSession.nativeOpen = true;
        _dappSession.currentUrl = safeUrl;
        _dappSession.currentOrigin = originUrl;
        try {
          await bridge.openUrl({ url: safeUrl, injectedScript });
        } catch (e) {
          _dappSession.nativeOpen = false;
          _dappSession.currentUrl = '';
          _dappSession.currentOrigin = '';
          showToast(toUserFriendlyError(e, '无法打开 DApp 浏览器', 'Failed to open DApp browser'));
        }
        return;
      }

      // Web PWA fallback when running outside native Capacitor shell
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(safeUrl, '_blank', 'noopener,noreferrer');
        showToast(t('已在新窗口打开（原生 App 内可自动注入多链钱包）', 'Opened in new tab (native App enables full wallet injection)'));
      }
    } finally {
      _launchingDApp = false;
    }
  }

  function openDAppFromInput() {
    const input = $('dapp-url-input');
    const raw = input ? input.value : '';
    launchDAppUrl(raw).catch(() => {});
  }
