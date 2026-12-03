// Infra 层 · 注入脚本片段 3/4：Solana provider、Wallet Standard 注册。
const INJECTED_SOLANA: string =
  `  // -------------------- Solana Provider & Wallet Standard --------------------
  function makeSolPublicKey(b58Str) {
    if (!b58Str) return null;
    var cachedBytes = null;
    return {
      toBase58: function () { return b58Str; },
      toString: function () { return b58Str; },
      toJSON: function () { return b58Str; },
      toBytes: function () {
        if (!cachedBytes) cachedBytes = decodeB58(b58Str);
        return cachedBytes;
      }
    };
  }

  function serializeSolTxInput(tx) {
    if (!tx) return '';
    if (typeof tx === 'string') return tx;
    if (tx instanceof Uint8Array) return u8ToB64(tx);
    if (typeof tx.serialize === 'function') {
      try {
        return u8ToB64(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
      } catch (_) {
        try { return u8ToB64(tx.serialize()); } catch (_) {}
      }
    }
    return '';
  }

  function applySolSignedOutput(origTx, signedBase64) {
    var bytes = b64ToU8(signedBase64);
    if (origTx && origTx.constructor && typeof origTx.constructor.deserialize === 'function') {
      try { return origTx.constructor.deserialize(bytes); } catch (_) {}
    }
    if (origTx && origTx.constructor && typeof origTx.constructor.from === 'function') {
      try { return origTx.constructor.from(bytes); } catch (_) {}
    }
    return {
      signedBase64: signedBase64,
      serialize: function () { return bytes; }
    };
  }

  var solEmitter = createEmitter();
  var solStandardEmitter = createEmitter();
  var nearEmitter = createEmitter();
  var nearStandardEmitter = createEmitter();

  function normalizeStandardInputs(argsList) {
    var out = [];
    for (var i = 0; i < argsList.length; i++) {
      var item = argsList[i];
      if (Array.isArray(item)) {
        for (var j = 0; j < item.length; j++) {
          if (item[j] !== undefined && item[j] !== null) out.push(item[j]);
        }
      } else if (item !== undefined && item !== null) {
        out.push(item);
      }
    }
    return out;
  }

  function makeSolStandardAccounts(pkStr) {
    var clean = String(pkStr || '').trim();
    return clean ? [{
      address: clean,
      publicKey: decodeB58(clean),
      chains: ['solana:mainnet'],
      features: ['solana:signAndSendTransaction', 'solana:signTransaction', 'solana:signMessage']
    }] : [];
  }

  function encodeUtf8Bytes(str) {
    var s = String(str || '');
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    var out = [];
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff);
    return new Uint8Array(out);
  }

  var solProvider = {
    isPhantom: true,
    isOkxWallet: true,
    isNexusWallet: true,
    isConnected: Boolean(CFG.solanaPublicKey),
    publicKey: makeSolPublicKey(CFG.solanaPublicKey),
    on: function (ev, fn) { solEmitter.on(ev, fn); return this; },
    removeListener: function (ev, fn) { solEmitter.removeListener(ev, fn); return this; },
    off: function (ev, fn) { solEmitter.off(ev, fn); return this; },
    connect: function (connectOpts) {
      return sendBridgeRequest('solana', 'connect', [connectOpts || {}]).then(function (res) {
        var pkStr = (res && res.publicKey) || '';
        solProvider.publicKey = makeSolPublicKey(pkStr);
        solProvider.isConnected = Boolean(pkStr);
        if (typeof syncSolStandardAccounts === 'function') syncSolStandardAccounts(pkStr, true);
        if (pkStr) {
          solEmitter.emit('connect', solProvider.publicKey);
        }
        return { publicKey: solProvider.publicKey };
      });
    },
    disconnect: function () {
      return sendBridgeRequest('solana', 'disconnect', []).then(function () {
        solProvider.isConnected = false;
        solProvider.publicKey = null;
        if (typeof syncSolStandardAccounts === 'function') syncSolStandardAccounts('', true);
        try {
          if (typeof window.localStorage !== 'undefined' && window.localStorage && window.localStorage.getItem('walletName') === JSON.stringify(CFG.walletName)) {
            window.localStorage.removeItem('walletName');
          }
        } catch (_) {}
        solEmitter.emit('disconnect');
      });
    },
    signMessage: function (message) {
      var msgB64 = typeof message === 'string' ? u8ToB64(encodeUtf8Bytes(message)) : u8ToB64(message);
      return sendBridgeRequest('solana', 'signMessage', [{ messageBase64: msgB64 }]).then(function (res) {
        var sigBytes = res && res.signatureBase64 ? b64ToU8(res.signatureBase64) : new Uint8Array(64);
        return {
          signature: sigBytes,
          publicKey: solProvider.publicKey || makeSolPublicKey(res && res.publicKey)
        };
      });
    },
    signTransaction: function (tx) {
      var txB64 = serializeSolTxInput(tx);
      return sendBridgeRequest('solana', 'signTransaction', [{ transactionBase64: txB64 }]).then(function (res) {
        return applySolSignedOutput(tx, (res && res.signedBase64) || txB64);
      });
    },
    signAllTransactions: function (txs) {
      var list = Array.isArray(txs) ? txs : [];
      var b64List = list.map(serializeSolTxInput);
      return sendBridgeRequest('solana', 'signAllTransactions', [{ transactionsBase64: b64List }]).then(function (res) {
        var signed = (res && res.signedBase64List) || [];
        return list.map(function (tx, i) { return applySolSignedOutput(tx, signed[i] || b64List[i]); });
      });
    },
    signAndSendTransaction: function (tx, options) {
      var txB64 = serializeSolTxInput(tx);
      return sendBridgeRequest('solana', 'signAndSendTransaction', [{ transactionBase64: txB64, options: options || {} }]).then(function (res) {
        return {
          signature: (res && (res.signature || res.txHash)) || ''
        };
      });
    }
  };
  try {
    window.solana = solProvider;
    window.phantom = { solana: solProvider };
    if (window.okxwallet) window.okxwallet.solana = solProvider;
  } catch (_) {}

  var solWalletStandardObj = null;
  var nearWalletStandardObj = null;

  function syncSolStandardAccounts(pkStr, emitChange) {
    if (!solWalletStandardObj) return [];
    var nextAccounts = makeSolStandardAccounts(pkStr);
    solWalletStandardObj.accounts = nextAccounts;
    if (emitChange) {
      solStandardEmitter.emit('change', { accounts: nextAccounts });
    }
    return nextAccounts;
  }

  function syncNearStandardAccounts(accountId, publicKey, emitChange) {
    if (!nearWalletStandardObj) return [];
    var acct = String(accountId || '').trim();
    var pk = String(publicKey || '').trim();
    nearWalletStandardObj.accounts = acct ? [{
      address: acct,
      publicKey: pk ? decodeB58(pk.replace(/^ed25519:/i, '')) : new Uint8Array(32),
      chains: ['near:mainnet'],
      features: ['near:signIn', 'near:signOut', 'near:signMessage', 'near:signAndSendTransaction', 'near:signAndSendTransactions']
    }] : [];
    if (emitChange) {
      nearStandardEmitter.emit('change', { accounts: nearWalletStandardObj.accounts });
    }
    return nearWalletStandardObj.accounts;
  }

  try {
    var solAccounts = makeSolStandardAccounts(CFG.solanaPublicKey);
    var nearAccounts = CFG.nearAccountId ? [{
      address: CFG.nearAccountId,
      publicKey: CFG.nearPublicKey ? decodeB58(CFG.nearPublicKey.replace(/^ed25519:/i, '')) : new Uint8Array(32),
      chains: ['near:mainnet'],
      features: ['near:signIn', 'near:signOut', 'near:signMessage', 'near:signAndSendTransaction', 'near:signAndSendTransactions']
    }] : [];

    solWalletStandardObj = {
      version: '1.0.0',
      name: CFG.walletName,
      icon: CFG.walletIcon,
      chains: ['solana:mainnet'],
      accounts: solAccounts,
      features: {
        'standard:connect': {
          version: '1.0.0',
          connect: function () {
            return solProvider.connect().then(function () {
              return { accounts: solWalletStandardObj.accounts };
            });
          }
        },
        'standard:disconnect': {
          version: '1.0.0',
          disconnect: function () {
            return solProvider.disconnect();
          }
        },
        'standard:events': {
          version: '1.0.0',
          on: function (ev, fn) {
            solStandardEmitter.on(ev, fn);
            return function () { solStandardEmitter.removeListener(ev, fn); };
          }
        },
        'solana:signAndSendTransaction': {
          version: '1.0.0',
          supportedTransactionVersions: ['legacy', 0],
          signAndSendTransaction: function () {
            var arr = normalizeStandardInputs(arguments);
            return Promise.all(arr.map(function (inp) {
              return solProvider.signAndSendTransaction(inp && inp.transaction, inp && inp.options).then(function (r) {
                return { signature: decodeB58(r.signature) };
              });
            }));
          }
        },
        'solana:signTransaction': {
          version: '1.0.0',
          supportedTransactionVersions: ['legacy', 0],
          signTransaction: function () {
            var arr = normalizeStandardInputs(arguments);
            var serializeSigned = function (signed) {
              var out = signed instanceof Uint8Array
                ? signed
                : (signed && typeof signed.serialize === 'function' ? signed.serialize() : new Uint8Array(0));
              return { signedTransaction: out };
            };
            if (arr.length > 1) {
              return solProvider.signAllTransactions(arr.map(function (inp) { return inp && inp.transaction; }))
                .then(function (list) { return list.map(serializeSigned); });
            }
            return Promise.all(arr.map(function (inp) {
              return solProvider.signTransaction(inp && inp.transaction).then(serializeSigned);
            }));
          }
        },
        'solana:signMessage': {
          version: '1.0.0',
          signMessage: function () {
            var arr = normalizeStandardInputs(arguments);
            return Promise.all(arr.map(function (inp) {
              return solProvider.signMessage(inp && inp.message).then(function (r) {
                return { signedMessage: inp && inp.message, signature: r.signature };
              });
            }));
          }
        }
      }
    };

    nearWalletStandardObj = {
      version: '1.0.0',
      name: CFG.walletName,
      icon: CFG.walletIcon,
      chains: ['near:mainnet'],
      accounts: nearAccounts,
      features: {
        'standard:connect': {
          version: '1.0.0',
          connect: function () {
            return nearProvider.requestSignIn({}).then(function () {
              return { accounts: nearWalletStandardObj.accounts };
            });
          }
        },
        'standard:disconnect': {
          version: '1.0.0',
          disconnect: function () {
            return nearProvider.signOut();
          }
        },
        'standard:events': {
          version: '1.0.0',
          on: function (ev, fn) {
            nearStandardEmitter.on(ev, fn);
            return function () { nearStandardEmitter.removeListener(ev, fn); };
          }
        },
        'near:signIn': {
          version: '1.0.0',
          signIn: function (inp) {
            return nearProvider.requestSignIn(inp || {}).then(function (res) {
              var acct = (res && res.accountId) || nearProvider.accountId;
              var pk = (res && res.publicKey) || nearProvider.publicKey;
              syncNearStandardAccounts(acct, pk, false);
              return [{ accountId: acct, publicKey: pk }];
            });
          }
        },
        'near:signOut': {
          version: '1.0.0',
          signOut: function () {
            return nearProvider.signOut();
          }
        },
        'near:signMessage': {
          version: '1.0.0',
          signMessage: function (inp) { return nearProvider.signMessage(inp); }
        },
        'near:signAndSendTransaction': {
          version: '1.0.0',
          signAndSendTransaction: function (inp) { return nearProvider.signAndSendTransaction(inp); }
        },
        'near:signAndSendTransactions': {
          version: '1.0.0',
          signAndSendTransactions: function (inp) { return nearProvider.signAndSendTransactions(inp); }
        }
      }
    };

    var standardWallets = [solWalletStandardObj, nearWalletStandardObj];
    function registerAllStandardWallets(api) {
      if (!api || typeof api.register !== 'function') return;
      for (var wi = 0; wi < standardWallets.length; wi++) {
        try { api.register(standardWallets[wi]); } catch (_) {}
      }
    }
    if (typeof navigator !== 'undefined') {
      if (!Array.isArray(navigator.wallets)) {
        try { navigator.wallets = []; } catch (_) {}
      }
      if (Array.isArray(navigator.wallets)) {
        navigator.wallets.push(registerAllStandardWallets);
      }
    }
    if (typeof CustomEvent === 'function' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', {
        detail: registerAllStandardWallets
      }));
      if (typeof window.addEventListener === 'function') {
        window.addEventListener('wallet-standard:app-ready', function (ev) {
          if (ev && ev.detail) registerAllStandardWallets(ev.detail);
        });
      }
    }
    if (CFG.solanaPublicKey) {
      setTimeout(function () {
        solEmitter.emit('connect', solProvider.publicKey);
      }, 0);
    }
  } catch (_) {}
`;

export default INJECTED_SOLANA;
