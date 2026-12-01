  // ==================== WalletConnect v2 Init, Pairing & 请求编排（Domain → Chains） ====================
  // 请求处理流程：Domain.authorizeRequest（本地权限裁决，不通过即本地拒绝）→ Domain.planRequest（计划对象）
  //   → Chains wc-signer（真实签名）→ 只把签名 / txHash 回给 DApp。
  // 本分片不读私钥：wallet 直接交给 Chains 的签名函数，返回值只有签名 / 交易哈希。

  let _wcInitPromise = null;
  let _wcInitProjectId = '';
  let _wcApprovingProposal = false;
  let _wcApprovingRequest = false;

  function formatWcError(err, fbZh, fbEn) {
    const raw = String((err && err.message) || err || '');
    if (/already exists|pairing already exists/i.test(raw)) {
      return t('该配对链接已使用或已过期，请刷新二维码重试', 'Pairing link already used or expired. Refresh the QR code and retry.');
    }
    if (/expired|ttl/i.test(raw)) {
      return t('配对链接或请求已过期，请刷新二维码重试', 'Pairing link or request expired. Refresh the QR code and retry.');
    }
    if (/timed out|timeout|websocket|relayer|transport|socket/i.test(raw)) {
      return t('连接通道超时或不稳定，请检查网络后重试', 'Connection timed out or unstable. Check your network and retry.');
    }
    return toUserFriendlyError(err, fbZh, fbEn);
  }

  /** WalletConnect 规范错误码 → 双语文案（码由 Domain/Chains 给出，文案只在 UI 生成）。 */
  function formatWcCodeError(error) {
    const code = Number(error && error.code);
    const raw = String((error && error.message) || '');
    if (code === 4001) {
      if (/blind/i.test(raw)) return t('已取消盲签请求', 'Blind signing cancelled');
      return t('已在钱包中取消该请求', 'Request rejected in wallet');
    }
    if (code === 4100) {
      if (/chain/i.test(raw)) return t('该网络未在 DApp 会话中授权，请断开后重新连接并授权', 'This network is not approved for the session. Reconnect and approve again.');
      if (/method/i.test(raw)) return t('该操作未在 DApp 会话中授权，请断开后重新连接并授权', 'This method is not approved for the session. Reconnect and approve again.');
      if (/unknown|disconnected|did not approve/i.test(raw)) return t('DApp 会话已失效，请断开后重新连接', 'The DApp session is no longer valid. Disconnect and reconnect.');
      return t('当前钱包与该 DApp 会话绑定的账户不一致，请切换回原钱包或断开重连', 'Active wallet account mismatch. Switch back or reconnect.');
    }
    if (code === 4200) return t('该 DApp 请求了钱包不支持的方法', 'The DApp requested a method this wallet does not support');
    if (code === 4902) return t('DApp 请求的网络不受支持', 'The requested network is not supported');
    if (code === -32602) return t('DApp 请求参数无效，已拒绝执行', 'Invalid DApp request parameters; request rejected');
    return formatWcError(error, '签名失败', 'Sign failed');
  }

  async function ensureWcReady() {
    const st = getState();
    const domain = requireWcDomain('ensureWcReady');
    const projectId = (st.wc.projectId || DEFAULT_WC_PROJECT_ID).trim();
    st.wc.projectId = projectId;
    if (!projectId) {
      updateWcStatusPill(t('未配置 ID', 'No ID'), false);
      return null;
    }
    if (st.wc.client && st.wc.initProjectId === projectId) {
      try {
        await ensureWcRelayerConnected(st.wc.client, 6000);
        updateWcStatusPill(t('已就绪', 'Ready'), true);
        return st.wc.client;
      } catch (_) {
        const deadClient = st.wc.client;
        st.wc.client = null;
        st.wc.initProjectId = '';
        await teardownWcClient(deadClient);
      }
    }
    if (st.wc.client && st.wc.initProjectId !== projectId) {
      const prevClient = st.wc.client;
      st.wc.client = null;
      st.wc.initProjectId = '';
      st.wc.pendingProposal = null;
      st.wc.pendingRequest = null;
      await teardownWcClient(prevClient);
    }
    if (_wcInitPromise && _wcInitProjectId === projectId) {
      return _wcInitPromise;
    }
    const initTask = (async () => {
      let sdk = (typeof window !== 'undefined' && window.PearlWalletConnect) || (typeof globalThis !== 'undefined' && globalThis.PearlWalletConnect);
      if ((!sdk || !sdk.Core || !sdk.Web3Wallet) && typeof document !== 'undefined') {
        updateWcStatusPill(t('加载组件...', 'Loading...'), false);
        await loadScriptOnce('walletconnect.umd.min.js?v=7.15', WC_TIMEOUT_MS);
        sdk = (typeof window !== 'undefined' && window.PearlWalletConnect) || (typeof globalThis !== 'undefined' && globalThis.PearlWalletConnect);
      }
      if (!sdk || !sdk.Core || !sdk.Web3Wallet) {
        throw new Error(t('WalletConnect SDK 未加载', 'WalletConnect SDK unavailable'));
      }
      updateWcStatusPill(t('连接中...', 'Connecting...'), false);
      const core = new sdk.Core({ projectId });
      let client;
      try {
        client = await withTimeout(
          sdk.Web3Wallet.init({ core, metadata: resolveWcMetadata() }),
          WC_TIMEOUT_MS,
          t('连接服务初始化超时，请检查网络后重试', 'Connection service timed out. Check network and retry.')
        );
      } catch (err) {
        await teardownWcClient({ core });
        updateWcStatusPill(t('连接超时', 'Init timeout'), false);
        throw err;
      }

      // 请求队列（纯状态机）唯一实现在 Domain：pending 永远等于队首。
      const requestQueue = domain.createRequestQueue();
      const onSessionProposal = (proposal) => {
        clearWcProposalWaitTimer();
        setWcPairHint('');
        st.wc.pendingProposal = proposal;
        renderWcCards();
        openSheet('sheet-walletconnect');
      };
      const onSessionRequest = (event) => {
        requestQueue.push(event);
        st.wc.pendingRequest = requestQueue.pending;
        renderWcCards();
        openSheet('sheet-walletconnect');
      };
      const drainTopicRequests = (topic) => {
        if (!topic) return;
        requestQueue.drainTopic(topic);
        st.wc.pendingRequest = requestQueue.pending;
        renderWcCards();
      };
      const onSessionDelete = (ev) => {
        if (ev && ev.topic) {
          drainTopicRequests(ev.topic);
          syncWcSessionWalletsCache();
          if (_wcSessionWallets[ev.topic]) {
            delete _wcSessionWallets[ev.topic];
            savePersistedWcSessionWallets();
          }
        }
        renderWcSessions();
        renderHeaderAndHero();
      };
      client.on('session_proposal', onSessionProposal);
      client.on('session_request', onSessionRequest);
      client._nexusShiftNextRequest = () => {
        requestQueue.shift();
        st.wc.pendingRequest = requestQueue.pending;
        renderWcCards();
      };
      client._nexusDrainTopicRequests = drainTopicRequests;
      client._nexusClearAllPendingRequests = () => {
        requestQueue.clear();
        st.wc.pendingRequest = null;
        st.wc.pendingProposal = null;
        renderWcCards();
      };
      client._nexusListeners = {
        proposal: onSessionProposal,
        request: onSessionRequest,
        delete: onSessionDelete
      };
      if (client.core && client.core.relayer && typeof client.core.relayer.on === 'function') {
        const onRelayerDisconnect = () => updateWcStatusPill(t('连接断开', 'Disconnected'), false);
        const onRelayerConnect = () => updateWcStatusPill(t('已就绪', 'Ready'), true);
        client.core.relayer.on('relayer_disconnect', onRelayerDisconnect);
        client.core.relayer.on('relayer_connect', onRelayerConnect);
        client._nexusListeners.relayerDisconnect = onRelayerDisconnect;
        client._nexusListeners.relayerConnect = onRelayerConnect;
      }
      client.on('session_delete', onSessionDelete);

      st.wc.client = client;
      st.wc.initProjectId = projectId;
      syncWcSessionWalletsCache();
      const liveTopics = new Set(Object.keys((typeof client.getActiveSessions === 'function' ? client.getActiveSessions() : null) || {}));
      const pruned = domain.pruneTopicWalletMap(_wcSessionWallets, liveTopics);
      for (const mappedTopic of pruned.removedTopics) delete _wcSessionWallets[mappedTopic];
      if (pruned.removedTopics.length > 0) savePersistedWcSessionWallets();
      updateWcStatusPill(t('已就绪', 'Ready'), true);
      renderWcSessions();
      renderHeaderAndHero();
      return client;
    })();
    _wcInitProjectId = projectId;
    _wcInitPromise = initTask.finally(() => {
      if (_wcInitPromise === initTask || _wcInitProjectId === projectId) {
        _wcInitPromise = null;
        _wcInitProjectId = '';
      }
    });
    return _wcInitPromise;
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
    const advDrawer = $('wc-advanced-drawer');
    if (advDrawer) advDrawer.classList.add('hidden');
    renderWcCards();
    renderWcSessions();
    openSheet('sheet-walletconnect');
    try {
      await ensureWcReady();
    } catch (e) {
      updateWcStatusPill(t('初始化失败', 'Init error'), false);
      setWcPairHint(formatWcError(e, '连接初始化失败，请重试', 'Init failed. Please retry.'), 'error');
    }
  }

  async function saveWalletConnectProjectId() {
    const st = getState();
    const val = ($('wc-project-id-input')?.value || '').trim();
    const saveBtn = typeof document !== 'undefined' ? document.querySelector('#wc-advanced-drawer .btn-secondary') : null;
    const prevTxt = saveBtn ? saveBtn.textContent : '';
    if (val && val.length < 16) {
      showToast(t('请输入有效的 Project ID', 'Enter a valid Project ID'));
      return;
    }
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = t('连接中...', 'Saving...');
    }
    try {
      if (!val) {
        st.wc.projectId = DEFAULT_WC_PROJECT_ID;
        if (typeof localStorage !== 'undefined') localStorage.removeItem('near_ca_wc_project_id');
        await withTimeout(ensureWcReady(), 15000, t('连接超时，请重试', 'Connection timed out. Please retry.'));
        $('wc-advanced-drawer')?.classList.add('hidden');
        showToast(t('✅ 已恢复内置默认 Project ID', '✅ Restored built-in Project ID'));
      } else {
        st.wc.projectId = val;
        if (typeof localStorage !== 'undefined') localStorage.setItem('near_ca_wc_project_id', val);
        await withTimeout(ensureWcReady(), 15000, t('连接超时，请重试', 'Connection timed out. Please retry.'));
        $('wc-advanced-drawer')?.classList.add('hidden');
        showToast(t('✅ WalletConnect 已就绪', '✅ WalletConnect ready'));
      }
    } catch (e) {
      showToast(formatWcError(e, '连接失败', 'Connection failed'));
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        if (prevTxt) saveBtn.textContent = prevTxt;
      }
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
      const msg = t('请输入有效的 wc: 链接', 'Paste a valid wc: URI');
      setWcPairHint(msg, 'error');
      showToast(msg);
      return false;
    }
    if (isLegacyWcV1Uri(uri)) {
      const msg = t('不支持旧版配对链接，请刷新 DApp 页面重新生成二维码', 'Unsupported legacy pairing link. Refresh the DApp and generate a new QR code.');
      setWcPairHint(msg, 'error');
      showToast(msg);
      return false;
    }
    if ($('wc-uri-input')) $('wc-uri-input').value = uri;
    if (!st.wc.projectId) st.wc.projectId = DEFAULT_WC_PROJECT_ID;
    clearWcProposalWaitTimer();
    const btn = $('btn-wc-pair');
    const prevTxt = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = t('连接中...', 'Pairing...');
    }
    setWcPairHint(t('正在连接配对通道...', 'Connecting pairing channel...'), 'pending');
    try {
      const client = await withTimeout(ensureWcReady(), 15000, t('连接服务初始化超时，请重试', 'Connection service timed out. Please retry.'));
      if (!client) throw new Error(t('WalletConnect 服务未就绪', 'WalletConnect service unavailable'));
      await withTimeout(
        client.core.pairing.pair({ uri }),
        WC_TIMEOUT_MS,
        t('配对请求超时，请检查网络或刷新二维码重试', 'Pairing request timed out. Check network or refresh QR code.')
      );
      if (!st.wc.pendingProposal) {
        startWcProposalWaitTimer();
        setWcPairHint(t('已发起配对，正在等待 DApp 授权请求...', 'Pairing sent, waiting for DApp approval request...'), 'pending');
      }
      showToast(t('已发起配对，等待 DApp 请求...', 'Pairing sent...'));
      return true;
    } catch (e) {
      clearWcProposalWaitTimer();
      const msg = formatWcError(e, '配对失败，请刷新二维码重试', 'Pairing failed. Refresh QR code and retry.');
      setWcPairHint(msg, 'error');
      showToast(msg);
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
    if (typeof _dappSession !== 'undefined' && _dappSession && _dappSession.nativeOpen && !st.wc.pendingRequest) {
      if (typeof closeAllSheets === 'function') closeAllSheets();
      if (typeof setNativeBrowserOverlayVisible === 'function') {
        setNativeBrowserOverlayVisible(true).catch(() => {});
      }
    }
  }

  async function approveWcProposal() {
    if (_wcApprovingProposal) return;
    const st = getState();
    const contracts = getContracts();
    const p = st.wc.pendingProposal;
    const client = st.wc.client;
    const wallet = st.getActiveWallet();
    if (!p || !client || !wallet) return;
    clearWcProposalWaitTimer();
    setWcPairHint('');
    _wcApprovingProposal = true;
    const fwLoading = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fwLoading && typeof fwLoading.mountWcProposalPanel === 'function') {
      renderWcCards();
    }
    const approveBtn = (!fwLoading || typeof fwLoading.mountWcProposalPanel !== 'function') && typeof document !== 'undefined'
      ? document.querySelector('#wc-proposal-card .btn-primary')
      : null;
    const prevBtnTxt = approveBtn ? approveBtn.textContent : '';
    if (approveBtn) {
      approveBtn.disabled = true;
      approveBtn.textContent = t('授权中...', 'Approving...');
    }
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

      const approvedSess = await withTimeout(
        client.approveSession({ id: p.id, namespaces }),
        WC_TIMEOUT_MS,
        t('批准连接超时，请重试', 'Session approval timed out. Please retry.')
      );
      if (approvedSess && approvedSess.topic) {
        syncWcSessionWalletsCache();
        _wcSessionWallets[approvedSess.topic] = wallet.id;
        savePersistedWcSessionWallets();
      }
      st.wc.pendingProposal = null;
      renderWcCards();
      renderWcSessions();
      renderHeaderAndHero();
      showToast(t('✅ 已批准 DApp 连接', '✅ DApp approved'));
      returnToDAppOverlayIfPending();
    } catch (e) {
      showToast(formatWcError(e, '批准失败', 'Approve failed'));
    } finally {
      _wcApprovingProposal = false;
      if (fwLoading && typeof fwLoading.mountWcProposalPanel === 'function' && st.wc.pendingProposal) {
        renderWcCards();
      }
      if (approveBtn) {
        approveBtn.disabled = false;
        if (prevBtnTxt) approveBtn.textContent = prevBtnTxt;
      }
    }
  }

  async function rejectWcProposal() {
    if (_wcApprovingProposal) return;
    clearWcProposalWaitTimer();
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

  function parseHexBigInt(val) {
    const s = String(val ?? '').trim();
    if (!s || s === '0x' || s === '0X') return 0n;
    try {
      return BigInt(s);
    } catch (_) {
      return 0n;
    }
  }

  /**
   * 组合根：把 Domain 计划对象接到 Chains 签名器上。
   * 端口里只把 wallet 直接交给 Chains，返回给 Domain 的只有签名 / 交易哈希。
   */
  function buildWcPorts(wallet) {
    const contracts = getContracts();
    const chains = requireWcChains('approveWcRequest');
    const evmChains = Object.entries(contracts.EVM_CHAINS || {}).map(([key, cfg]) => ({
      key,
      chainId: cfg && cfg.chainId,
      symbol: cfg && cfg.symbol
    }));
    const nearCreds = () => (typeof contracts.getWalletNearSignerCredentials === 'function'
      ? contracts.getWalletNearSignerCredentials(wallet)
      : {});
    const requestMpc = (args) => contracts.requestNearMpcChainSignature({ wallet, ...args });
    const loadEthers = async () => {
      const ethersLib = await ensureEthersLoaded();
      if (!ethersLib) throw new Error(t('EVM 签名库不可用', 'EVM signer unavailable'));
      return ethersLib;
    };
    return {
      evmChains,
      ports: {
        validateBalance: (plan) => {
          if (typeof contracts.validateSufficientChainBalance !== 'function') return;
          contracts.validateSufficientChainBalance({
            wallet,
            chain: plan.chainKey,
            tokenSymbol: plan.symbol || 'ETH',
            amount: Number(plan.valueNative),
            isNative: true,
            allowZeroAmount: true
          });
        },
        confirmRequest: async () => {
          if (!(await verifySecurityAuthAsync(wallet, t('批准 WalletConnect DApp 请求', 'Approve WalletConnect request')))) return false;
          await contracts.ensureWalletSigningKeysAsync(wallet);
          return true;
        },
        confirm: (plan) => showConfirmDialogAsync(
          t(
            `此请求要求对原始十六进制摘要进行盲签（eth_sign），可能导致资产被盗：\n${String(plan.message || '')}\n\n仅在完全信任该应用时继续。`,
            `This request asks for raw blind signing (eth_sign), which can drain your assets:\n${String(plan.message || '')}\n\nContinue only if you fully trust this DApp.`
          ),
          {
            danger: true,
            title: t('⚠️ 高危盲签确认', '⚠️ High-Risk Blind Sign'),
            confirmText: t('确认盲签', 'Confirm Blind Sign'),
            cancelText: t('拒绝', 'Reject')
          }
        ),
        signEvmMessage: async (plan) => (await chains.evm.signWcPersonalMessage({
          ethers: await loadEthers(),
          wallet,
          message: plan.message,
          requestMpcSignature: requestMpc
        })).signature,
        signEvmTypedData: async (plan) => (await chains.evm.signWcTypedData({
          ethers: await loadEthers(),
          wallet,
          domain: plan.domain,
          types: plan.types,
          value: plan.value,
          requestMpcSignature: requestMpc
        })).signature,
        sendEvmTransaction: async (plan) => {
          const txRes = await contracts.sendEvmContractCall({
            wallet,
            mode: 'mpc',
            chainKey: plan.chainKey,
            to: plan.to,
            data: plan.data,
            value: plan.valueWei,
            gasLimit: plan.gasLimit
          });
          return txRes.txHash;
        },
        recordActivity: (plan, txHash) => {
          if (!txHash || typeof recordWalletActivity !== 'function') return;
          const sym = plan.symbol || 'ETH';
          recordWalletActivity(wallet, {
            type: 'send', symbol: sym, chain: plan.chainKey, amount: Number(plan.valueNative),
            to: plan.to || '', txHash, title: `WalletConnect · ${sym}`
          });
        },
        switchEvmChain: (plan) => {
          const supported = Object.values(contracts.EVM_CHAINS || {}).some((c) => c && c.chainId === plan.targetChainIdNum);
          if (!supported) {
            const err = new Error(t(`不支持切换到网络 chainId: ${plan.targetChainId}`, `Unsupported target chainId: ${plan.targetChainId}`));
            err.code = 4902;
            throw err;
          }
          return null;
        },
        signSolanaMessage: (plan) => chains.solana.signWcSolanaMessage({
          wallet,
          message: plan.message,
          requestMpcSignature: requestMpc
        }),
        signSolanaTransaction: (plan) => chains.solana.signWcSolanaTransaction({
          wallet,
          base64Tx: plan.base64Tx,
          requestMpcSignature: requestMpc
        }),
        sendSolanaTransaction: (plan) => chains.solana.sendWcSolanaTransaction({
          wallet,
          base64Tx: plan.base64Tx,
          requestMpcSignature: requestMpc,
          runRpc: (method, params, timeoutMs) => callSolanaRpc(method, params, timeoutMs)
        }),
        signSolanaTransactions: (plan) => chains.solana.signWcSolanaTransactions({
          wallet,
          base64Txs: plan.base64Txs,
          requestMpcSignature: requestMpc
        }),
        signNearMessage: (plan) => chains.near.signWcNearMessage({
          wallet,
          message: plan.message,
          recipient: plan.recipient,
          nonce: plan.nonce,
          callbackUrl: plan.callbackUrl,
          signerCredentials: nearCreds()
        }),
        sendNearTransactions: async (plan) => {
          const creds = nearCreds();
          const outcomes = [];
          for (const txItem of plan.txs) {
            const batchRes = await contracts.signAndSendNearActionsBatch({
              accountId: creds.accountId,
              publicKeyStr: creds.publicKeyStr,
              privateKeyStr: creds.privateKeyStr,
              receiverId: String((txItem && txItem.receiverId) || ''),
              actions: Array.isArray(txItem && txItem.actions) ? txItem.actions : [],
              wallet
            });
            outcomes.push((batchRes && (batchRes.outcome || batchRes.result)) || batchRes);
          }
          return plan.single ? outcomes[0] : outcomes;
        }
      }
    };
  }

  async function approveWcRequest() {
    if (_wcApprovingRequest) return;
    const st = getState();
    const domain = requireWcDomain('approveWcRequest');
    const ev = st.wc.pendingRequest;
    const client = st.wc.client;
    const wallet = st.getActiveWallet();
    if (!ev || !client || !wallet) return;

    const mapping = syncWcSessionWalletsCache();
    const session = ev.topic && client.session && typeof client.session.get === 'function'
      ? client.session.get(ev.topic)
      : null;
    const walletRef = getWcWalletRef(wallet);
    const mappedWalletId = ev.topic ? (mapping[ev.topic] || '') : '';

    // 本地权限裁决：未授权会话 / 未批准链 / 未授权账户 / 不支持方法 → 直接回错误码，0 次签名调用。
    const authorized = domain.authorizeRequest({ session, event: ev, walletRef, mappedWalletId });
    if (!authorized.ok) {
      showToast(formatWcCodeError(authorized.error));
      await withTimeout(client.respondSessionRequest({
        topic: ev.topic,
        response: { id: ev.id, jsonrpc: '2.0', error: { code: authorized.error.code, message: authorized.error.message } }
      }), WC_TIMEOUT_MS, 'Timeout').catch(() => {});
      if (typeof client._nexusShiftNextRequest === 'function') client._nexusShiftNextRequest();
      else { st.wc.pendingRequest = null; renderWcCards(); }
      return;
    }

    _wcApprovingRequest = true;
    const approveBtn = typeof document !== 'undefined' ? ($('btn-wc-request-approve') || document.querySelector('#wc-request-card .btn-primary')) : null;
    const rejectBtn = typeof document !== 'undefined' ? ($('btn-wc-request-reject') || document.querySelector('#wc-request-card .btn-secondary')) : null;
    const prevBtnText = approveBtn ? approveBtn.textContent : '';
    if (approveBtn) {
      approveBtn.disabled = true;
      approveBtn.textContent = t('处理中...', 'Signing...');
    }
    if (rejectBtn) {
      rejectBtn.disabled = true;
    }
    try {
      const { evmChains, ports } = buildWcPorts(wallet);
      const outcome = await domain.runWcRequest({ event: ev, session, walletRef, mappedWalletId, evmChains, ports });
      if (outcome.cancelled) {
        // 设备原生验证被取消：不发响应，请求保持待处理（可重试批准或拒绝）。
        showToast(t('安全验证未通过，可重试批准或点击拒绝', 'Security verification cancelled. Retry approval or reject.'));
        return;
      }
      if (outcome.ok) {
        await withTimeout(
          client.respondSessionRequest({ topic: ev.topic, response: { id: ev.id, jsonrpc: '2.0', result: outcome.result } }),
          WC_TIMEOUT_MS,
          t('响应签名结果超时，请重试', 'Response timed out. Please retry.')
        );
        showToast(t('✅ 签名已完成', '✅ Signed'));
      } else {
        await withTimeout(client.respondSessionRequest({
          topic: ev.topic,
          response: { id: ev.id, jsonrpc: '2.0', error: { code: outcome.error.code, message: outcome.error.message } }
        }), 5000, 'Timeout').catch(() => {});
        showToast(formatWcCodeError(outcome.error));
      }
      if (typeof client._nexusShiftNextRequest === 'function') client._nexusShiftNextRequest();
      else { st.wc.pendingRequest = null; renderWcCards(); }
    } catch (e) {
      if (client && ev && ev.topic) {
        await withTimeout(client.respondSessionRequest({
          topic: ev.topic,
          response: { id: ev.id, jsonrpc: '2.0', error: { code: Number(e && e.code) || 4001, message: (e && e.message) || 'Execution failed' } }
        }), 5000, 'Timeout').catch(() => {});
      }
      if (client && typeof client._nexusShiftNextRequest === 'function') client._nexusShiftNextRequest();
      else { st.wc.pendingRequest = null; renderWcCards(); }
      showToast(formatWcError(e, '签名失败', 'Sign failed'));
    } finally {
      _wcApprovingRequest = false;
      if (approveBtn) {
        approveBtn.disabled = false;
        if (prevBtnText) approveBtn.textContent = prevBtnText;
      }
      if (rejectBtn) {
        rejectBtn.disabled = false;
      }
      if (st.wc.pendingRequest) renderWcCards();
    }
  }

  async function rejectWcRequest() {
    if (_wcApprovingRequest) return;
    const st = getState();
    const ev = st.wc.pendingRequest;
    const client = st.wc.client;
    if (ev && client) {
      try {
        await client.respondSessionRequest({
          topic: ev.topic,
          response: { id: ev.id, jsonrpc: '2.0', error: { code: 4001, message: 'User rejected' } }
        });
      } catch (_) {}
    }
    if (client && typeof client._nexusShiftNextRequest === 'function') client._nexusShiftNextRequest();
    else { st.wc.pendingRequest = null; renderWcCards(); }
  }

  async function disconnectWcSession(topic) {
    const st = getState();
    const client = st.wc.client;
    if (!client) return;
    try { await client.disconnectSession({ topic, reason: { code: 6000, message: 'Disconnected' } }); } catch (_) {}
    syncWcSessionWalletsCache();
    if (topic && _wcSessionWallets[topic]) {
      delete _wcSessionWallets[topic];
      savePersistedWcSessionWallets();
    }
    if (typeof client._nexusDrainTopicRequests === 'function') {
      client._nexusDrainTopicRequests(topic);
    } else if (st.wc.pendingRequest && st.wc.pendingRequest.topic === topic) {
      st.wc.pendingRequest = null;
      renderWcCards();
    }
    renderWcSessions();
    renderHeaderAndHero();
    showToast(t('已断开 DApp 连接', 'Disconnected'));
  }

  async function ensureJsQrLoaded() {
    const existing = (typeof window !== 'undefined' && window.jsQR) || (typeof globalThis !== 'undefined' && globalThis.jsQR);
    if (existing) return existing;
    if (typeof document !== 'undefined' && typeof loadScriptOnce === 'function') {
      await loadScriptOnce('src/jsqr-lazy.js?v=7.15').catch(() => false);
      return (typeof window !== 'undefined' && window.jsQR) || (typeof globalThis !== 'undefined' && globalThis.jsQR) || null;
    }
    return null;
  }
