// Chains 层 · DApp 请求公共运行时（跨链共用，纯函数 + 注入端口）。
// 迁移自 src/dapp-browser.js（已删除）：错误契约、来源标签、授权/设备验证端口调用、
// 桥接 Uint8Array 标记还原、签名密钥自愈。本模块不含任何链特定逻辑，也不持有私钥；
// wallet/contracts/crypto 一律由调用方通过 ctx 注入，默认值仅回退到宿主公开全局。

function safeRequire(relPath) {
  if (typeof require === 'undefined') return null;
  try { return require(relPath); } catch (_) { return null; }
}

function pickGlobal(name) {
  if (typeof globalThis !== 'undefined' && globalThis[name]) return globalThis[name];
  if (typeof window !== 'undefined' && window[name]) return window[name];
  return null;
}

function getCryptoLib() {
  return (typeof globalThis !== 'undefined' && globalThis.NearCACrypto) ||
    (typeof window !== 'undefined' && window.NearCACrypto) ||
    safeRequire('./crypto-engine.js');
}

function getContractsLib() {
  return (typeof globalThis !== 'undefined' && globalThis.NearCAContracts) ||
    (typeof window !== 'undefined' && window.NearCAContracts) ||
    safeRequire('./chain-contracts.js');
}

function getEthersLib(ctx) {
  return (ctx && ctx.ethers) ||
    (typeof globalThis !== 'undefined' && globalThis.ethers) ||
    (typeof window !== 'undefined' && window.ethers) ||
    safeRequire('../ethers.umd.min.js');
}

function buildRpcError(code, message, data) {
  const err = new Error(message || 'RPC Error');
  err.code = typeof code === 'number' ? code : -32603;
  if (data !== undefined) err.data = data;
  return err;
}

function serializeRpcError(err) {
  if (!err) return { code: -32603, message: 'Unknown error' };
  return {
    code: typeof err.code === 'number' ? err.code : -32603,
    message: err.message ? String(err.message) : 'Request failed',
    ...(err.data !== undefined ? { data: err.data } : {})
  };
}

function resolveEvmChainByIdOrKey(contracts, chainIdOrKey, fallbackKey = 'eth') {
  const chains = (contracts && contracts.EVM_CHAINS) || {};
  if (typeof chainIdOrKey === 'number' || (typeof chainIdOrKey === 'string' && /^(0x[0-9a-f]+|\d+)$/i.test(chainIdOrKey.trim()))) {
    const targetNum = typeof chainIdOrKey === 'number'
      ? chainIdOrKey
      : (chainIdOrKey.trim().toLowerCase().startsWith('0x')
        ? parseInt(chainIdOrKey.trim(), 16)
        : Number(chainIdOrKey.trim()));
    if (Number.isFinite(targetNum) && targetNum > 0) {
      const hit = Object.entries(chains).find(([, cfg]) => Number(cfg && cfg.chainId) === targetNum);
      if (hit) return { key: hit[0], cfg: hit[1] };
      return null;
    }
  }
  const cleanKey = String(chainIdOrKey || fallbackKey || 'eth').trim().toLowerCase();
  if (chains[cleanKey]) return { key: cleanKey, cfg: chains[cleanKey] };
  return chains[fallbackKey] ? { key: fallbackKey, cfg: chains[fallbackKey] } : null;
}

const EVM_READ_ONLY_METHODS = new Set([
  'eth_blockNumber',
  'eth_getBalance',
  'eth_call',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_feeHistory',
  'eth_maxPriorityFeePerGas',
  'eth_getTransactionCount',
  'eth_getTransactionReceipt',
  'eth_getTransactionByHash',
  'eth_getCode',
  'eth_getStorageAt',
  'eth_getLogs',
  'eth_getBlockByNumber',
  'eth_getBlockByHash',
  'web3_clientVersion'
]);

function normalizeOriginLabel(req, ctx) {
  const rawUrl = (ctx && (ctx.nativeOrigin || ctx.origin || ctx.nativeUrl || ctx.url))
    || (req && (req.nativeOrigin || req.origin || req.url))
    || '';
  try {
    const u = new URL(rawUrl);
    return u.origin || u.hostname || rawUrl;
  } catch (_) {
    return String(rawUrl || 'DApp');
  }
}

function inferNamespace(req) {
  const explicit = String((req && req.namespace) || '').trim().toLowerCase();
  if (explicit === 'evm' || explicit === 'solana' || explicit === 'near') return explicit;
  const method = String((req && req.method) || '').trim();
  if (/^(eth_|net_|web3_|wallet_)/i.test(method)) return 'evm';
  if (/^(near_|requestSignIn|signAndSendTransaction)/i.test(method)) return 'near';
  return 'evm';
}

async function ensureApproval(req, ctx, detail) {
  const fn = ctx && ctx.requestApprovalAsync;
  if (typeof fn !== 'function') {
    throw buildRpcError(4100, 'Approval handler unavailable');
  }
  const approved = await fn({
    namespace: inferNamespace(req),
    method: req.method,
    origin: normalizeOriginLabel(req, ctx),
    url: (ctx && (ctx.nativeUrl || ctx.url)) || req.url || '',
    title: req.title || (ctx && ctx.title) || '',
    ...detail
  });
  if (!approved) {
    throw buildRpcError(4001, 'User rejected the request.');
  }
  return true;
}

function decodeBase64ToUint8Array(b64, crypto) {
  if (crypto && typeof crypto.base64ToBytes === 'function') {
    return crypto.base64ToBytes(b64);
  }
  if (typeof atob === 'function') {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(String(b64 || ''), 'base64'));
  }
  return new Uint8Array(0);
}

function restoreBridgeMarkers(val, crypto) {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (val instanceof Uint8Array) return val;
  if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(val)) return val;
  if (Array.isArray(val)) return val.map((item) => restoreBridgeMarkers(item, crypto));
  if (val.__nexusType === 'Uint8Array') {
    if (typeof val.base64 === 'string') {
      return decodeBase64ToUint8Array(val.base64, crypto);
    }
    if (Array.isArray(val.data)) {
      return Uint8Array.from(val.data, (b) => Number(b) & 0xff);
    }
  }
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = restoreBridgeMarkers(v, crypto);
  }
  return out;
}

async function ensureDAppWalletReadyAsync(wallet, contracts, ctx) {
  if (!wallet) return wallet;
  if (!wallet.nearNamedAccount && ctx && typeof ctx.hydrateNearNamedAccountAsync === 'function') {
    await ctx.hydrateNearNamedAccountAsync(wallet).catch(() => {});
  }
  if (contracts && typeof contracts.ensureWalletSigningKeysAsync === 'function') {
    await contracts.ensureWalletSigningKeysAsync(wallet).catch(() => {});
  }
  return wallet;
}

async function ensureBiometricAuth(req, ctx, reasonText) {
  const fn = ctx && ctx.verifyAuthAsync;
  if (typeof fn !== 'function') return true;
  const ok = await fn(ctx.wallet, reasonText || `${normalizeOriginLabel(req, ctx)}: ${req.method}`);
  if (!ok) {
    throw buildRpcError(4001, 'User cancelled security verification.');
  }
  return true;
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

export {
  getCryptoLib,
  getContractsLib,
  getEthersLib,
  buildRpcError,
  serializeRpcError,
  normalizeOriginLabel,
  inferNamespace,
  ensureApproval,
  restoreBridgeMarkers,
  ensureDAppWalletReadyAsync,
  ensureBiometricAuth,
  parseHexBigInt
};
