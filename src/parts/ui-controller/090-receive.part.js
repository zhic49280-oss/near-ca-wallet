  // ==================== Unified Receive Sheet ====================

  // 这一片只剩「收款视图模型 + QTC 地址编排 + 复制/切网事件」：
  // - 网络选项/QTC 过期判定 → src/domain/wallet/receive-addresses.mjs（经框架出口）；
  // - 渲染唯一实现是 src/app/components/SendReceivePanels.jsx 的 applyReceiveSheet
  //   （`#receive-network-pills`、`#receive-addr-value` 是 PanelSlot；`#receive-addr-label` 由面板渲染；
  //   二维码画布由本片注入 `renderQrInto`，是 130 也在用的共享画布组件，不是文本页内容）。
  function normalizeReceiveNetworkKey(rawKey = 'near') {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    return fw && typeof fw.normalizeReceiveNetwork === 'function'
      ? fw.normalizeReceiveNetwork(rawKey)
      : String(rawKey || 'near').trim().toLowerCase();
  }

  function isQtcDepositExpired(wallet) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.isQtcDepositExpired === 'function') return fw.isQtcDepositExpired(wallet);
    return !(wallet && wallet.qtcDepositAddress);
  }

  function activeReceiveOption(options) {
    const st = getState();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.getActiveReceiveOption === 'function') {
      return fw.getActiveReceiveOption(options, st.receive.selectedNetwork);
    }
    return options.find((o) => o.key === st.receive.selectedNetwork) || options[0] || null;
  }

  function openReceiveSheet(networkKey = 'near') {
    const st = getState();
    st.receive.selectedNetwork = normalizeReceiveNetworkKey(networkKey);
    const wallet = st.getActiveWallet();
    if (st.receive.selectedNetwork === 'qtc' && wallet && isQtcDepositExpired(wallet)) {
      ensureQtcReceiveDepositAddressAsync(wallet);
    }
    const vm = renderReceiveSheet();
    openSheet('sheet-receive');
    return vm;
  }

  let _qtcDepositPromiseKey = '';

  function resolveReceiveNetworkOptions(wallet) {
    const st = getState();
    if (!wallet) return [];
    if (typeof st.recomputeWalletMpcAddresses === 'function') {
      st.recomputeWalletMpcAddresses(wallet);
    }
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (!fw || typeof fw.resolveReceiveNetworkOptions !== 'function') return [];
    return fw.resolveReceiveNetworkOptions(wallet, {
      labels: {
        btc: t('Bitcoin (BTC 主网)', 'Bitcoin (BTC Mainnet)'),
        qtc: t('QTC (Quantus 跨链收款)', 'QTC (Quantus Deposit)')
      }
    });
  }

  async function ensureQtcReceiveDepositAddressAsync(wallet) {
    const st = getState();
    const intents = getIntents();
    const nearId = wallet ? (wallet.nearNamedAccount || wallet.nearAddress) : '';
    if (!wallet || !nearId || typeof intents.requestCrossChainDepositAddress !== 'function') return;
    const reqKey = `${wallet.id}:${nearId}`;
    if (_qtcDepositPromiseKey === reqKey) return;
    _qtcDepositPromiseKey = reqKey;

    if (st.receive.selectedNetwork === 'qtc' && !wallet.qtcDepositAddress) {
      renderReceiveSheet();
    }

    try {
      const res = await intents.requestCrossChainDepositAddress({
        originAsset: intents.QTC_ORIGIN_ASSET_ID || 'nep141:qtc.omft.near',
        destinationAsset: intents.QTC_NEAR_ASSET_ID || '1cs_v1:near:nep141:qtc.omft.near',
        amountRaw: '1000000000000',
        nearAccountId: nearId
      });
      if (res && res.ok && res.depositAddress) {
        wallet.qtcDepositAddress = res.depositAddress;
        wallet.qtcDepositAddressAt = Date.now();
        st.saveWallets();
      } else if (st.receive.selectedNetwork === 'qtc') {
        showToast(toUserFriendlyError(res && res.error, '获取 QTC 收款地址失败，请重试', 'Failed to obtain QTC deposit address'));
      }
    } catch (err) {
      if (st.receive.selectedNetwork === 'qtc') {
        showToast(toUserFriendlyError(err, '获取 QTC 收款地址失败，请重试', 'Failed to obtain QTC deposit address'));
      }
    } finally {
      if (_qtcDepositPromiseKey === reqKey) _qtcDepositPromiseKey = '';
      const active = st.getActiveWallet();
      if (active && active.id === wallet.id && st.receive.selectedNetwork === 'qtc') {
        renderReceiveSheet();
      }
    }
  }

  function receivePanelBridge() {
    return (typeof globalThis !== 'undefined' && globalThis.__NEARCA_RECEIVE_PANEL__) || null;
  }

  /**
   * 收款弹窗渲染：只产出视图模型并推给 Preact 面板（唯一写入者）。
   * @returns {object|null} 视图模型；缺面板桥时返回模型但不写 DOM（绝不回退 innerHTML 双渲染）。
   */
  function renderReceiveSheet() {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return null;

    const options = resolveReceiveNetworkOptions(wallet);
    const active = activeReceiveOption(options);
    if (!active) return null;

    const nearId = wallet.nearNamedAccount || wallet.nearAddress;
    const isFetching = Boolean(nearId && _qtcDepositPromiseKey === `${wallet.id}:${nearId}`);
    const hasAddress = Boolean(active.addr) && !(active.key === 'qtc' && !active.addr);
    const vm = {
      options,
      selectedNetwork: st.receive.selectedNetwork,
      isEn: st.lang === 'en',
      addrLabel: active.label,
      mode: hasAddress ? 'address' : (isFetching ? 'qtc-loading' : 'qtc-error'),
      addrText: hasAddress ? (active.addr || '--') : '',
      qrText: hasAddress ? (active.addr || '') : '',
      qrSize: 172,
      drawQr: (text, size) => renderQrInto('receive-qr-container', text, size)
    };

    const api = receivePanelBridge();
    if (api && typeof api.apply === 'function') {
      api.apply(vm);
    } else {
      console.warn('[legacy] receive panel bridge unavailable (src/app/components/SendReceivePanels.jsx); receive sheet stays at --');
    }
    return vm;
  }

  function selectReceiveNetwork(key) {
    const st = getState();
    st.receive.selectedNetwork = key;
    if (typeof st.emitStateTopic === 'function') st.emitStateTopic('receive');
    const wallet = st.getActiveWallet();
    if (key === 'qtc' && wallet && isQtcDepositExpired(wallet)) {
      ensureQtcReceiveDepositAddressAsync(wallet);
    }
    return renderReceiveSheet();
  }

  function copyReceiveAddress() {
    const st = getState();
    const wallet = st && typeof st.getActiveWallet === 'function' ? st.getActiveWallet() : null;
    if (!wallet) return;
    const options = resolveReceiveNetworkOptions(wallet);
    const active = activeReceiveOption(options);
    if (!active) return;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const copyable = fw && typeof fw.canCopyReceiveAddress === 'function'
      ? fw.canCopyReceiveAddress(active, wallet)
      : Boolean(String(active.addr || '').trim() && active.addr !== '--');
    if (!copyable) return;
    copyText(String(active.addr).trim(), active.label || $('receive-addr-label')?.textContent || '');
  }
