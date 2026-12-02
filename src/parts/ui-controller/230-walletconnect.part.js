  // ==================== WalletConnect v2 Init, Pairing & 请求编排（Domain → Chains） ====================
  // 请求处理流程：Domain.authorizeRequest（本地权限裁决，不通过即本地拒绝）→ Domain.planRequest（计划对象）
  //   → Chains wc-ports（真实签名/提交）→ 只把签名 / txHash 回给 DApp。
  // SDK 生命周期在 src/infra/walletconnect/，端口在 src/chains/*/wc-ports.mjs；本片不读私钥。

  let _wcApprovingProposal = false;
  let _wcApprovingRequest = false;

  /** SDK 生命周期（Infra 唯一实现）：本片只负责取 projectId 再交给生命周期。 */
  async function ensureWcReady() {
    const st = getState();
    const projectId = (st.wc.projectId || DEFAULT_WC_PROJECT_ID).trim();
    st.wc.projectId = projectId;
    return wcLifecycle().ensure(projectId);
  }

  function toggleWcAdvancedSettings() {
    $('wc-advanced-drawer')?.classList.toggle('hidden');
  }

  async function openWalletConnectSheet() {
    const st = getState();
    const activePid = (st.wc.projectId || DEFAULT_WC_PROJECT_ID).trim();
    st.wc.projectId = activePid;
    if ($('wc-project-id-input')) $('wc-project-id-input').value = activePid === DEFAULT_WC_PROJECT_ID ? '' : activePid;
    if ($('wc-uri-input')) $('wc-uri-input').value = '';
    setWcPairHint('');
    $('wc-advanced-drawer')?.classList.add('hidden');
    renderWcCards();
    renderWcSessions();
    openSheet('sheet-walletconnect');
    try {
      await ensureWcReady();
    } catch (e) {
      updateWcStatusPill('初始化失败', 'Init error', false);
      setWcPairHintError(e, '连接初始化失败，请重试', 'Init failed. Please retry.');
    }
  }

  async function saveWalletConnectProjectId() {
    const st = getState();
    const val = ($('wc-project-id-input')?.value || '').trim();
    const saveBtn = typeof document !== 'undefined' ? document.querySelector('#wc-advanced-drawer .btn-secondary') : null;
    if (val && val.length < 16) {
      showToast(t('请输入有效的 Project ID', 'Enter a valid Project ID'));
      return;
    }
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = t('连接中...', 'Saving...');
    }
    try {
      // 恢复默认 = 清掉自定义 projectId；保存 = 落 localStorage。两条路径只差 id 与 toast 文案。
      st.wc.projectId = val || DEFAULT_WC_PROJECT_ID;
      if (typeof localStorage !== 'undefined') {
        if (val) localStorage.setItem('near_ca_wc_project_id', val);
        else localStorage.removeItem('near_ca_wc_project_id');
      }
      await withWcTimeout(ensureWcReady(), 15000, t('连接超时，请重试', 'Connection timed out. Please retry.'));
      $('wc-advanced-drawer')?.classList.add('hidden');
      showToast(val
        ? t('✅ WalletConnect 已就绪', '✅ WalletConnect ready')
        : t('✅ 已恢复内置默认 Project ID', '✅ Restored built-in Project ID'));
    } catch (e) {
      showToast(wcErrorText(e, '连接失败', 'Connection failed'));
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  async function pasteToWcUri() {
    try {
      const text = await navigator.clipboard.readText();
      if ($('wc-uri-input') && text) $('wc-uri-input').value = text.trim();
    } catch (_) {
      showToast(t('请手动粘贴', 'Please paste manually'));
    }
  }

  async function pairWalletConnectUri(overrideUri) {
    const st = getState();
    const rawInput = overrideUri !== undefined ? String(overrideUri || '') : ($('wc-uri-input')?.value || '');
    const uri = extractWcPairingUri(rawInput);
    if (!uri) {
      setWcPairHint('请输入有效的 wc: 链接', 'Paste a valid wc: URI', 'error');
      showToast(t('请输入有效的 wc: 链接', 'Paste a valid wc: URI'));
      return false;
    }
    if (isLegacyWcV1Uri(uri)) {
      const zh = '不支持旧版配对链接，请刷新 DApp 页面重新生成二维码';
      const en = 'Unsupported legacy pairing link. Refresh the DApp and generate a new QR code.';
      setWcPairHint(zh, en, 'error');
      showToast(t(zh, en));
      return false;
    }
    if ($('wc-uri-input')) $('wc-uri-input').value = uri;
    if (!st.wc.projectId) st.wc.projectId = DEFAULT_WC_PROJECT_ID;
    wcLifecycle().clearProposalTimer();
    const btn = $('btn-wc-pair');
    const prevTxt = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = t('连接中...', 'Pairing...');
    }
    setWcPairHint('正在连接配对通道...', 'Connecting pairing channel...', 'pending');
    try {
      const client = await withWcTimeout(ensureWcReady(), 15000, t('连接服务初始化超时，请重试', 'Connection service timed out. Please retry.'));
      if (!client) throw new Error(t('WalletConnect 服务未就绪', 'WalletConnect service unavailable'));
      await withWcTimeout(
        client.core.pairing.pair({ uri }),
        WC_TIMEOUT_MS,
        t('配对请求超时，请检查网络或刷新二维码重试', 'Pairing request timed out. Check network or refresh QR code.')
      );
      if (!st.wc.pendingProposal) {
        wcLifecycle().startProposalTimer();
        setWcPairHint('已发起配对，正在等待 DApp 授权请求...', 'Pairing sent, waiting for DApp approval request...', 'pending');
      }
      showToast(t('已发起配对，等待 DApp 请求...', 'Pairing sent...'));
      return true;
    } catch (e) {
      wcLifecycle().clearProposalTimer();
      setWcPairHintError(e, '配对失败，请刷新二维码重试', 'Pairing failed. Refresh QR code and retry.');
      showToast(wcErrorText(e, '配对失败，请刷新二维码重试', 'Pairing failed. Refresh QR code and retry.'));
      return false;
    } finally {
      if (btn) {
        btn.disabled = false;
        if (prevTxt) btn.textContent = prevTxt;
      }
    }
  }

  async function handleIncomingWcDeepLink(rawUri, opts = {}) {
    const uri = extractWcPairingUri(rawUri);
    if (!uri) return false;
    const st = getState();
    if (opts && opts.fromNativeDAppBrowser) {
      if (st && st.wc) st.wc._returnToDAppOnProposalDone = true;
      if (typeof setNativeBrowserOverlayVisible === 'function') {
        await setNativeBrowserOverlayVisible(false).catch(() => {});
      }
    }
    renderWcCards();
    renderWcSessions();
    openSheet('sheet-walletconnect');
    if ($('wc-uri-input')) $('wc-uri-input').value = uri;
    return pairWalletConnectUri(uri);
  }

  function returnToDAppOverlayIfPending() {
    const st = getState();
    if (!st || !st.wc || !st.wc._returnToDAppOnProposalDone) return;
    st.wc._returnToDAppOnProposalDone = false;
    const nativeDappOpen = typeof _dappSession !== 'undefined' && _dappSession && _dappSession.nativeOpen;
    if (!nativeDappOpen || st.wc.pendingRequest) return;
    if (typeof closeAllSheets === 'function') closeAllSheets();
    if (typeof setNativeBrowserOverlayVisible === 'function') setNativeBrowserOverlayVisible(true).catch(() => {});
  }

  async function approveWcProposal() {
    if (_wcApprovingProposal) return;
    const st = getState();
    const contracts = getContracts();
    const p = st.wc.pendingProposal;
    const client = st.wc.client;
    const wallet = st.getActiveWallet();
    if (!p || !client || !wallet) return;
    wcLifecycle().clearProposalTimer();
    setWcPairHint('');
    _wcApprovingProposal = true;
    // 按钮禁用/loading 由 Preact 读视图模型的 approving 字段，旧层不再碰 DOM。
    renderWcCards();
    try {
      if (!(await verifySecurityAuthAsync(wallet, t('授权 WalletConnect 连接', 'Authorize WalletConnect')))) return;
      await contracts.ensureWalletSigningKeysAsync(wallet);
      // 命名空间计划唯一实现在 Domain（链无关，只吃地址，不吃密钥）。
      const supportedEvmChainIds = Object.values(contracts.EVM_CHAINS || {}).map((c) => `eip155:${c.chainId}`);
      const namespaces = requireWcDomain('approveWcProposal').planProposalNamespaces({
        proposal: p,
        walletRef: getWcWalletRef(wallet),
        supportedEvmChainIds
      });

      const approvedSess = await withWcTimeout(
        client.approveSession({ id: p.id, namespaces }),
        WC_TIMEOUT_MS,
        t('批准连接超时，请重试', 'Session approval timed out. Please retry.')
      );
      if (approvedSess && approvedSess.topic) wcSessionOps().bindSessionWallet(approvedSess.topic, wallet.id);
      st.wc.pendingProposal = null;
      renderWcCards();
      renderWcSessions();
      renderHeaderAndHero();
      showToast(t('✅ 已批准 DApp 连接', '✅ DApp approved'));
      returnToDAppOverlayIfPending();
    } catch (e) {
      showToast(wcErrorText(e, '批准失败', 'Approve failed'));
    } finally {
      _wcApprovingProposal = false;
      renderWcCards();
    }
  }

  async function rejectWcProposal() {
    if (_wcApprovingProposal) return;
    wcLifecycle().clearProposalTimer();
    setWcPairHint('');
    const st = getState();
    const p = st.wc.pendingProposal;
    if (p && st.wc.client) {
      try { await st.wc.client.rejectSession({ id: p.id, reason: { code: 5000, message: 'User rejected' } }); } catch (_) {}
    }
    st.wc.pendingProposal = null;
    renderWcCards();
    returnToDAppOverlayIfPending();
  }

  /**
   * 组合根：把 Domain 计划对象接到 Chains 端口上。
   * 端口里只把 wallet 直接交给 Chains，返回给 Domain 的只有签名 / 交易哈希；旧层只注入设备验证、确认弹窗与活动记录。
   * 端口工厂唯一实现在各链 wc-ports.mjs（浏览器走 NearCAExecution.wcChainPorts，Node 走 safeRequire）。
   */
  function buildWcPorts(wallet) {
    const contracts = getContracts();
    const chains = requireWcChains('approveWcRequest');
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = (host && host.NearCAExecution && host.NearCAExecution.wcChainPorts) || {};
    const factories = {
      evm: bridged.evm || safeRequire('./chains/evm/wc-ports.mjs'),
      solana: bridged.solana || safeRequire('./chains/solana/wc-ports.mjs'),
      near: bridged.near || safeRequire('./chains/near/wc-ports.mjs')
    };
    if (!factories.evm || !factories.solana || !factories.near) {
      const err = new Error(t('WalletConnect 签名端口不可用，请更新应用后重试', 'WalletConnect signer ports unavailable; please update the app'));
      err.code = 'WC_CHAINS_UNAVAILABLE';
      throw err;
    }
    const evmChains = Object.entries(contracts.EVM_CHAINS || {}).map(([key, cfg]) => ({ key, chainId: cfg && cfg.chainId, symbol: cfg && cfg.symbol }));
    const deps = {
      wallet,
      chains,
      contracts,
      translate: t,
      loadEthers: async () => {
        const lib = await ensureEthersLoaded();
        if (!lib) throw new Error(t('EVM 签名库不可用', 'EVM signer unavailable'));
        return lib;
      },
      ensureSigningKeys: (w) => contracts.ensureWalletSigningKeysAsync(w),
      confirmSecurity: (w, reason) => verifySecurityAuthAsync(w, reason),
      confirmBlind: (message, opts) => showConfirmDialogAsync(message, opts),
      recordActivity: (w, entry) => recordWalletActivity(w, entry),
      requestMpc: (args) => contracts.requestNearMpcChainSignature({ wallet, ...args }),
      runSolanaRpc: (method, params, timeoutMs) => callSolanaRpc(method, params, timeoutMs),
      rpcPost: (payload, timeoutMs) => contracts.nearRpcPostAsync(payload, timeoutMs)
    };
    return {
      evmChains,
      ports: {
        ...factories.evm.createEvmWcPorts(deps),
        ...factories.solana.createSolanaWcPorts(deps),
        ...factories.near.createNearWcPorts(deps)
      }
    };
  }

  /** 请求生命周期唯一实现在 Domain（wc-request-flow.mjs）：本片只注入 Chains 端口工厂、文案与忙碌态。 */
  let _wcRequestFlow = null;
  function wcRequestFlow() {
    if (!_wcRequestFlow) {
      _wcRequestFlow = requireWcDomain('wcRequestFlow').createWcRequestFlow({
        getState,
        getClient: () => {
          const st = getState();
          return st && st.wc ? st.wc.client : null;
        },
        getWallet: () => getState().getActiveWallet(),
        getWalletRef: getWcWalletRef,
        getSessionWallets: wcSessionStore,
        buildPorts: (wallet) => buildWcPorts(wallet),
        timeout: withWcTimeout,
        timeoutMs: WC_TIMEOUT_MS,
        lang: wcLang,
        messages: {
          cancelled: ['安全验证未通过，可重试批准或点击拒绝', 'Security verification cancelled. Retry approval or reject.'],
          signed: ['✅ 签名已完成', '✅ Signed'],
          respondTimeout: ['响应签名结果超时，请重试', 'Response timed out. Please retry.']
        },
        ui: {
          renderCards: renderWcCards,
          toastText: (pair) => showToast(t(pair.zh, pair.en)),
          toastCode: (error) => showToast(wcCodeErrorText(error)),
          toastError: (err) => showToast(wcErrorText(err, '签名失败', 'Sign failed'))
        }
      });
    }
    return _wcRequestFlow;
  }

  /** 两个按钮的禁用与「处理中...」由 Preact 读视图模型 approving 字段，旧层不再碰 DOM。 */
  function setWcRequestBusy(busy) {
    _wcApprovingRequest = Boolean(busy);
    renderWcCards();
  }

  async function approveWcRequest() {
    if (_wcApprovingRequest) return;
    return wcRequestFlow().approveRequest({ setBusy: setWcRequestBusy });
  }

  async function rejectWcRequest() {
    if (_wcApprovingRequest) return;
    return wcRequestFlow().rejectRequest();
  }

  /** 会话断开（Domain 唯一实现）：断开会话 + 清映射 + 排空排队请求 + toast。 */
  async function disconnectWcSession(topic) {
    return wcSessionOps().disconnectSession(topic);
  }

  /** 二维码解码库懒加载（Infra 唯一实现）。 */
  async function ensureJsQrLoaded() {
    return getWcInfra().loadWcQrModule({ scriptUrl: 'src/jsqr-lazy.js?v=7.26', loadScript: loadScriptOnce, globalObj: WC_HOST });
  }
