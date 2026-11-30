  // ==================== Unified Receive Sheet ====================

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
    renderReceiveSheet();
    openSheet('sheet-receive');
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

  function renderReceiveSheet() {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return;

    const options = resolveReceiveNetworkOptions(wallet);

    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const pillsEl = $('receive-network-pills');
    if (pillsEl) {
      if (fw && typeof fw.mountReceiveAddressListPanel === 'function') {
        fw.mountReceiveAddressListPanel(pillsEl, {
          options,
          selectedNetwork: st.receive.selectedNetwork,
          mode: 'pills',
          isEn: st.lang === 'en'
        });
      } else {
        pillsEl.innerHTML = options.map((o) => `
          <button type="button" class="filter-pill ${st.receive.selectedNetwork === o.key ? 'active' : ''}" data-action="select-receive-network" data-net="${escapeHtml(o.key)}">${escapeHtml(o.label)}</button>
        `).join('');
      }
    }

    const active = activeReceiveOption(options);
    const lblEl = $('receive-addr-label');
    const valEl = $('receive-addr-value');
    if (lblEl) lblEl.textContent = active.label;

    const hasFrameworkMount = Boolean(fw && typeof fw.mountReceiveAddressListPanel === 'function');
    if (active.key === 'qtc' && !active.addr) {
      const nearId = wallet.nearNamedAccount || wallet.nearAddress;
      const isFetching = Boolean(nearId && _qtcDepositPromiseKey === `${wallet.id}:${nearId}`);
      if (valEl) {
        if (valEl.dataset) {
          valEl.dataset.loading = isFetching ? '1' : '';
          valEl.dataset.error = isFetching ? '' : '1';
        }
        if (hasFrameworkMount) {
          fw.mountReceiveAddressListPanel(valEl, {
            mode: isFetching ? 'qtc-loading' : 'qtc-error',
            isEn: st.lang === 'en'
          });
        } else {
          valEl.textContent = isFetching
            ? t('正在获取 QTC 收款地址...', 'Fetching QTC deposit address...')
            : t('获取 QTC 收款地址失败', 'Failed to fetch QTC deposit address');
        }
      }
      renderQrInto('receive-qr-container', '', 172);
      return;
    }

    if (valEl) {
      if (valEl.dataset) {
        valEl.dataset.loading = '';
        valEl.dataset.error = '';
      }
      if (hasFrameworkMount) {
        fw.mountReceiveAddressListPanel(valEl, {
          mode: 'address',
          address: active.addr || '--',
          isEn: st.lang === 'en'
        });
      } else {
        valEl.textContent = active.addr || '--';
      }
    }
    renderQrInto('receive-qr-container', active.addr || '', 172);
  }

  function selectReceiveNetwork(key) {
    const st = getState();
    st.receive.selectedNetwork = key;
    if (typeof st.emitStateTopic === 'function') st.emitStateTopic('receive');
    const wallet = st.getActiveWallet();
    if (key === 'qtc' && wallet && isQtcDepositExpired(wallet)) {
      ensureQtcReceiveDepositAddressAsync(wallet);
    }
    renderReceiveSheet();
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

