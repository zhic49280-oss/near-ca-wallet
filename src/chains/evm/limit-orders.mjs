// Chains 层 · EVM CoW Protocol 限价单（api.cow.fi，EIP-712 无 Gas 挂单）。
//
// 职责：链参数表与回退代币目录、CoW 订单 EIP-712 类型、授权/封装、限额查询、挂单/撤单/读取。
// 签名通过 contracts 宿主的 signEvmTypedDataUnified 完成（私钥不出链层）；HTTP 走注入的 requestJson。
export const NATIVE_EVM_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
export const GPV2_SETTLEMENT = '0x9008D19f58AAbD9eD0D60971565AA8510560ab41';
export const GPV2_VAULT_RELAYER = '0xC92E8bdf79f0507f65a392b0ab4667716BFE0110';
export const ZERO_HASH = '0x0000000000000000000000000000000000000000000000000000000000000000';
export const COW_DEFAULT_TIMEOUT_MS = 10_000;

export const COW_CHAINS = Object.freeze({
  eth: {
    chainKey: 'eth',
    slug: 'mainnet',
    chainId: 1,
    name: 'Ethereum',
    minUsd: 10,
    nativeSymbol: 'ETH',
    wrappedSymbol: 'WETH',
    wrappedNative: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    gasReserve: 0.0015
  },
  base: {
    chainKey: 'base',
    slug: 'base',
    chainId: 8453,
    name: 'Base',
    minUsd: 2,
    nativeSymbol: 'ETH',
    wrappedSymbol: 'WETH',
    wrappedNative: '0x4200000000000000000000000000000000000006',
    gasReserve: 0.0002
  },
  arb: {
    chainKey: 'arb',
    slug: 'arbitrum_one',
    chainId: 42161,
    name: 'Arbitrum',
    minUsd: 2,
    nativeSymbol: 'ETH',
    wrappedSymbol: 'WETH',
    wrappedNative: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    gasReserve: 0.0002
  },
  bsc: {
    chainKey: 'bsc',
    slug: 'bnb',
    chainId: 56,
    name: 'BSC',
    minUsd: 2,
    nativeSymbol: 'BNB',
    wrappedSymbol: 'WBNB',
    wrappedNative: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    gasReserve: 0.0005
  },
  pol: {
    chainKey: 'pol',
    slug: 'polygon',
    chainId: 137,
    name: 'Polygon',
    minUsd: 2,
    nativeSymbol: 'POL',
    wrappedSymbol: 'WPOL',
    wrappedNative: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
    gasReserve: 0.05
  },
  avax: {
    chainKey: 'avax',
    slug: 'avalanche',
    chainId: 43114,
    name: 'Avalanche',
    minUsd: 2,
    nativeSymbol: 'AVAX',
    wrappedSymbol: 'WAVAX',
    wrappedNative: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7',
    gasReserve: 0.005
  }
});

export const LIMIT_EVM_FALLBACK_TOKENS = Object.freeze({
  pol: [
    { symbol: 'WPOL', name: 'Wrapped POL', blockchain: 'pol', assetId: 'pol:0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', contractAddress: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', decimals: 18, networkName: 'Polygon', price: null },
    { symbol: 'USDC', name: 'USD Coin (Polygon)', blockchain: 'pol', assetId: 'pol:0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', contractAddress: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6, networkName: 'Polygon', price: null },
    { symbol: 'USDT', name: 'Tether USD (Polygon)', blockchain: 'pol', assetId: 'pol:0xc2132D05D31c914a87C6611C10748AEb04B58e8F', contractAddress: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6, networkName: 'Polygon', price: null },
    { symbol: 'WETH', name: 'Wrapped Ether (Polygon)', blockchain: 'pol', assetId: 'pol:0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', contractAddress: '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', decimals: 18, networkName: 'Polygon', price: null }
  ],
  avax: [
    { symbol: 'WAVAX', name: 'Wrapped AVAX', blockchain: 'avax', assetId: 'avax:0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7', contractAddress: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7', decimals: 18, networkName: 'Avalanche', price: null },
    { symbol: 'USDC', name: 'USD Coin (Avalanche)', blockchain: 'avax', assetId: 'avax:0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', contractAddress: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', decimals: 6, networkName: 'Avalanche', price: null },
    { symbol: 'USDT', name: 'Tether USD (Avalanche)', blockchain: 'avax', assetId: 'avax:0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', contractAddress: '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', decimals: 6, networkName: 'Avalanche', price: null },
    { symbol: 'WETH', name: 'Wrapped Ether (Avalanche)', blockchain: 'avax', assetId: 'avax:0x49D5c2BdFfac6CE2BFdB6640F4F80f226bc10bAB', contractAddress: '0x49D5c2BdFfac6CE2BFdB6640F4F80f226bc10bAB', decimals: 18, networkName: 'Avalanche', price: null }
  ]
});

export const COW_ORDER_EIP712_TYPES = Object.freeze({
  Order: Object.freeze([
    { name: 'sellToken', type: 'address' },
    { name: 'buyToken', type: 'address' },
    { name: 'receiver', type: 'address' },
    { name: 'sellAmount', type: 'uint256' },
    { name: 'buyAmount', type: 'uint256' },
    { name: 'validTo', type: 'uint32' },
    { name: 'appData', type: 'bytes32' },
    { name: 'feeAmount', type: 'uint256' },
    { name: 'kind', type: 'string' },
    { name: 'partiallyFillable', type: 'bool' },
    { name: 'sellTokenBalance', type: 'string' },
    { name: 'buyTokenBalance', type: 'string' }
  ])
});

export const COW_CANCEL_EIP712_TYPES = Object.freeze({
  OrderCancellations: Object.freeze([{ name: 'orderUids', type: 'bytes[]' }])
});

export function buildCowDomain(chainId) {
  return {
    name: 'Gnosis Protocol',
    version: 'v2',
    chainId: Number(chainId),
    verifyingContract: GPV2_SETTLEMENT
  };
}

function localFromBaseUnits(baseStr, decimals) {
  const dec = Number(decimals) || 0;
  const raw = String(baseStr || '0').trim();
  if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) return '0';
  if (dec === 0) return raw.replace(/^0+/, '') || '0';
  const padded = raw.padStart(dec + 1, '0');
  const idx = padded.length - dec;
  const whole = padded.slice(0, idx).replace(/^0+/, '') || '0';
  const frac = padded.slice(idx).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

export function createEvmLimitOrders(deps = {}) {
  const getContracts = () => (typeof deps.getContracts === 'function' ? deps.getContracts() : null) || null;
  const getEthers = typeof deps.getEthers === 'function' ? deps.getEthers : () => null;
  const getState = typeof deps.getState === 'function' ? deps.getState : () => null;
  const requestJson = typeof deps.requestJson === 'function' ? deps.requestJson : null;
  const errors = deps.errors || null;

  function fail(code, params) {
    if (!errors || typeof errors.create !== 'function') throw new Error(`LIMIT_ERRORS_UNAVAILABLE:${code}`);
    return errors.create(code, params);
  }

  function text(code, params) {
    return errors && typeof errors.text === 'function' ? errors.text(code, params) : code;
  }

  function fromBaseUnits(baseStr, decimals) {
    const contracts = getContracts();
    if (contracts && typeof contracts.fromBaseUnits === 'function') return contracts.fromBaseUnits(baseStr, decimals);
    return localFromBaseUnits(baseStr, decimals);
  }

  function fetchJson(url, options = {}, timeoutMs = COW_DEFAULT_TIMEOUT_MS) {
    if (!requestJson) return Promise.reject(new Error('fetch API unavailable'));
    return requestJson(url, options, timeoutMs);
  }

  function isEvmNativeSentinel(address) {
    const low = String(address || '').trim().toLowerCase();
    return !low || low === NATIVE_EVM_SENTINEL;
  }

  function isEvmChainLimitSupported(chainKey) {
    return Boolean(COW_CHAINS[String(chainKey || '').toLowerCase()]);
  }

  function encodeAddressArg32(addr) {
    return String(addr || '').replace(/^0x/i, '').toLowerCase().padStart(64, '0');
  }

  async function checkEvmCowAllowance({ chainKey, owner, tokenAddress }) {
    const contracts = getContracts();
    const key = String(chainKey || '').toLowerCase();
    if (!COW_CHAINS[key]) throw fail('EVM_CHAIN_UNSUPPORTED', { chain: chainKey });
    if (isEvmNativeSentinel(tokenAddress)) return 0n;
    const calldata = '0xdd62ed3e' + encodeAddressArg32(owner) + encodeAddressArg32(GPV2_VAULT_RELAYER);
    const rpcRes = await contracts.callEvmRpc(key, {
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [{ to: tokenAddress, data: calldata }, 'latest']
    });
    if (rpcRes === null || rpcRes === undefined || (rpcRes && rpcRes.error)) {
      throw fail('EVM_ALLOWANCE_QUERY_FAILED');
    }
    const hex = typeof rpcRes === 'string' ? rpcRes : (rpcRes && typeof rpcRes.result === 'string' ? rpcRes.result : '');
    if (!hex || hex === '0x' || !/^0x[0-9a-fA-F]+$/.test(hex)) return 0n;
    return BigInt(hex);
  }

  async function approveEvmCowToken({ wallet, chainKey, tokenAddress }) {
    const contracts = getContracts();
    const ethers = getEthers();
    const key = String(chainKey || '').toLowerCase();
    const cfg = COW_CHAINS[key];
    if (!cfg) throw fail('EVM_CHAIN_UNSUPPORTED', { chain: chainKey });
    if (isEvmNativeSentinel(tokenAddress)) {
      throw fail('EVM_NATIVE_APPROVE', { native: cfg.nativeSymbol, wrapped: cfg.wrappedSymbol });
    }
    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    contracts.validateSufficientChainBalance({
      wallet: resolvedWallet,
      chain: key,
      tokenSymbol: cfg.nativeSymbol,
      amount: cfg.gasReserve,
      isNative: false
    });
    const steps = [];
    const tokenLower = String(tokenAddress || '').trim().toLowerCase();
    if (key === 'eth' && tokenLower === '0xdac17f958d2ee523a2206206994597c13d831ec7') {
      const owner = typeof contracts.resolveWalletEvmSender === 'function'
        ? contracts.resolveWalletEvmSender(resolvedWallet, ethers)
        : (resolvedWallet.evmPrivateKey && ethers ? new ethers.Wallet(resolvedWallet.evmPrivateKey).address : (resolvedWallet.mpcEvmAddress || resolvedWallet.evmAddress));
      if (!owner) throw fail('EVM_OWNER_UNAVAILABLE');
      const curAllow = await checkEvmCowAllowance({ chainKey: key, owner, tokenAddress });
      if (curAllow > 0n) {
        steps.push({
          to: tokenAddress,
          data: '0x095ea7b3' + encodeAddressArg32(GPV2_VAULT_RELAYER) + '0'.repeat(64),
          value: '0',
          chainId: cfg.chainId
        });
      }
    }
    const maxUintHex = 'f'.repeat(64);
    steps.push({ to: tokenAddress, data: '0x095ea7b3' + encodeAddressArg32(GPV2_VAULT_RELAYER) + maxUintHex, value: '0', chainId: cfg.chainId });
    return contracts.executeEvmRawSteps({ wallet: resolvedWallet, chainKey: key, steps });
  }

  async function wrapEvmNativeForLimit({ wallet, chainKey, amountRaw }) {
    const contracts = getContracts();
    const key = String(chainKey || '').toLowerCase();
    const cfg = COW_CHAINS[key];
    if (!cfg) throw fail('EVM_WRAP_UNSUPPORTED', { chain: chainKey });
    const amtStr = String(amountRaw || '0').trim();
    if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) throw fail('WRAP_AMOUNT_INVALID');
    const humanAmt = Number(fromBaseUnits(amtStr, 18));
    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    contracts.validateSufficientChainBalance({
      wallet: resolvedWallet,
      chain: key,
      tokenSymbol: cfg.nativeSymbol,
      amount: humanAmt,
      isNative: true,
      gasBuffer: cfg.gasReserve
    });
    return contracts.executeEvmRawSteps({
      wallet: resolvedWallet,
      chainKey: key,
      steps: [{ to: cfg.wrappedNative, data: '0xd0e30db0', value: amtStr, chainId: cfg.chainId }]
    });
  }

  function cowServiceBusyError(key, cfg) {
    const chainLabel = key === 'bsc' ? 'BSC' : (cfg.name || key.toUpperCase());
    return fail('COW_SERVICE_BUSY', { chainLabel });
  }

  async function placeEvmCowLimitOrder({
    wallet,
    chainKey,
    sellToken,
    buyToken,
    sellAmount,
    buyAmount,
    validTo,
    sellUsdValue = null,
    sellBalance = null,
    sellDecimals = 18,
    sellSymbol = 'TOKEN'
  } = {}) {
    const contracts = getContracts();
    const ethers = getEthers();
    if (!contracts || !ethers) throw new Error('EVM signing engine unavailable');
    if (!wallet) throw fail('WALLET_REQUIRED');

    const key = String(chainKey || '').toLowerCase();
    const cfg = COW_CHAINS[key];
    if (!cfg) throw fail('COW_UNSUPPORTED', { chain: chainKey });

    if (isEvmNativeSentinel(sellToken)) {
      throw fail('COW_NATIVE_SELL', { native: cfg.nativeSymbol, wrapped: cfg.wrappedSymbol });
    }
    if (!buyToken || String(sellToken).toLowerCase() === String(buyToken).toLowerCase()) {
      throw fail('COW_DISTINCT_BUY');
    }

    const sellStr = String(sellAmount || '0').trim();
    const buyStr = String(buyAmount || '0').trim();
    if (!/^\d+$/.test(sellStr) || BigInt(sellStr) <= 0n || !/^\d+$/.test(buyStr) || BigInt(buyStr) <= 0n) {
      throw fail('LIMIT_AMOUNT_INVALID');
    }

    if (sellUsdValue !== null && sellUsdValue !== undefined && Number(sellUsdValue) < cfg.minUsd) {
      throw fail('COW_BELOW_MIN_USD', { name: cfg.name, minUsd: cfg.minUsd });
    }

    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    const ownerRaw = typeof contracts.resolveWalletEvmSender === 'function'
      ? contracts.resolveWalletEvmSender(resolvedWallet, ethers)
      : (resolvedWallet.evmPrivateKey ? new ethers.Wallet(resolvedWallet.evmPrivateKey).address : (resolvedWallet.mpcEvmAddress || resolvedWallet.evmAddress));
    if (!ownerRaw) throw fail('EVM_OWNER_UNAVAILABLE');
    const owner = ethers.getAddress(ownerRaw);

    const humanSell = Number(fromBaseUnits(sellStr, sellDecimals));
    const st = getState();
    const bal = sellBalance !== null && sellBalance !== undefined
      ? Number(sellBalance)
      : Number((st && typeof st.getWalletErc20Balance === 'function' ? st.getWalletErc20Balance(resolvedWallet, key, sellToken) : 0) || 0);
    if (!Number.isFinite(bal) || bal < humanSell) {
      throw fail('SELL_BALANCE_INSUFFICIENT', { symbol: sellSymbol, available: bal.toFixed(6) });
    }

    const allowance = await checkEvmCowAllowance({ chainKey: key, owner, tokenAddress: sellToken });
    if (allowance < BigInt(sellStr)) throw fail('COW_APPROVAL_REQUIRED', { symbol: sellSymbol });

    const checksumSell = ethers.getAddress(sellToken);
    const checksumBuy = String(buyToken).toLowerCase() === NATIVE_EVM_SENTINEL
      ? '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'
      : ethers.getAddress(buyToken);

    const expirySec = Number(validTo) > Math.floor(Date.now() / 1000)
      ? Math.floor(Number(validTo))
      : Math.floor(Date.now() / 1000) + 7 * 86400;

    const appDataDoc = JSON.stringify({ version: '1.1.0', metadata: {} });
    const appDataHash = ethers.keccak256(ethers.toUtf8Bytes(appDataDoc));
    const orderMessage = {
      sellToken: checksumSell,
      buyToken: checksumBuy,
      receiver: owner,
      sellAmount: sellStr,
      buyAmount: buyStr,
      validTo: expirySec,
      appData: appDataHash,
      feeAmount: '0',
      kind: 'sell',
      partiallyFillable: true,
      sellTokenBalance: 'erc20',
      buyTokenBalance: 'erc20'
    };

    const domain = buildCowDomain(cfg.chainId);
    const signed = await contracts.signEvmTypedDataUnified({
      wallet: resolvedWallet,
      domain,
      types: COW_ORDER_EIP712_TYPES,
      value: orderMessage
    });
    const signature = signed.signature;

    const res = await fetchJson(`https://api.cow.fi/${cfg.slug}/api/v1/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...orderMessage,
        appData: appDataDoc,
        appDataHash,
        from: owner,
        signingScheme: 'eip712',
        signature
      })
    }, COW_DEFAULT_TIMEOUT_MS);

    if (!res.ok) {
      const desc = String((res.data && (res.data.description || res.data.errorType || res.data.error)) || res.rawText || `HTTP ${res.status}`);
      if (res.status === 429 || res.status === 402 || /x402/i.test(desc)) {
        if (res.status === 402 || /x402/i.test(desc)) throw cowServiceBusyError(key, cfg);
        throw fail('COW_RATE_LIMITED');
      }
      const friendly = typeof contracts.toUserFriendlyError === 'function'
        ? contracts.toUserFriendlyError(desc, text('COW_SUBMIT_FAILED'))
        : desc;
      throw new Error(friendly);
    }

    const orderUid = typeof res.data === 'string' ? res.data : (res.rawText ? res.rawText.replace(/"/g, '').trim() : '');
    return { ok: true, chain: key, orderUid, signature, order: orderMessage };
  }

  async function fetchEvmCowOrders(chainKey, owner) {
    const key = String(chainKey || '').toLowerCase();
    const cfg = COW_CHAINS[key];
    if (!cfg || !owner) return { active: [], history: [], rateLimited: false };
    const res = await fetchJson(
      `https://api.cow.fi/${cfg.slug}/api/v1/account/${encodeURIComponent(owner)}/orders?limit=30`,
      {},
      8000
    ).catch(() => null);
    if (!res) return { active: [], history: [], rateLimited: false };
    if (res.status === 429 || res.status === 402) {
      const desc = String((res.data && (res.data.description || res.data.errorType || res.data.error)) || res.rawText || '');
      const isX402 = res.status === 402 || /x402/i.test(desc);
      return { active: [], history: [], rateLimited: true, unavailable: isX402 };
    }
    if (!res.ok || !Array.isArray(res.data)) return { active: [], history: [], rateLimited: false };

    const active = [];
    const history = [];
    for (const o of res.data) {
      if (!o || !o.uid) continue;
      if (String(o.status || '').toLowerCase() === 'open') active.push(o);
      else history.push(o);
    }
    return { active, history, rateLimited: false };
  }

  async function cancelEvmCowOrder({ wallet, chainKey, orderUid }) {
    const contracts = getContracts();
    const key = String(chainKey || '').toLowerCase();
    const cfg = COW_CHAINS[key];
    if (!cfg) throw fail('EVM_NETWORK_UNSUPPORTED', { chain: chainKey });
    if (!orderUid) throw fail('COW_INVALID_ORDER_UID');
    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    const domain = buildCowDomain(cfg.chainId);
    const signed = await contracts.signEvmTypedDataUnified({
      wallet: resolvedWallet,
      domain,
      types: COW_CANCEL_EIP712_TYPES,
      value: { orderUids: [String(orderUid)] }
    });
    const signature = signed.signature;

    const res = await fetchJson(`https://api.cow.fi/${cfg.slug}/api/v1/orders`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderUids: [String(orderUid)], signature, signingScheme: 'eip712' })
    }, COW_DEFAULT_TIMEOUT_MS);

    if (!res.ok) {
      const desc = String((res.data && (res.data.description || res.data.error)) || res.rawText || `HTTP ${res.status}`);
      if (res.status === 429 || res.status === 402 || /x402/i.test(desc)) {
        if (res.status === 402 || /x402/i.test(desc)) throw cowServiceBusyError(key, cfg);
        throw fail('COW_RATE_LIMITED');
      }
      const friendly = typeof contracts.toUserFriendlyError === 'function'
        ? contracts.toUserFriendlyError(desc, text('COW_CANCEL_FAILED'))
        : desc;
      throw new Error(friendly);
    }
    return { ok: true, orderUid };
  }

  return {
    GPV2_SETTLEMENT,
    GPV2_VAULT_RELAYER,
    COW_CHAINS,
    COW_ORDER_EIP712_TYPES,
    COW_CANCEL_EIP712_TYPES,
    LIMIT_EVM_FALLBACK_TOKENS,
    isEvmNativeSentinel,
    isEvmChainLimitSupported,
    checkEvmCowAllowance,
    approveEvmCowToken,
    wrapEvmNativeForLimit,
    buildCowDomain,
    placeEvmCowLimitOrder,
    fetchEvmCowOrders,
    cancelEvmCowOrder
  };
}
