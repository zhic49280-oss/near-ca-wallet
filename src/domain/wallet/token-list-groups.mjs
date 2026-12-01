// Domain 层 · 首页聚合资产列表的「原始分组」构建（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；代币目录、价格、ERC-20 余额一律由调用方注入。
// 红线：外部未返回余额/价格时为 null（UI 渲染 `--`），绝不写 0 或默认价冒充真实数据。
import {
  NATIVE_ASSET_DEFS,
  NEAR_NEP141_DEFS,
  NEAR_NEP141_META,
  NATIVE_L1_SYMBOLS
} from './token-list-tables.mjs';

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeDeps(deps = {}) {
  const d = deps || {};
  return {
    dexChainTokens: (d.dexChainTokens && typeof d.dexChainTokens === 'object') ? d.dexChainTokens : {},
    unifiedCoreTokens: Array.isArray(d.unifiedCoreTokens) ? d.unifiedCoreTokens : [],
    liveTokens: Array.isArray(d.liveTokens) ? d.liveTokens : [],
    priceFor: typeof d.priceFor === 'function' ? d.priceFor : () => null,
    chainNameFor: typeof d.chainNameFor === 'function' ? d.chainNameFor : () => '',
    erc20BalanceFor: typeof d.erc20BalanceFor === 'function' ? d.erc20BalanceFor : () => null
  };
}

/**
 * 聚合「符号 → 多链余额条目」分组（未做可见性过滤/排序）。
 * 每个 group：{ symbolKey, symbol, primaryToken, price, entries, items, totalBalance, totalUsd }
 */
export function buildAllOnChainAssetGroups(wallet, deps = {}) {
  const { dexChainTokens, unifiedCoreTokens, liveTokens, priceFor, chainNameFor, erc20BalanceFor } = normalizeDeps(deps);
  if (!wallet) return [];

  const groupsMap = new Map();
  const ensureGroup = (sym) => {
    const key = String(sym || '').toUpperCase();
    if (!groupsMap.has(key)) {
      groupsMap.set(key, {
        symbolKey: key,
        symbol: sym,
        primaryToken: null,
        price: priceFor(sym),
        entries: [],
        items: [],
        totalBalance: null,
        totalUsd: null
      });
    }
    return groupsMap.get(key);
  };

  // 1. 原生 L1/L2 链余额
  for (const nd of NATIVE_ASSET_DEFS) {
    const grp = ensureGroup(nd.sym);
    const tokenObj = {
      symbol: nd.sym,
      blockchain: nd.chain,
      assetId: nd.assetId,
      decimals: nd.decimals,
      networkName: nd.name,
      isNative: true
    };
    if (!grp.primaryToken) grp.primaryToken = tokenObj;
    const rawBal = wallet.nativeBalances ? wallet.nativeBalances[nd.balKey] : null;
    grp.entries.push({
      id: `native_${nd.chain}_${nd.sym}`,
      kind: 'native',
      isNative: true,
      blockchain: nd.chain,
      networkName: nd.name,
      assetId: nd.assetId,
      contractAddress: null,
      decimals: nd.decimals,
      balance: finiteOrNull(rawBal),
      token: tokenObj
    });
  }

  // 2. NEAR 链上 NEP-141 代币
  for (const nd of NEAR_NEP141_DEFS) {
    const grp = ensureGroup(nd.sym);
    const tokenObj = {
      symbol: nd.sym,
      blockchain: 'near',
      assetId: nd.assetId,
      contractAddress: nd.contract,
      decimals: nd.decimals,
      networkName: nd.name
    };
    if (!grp.primaryToken) grp.primaryToken = tokenObj;
    const nepEntry = wallet.nearNep141Balances && wallet.nearNep141Balances[nd.contract];
    const bal = nepEntry && typeof nepEntry.formatted === 'number' && Number.isFinite(nepEntry.formatted)
      ? nepEntry.formatted
      : null;
    grp.entries.push({
      id: `nep141_${nd.contract}`,
      kind: 'nep141',
      isNative: false,
      blockchain: 'near',
      networkName: nd.name,
      assetId: nd.assetId,
      contractAddress: nd.contract,
      decimals: nd.decimals,
      balance: bal,
      token: tokenObj
    });
  }

  // 2b. 其余持有的 NEAR NEP-141 生态/LST 代币（RHEA/xRHEA/stNEAR/…）
  const seenNearContracts = new Set(NEAR_NEP141_DEFS.map((x) => x.contract));
  const nearMetaLookup = Object.assign({}, NEAR_NEP141_META);
  const allNearDexList = (dexChainTokens && dexChainTokens.near) || [];
  for (const dt of allNearDexList) {
    if (dt && dt.contractAddress && !nearMetaLookup[dt.contractAddress]) {
      nearMetaLookup[dt.contractAddress] = { sym: dt.symbol, decimals: dt.decimals || 18, token: dt };
    }
  }
  for (const lt of liveTokens) {
    if (lt && String(lt.blockchain || '').toLowerCase() === 'near' && lt.contractAddress && !nearMetaLookup[lt.contractAddress]) {
      nearMetaLookup[lt.contractAddress] = {
        sym: lt.symbol,
        decimals: typeof lt.decimals === 'number' ? lt.decimals : 18,
        token: lt
      };
    }
  }
  if (wallet.nearNep141Balances && typeof wallet.nearNep141Balances === 'object') {
    for (const [cid, nepEntry] of Object.entries(wallet.nearNep141Balances)) {
      if (!cid || seenNearContracts.has(cid) || cid === 'wrap.near') continue;
      const fmt = nepEntry && typeof nepEntry.formatted === 'number' && Number.isFinite(nepEntry.formatted)
        ? nepEntry.formatted
        : null;
      if (!(fmt > 0)) continue;
      seenNearContracts.add(cid);
      const info = nearMetaLookup[cid] || {};
      const sym = nepEntry.symbol || info.sym || (cid.split('.')[0] || 'NEAR').toUpperCase();
      const dec = typeof nepEntry.decimals === 'number' ? nepEntry.decimals : (info.decimals || 18);
      const grp = ensureGroup(sym);
      const tokenObj = info.token || {
        symbol: sym,
        blockchain: 'near',
        assetId: `nep141:${cid}`,
        contractAddress: cid,
        decimals: dec,
        logoURI: nepEntry.icon || undefined,
        networkName: 'NEAR Protocol'
      };
      if (!grp.primaryToken) grp.primaryToken = tokenObj;
      grp.entries.push({
        id: `nep141_${cid}`,
        kind: 'nep141',
        isNative: false,
        blockchain: 'near',
        networkName: 'NEAR Protocol',
        assetId: tokenObj.assetId || `nep141:${cid}`,
        contractAddress: cid,
        decimals: dec,
        balance: fmt,
        token: tokenObj
      });
    }
  }

  // 3. Solana SPL 与 EVM ERC-20 的 DEX 代币
  for (const [chainKey, list] of Object.entries(dexChainTokens || {})) {
    if (chainKey === 'near') continue;
    const chainNativeLoaded = Boolean(
      wallet.nativeBalances &&
      typeof wallet.nativeBalances[chainKey] === 'number' &&
      Number.isFinite(wallet.nativeBalances[chainKey])
    );
    for (const dt of Array.isArray(list) ? list : []) {
      const contract = String(dt && dt.contractAddress ? dt.contractAddress : '');
      const isNativeSentinel = !contract ||
        contract === 'So11111111111111111111111111111111111111112' ||
        contract.toLowerCase() === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' ||
        (chainKey === 'arc' && contract.toLowerCase() === '0x3600000000000000000000000000000000000000');
      if (isNativeSentinel) continue;

      let bal = null;
      if (chainKey === 'sol') {
        const splVal = wallet.splBalances && wallet.splBalances[contract];
        if (typeof splVal === 'number' && Number.isFinite(splVal)) bal = splVal;
      } else {
        const ercVal = erc20BalanceFor(wallet, chainKey, contract);
        if (typeof ercVal === 'number' && Number.isFinite(ercVal)) {
          bal = ercVal;
        } else if (chainNativeLoaded && ['USDC', 'USDT'].includes(String(dt.symbol || '').toUpperCase())) {
          bal = 0;
        }
      }

      // 原生 L1 符号的包装/跨链版本在没有持仓时不并入该符号
      const symUpper = String(dt.symbol || '').toUpperCase();
      if (NATIVE_L1_SYMBOLS.has(symUpper) && !(typeof bal === 'number' && bal > 0)) {
        continue;
      }

      const grp = ensureGroup(dt.symbol);
      if (!grp.primaryToken) grp.primaryToken = dt;

      const matchedCore = unifiedCoreTokens.find(
        (c) => c.blockchain === chainKey && String(c.symbol).toUpperCase() === String(dt.symbol).toUpperCase()
      );

      grp.entries.push({
        id: `token_${chainKey}_${contract}`,
        kind: 'token',
        isNative: false,
        blockchain: chainKey,
        networkName: dt.networkName || chainNameFor(chainKey),
        assetId: matchedCore ? matchedCore.assetId : dt.assetId,
        dexAssetId: dt.assetId,
        contractAddress: contract,
        decimals: dt.decimals,
        balance: bal,
        token: dt
      });
    }
  }

  return Array.from(groupsMap.values()).map((g) => {
    let hasAnyLoaded = false;
    let sum = 0;
    for (const e of g.entries) {
      if (typeof e.balance === 'number' && Number.isFinite(e.balance)) {
        hasAnyLoaded = true;
        sum += e.balance;
      }
    }
    g.totalBalance = hasAnyLoaded ? sum : null;
    g.totalUsd = (g.totalBalance !== null && g.price !== null) ? g.totalBalance * g.price : null;
    g.items = g.entries;
    return g;
  });
}

/**
 * 可见性过滤 + 排序：有余额的符号优先（USD 降序、余额降序），其余按默认核心顺序。
 */
