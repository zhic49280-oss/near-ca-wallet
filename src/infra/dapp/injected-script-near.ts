// Infra 层 · 注入脚本片段 4/4：NEAR provider、near-connect、provider 事件与 localStorage 种子。
const INJECTED_NEAR: string =
  `  // -------------------- NEAR Provider, near-connect & Auto-Connect Seeds --------------------
  function hasAvailableNativeBridge() {
    return Boolean(
      (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nexusBridge) ||
      (window.NexusAndroidWebMessage && typeof window.NexusAndroidWebMessage.postMessage === 'function') ||
      (window.NexusAndroidBridge && (typeof window.NexusAndroidBridge.postMessageSecure === 'function' || typeof window.NexusAndroidBridge.postMessage === 'function')) ||
      (window.__NEXUS_TEST_BRIDGE__ && typeof window.__NEXUS_TEST_BRIDGE__.postMessage === 'function')
    );
  }

  var nearProvider = {
    isNexusWallet: true,
    accountId: CFG.nearAccountId || '',
    publicKey: CFG.nearPublicKey || '',
    on: function (ev, fn) { nearEmitter.on(ev, fn); return this; },
    removeListener: function (ev, fn) { nearEmitter.removeListener(ev, fn); return this; },
    isSignedIn: function () { return Boolean(nearProvider.accountId); },
    getAccountId: function () { return nearProvider.accountId || ''; },
    getAccounts: function (opts) {
      if (nearProvider.accountId) {
        return Promise.resolve([{
          accountId: nearProvider.accountId,
          publicKey: nearProvider.publicKey || ''
        }]);
      }
      if (!hasAvailableNativeBridge()) return Promise.resolve([]);
      return sendBridgeRequest('near', 'getAccounts', [opts || {}]).then(function (list) {
        var normalized = Array.isArray(list) ? list.filter(function (item) {
          return item && item.accountId;
        }).map(function (item) {
          return {
            accountId: String(item.accountId),
            publicKey: String(item.publicKey || '')
          };
        }) : [];
        if (normalized.length > 0) {
          nearProvider.accountId = normalized[0].accountId;
          nearProvider.publicKey = normalized[0].publicKey || nearProvider.publicKey || '';
          syncNearStandardAccounts(nearProvider.accountId, nearProvider.publicKey, true);
        }
        return normalized;
      }).catch(function () {
        return [];
      });
    },
    account: function () {
      return {
        accountId: nearProvider.accountId,
        publicKey: nearProvider.publicKey,
        signAndSendTransaction: function (tx) { return nearProvider.signAndSendTransaction(tx); }
      };
    },
    requestSignIn: function (opts) {
      return sendBridgeRequest('near', 'requestSignIn', [opts || {}]).then(function (res) {
        nearProvider.accountId = (res && res.accountId) || '';
        nearProvider.publicKey = (res && res.publicKey) || '';
        syncNearStandardAccounts(nearProvider.accountId, nearProvider.publicKey, true);
        nearEmitter.emit('accountsChanged', nearProvider.accountId ? [nearProvider.accountId] : []);
        return res;
      });
    },
    signOut: function () {
      return sendBridgeRequest('near', 'signOut', []).then(function () {
        nearProvider.accountId = '';
        nearProvider.publicKey = '';
        syncNearStandardAccounts('', '', true);
        try {
          if (typeof window.localStorage !== 'undefined' && window.localStorage) {
            if (window.localStorage.getItem('@near-wallet-selector:selectedWalletId') === JSON.stringify('nexus-wallet')) {
              window.localStorage.removeItem('@near-wallet-selector:selectedWalletId');
              window.localStorage.removeItem('@near-wallet-selector:recentlySignedInWallets');
            }
            if (window.localStorage.getItem('selected-wallet') === 'nexus-wallet') {
              window.localStorage.removeItem('selected-wallet');
            }
          }
        } catch (_) {}
        nearEmitter.emit('accountsChanged', []);
      });
    },
    signMessage: function (msgParams) {
      var payload = Object.assign({}, msgParams || {});
      if (payload.nonce instanceof Uint8Array) {
        payload.nonce = u8ToB64(payload.nonce);
      } else if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(payload.nonce)) {
        payload.nonce = u8ToB64(new Uint8Array(payload.nonce.buffer, payload.nonce.byteOffset, payload.nonce.byteLength));
      } else if (Array.isArray(payload.nonce)) {
        payload.nonce = u8ToB64(new Uint8Array(payload.nonce));
      } else if (payload.nonce && typeof payload.nonce === 'object' && Array.isArray(payload.nonce.data)) {
        payload.nonce = u8ToB64(new Uint8Array(payload.nonce.data));
      }
      return sendBridgeRequest('near', 'signMessage', [payload]);
    },
    signAndSendTransaction: function (tx) {
      return sendBridgeRequest('near', 'signAndSendTransaction', [tx || {}]);
    },
    signAndSendTransactions: function (txs) {
      return sendBridgeRequest('near', 'signAndSendTransactions', [txs || {}]);
    }
  };
  try {
    window.near = nearProvider;
    window.nearWallet = nearProvider;
    window.myNearWallet = nearProvider;
    if (!window.sender) window.sender = nearProvider;
  } catch (_) {}

  var nearConnectWallet = {
    manifest: {
      id: 'nexus-wallet',
      name: CFG.walletName,
      icon: CFG.walletIcon,
      website: 'https://nexuswallet.app',
      version: '1.0.0',
      type: 'injected',
      executor: '',
      permissions: { storage: true },
      features: {
        signMessage: true,
        signTransaction: false,
        signAndSendTransaction: true,
        signAndSendTransactions: true,
        signInWithoutAddKey: true,
        signInAndSignMessage: true,
        signInWithFunctionCallKey: false,
        signDelegateActions: false,
        mainnet: true,
        testnet: false
      }
    },
    getAccounts: function (opts) {
      return nearProvider.getAccounts(opts);
    },
    signIn: function (opts) {
      return nearProvider.requestSignIn(opts || {}).then(function (res) {
        var acct = (res && res.accountId) || nearProvider.accountId || '';
        var pk = (res && res.publicKey) || nearProvider.publicKey || '';
        return acct ? [{ accountId: acct, publicKey: pk }] : [];
      });
    },
    signOut: function () {
      return nearProvider.signOut();
    },
    signInAndSignMessage: function (opts) {
      var params = opts || {};
      var signInOpts = {};
      if (params.network !== undefined) signInOpts.network = params.network;
      if (params.addFunctionCallKey !== undefined) signInOpts.addFunctionCallKey = params.addFunctionCallKey;
      return nearConnectWallet.signIn(signInOpts).then(function (accounts) {
        var first = Array.isArray(accounts) && accounts[0] ? accounts[0] : null;
        if (!first || !first.accountId) return [];
        var msgParams = params.messageParams || (params.message !== undefined ? params : {});
        return nearProvider.signMessage(msgParams).then(function (signedMessage) {
          return [{
            accountId: first.accountId,
            publicKey: first.publicKey || '',
            signedMessage: signedMessage
          }];
        });
      });
    },
    signMessage: function (inp) {
      return nearProvider.signMessage(inp);
    },
    signAndSendTransaction: function (tx) {
      return nearProvider.signAndSendTransaction(tx);
    },
    signAndSendTransactions: function (inp) {
      return nearProvider.signAndSendTransactions(inp);
    }
  };

  function announceNearConnectWallet() {
    if (typeof CustomEvent === 'function' && typeof window.dispatchEvent === 'function') {
      try {
        window.dispatchEvent(new CustomEvent('near-wallet-injected', { detail: nearConnectWallet }));
      } catch (_) {}
    }
  }
  try {
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('near-selector-ready', announceNearConnectWallet);
    }
    announceNearConnectWallet();
  } catch (_) {}

  try {
    if (typeof window.localStorage !== 'undefined' && window.localStorage) {
      if (CFG.nearAccountId) {
        if (!window.localStorage.getItem('@near-wallet-selector:selectedWalletId')) {
          window.localStorage.setItem('@near-wallet-selector:selectedWalletId', JSON.stringify('nexus-wallet'));
        }
        if (!window.localStorage.getItem('@near-wallet-selector:recentlySignedInWallets')) {
          window.localStorage.setItem('@near-wallet-selector:recentlySignedInWallets', JSON.stringify(['nexus-wallet']));
        }
        if (!window.localStorage.getItem('selected-wallet')) {
          window.localStorage.setItem('selected-wallet', 'nexus-wallet');
        }
      } else {
        if (window.localStorage.getItem('@near-wallet-selector:selectedWalletId') === JSON.stringify('nexus-wallet')) {
          window.localStorage.removeItem('@near-wallet-selector:selectedWalletId');
          window.localStorage.removeItem('@near-wallet-selector:recentlySignedInWallets');
        }
        if (window.localStorage.getItem('selected-wallet') === 'nexus-wallet') {
          window.localStorage.removeItem('selected-wallet');
        }
      }
      if (CFG.solanaPublicKey) {
        if (!window.localStorage.getItem('walletName')) {
          window.localStorage.setItem('walletName', JSON.stringify(CFG.walletName));
        }
      } else if (window.localStorage.getItem('walletName') === JSON.stringify(CFG.walletName)) {
        window.localStorage.removeItem('walletName');
      }
      if (CFG.evmAddress) {
        if (!window.localStorage.getItem('wagmi.connected')) {
          window.localStorage.setItem('wagmi.connected', 'true');
        }
      } else {
        window.localStorage.removeItem('wagmi.connected');
      }
    }
  } catch (_) {}

  window.__nexusOnProviderEvent = function (namespace, eventName, payload) {
    var parsed = payload;
    if (typeof payload === 'string' && (payload.charAt(0) === '{' || payload.charAt(0) === '[')) {
      try { parsed = JSON.parse(payload); } catch (_) {}
    }
    if (namespace === 'evm') {
      if (eventName === 'chainChanged' && typeof parsed === 'string') {
        if (String(ethProvider.chainId || '').toLowerCase() === parsed.toLowerCase()) return;
        ethProvider.chainId = parsed;
        ethProvider.networkVersion = String(parseInt(parsed, 16) || 1);
      } else if (eventName === 'accountsChanged' && Array.isArray(parsed)) {
        ethProvider.selectedAddress = parsed[0] || null;
        if (!ethProvider.selectedAddress) {
          try { window.localStorage && window.localStorage.removeItem('wagmi.connected'); } catch (_) {}
        }
      }
      evmEmitter.emit(eventName, parsed);
    } else if (namespace === 'solana') {
      if (eventName === 'disconnect') {
        solProvider.isConnected = false;
        solProvider.publicKey = null;
        syncSolStandardAccounts('', true);
        try {
          if (typeof window.localStorage !== 'undefined' && window.localStorage && window.localStorage.getItem('walletName') === JSON.stringify(CFG.walletName)) {
            window.localStorage.removeItem('walletName');
          }
        } catch (_) {}
        solEmitter.emit('disconnect');
      } else if (eventName === 'connect' || eventName === 'accountChanged') {
        var pkVal = typeof parsed === 'string' ? parsed : (parsed && parsed.publicKey ? String(parsed.publicKey) : '');
        solProvider.publicKey = makeSolPublicKey(pkVal);
        solProvider.isConnected = Boolean(pkVal);
        syncSolStandardAccounts(pkVal, true);
        solEmitter.emit(eventName, solProvider.publicKey);
      } else {
        solEmitter.emit(eventName, parsed);
      }
    } else if (namespace === 'near') {
      if (eventName === 'accountsChanged') {
        var nextNear = (Array.isArray(parsed) && parsed[0]) ? String(parsed[0]) : '';
        nearProvider.accountId = nextNear;
        if (!nextNear) {
          nearProvider.publicKey = '';
          try {
            if (typeof window.localStorage !== 'undefined' && window.localStorage) {
              if (window.localStorage.getItem('@near-wallet-selector:selectedWalletId') === JSON.stringify('nexus-wallet')) {
                window.localStorage.removeItem('@near-wallet-selector:selectedWalletId');
                window.localStorage.removeItem('@near-wallet-selector:recentlySignedInWallets');
              }
              if (window.localStorage.getItem('selected-wallet') === 'nexus-wallet') {
                window.localStorage.removeItem('selected-wallet');
              }
            }
          } catch (_) {}
        }
        syncNearStandardAccounts(nearProvider.accountId, nearProvider.publicKey, true);
        nearEmitter.emit('accountsChanged', Array.isArray(parsed) ? parsed : (nextNear ? [nextNear] : []));
      } else {
        nearEmitter.emit(eventName, parsed);
      }
    }
  };`;

export default INJECTED_NEAR;
