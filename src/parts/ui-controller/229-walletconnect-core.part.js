  // ==================== WalletConnect v2 Core：Domain/Chains 薄接线 + 会话状态 ====================
  // Domain(wc-*.mjs)：配对/扫码归一/主题↔钱包映射/请求队列/权限裁决/计划对象；Chains(*/wc-signer.mjs)：真实签名。
  // 渲染唯一实现：src/app/components/WalletConnectPanel*.jsx（请求审批卡/会话列表/配对提示/状态胶囊）。
  // 本分片只保留 SDK 生命周期、会话钱包缓存、双语文案选择与「把视图模型推给 Preact」；私钥不经过这里。

  const DEFAULT_WC_PROJECT_ID = 'a1e691683a26f67375ef31ee654a1f49';
  const WC_TIMEOUT_MS = 12000;
  const WC_PROPOSAL_WAIT_MS = 18000;
  const WC_SESSION_WALLETS_STORAGE_KEY = 'near_ca_wc_session_wallets_v1';
  let _wcProposalWaitTimer = null;
  let _wcDomain = null;
  let _wcChains = null;
  let _wcBridgeWarned = false;

  /** Preact 侧唯一落笔入口（bundle 内模块发布到独立全局键）；缺桥只降级文案，绝不重建第二份渲染。 */
  function wcSheet() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const b = g ? g.__NEARCA_WC_SHEET__ : null;
    return b && typeof b.request === 'function' ? b : null;
  }

  function wcLang() {
    const st = getState();
    return st && st.lang === 'en' ? 'en' : 'zh';
  }

  /** 当前语言错误文案（toast 用）。 */
  function wcErrorText(err, fbZh, fbEn) {
    const sheet = wcSheet();
    return sheet && sheet.text ? sheet.text.describeError(err, wcLang(), fbZh, fbEn) : t(fbZh, fbEn);
  }

  function wcCodeErrorText(error) {
    const sheet = wcSheet();
    return sheet && sheet.text ? sheet.text.describeCodeError(error, wcLang()) : t('该请求已被拒绝', 'Request rejected');
  }

  /** 提示条/状态胶囊一律推双语对，语言切换由 Preact 的 `useLang()` 重绘。 */
  function setWcPairHint(zh = '', en = '', tone = '') {
    const sheet = wcSheet();
    const pair = zh && typeof zh === 'object' ? zh : { zh: String(zh || ''), en: String(en || '') };
    if (sheet && sheet.hint) sheet.hint({ zh: pair.zh, en: pair.en, tone: tone || '' });
  }

  function setWcPairHintError(err, fbZh, fbEn) {
    const sheet = wcSheet();
    const pair = sheet && sheet.text
      ? { zh: sheet.text.describeError(err, 'zh', fbZh, fbEn), en: sheet.text.describeError(err, 'en', fbZh, fbEn) }
      : { zh: t(fbZh, fbEn), en: t(fbZh, fbEn) };
    setWcPairHint(pair, '', 'error');
  }

  function updateWcStatusPill(zh, en, ok = false) {
    const sheet = wcSheet();
    const pair = zh && typeof zh === 'object' ? zh : { zh: String(zh || '--'), en: String(en || '--') };
    if (sheet && sheet.status) sheet.status({ zh: pair.zh, en: pair.en, ok: Boolean(ok) });
  }

  /** Domain/Chains 唯一实现：浏览器取 NearCAExecution.wcDomain/.wcChains，Node 旧测试 safeRequire 直连 ESM。 */
  function loadWcModules() {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridge = host && host.NearCAExecution ? host.NearCAExecution : null;
    const bridgedDomain = (bridge && bridge.wcDomain) || null;
    const bridgedChains = (bridge && bridge.wcChains) || null;
    if (bridgedDomain && bridgedChains) return { domain: bridgedDomain, chains: bridgedChains };
    const mergedDomain = {};
    ['wc-pairing', 'wc-session', 'wc-request'].forEach((name) => {
      const mod = safeRequire(`./domain/wallet/${name}.mjs`);
      if (mod) Object.assign(mergedDomain, mod);
    });
    const evm = safeRequire('./chains/evm/wc-signer.mjs');
    const solana = safeRequire('./chains/solana/wc-signer.mjs');
    const near = safeRequire('./chains/near/wc-signer.mjs');
    return {
      domain: bridgedDomain || (Object.keys(mergedDomain).length > 0 ? mergedDomain : null),
      chains: bridgedChains || ((evm || solana || near) ? { evm, solana, near } : null)
    };
  }

  function wcBridgeError(code, message) {
    if (!_wcBridgeWarned) {
      _wcBridgeWarned = true;
      console.warn('[legacy] WalletConnect Domain/Chains bridge unavailable (NearCAExecution.wcDomain/.wcChains)');
    }
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function requireWcDomain(feature) {
    // 桥可能比本分片晚就绪（浏览器先跑 framework bundle），未拿到时不缓存空值。
    if (!_wcDomain) _wcDomain = loadWcModules().domain;
    if (_wcDomain) return _wcDomain;
    const err = wcBridgeError('WC_DOMAIN_UNAVAILABLE', t('WalletConnect 模块不可用，请更新应用后重试', 'WalletConnect module unavailable; please update the app'));
    err.feature = feature;
    throw err;
  }

  function requireWcChains(feature) {
    if (!_wcChains) _wcChains = loadWcModules().chains;
    if (_wcChains && _wcChains.evm && _wcChains.solana && _wcChains.near) return _wcChains;
    const err = wcBridgeError('WC_CHAINS_UNAVAILABLE', t('WalletConnect 签名模块不可用，请更新应用后重试', 'WalletConnect signer unavailable; please update the app'));
    err.feature = feature;
    throw err;
  }

  function withTimeout(promise, ms, errMsg) {
    let timer = null;
    return Promise.race([
      Promise.resolve(promise).finally(() => { if (timer) { clearTimeout(timer); timer = null; } }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(errMsg || t('连接超时，请重试', 'Connection timed out. Please retry.'))), ms);
        if (timer && typeof timer.unref === 'function') timer.unref();
      })
    ]);
  }

  function clearWcProposalWaitTimer() {
    if (_wcProposalWaitTimer) {
      clearTimeout(_wcProposalWaitTimer);
      _wcProposalWaitTimer = null;
    }
  }

  function startWcProposalWaitTimer() {
    clearWcProposalWaitTimer();
    _wcProposalWaitTimer = setTimeout(() => {
      _wcProposalWaitTimer = null;
      const st = getState();
      if (st && st.wc && !st.wc.pendingProposal && $('sheet-walletconnect')?.classList?.contains('open')) {
        const zh = 'DApp 暂未响应，请刷新页面二维码后重试';
        const en = 'No response from DApp. Refresh the QR code and retry.';
        setWcPairHint(zh, en, 'error');
        showToast(t(zh, en));
      }
    }, WC_PROPOSAL_WAIT_MS);
    if (_wcProposalWaitTimer && typeof _wcProposalWaitTimer.unref === 'function') {
      _wcProposalWaitTimer.unref();
    }
  }

  /** 配对 URI 提取：唯一实现在 Domain（wc-pairing.mjs）。 */
  function extractWcPairingUri(rawInput) {
    return requireWcDomain('extractWcPairingUri').extractPairingUri(rawInput);
  }

  function isLegacyWcV1Uri(uri) {
    return requireWcDomain('isLegacyWcV1Uri').isLegacyPairingUri(uri);
  }

  function resolveWcMetadata() {
    let originUrl = '';
    try {
      if (typeof location !== 'undefined' && location.origin && /^https:\/\/[^/]+$/i.test(location.origin)) {
        const u = new URL(location.origin);
        if (u.hostname && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
          originUrl = u.origin;
        }
      }
    } catch (_) {}
    return {
      name: 'Nexus Wallet',
      description: 'Self-Custody Chain Abstraction Wallet',
      url: originUrl || 'https://near.org',
      icons: [
        'https://raw.githubusercontent.com/zhic49280-oss/near-ca-wallet/main/assets/nexus-logo-192.png',
        'https://raw.githubusercontent.com/zhic49280-oss/near-ca-wallet/main/assets/nexus-logo-512.png'
      ]
    };
  }

  async function teardownWcClient(client) {
    if (!client) return;
    try {
      const listeners = client._nexusListeners;
      if (listeners) {
        const offFn = typeof client.off === 'function'
          ? client.off.bind(client)
          : (typeof client.removeListener === 'function' ? client.removeListener.bind(client) : null);
        if (offFn) {
          if (listeners.proposal) offFn('session_proposal', listeners.proposal);
          if (listeners.request) offFn('session_request', listeners.request);
          if (listeners.delete) offFn('session_delete', listeners.delete);
        }
        const relayer = client.core && client.core.relayer;
        if (relayer && typeof relayer.off === 'function') {
          if (listeners.relayerDisconnect) relayer.off('relayer_disconnect', listeners.relayerDisconnect);
          if (listeners.relayerConnect) relayer.off('relayer_connect', listeners.relayerConnect);
        }
      }
      if (client.core && client.core.relayer && typeof client.core.relayer.transportClose === 'function') {
        await client.core.relayer.transportClose().catch(() => {});
      }
    } catch (_) {}
  }

  async function ensureWcRelayerConnected(client, timeoutMs = 6000) {
    const relayer = client && client.core && client.core.relayer;
    if (!relayer) return true;
    const isConnected = relayer.connected !== false &&
      (!relayer.provider || !relayer.provider.connection || relayer.provider.connection.connected !== false);
    if (isConnected) return true;
    const openFn = typeof relayer.restartTransport === 'function'
      ? relayer.restartTransport.bind(relayer)
      : (typeof relayer.transportOpen === 'function' ? relayer.transportOpen.bind(relayer) : null);
    if (!openFn) return true;
    await withTimeout(openFn(), timeoutMs, t('连接通道恢复超时', 'Connection recovery timed out'));
    return true;
  }

  async function reconnectWcRelayerIfNeeded() {
    const st = getState();
    if (!st || !st.wc || !st.wc.client) return false;
    try {
      await ensureWcRelayerConnected(st.wc.client, 6000);
      updateWcStatusPill('已就绪', 'Ready', true);
      return true;
    } catch (_) {
      const dead = st.wc.client;
      st.wc.client = null;
      st.wc.initProjectId = '';
      await teardownWcClient(dead);
      updateWcStatusPill('重新连接中...', 'Reconnecting...', false);
      try {
        await ensureWcReady();
        return true;
      } catch (_) {
        updateWcStatusPill('连接断开', 'Disconnected', false);
        return false;
      }
    }
  }

  function wcToBigInt(val) {
    const s = String(val ?? '').trim();
    if (!s || s === '0x' || s === '0X') return 0n;
    try {
      return BigInt(s);
    } catch (_) {
      return 0n;
    }
  }

  /**
   * 请求审批卡视图模型（只整形，不渲染）：原始方法/参数 + 会话链/对端名 + 旧层按 EVM_CHAINS
   * 算好的原生币金额与符号；文案与 calldata 高危解码在 `WalletConnectPanelText.jsx`。
   */
  function buildWcRequestVm() {
    const st = getState();
    const ev = st && st.wc ? st.wc.pendingRequest : null;
    if (!ev) return { empty: true };
    const req = (ev.params && ev.params.request) || {};
    const chainId = (ev.params && ev.params.chainId) || 'eip155:1';
    const client = st.wc.client;
    const sess = ev.topic && client && client.session && typeof client.session.get === 'function'
      ? client.session.get(ev.topic)
      : null;
    const peerMeta = sess && sess.peer && sess.peer.metadata ? sess.peer.metadata : null;
    const vm = {
      empty: false,
      id: ev.id,
      topic: ev.topic,
      method: req.method || '',
      params: req.params,
      chainId,
      dappName: (peerMeta && peerMeta.name) || '',
      approving: Boolean(_wcApprovingRequest),
      valueText: '',
      symbol: '',
      highRisk: false
    };
    if (req.method === 'eth_sendTransaction' && Array.isArray(req.params) && req.params[0]) {
      const contracts = getContracts();
      const tx = req.params[0];
      if (contracts && typeof contracts.fromBaseUnits === 'function') {
        vm.valueText = contracts.fromBaseUnits(wcToBigInt(tx.value).toString(), 18);
      }
      const cidNum = Number(String(chainId).split(':')[1] || 1);
      const entry = contracts && contracts.EVM_CHAINS
        ? Object.values(contracts.EVM_CHAINS).find((c) => c && c.chainId === cidNum)
        : null;
      vm.symbol = (entry && entry.symbol) || 'ETH';
    }
    const sheet = wcSheet();
    vm.highRisk = Boolean(sheet && sheet.text && sheet.text.buildRequestText(vm, 'zh').highRisk);
    return vm;
  }

  function renderWcCards() {
    const st = getState();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const pCard = $('wc-proposal-card');
    const p = st.wc.pendingProposal;
    if (pCard && fw && typeof fw.mountWcProposalPanel === 'function') {
      fw.mountWcProposalPanel(pCard, p
        ? { proposal: p, approving: Boolean(_wcApprovingProposal), isEn: st.lang === 'en', onApprove: approveWcProposal, onReject: rejectWcProposal }
        : { proposal: null, approving: false, isEn: st.lang === 'en' });
      pCard.classList.toggle('hidden', !p);
    }
    const sheet = wcSheet();
    if (sheet) {
      sheet.request(buildWcRequestVm());
      return;
    }
    const rCard = $('wc-request-card');
    if (rCard) rCard.classList.toggle('hidden', !st.wc.pendingRequest);
  }

  function renderWcSessions() {
    const listEl = $('wc-sessions-list');
    if (!listEl) return;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (!fw || typeof fw.mountWcSessionsPanel !== 'function') return;
    fw.mountWcSessionsPanel(listEl, { sessions: getActiveWalletWcSessions(), isEn: wcLang() === 'en' });
  }

  function loadPersistedWcSessionWallets() {
    try {
      if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
        const raw = localStorage.getItem(WC_SESSION_WALLETS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return requireWcDomain('loadPersistedWcSessionWallets').normalizeTopicWalletMap(parsed);
          }
        }
      }
    } catch (_) {}
    return {};
  }

  const _wcSessionWallets = loadPersistedWcSessionWallets();
  let _lastWcStorageRef = typeof localStorage !== 'undefined' ? localStorage : null;
  let _lastWcStorageRaw = (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function')
    ? (localStorage.getItem(WC_SESSION_WALLETS_STORAGE_KEY) || '')
    : '';

  function syncWcSessionWalletsCache() {
    if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function') return _wcSessionWallets;
    const raw = localStorage.getItem(WC_SESSION_WALLETS_STORAGE_KEY) || '';
    if (localStorage !== _lastWcStorageRef || raw !== _lastWcStorageRaw) {
      _lastWcStorageRef = localStorage;
      _lastWcStorageRaw = raw;
      for (const k of Object.keys(_wcSessionWallets)) delete _wcSessionWallets[k];
      Object.assign(_wcSessionWallets, loadPersistedWcSessionWallets());
    }
    return _wcSessionWallets;
  }

  function savePersistedWcSessionWallets() {
    try {
      if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
        const serialized = JSON.stringify(_wcSessionWallets);
        localStorage.setItem(WC_SESSION_WALLETS_STORAGE_KEY, serialized);
        _lastWcStorageRef = localStorage;
        _lastWcStorageRaw = serialized;
      }
    } catch (_) {}
  }

  function getWcWalletEvmLower(wallet) {
    if (!wallet) return '';
    const contracts = typeof getContracts === 'function' ? getContracts() : null;
    const addr = (contracts && typeof contracts.resolveWalletEvmSender === 'function'
      ? contracts.resolveWalletEvmSender(wallet)
      : '') || wallet.mpcEvmAddress || wallet.evmAddress || '';
    return String(addr).trim().toLowerCase();
  }

  /** 钱包视图（只有 id/地址/账户名，绝无密钥）：交给 Domain 做归属判定。 */
  function getWcWalletRef(wallet) {
    if (!wallet) return { walletId: '', evmAddress: '', solAddress: '', nearAccountId: '' };
    const contracts = typeof getContracts === 'function' ? getContracts() : null;
    const nearCreds = contracts && typeof contracts.getWalletNearSignerCredentials === 'function'
      ? contracts.getWalletNearSignerCredentials(wallet)
      : {};
    return {
      walletId: String(wallet.id || ''),
      evmAddress: getWcWalletEvmLower(wallet),
      solAddress: String(wallet.solAddress || '').trim(),
      nearAccountId: String((nearCreds && nearCreds.accountId) || wallet.nearNamedAccount || wallet.nearAddress || '').trim()
    };
  }

  function getActiveWalletWcSessions(walletOverride) {
    const st = getState();
    const wallet = walletOverride || (st && typeof st.getActiveWallet === 'function' ? st.getActiveWallet() : null);
    const client = st && st.wc ? st.wc.client : null;
    if (!client || typeof client.getActiveSessions !== 'function' || !wallet) return [];
    return requireWcDomain('getActiveWalletWcSessions').filterSessionsForWallet(
      client.getActiveSessions() || {},
      getWcWalletRef(wallet),
      syncWcSessionWalletsCache()
    );
  }

  async function cleanupWalletConnectForDeletedWalletAsync(wallet, deletedActive = false) {
    if (!wallet || !wallet.id) return;
    const wid = String(wallet.id);
    const st = getState();
    const client = st && st.wc ? st.wc.client : null;
    const domain = requireWcDomain('cleanupWalletConnectForDeletedWalletAsync');
    const mapping = syncWcSessionWalletsCache();

    const topicsToDisconnect = new Set(domain.collectWalletTopics({
      mapping,
      sessions: client && typeof client.getActiveSessions === 'function' ? (client.getActiveSessions() || {}) : {},
      walletRef: getWcWalletRef(wallet),
      walletId: wid
    }));

    for (const topic of topicsToDisconnect) delete _wcSessionWallets[topic];
    savePersistedWcSessionWallets();

    if (st && st.wc) {
      if (deletedActive && st.wc.pendingProposal) {
        const pendingP = st.wc.pendingProposal;
        st.wc.pendingProposal = null;
        if (client && typeof client.rejectSession === 'function') {
          await client.rejectSession({ id: pendingP.id, reason: { code: 5000, message: 'Wallet removed' } }).catch(() => {});
        }
      }
      if (client) {
        for (const topic of topicsToDisconnect) {
          if (typeof client._nexusDrainTopicRequests === 'function') {
            client._nexusDrainTopicRequests(topic);
          } else if (st.wc.pendingRequest && st.wc.pendingRequest.topic === topic) {
            st.wc.pendingRequest = null;
          }
        }
      } else if (st.wc.pendingRequest && topicsToDisconnect.has(st.wc.pendingRequest.topic)) {
        st.wc.pendingRequest = null;
      }
    }

    if (client && typeof client.disconnectSession === 'function' && topicsToDisconnect.size > 0) {
      const disconnectTasks = Array.from(topicsToDisconnect).map((topic) =>
        client.disconnectSession({ topic, reason: { code: 6000, message: 'Wallet removed' } }).catch(() => {})
      );
      await Promise.race([
        Promise.allSettled(disconnectTasks),
        new Promise((resolve) => setTimeout(resolve, 400))
      ]);
    }

    renderWcCards();
    renderWcSessions();
  }
