// Infra 层 · 注入脚本片段 2/4：EVM EIP-1193 provider、EIP-6963 广播。
const INJECTED_EVM: string =
  `  try {
    var pageOrigin = (window.location && window.location.origin) || '';
    if (CFG.authorizedOrigin && pageOrigin && pageOrigin !== CFG.authorizedOrigin) {
      CFG.evmAddress = '';
      CFG.solanaPublicKey = '';
      CFG.nearAccountId = '';
      CFG.nearPublicKey = '';
    }
  } catch (_) {}
  var _nextId = 1;
  var _pending = Object.create(null);

  function u8ToB64(bytes) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    var bin = '';
    for (var i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
    if (typeof btoa === 'function') return btoa(bin);
    return Buffer.from(u8).toString('base64');
  }

  function b64ToU8(b64) {
    var str = String(b64 || '');
    if (typeof atob === 'function') {
      var bin = atob(str);
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(str, 'base64'));
  }

  var B58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  function decodeB58(str) {
    var bytes = [0];
    for (var i = 0; i < str.length; i++) {
      var c = B58_ALPHABET.indexOf(str[i]);
      if (c < 0) return new Uint8Array(32);
      var carry = c;
      for (var j = 0; j < bytes.length; j++) {
        carry += bytes[j] * 58;
        bytes[j] = carry & 255;
        carry >>= 8;
      }
      while (carry > 0) {
        bytes.push(carry & 255);
        carry >>= 8;
      }
    }
    for (var k = 0; k < str.length && str[k] === '1'; k++) bytes.push(0);
    return new Uint8Array(bytes.reverse());
  }

  function createEmitter() {
    var listeners = Object.create(null);
    return {
      on: function (ev, fn) {
        if (!ev || typeof fn !== 'function') return this;
        if (!listeners[ev]) listeners[ev] = [];
        listeners[ev].push(fn);
        return this;
      },
      addListener: function (ev, fn) { return this.on(ev, fn); },
      once: function (ev, fn) {
        if (typeof fn !== 'function') return this;
        var self = this;
        function wrapped() {
          self.removeListener(ev, wrapped);
          fn.apply(null, arguments);
        }
        return this.on(ev, wrapped);
      },
      removeListener: function (ev, fn) {
        var list = listeners[ev];
        if (!list) return this;
        listeners[ev] = list.filter(function (item) { return item !== fn; });
        return this;
      },
      off: function (ev, fn) { return this.removeListener(ev, fn); },
      removeAllListeners: function (ev) {
        if (ev) delete listeners[ev];
        else listeners = Object.create(null);
        return this;
      },
      emit: function (ev, payload) {
        var list = (listeners[ev] || []).slice();
        for (var i = 0; i < list.length; i++) {
          try { list[i](payload); } catch (_) {}
        }
        return list.length > 0;
      }
    };
  }

  function serializeBridgeValue(_key, val) {
    if (typeof val === 'bigint') {
      return val.toString();
    }
    if (val instanceof Uint8Array) {
      return { __nexusType: 'Uint8Array', base64: u8ToB64(val) };
    }
    if (typeof ArrayBuffer !== 'undefined') {
      if (val instanceof ArrayBuffer) {
        return { __nexusType: 'Uint8Array', base64: u8ToB64(new Uint8Array(val)) };
      }
      if (ArrayBuffer.isView && ArrayBuffer.isView(val)) {
        return {
          __nexusType: 'Uint8Array',
          base64: u8ToB64(new Uint8Array(val.buffer, val.byteOffset, val.byteLength))
        };
      }
    }
    if (val && typeof val === 'object' && val.type === 'Buffer' && Array.isArray(val.data)) {
      return { __nexusType: 'Uint8Array', base64: u8ToB64(new Uint8Array(val.data)) };
    }
    return val;
  }

  function postToNativeBridge(payload) {
    var serialized = JSON.stringify(payload, serializeBridgeValue);
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nexusBridge) {
      window.webkit.messageHandlers.nexusBridge.postMessage(serialized);
      return true;
    }
    if (window.NexusAndroidWebMessage && typeof window.NexusAndroidWebMessage.postMessage === 'function') {
      window.NexusAndroidWebMessage.postMessage(serialized);
      return true;
    }
    if (window.NexusAndroidBridge && typeof window.NexusAndroidBridge.postMessageSecure === 'function') {
      var bridgeTok = (typeof __NEXUS_ANDROID_BRIDGE_TOKEN__ === 'string') ? __NEXUS_ANDROID_BRIDGE_TOKEN__ : '';
      window.NexusAndroidBridge.postMessageSecure(serialized, bridgeTok);
      return true;
    }
    if (window.NexusAndroidBridge && typeof window.NexusAndroidBridge.postMessage === 'function') {
      window.NexusAndroidBridge.postMessage(serialized);
      return true;
    }
    if (window.__NEXUS_TEST_BRIDGE__ && typeof window.__NEXUS_TEST_BRIDGE__.postMessage === 'function') {
      window.__NEXUS_TEST_BRIDGE__.postMessage(serialized);
      return true;
    }
    return false;
  }

  function sendBridgeRequest(namespace, method, params) {
    return new Promise(function (resolve, reject) {
      var id = 'nx_' + (_nextId++);
      _pending[id] = { resolve: resolve, reject: reject };
      var msg = {
        id: id,
        namespace: namespace,
        method: method,
        params: params === undefined ? [] : params,
        origin: (window.location && window.location.origin) || '',
        url: (window.location && window.location.href) || '',
        title: (typeof document !== 'undefined' && document.title) || ''
      };
      try {
        var sent = postToNativeBridge(msg);
        if (!sent) {
          delete _pending[id];
          var noBridgeErr = new Error('Nexus native bridge unavailable');
          noBridgeErr.code = 4900;
          reject(noBridgeErr);
        }
      } catch (e) {
        delete _pending[id];
        reject(e);
      }
    });
  }

  window.__nexusOnBridgeResponse = function (id, result, error) {
    var entry = _pending[id];
    if (!entry) return;
    delete _pending[id];
    if (error) {
      var parsedErr = error;
      if (typeof error === 'string') {
        try { parsedErr = JSON.parse(error); } catch (_) { parsedErr = { message: error }; }
      }
      var errObj = new Error((parsedErr && parsedErr.message) || 'DApp request rejected');
      errObj.code = (parsedErr && typeof parsedErr.code === 'number') ? parsedErr.code : 4001;
      if (parsedErr && parsedErr.data !== undefined) errObj.data = parsedErr.data;
      entry.reject(errObj);
      return;
    }
    var parsedResult = result;
    if (typeof result === 'string') {
      try { parsedResult = JSON.parse(result); } catch (_) {}
    }
    entry.resolve(parsedResult);
  };

  // -------------------- EVM EIP-1193 + EIP-6963 --------------------
  var evmEmitter = createEmitter();
  var currentChainId = CFG.chainIdHex || '0x1';
  var ethProvider = {
    isMetaMask: true,
    isNexusWallet: true,
    selectedAddress: CFG.evmAddress || null,
    chainId: currentChainId,
    networkVersion: String(parseInt(currentChainId, 16) || 1),
    on: function (ev, fn) { evmEmitter.on(ev, fn); return this; },
    addListener: function (ev, fn) { evmEmitter.addListener(ev, fn); return this; },
    once: function (ev, fn) { evmEmitter.once(ev, fn); return this; },
    removeListener: function (ev, fn) { evmEmitter.removeListener(ev, fn); return this; },
    off: function (ev, fn) { evmEmitter.off(ev, fn); return this; },
    removeAllListeners: function (ev) { evmEmitter.removeAllListeners(ev); return this; },
    isConnected: function () { return true; },
    request: function (args) {
      var reqArgs = args || {};
      var method = String(reqArgs.method || '');
      var params = reqArgs.params === undefined ? [] : reqArgs.params;
      return sendBridgeRequest('evm', method, params).then(function (res) {
        if ((method === 'eth_requestAccounts' || method === 'eth_accounts') && Array.isArray(res)) {
          var prevAddr = ethProvider.selectedAddress;
          if (res[0]) {
            ethProvider.selectedAddress = res[0];
            if (method === 'eth_requestAccounts' && !prevAddr) {
              evmEmitter.emit('connect', { chainId: ethProvider.chainId });
              evmEmitter.emit('accountsChanged', res);
            } else if (prevAddr && String(prevAddr).toLowerCase() !== String(res[0]).toLowerCase()) {
              evmEmitter.emit('accountsChanged', res);
            }
          } else if (prevAddr) {
            ethProvider.selectedAddress = null;
            evmEmitter.emit('accountsChanged', []);
          }
        } else if (method === 'wallet_switchEthereumChain' && params && params[0] && params[0].chainId) {
          var nextHex = String(params[0].chainId);
          if (String(ethProvider.chainId || '').toLowerCase() !== nextHex.toLowerCase()) {
            ethProvider.chainId = nextHex;
            ethProvider.networkVersion = String(parseInt(nextHex, 16) || 1);
            evmEmitter.emit('chainChanged', nextHex);
          }
        }
        return res;
      });
    },
    enable: function () {
      return ethProvider.request({ method: 'eth_requestAccounts' });
    },
    sendAsync: function (payload, cb) {
      ethProvider.request({ method: payload && payload.method, params: payload && payload.params })
        .then(function (result) {
          if (typeof cb === 'function') cb(null, { id: payload && payload.id, jsonrpc: '2.0', result: result });
        })
        .catch(function (err) {
          if (typeof cb === 'function') cb(err, null);
        });
    },
    send: function (methodOrPayload, paramsOrCb) {
      if (typeof methodOrPayload === 'string') {
        return ethProvider.request({ method: methodOrPayload, params: Array.isArray(paramsOrCb) ? paramsOrCb : [] });
      }
      if (typeof paramsOrCb === 'function') {
        ethProvider.sendAsync(methodOrPayload, paramsOrCb);
        return;
      }
      return ethProvider.request({ method: methodOrPayload && methodOrPayload.method, params: methodOrPayload && methodOrPayload.params });
    }
  };
  try {
    window.ethereum = ethProvider;
    window.okxwallet = ethProvider;
    ethProvider._metamask = { isUnlocked: function () { return Promise.resolve(true); } };
    if (typeof Event === 'function' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event('ethereum#initialized'));
    }
    if (CFG.evmAddress) {
      setTimeout(function () {
        evmEmitter.emit('connect', { chainId: currentChainId });
        evmEmitter.emit('accountsChanged', [CFG.evmAddress]);
      }, 0);
    }
  } catch (_) {}

  var eip6963Info = Object.freeze({
    uuid: CFG.walletUuid,
    name: CFG.walletName,
    icon: CFG.walletIcon,
    rdns: 'io.nexus.wallet'
  });

  function announceEip6963() {
    try {
      if (typeof CustomEvent === 'function' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('eip6963:announceProvider', {
          detail: Object.freeze({ info: eip6963Info, provider: ethProvider })
        }));
      }
    } catch (_) {}
  }

  try {
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('eip6963:requestProvider', announceEip6963);
      window.addEventListener('DOMContentLoaded', announceEip6963);
      window.addEventListener('load', announceEip6963);
    }
  } catch (_) {}
  announceEip6963();
`;

export default INJECTED_EVM;
