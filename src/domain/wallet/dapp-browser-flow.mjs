// Domain 层 · 内置 DApp 浏览器的会话、请求分发与审批编排（纯编排：无 DOM、无 localStorage、无私钥）。
// 安全红线：只接触地址级钱包视图（walletView / walletRef），永不接收私钥或助记词；
// 签名类请求经 buildDappWcInvocation 授权裁决 + 弹窗审批 + 设备安全验证，再走注入的 WC 签名端口（Chains）。
import {
  sanitizeDappUrl, resolveTrustedDappOrigin, resolveActiveEvmChain, toEvmChainList,
  resolvePageChangedState, buildInjectedProviderConfig, classifyDappMethod,
  buildDappWcInvocation, dappRpcError, serializeDappError
} from './dapp-policy.mjs';
import {
  createDappConnectionState, makeDappConnectionKey, markOriginConnected, markOriginDisconnected,
  disconnectOriginEverywhere, disconnectWalletOrigins, clearWalletConnections,
  isOriginConnected, isOriginDisconnected, connectedNamespacesFor,
  listConnectedOrigins, filterDappCatalog, isCatalogOrigin
} from './dapp-connections.mjs';
import { buildAccountsChangedEvents, buildDisconnectEvents, toDappWalletRef, buildApprovalDetails } from './dapp-context.mjs';
import { adaptDappResult, buildNearFinalExecutionOutcome } from './dapp-results.mjs';
import { pickCachedNearAccountName, mergeNearAccountLists } from './dapp-accounts.mjs';
import { runWcRequest } from './wc-request.mjs';

const SIGNING_KEY_HYDRATE_TIMEOUT_MS = 5000;

export function createDappBrowserSession() {
  return {
    chainFilter: 'ALL', activeEvmChainKey: 'eth',
    connectedOrigins: new Set(), disconnectedOrigins: new Set(),
    pendingApproval: null, boundPlugin: null, nativeOpen: false, currentUrl: '', currentOrigin: ''
  };
}

/** 创建内置 DApp 浏览器编排控制器（storage/bridge/discovery/signing/ui 均由调用方注入）。 */
export function createDappBrowserFlow(deps = {}) {
  const {
    session = createDappBrowserSession(),
    getWalletId = () => '', getWalletView = () => null, getOriginStore = () => null,
    getBridge = () => null, getAccountDiscovery = () => null, getCodecs = () => null,
    getEvmChains = () => null, getCatalog = () => [], isLocalDevHost = () => false,
    ensureBridgeListeners = () => {}, ensureSigningKeys = async () => {},
    discoverNearAccountsByPublicKey = null, onNearAccountHydrated = () => {},
    decodeEvmApprovalCalldata = () => null, buildSigningPorts = null, executeReadOnlyRpc = null,
    buildInjectedScript = null, verifySecurityAuth = async () => false,
    runWcRequestImpl = runWcRequest, ui = {}
  } = deps;
  let _bridgeQueue = Promise.resolve();
  let _launching = false;
  let _lastStoreRef = null;

  const callUi = (name, ...args) => (typeof ui[name] === 'function' ? ui[name](...args) : undefined);
  const sanitizeUrl = (raw) => sanitizeDappUrl(raw, { allowHttpLocalhost: Boolean(isLocalDevHost()) });
  const connState = () => ({ connected: session.connectedOrigins, disconnected: session.disconnectedOrigins });
  const walletIdOf = (override) => (override !== undefined ? String(override || '') : String(getWalletId() || ''));

  function syncStore({ forceReload = false } = {}) {
    const store = getOriginStore(forceReload);
    if (!store) return null;
    if (forceReload || store !== _lastStoreRef) {
      _lastStoreRef = store;
      const loaded = createDappConnectionState(store.load());
      session.connectedOrigins = loaded.connected;
      session.disconnectedOrigins = loaded.disconnected;
    }
    return store;
  }

  function applyConnState(next) {
    session.connectedOrigins = next.connected;
    session.disconnectedOrigins = next.disconnected;
    const store = getOriginStore(false);
    if (store) store.save({ connected: Array.from(next.connected), disconnected: Array.from(next.disconnected) });
  }

  function emitProviderEvents(events) {
    const bridge = getBridge();
    if (!session.nativeOpen || !bridge || !bridge.available()) return;
    for (const [ns, name, payload] of events || []) bridge.emitProviderEvent(ns, name, payload);
  }

  function isOriginConnectedForWallet(origin, namespace, walletIdOverride) {
    syncStore();
    return isOriginConnected(connState(), walletIdOf(walletIdOverride), namespace, origin);
  }
  function isOriginDisconnectedForWallet(origin, namespace, walletIdOverride) {
    syncStore();
    return isOriginDisconnected(connState(), walletIdOf(walletIdOverride), namespace, origin);
  }
  function setOriginConnection(origin, namespace, walletIdOverride, connect) {
    syncStore();
    const key = makeDappConnectionKey(walletIdOf(walletIdOverride), namespace, origin);
    if (!key) return;
    const state = connState();
    applyConnState(connect ? markOriginConnected(state, key) : markOriginDisconnected(state, key));
    callUi('renderConnectedSection');
  }
  function disconnectOrigin(origin) {
    syncStore();
    const clean = String(origin || '').trim(); const wid = walletIdOf();
    if (!clean || !wid) return;
    applyConnState(disconnectOriginEverywhere(connState(), wid, clean));
    if (session.nativeOpen && session.currentOrigin === clean) emitProviderEvents(buildDisconnectEvents());
    callUi('renderCatalog'); callUi('toast', '已断开 DApp 授权', 'DApp disconnected');
  }
  function disconnectAllOrigins() {
    syncStore();
    const wid = walletIdOf();
    if (!wid) return;
    applyConnState(disconnectWalletOrigins(connState(), wid));
    emitProviderEvents(buildDisconnectEvents());
    callUi('renderCatalog'); callUi('toast', '已断开全部 DApp 授权', 'All DApps disconnected');
  }
  function clearConnectionsForWallet(walletId) {
    syncStore();
    const wid = String(walletId || '').trim();
    if (!wid) return;
    applyConnState(clearWalletConnections(connState(), wid));
    cancelPendingApproval(); callUi('renderConnectedSection');
  }
  function getConnectedOriginsView() { syncStore(); return listConnectedOrigins(session.connectedOrigins, walletIdOf()); }
  function getCatalogView() {
    const filter = session.chainFilter || 'ALL';
    return { chainFilter: filter, catalog: filterDappCatalog(getCatalog(), filter) };
  }
  function setCatalogFilter(chainFilter) { session.chainFilter = chainFilter || 'ALL'; callUi('renderCatalog'); }

  function cancelPendingApproval() {
    const pending = session.pendingApproval;
    if (!pending || typeof pending.resolve !== 'function') return false;
    session.pendingApproval = null;
    pending.resolve(false);
    return true;
  }

  function requestApproval(details) {
    return new Promise(async (resolve) => {
      cancelPendingApproval();
      if (!callUi('hasApproveSheet')) { resolve(false); return; }
      const bridge = getBridge();
      if (session.nativeOpen && bridge) {
        await bridge.setOverlayVisible(false);
        if (!session.nativeOpen) return void resolve(false);
      }
      session.pendingApproval = {
        details,
        resolve: async (accepted) => {
          session.pendingApproval = null;
          callUi('closeApproveSheet');
          if (!accepted && session.nativeOpen && bridge) await bridge.setOverlayVisible(true);
          resolve(Boolean(accepted));
        }
      };
      callUi('renderApproveSheet', details);
      callUi('openApproveSheet');
    });
  }

  async function confirmApproval() {
    const pending = session.pendingApproval;
    if (!pending || typeof pending.resolve !== 'function') return;
    const details = pending.details || {};
    if (details.requireSecondConfirm || details.method === 'eth_sign') {
      const confirmedBlind = await callUi('confirmBlindSign', details);
      if (!confirmedBlind) { rejectApproval(); return; }
    }
    if (session.pendingApproval === pending) pending.resolve(true);
  }

  function rejectApproval() {
    if (cancelPendingApproval()) return;
    callUi('closeApproveSheet');
    if (session.nativeOpen) {
      const bridge = getBridge();
      if (bridge) bridge.setOverlayVisible(true);
    }
  }

  function syncForWallet(nextWalletView) {
    cancelPendingApproval();
    session.activeEvmChainKey = 'eth';
    syncStore({ forceReload: true });

    const wid = nextWalletView && nextWalletView.id ? String(nextWalletView.id) : walletIdOf();
    const curOrigin = session.currentOrigin;
    emitProviderEvents(buildAccountsChangedEvents({
      evmAddress: (nextWalletView && nextWalletView.evmAddress) || '',
      solAddress: (nextWalletView && nextWalletView.solAddress) || '',
      nearAccountId: (nextWalletView && (nextWalletView.nearNamedAccount || nextWalletView.nearAccountId)) || '',
      connectedNamespaces: curOrigin ? connectedNamespacesFor(connState(), wid, curOrigin) : []
    }));
    callUi('renderConnectedSection');
  }

  async function hydrateNearNamedAccount(walletSnapshot) {
    if (!walletSnapshot) return '';
    const existing = String(walletSnapshot.nearNamedAccount || '').trim().toLowerCase();
    if (existing) return existing;

    const cached = pickCachedNearAccountName(walletSnapshot.discoveredNearAccounts);
    if (cached) {
      onNearAccountHydrated({ namedAccount: cached.namedAccount, discovered: cached.discovered, checked: false });
      return cached.namedAccount;
    }

    let rawPk = String(walletSnapshot.nearPublicKey || '').trim();
    if (!rawPk && walletSnapshot.hasMnemonic) {
      await Promise.resolve(ensureSigningKeys()).catch(() => {});
      const refreshed = getWalletView();
      rawPk = String((refreshed && refreshed.nearPublicKey) || '').trim();
    }
    if (!rawPk) return '';
    const pk = rawPk.startsWith('ed25519:') ? rawPk : `ed25519:${rawPk}`;
    const wid = String(walletSnapshot.id || pk);

    const discovery = getAccountDiscovery();
    if (!discovery || discovery.isCoolingDown(wid)) return '';
    const sources = [() => discovery.fetchFastNearAccountIds(pk)];
    if (typeof discoverNearAccountsByPublicKey === 'function') sources.push(() => discoverNearAccountsByPublicKey(pk));
    const discovered = mergeNearAccountLists(await discovery.discover({ sources }));
    if (discovered.length > 0) {
      discovery.clear(wid);
      onNearAccountHydrated({ namedAccount: discovered[0], discovered, checked: true });
      return discovered[0];
    }
    discovery.markEmpty(wid);
    return '';
  }

  async function verifySecurityAuthWithOverlay() {
    const bridge = getBridge();
    if (session.nativeOpen && bridge) await bridge.setOverlayVisible(false);
    try {
      return Boolean(await verifySecurityAuth());
    } finally {
      if (session.nativeOpen && bridge && !callUi('isApproveSheetOpen')) await bridge.setOverlayVisible(true);
    }
  }

  async function executeSigningRequest({ msg, trusted, walletView }) {
    syncStore();
    const walletId = walletView && walletView.id ? String(walletView.id) : '';
    const walletRef = toDappWalletRef(walletView);
    const evmChainsRecord = getEvmChains();
    const chainCfg = resolveActiveEvmChain(evmChainsRecord, session.activeEvmChainKey);
    const codecs = getCodecs();
    const invocation = buildDappWcInvocation({
      request: msg, origin: trusted.origin, url: trusted.url, walletRef, walletId,
      connectedNamespaces: connectedNamespacesFor(connState(), walletId, trusted.origin),
      evmChains: toEvmChainList(evmChainsRecord),
      evmChainId: Number(chainCfg && chainCfg.chainId) || 1,
      codecs
    });
    if (!invocation.ok) throw dappRpcError(invocation.error.code, invocation.error.message);
    if (typeof buildSigningPorts !== 'function') throw dappRpcError(-32603, 'DApp signing ports unavailable');

    const accountFor = (ns) => (ns === 'evm' ? walletRef.evmAddress : (ns === 'solana' ? walletRef.solAddress : walletRef.nearAccountId));
    const confirmRequest = async (plan) => {
      const approval = plan && plan.kind === 'evm_transaction' ? decodeEvmApprovalCalldata(plan.data || '') : null;
      const details = buildApprovalDetails({
        plan, origin: trusted.origin, method: invocation.method,
        account: accountFor(invocation.namespace), approval
      });
      if (!(await requestApproval(details))) return false;
      if (!(await verifySecurityAuthWithOverlay())) return false;
      await Promise.resolve(ensureSigningKeys()).catch(() => {});
      return true;
    };
    const toNearOutcome = (item, tx) => buildNearFinalExecutionOutcome({
      accountId: walletRef.nearAccountId, receiverId: (tx && tx.receiverId) || '', rawOutcome: item
    });

    const { evmChains, ports } = buildSigningPorts({ trusted, invocation, confirmRequest, toNearOutcome });
    const outcome = await runWcRequestImpl({
      event: invocation.event, session: invocation.session, walletRef: invocation.walletRef,
      mappedWalletId: invocation.mappedWalletId, evmChains, ports
    });
    if (outcome.cancelled) throw dappRpcError(4001, 'User rejected the request.');
    if (!outcome.ok) throw dappRpcError(outcome.error && outcome.error.code, (outcome.error && outcome.error.message) || 'DApp request failed');
    return adaptDappResult({ namespace: invocation.namespace, method: invocation.method, result: outcome.result, codecs });
  }

  async function executeReadRequest({ msg, trusted, walletView }) {
    if (typeof executeReadOnlyRpc !== 'function') throw dappRpcError(-32603, 'DApp read handler unavailable');
    const walletId = walletView && walletView.id ? String(walletView.id) : '';
    const bridge = getBridge();
    return executeReadOnlyRpc({
      request: msg, origin: trusted.origin, url: trusted.url,
      title: msg.title || '', activeEvmChainKey: session.activeEvmChainKey,
      hooks: {
        isOriginConnected: (origin, ns) => isOriginConnectedForWallet(origin, ns, walletId),
        isOriginDisconnected: (origin, ns) => isOriginDisconnectedForWallet(origin, ns, walletId),
        markOriginConnected: (origin, ns) => setOriginConnection(origin, ns, walletId, true),
        markOriginDisconnected: (origin, ns) => setOriginConnection(origin, ns, walletId, false),
        setEvmChain: (key) => { session.activeEvmChainKey = key || 'eth'; },
        onSessionChainChanged: (chainHex) => { if (bridge) bridge.emitProviderEvent('evm', 'chainChanged', chainHex); },
        requestApprovalAsync: requestApproval,
        hydrateNearNamedAccountAsync: () => hydrateNearNamedAccount(getWalletView())
      }
    });
  }

  async function processBridgePayload(rawEvent) {
    const bridge = getBridge();
    let msg = rawEvent && (rawEvent.payload !== undefined ? rawEvent.payload : rawEvent);
    if (typeof msg === 'string') {
      try { msg = JSON.parse(msg); } catch (_) { return; }
    }
    if (!msg || !msg.id) return;

    const trusted = resolveTrustedDappOrigin({
      nativeOrigin: rawEvent && typeof rawEvent === 'object' ? rawEvent.nativeOrigin : '',
      nativeUrl: rawEvent && typeof rawEvent === 'object' ? rawEvent.nativeUrl : '',
      currentOrigin: session.currentOrigin, currentUrl: session.currentUrl,
      nativeOpen: session.nativeOpen, sanitize: sanitizeUrl
    });
    if (!trusted) {
      if (bridge) await bridge.sendResponse({ id: msg.id, error: serializeDappError(dappRpcError(4100, 'Untrusted DApp origin')) });
      return;
    }

    const cls = classifyDappMethod(msg.namespace, msg.method);
    const walletView = getWalletView();
    try {
      if (cls.kind === 'unsupported') {
        throw dappRpcError(4200, `Unsupported ${String(msg.namespace || '').toUpperCase()} method: ${msg.method || ''}`);
      }
      const result = cls.kind === 'sign'
        ? await executeSigningRequest({ msg, trusted, walletView })
        : await executeReadRequest({ msg, trusted, walletView });
      if (bridge) await bridge.sendResponse({ id: msg.id, result: result === undefined ? null : result });
    } catch (err) {
      if (bridge) await bridge.sendResponse({ id: msg.id, error: serializeDappError(err) });
    } finally {
      if (session.nativeOpen && !callUi('isApproveSheetOpen') && bridge) await bridge.setOverlayVisible(true);
    }
  }

  function handleIncomingBridgePayload(rawEvent) {
    const run = () => processBridgePayload(rawEvent);
    _bridgeQueue = _bridgeQueue.then(run, run);
    return _bridgeQueue;
  }

  function handlePageChanged(ev) {
    if (!ev || !ev.url) return;
    const next = resolvePageChangedState({ url: ev.url, sanitize: sanitizeUrl });
    session.currentUrl = next.currentUrl;
    session.currentOrigin = next.currentOrigin;
    callUi('setUrlInput', ev.url);
  }

  function handleBrowserClosed() {
    session.nativeOpen = false;
    session.currentUrl = '';
    session.currentOrigin = '';
    cancelPendingApproval();
  }

  async function launchUrl(rawUrl) {
    const safeUrl = sanitizeUrl(rawUrl);
    if (!safeUrl) {
      callUi('toast', '仅支持安全的 https:// DApp 网址', 'Only valid https:// DApp URLs are allowed');
      return false;
    }
    if (_launching) return false;
    _launching = true;
    callUi('onLaunchStateChange', true);
    try {
      ensureBridgeListeners();
      let walletView = getWalletView();
      if (walletView && !walletView.nearNamedAccount) await hydrateNearNamedAccount(walletView).catch(() => {});
      if (walletView) {
        await Promise.race([
          Promise.resolve(ensureSigningKeys()).catch(() => {}),
          new Promise((resolve) => {
            const tm = setTimeout(resolve, SIGNING_KEY_HYDRATE_TIMEOUT_MS);
            if (tm && typeof tm.unref === 'function') tm.unref();
          })
        ]);
      }
      walletView = getWalletView();

      let originUrl = '';
      try {
        originUrl = new URL(safeUrl).origin;
        if (isCatalogOrigin(safeUrl, getCatalog())) {
          const autoNamespaces = walletView && walletView.nearNamedAccount ? ['evm', 'solana', 'near'] : ['evm', 'solana'];
          autoNamespaces.forEach((ns) => {
            if (!isOriginDisconnectedForWallet(originUrl, ns)) setOriginConnection(originUrl, ns, undefined, true);
          });
        }
      } catch (_) {}

      const chainCfg = resolveActiveEvmChain(getEvmChains(), session.activeEvmChainKey);
      const connectedNamespaces = ['evm', 'solana', 'near'].filter((ns) => originUrl && isOriginConnectedForWallet(originUrl, ns));
      const cfg = buildInjectedProviderConfig({
        authorizedOrigin: originUrl,
        evmAddress: (walletView && walletView.evmAddress) || '',
        solAddress: (walletView && walletView.solAddress) || '',
        nearAccountId: (walletView && walletView.nearAccountId) || '',
        nearPublicKey: (walletView && walletView.nearPublicKey) || '',
        chainId: chainCfg && chainCfg.chainId,
        connectedNamespaces
      });
      const injectedScript = typeof buildInjectedScript === 'function' ? buildInjectedScript(cfg) : '';

      const bridge = getBridge();
      if (bridge && bridge.available()) {
        callUi('closeAllSheets');
        session.nativeOpen = true;
        session.currentUrl = safeUrl;
        session.currentOrigin = originUrl;
        try {
          await bridge.openUrl({ url: safeUrl, injectedScript });
          return true;
        } catch (err) {
          session.nativeOpen = false;
          session.currentUrl = '';
          session.currentOrigin = '';
          callUi('toastError', err, '无法打开 DApp 浏览器', 'Failed to open DApp browser');
          return false;
        }
      }

      callUi('openWebFallback', safeUrl);
      return true;
    } finally {
      _launching = false;
      callUi('onLaunchStateChange', false);
    }
  }

  return {
    session, isOriginConnected: isOriginConnectedForWallet, isOriginDisconnected: isOriginDisconnectedForWallet,
    setOriginConnection, disconnectOrigin, disconnectAllOrigins, clearWalletConnections: clearConnectionsForWallet,
    getConnectedOriginsView, getCatalogView, setCatalogFilter, cancelPendingApproval,
    requestApproval, confirmApproval, rejectApproval, syncForWallet, hydrateNearNamedAccount,
    handleIncomingBridgePayload, handlePageChanged, handleBrowserClosed, launchUrl
  };
}
