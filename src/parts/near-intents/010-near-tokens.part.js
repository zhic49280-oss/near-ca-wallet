// 代币目录（精度表 / Icon 回退 / 记录归一）唯一实现已下沉到 src/infra/token-catalog.mjs。
  // 本分片只保留网络编排（RPC / FastNear / Jupiter）与旧层需要的薄 delegate；数据与纯逻辑一律引用 Infra，不再自带副本。
  function getTokenCatalog() {
    const infra = getInfra();
    if (!infra || typeof infra.normalizeNep141ContractsInput !== 'function') {
      throw new Error('NEAR token catalog unavailable (src/infra.js missing); run npm run build');
    }
    return infra;
  }

  // 目录数据全是 Infra 的同一份引用（Infra bundle 在 index.html 里先于本分片加载）。
  // Infra 被局部替身/缺失时这里只降级为“没有目录”，绝不复制一份表；真正用到目录的函数会抛明确错误。
  const _tokenCatalogAtLoad = getInfra() || {};
  const DEFAULT_NEAR_NEP141_CONTRACTS = _tokenCatalogAtLoad.DEFAULT_NEAR_NEP141_CONTRACTS || Object.freeze({});
  const SOL_DEXSCREENER_MINTS = _tokenCatalogAtLoad.SOL_DEXSCREENER_MINTS || Object.freeze([]);
  const EVM_NATIVE_SENTINEL_LOWER = _tokenCatalogAtLoad.EVM_NATIVE_SENTINEL_LOWER || '';
  const DEAD_ONECLICK_SYMBOL_REGEX = _tokenCatalogAtLoad.DEAD_ONECLICK_SYMBOL_REGEX || /(?!)/;

  function normalizeNep141ContractsInput(contractsMap) {
    return getTokenCatalog().normalizeNep141ContractsInput(contractsMap, resolveTokenDecimals);
  }

  function isExcludedAutoNearContract(contractId) {
    return getTokenCatalog().isExcludedAutoNearContract(contractId);
  }

  function normalizeDefuseToken(item) {
    return getTokenCatalog().normalizeTokenRecord(item, { networkLabels: NETWORK_LABELS });
  }

  const _nearFtMetaCache = new Map();

  async function fetchNearTokenMetadataOnChain(contractId) {
    const cid = String(contractId || '').trim().toLowerCase();
    if (!cid) return null;
    if (_nearFtMetaCache.has(cid)) return _nearFtMetaCache.get(cid);
    const payload = {
      jsonrpc: '2.0',
      id: `ft_meta_info_${cid}`,
      method: 'query',
      params: {
        request_type: 'call_function',
        finality: 'final',
        account_id: cid,
        method_name: 'ft_metadata',
        args_base64: 'e30='
      }
    };
    const resp = await nearRpcQueryWithFallback(payload, 3500).catch(() => null);
    const rawBytes = resp && resp.ok && resp.data && resp.data.result && Array.isArray(resp.data.result.result)
      ? resp.data.result.result
      : null;
    if (!rawBytes) return null;
    try {
      const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(rawBytes)));
      if (!meta || typeof meta !== 'object') return null;
      const registry = getTokenRegistry();
      const sanitizeImg = (registry && typeof registry.sanitizeImageUrl === 'function')
        ? registry.sanitizeImageUrl
        : (() => '');
      const out = {
        symbol: String(meta.symbol || '').trim().slice(0, 24),
        decimals: Number.isFinite(Number(meta.decimals)) ? Number(meta.decimals) : 18,
        name: String(meta.name || '').trim().slice(0, 48),
        icon: sanitizeImg(meta.icon)
      };
      _nearFtMetaCache.set(cid, out);
      return out;
    } catch (_) {
      return null;
    }
  }

  /**
   * Queries real NEP-141 token contracts on the NEAR blockchain via FastNear aggregated `/ft` API
   * (1 HTTP request for multi-token queries) with automatic fallback to `ft_balance_of` RPC calls.
   * Returns { [contractId]: { raw: string, formatted: number } } or null if RPC fails across all contracts.
   */
  async function fetchNearNep141Balances(nearAccountId, contractsMap = DEFAULT_NEAR_NEP141_CONTRACTS) {
    const accountId = String(nearAccountId || '').trim();
    const isDefaultQuery = contractsMap === DEFAULT_NEAR_NEP141_CONTRACTS || !contractsMap;
    const map = normalizeNep141ContractsInput(contractsMap);
    const entries = Object.entries(map);
    if (!accountId || entries.length === 0) return {};

    const results = {};
    let anySuccess = false;

    const applyAliases = () => {
      const aliasPairs = (contractsMap && typeof contractsMap === 'object' && !Array.isArray(contractsMap))
        ? Object.entries(contractsMap).filter(([, v]) => typeof v === 'string' && v.trim())
        : [];
      for (const [alias, cid] of aliasPairs) {
        if (results[cid.trim()] && !results[alias]) {
          results[alias] = results[cid.trim()];
        }
      }
    };

    const queryDirectFtBalance = async (contractId, decimals) => {
      const argsBase64 = utf8ToBase64(JSON.stringify({ account_id: accountId }));
      try {
        const resp = await nearRpcQueryWithFallback(
          {
            jsonrpc: '2.0',
            id: `nep141-bal-${contractId}`,
            method: 'query',
            params: {
              request_type: 'call_function',
              finality: 'final',
              account_id: contractId,
              method_name: 'ft_balance_of',
              args_base64: argsBase64
            }
          },
          5000
        );
        if (!resp || !resp.ok || !resp.data) return;
        if (resp.data.error) {
          if (isUnknownNearAccountError(resp.data.error)) {
            anySuccess = true;
            results[contractId] = { raw: '0', formatted: 0 };
          }
          return;
        }
        const rawByteArray = resp.data.result && resp.data.result.result;
        if (!Array.isArray(rawByteArray)) return;
        const decodedText = new TextDecoder().decode(new Uint8Array(rawByteArray));
        const parsedVal = JSON.parse(decodedText);
        const raw = parsedVal !== null && parsedVal !== undefined ? String(parsedVal) : '0';
        const formatted = Number(fromBaseUnits(raw, decimals));
        anySuccess = true;
        results[contractId] = {
          raw,
          formatted: Number.isFinite(formatted) ? formatted : 0
        };
      } catch (_) {}
    };

    if (entries.length > 2) {
      try {
        const fnResp = await fetchJsonWithTimeout(
          `${FASTNEAR_API_URL}/v1/account/${encodeURIComponent(accountId)}/ft`,
          {},
          4000
        );
        if (fnResp && fnResp.ok && fnResp.data && Array.isArray(fnResp.data.tokens)) {
          const balByContract = Object.create(null);
          const missingBalContracts = new Set();
          for (const tok of fnResp.data.tokens) {
            if (tok && tok.contract_id) {
              const cidLow = String(tok.contract_id).trim().toLowerCase();
              if (tok.balance === null || tok.balance === undefined || String(tok.balance).trim() === '') {
                missingBalContracts.add(cidLow);
              } else {
                balByContract[cidLow] = String(tok.balance);
              }
            }
          }
          const directFallbacks = [];
          for (const [contractId, decimals] of entries) {
            const cidLow = String(contractId).trim().toLowerCase();
            if (missingBalContracts.has(cidLow)) {
              directFallbacks.push([contractId, decimals]);
              continue;
            }
            const raw = balByContract[cidLow] || '0';
            const formatted = Number(fromBaseUnits(raw, decimals));
            results[contractId] = {
              raw,
              formatted: Number.isFinite(formatted) ? formatted : 0
            };
          }
          if (directFallbacks.length > 0) {
            await Promise.all(directFallbacks.map(([cid, dec]) => queryDirectFtBalance(cid, dec)));
          }
          if (isDefaultQuery) {
            const seenLower = new Set(Object.keys(results).map((k) => k.toLowerCase()));
            const registry = getTokenRegistry();
            const unknownDynamic = [];
            for (const tok of fnResp.data.tokens) {
              if (!tok || !tok.contract_id) continue;
              const rawCid = String(tok.contract_id).trim();
              const cidLow = rawCid.toLowerCase();
              if (seenLower.has(cidLow) || isExcludedAutoNearContract(cidLow)) continue;
              const rawStr = tok.balance !== null && tok.balance !== undefined ? String(tok.balance).trim() : '';
              if (!/^\d+$/.test(rawStr)) continue;
              let posBal = false;
              try { posBal = BigInt(rawStr) > 0n; } catch (_) {}
              if (!posBal) continue;
              const liveMatch = (Array.isArray(_cachedDefuseTokens) ? _cachedDefuseTokens : []).find(
                (t) => t && String(t.blockchain || '').toLowerCase() === 'near' && String(t.contractAddress || '').toLowerCase() === cidLow
              );
              const regMatch = !liveMatch && registry && typeof registry.findTokenByAssetId === 'function'
                ? registry.findTokenByAssetId(`nep141:${rawCid}`, 'near')
                : null;
              const metaKnown = liveMatch || regMatch;
              if (metaKnown) {
                const dec = typeof metaKnown.decimals === 'number' ? metaKnown.decimals : resolveTokenDecimals(`nep141:${rawCid}`);
                const formatted = Number(fromBaseUnits(rawStr, dec));
                results[rawCid] = {
                  raw: rawStr,
                  formatted: Number.isFinite(formatted) ? formatted : 0,
                  symbol: metaKnown.symbol || undefined,
                  decimals: dec,
                  icon: metaKnown.logoURI || undefined
                };
                seenLower.add(cidLow);
              } else {
                unknownDynamic.push({ cid: rawCid, raw: rawStr });
                seenLower.add(cidLow);
              }
            }
            if (unknownDynamic.length > 0) {
              await Promise.all(unknownDynamic.slice(0, 8).map(async (item) => {
                const meta = await fetchNearTokenMetadataOnChain(item.cid);
                if (!meta || !meta.symbol || /DEPRECATED|TESTNEBULA/i.test(`${meta.symbol} ${meta.name}`)) return;
                const formatted = Number(fromBaseUnits(item.raw, meta.decimals));
                if (!(formatted > 0)) return;
                results[item.cid] = {
                  raw: item.raw,
                  formatted: Number.isFinite(formatted) ? formatted : 0,
                  symbol: meta.symbol,
                  decimals: meta.decimals,
                  icon: meta.icon || undefined
                };
              }));
            }
          }
          applyAliases();
          return results;
        }
      } catch (_) {}
    }

    await Promise.all(entries.map(([contractId, decimals]) => queryDirectFtBalance(contractId, decimals)));

    applyAliases();
    return anySuccess ? results : null;
  }

  /**
   * Queries intents.near mt_batch_balance_of for unified multi-token balances.
   * Returns { [assetId]: { raw: string, formatted: number } } or null on RPC failure.
   */
  async function fetchIntentsUnifiedBalances(nearAccountId, assetIds = []) {
    const accountId = String(nearAccountId || '').trim();
    if (!accountId || !Array.isArray(assetIds) || assetIds.length === 0) {
      return {};
    }

    const argsBase64 = utf8ToBase64(
      JSON.stringify({
        account_id: accountId,
        token_ids: assetIds
      })
    );

    try {
      const resp = await nearRpcQueryWithFallback(
        {
          jsonrpc: '2.0',
          id: 'intents-mt-batch-balance',
          method: 'query',
          params: {
            request_type: 'call_function',
            finality: 'final',
            account_id: INTENTS_CONTRACT_ID,
            method_name: 'mt_batch_balance_of',
            args_base64: argsBase64
          }
        },
        5000
      );

      if (!resp || !resp.ok || !resp.data || resp.data.error) {
        return null;
      }
      const rawByteArray = resp.data.result && resp.data.result.result;
      if (!Array.isArray(rawByteArray)) {
        return null;
      }

      const decodedText = new TextDecoder().decode(new Uint8Array(rawByteArray));
      const balances = JSON.parse(decodedText);
      if (!Array.isArray(balances)) {
        return null;
      }

      const result = {};
      for (let i = 0; i < assetIds.length; i++) {
        const assetId = assetIds[i];
        const raw = balances[i] !== undefined && balances[i] !== null ? String(balances[i]) : '0';
        const decimals = resolveTokenDecimals(assetId);
        const formatted = Number(fromBaseUnits(raw, decimals));
        result[assetId] = {
          raw,
          formatted: Number.isFinite(formatted) ? formatted : 0
        };
      }
      return result;
    } catch (_) {
      return null;
    }
  }

  const _nearFtIconCache = new Map();

  /**
   * ft_metadata 图标回退：去重/缓存命中/占位图剔除的唯一实现在 Infra（token-catalog.mjs），
   * 这里只负责把待查合约并发打到 NEAR RPC。
   */
  async function fetchNearFtMetadataIcons(nearTokens, sanitizeImg) {
    const catalog = getTokenCatalog();
    const plan = catalog.planNearFtIconLookups(nearTokens, { cachedIcons: _nearFtIconCache });

    if (plan.pending.length > 0) {
      const settled = await Promise.allSettled(
        plan.pending.map(async ({ cid, cidLower, symUpper }) => {
          const payload = {
            jsonrpc: '2.0',
            id: `ft_meta_${cidLower}`,
            method: 'query',
            params: {
              request_type: 'call_function',
              finality: 'final',
              account_id: cid,
              method_name: 'ft_metadata',
              args_base64: 'e30='
            }
          };
          const resp = await nearRpcQueryWithFallback(payload, 3500).catch(() => null);
          const rawBytes = resp && resp.ok && resp.data && resp.data.result && Array.isArray(resp.data.result.result)
            ? resp.data.result.result
            : null;
          if (!rawBytes) return null;
          const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(rawBytes)));
          const rawIcon = meta && typeof meta.icon === 'string' ? meta.icon.trim() : '';
          if (catalog.isRejectedNearFtIcon(rawIcon)) return null;
          const safe = sanitizeImg(rawIcon);
          if (!safe) return null;
          _nearFtIconCache.set(cidLower, safe);
          return { cidLower, symUpper, icon: safe };
        })
      );
      catalog.mergeNearFtIconResults(
        plan,
        settled.filter((r) => r.status === 'fulfilled' && r.value).map((r) => r.value)
      );
    }

    return { byContract: plan.byContract, bySymbol: plan.bySymbol };
  }

  /**
   * Searches live Solana tokens on Jupiter V2 Search API (`lite-api.jup.ag/tokens/v2/search`).
   */
  async function searchJupiterTokensV2(query) {
    const q = String(query || '').trim();
    if (!q) return [];
    try {
      const resp = await fetchJsonWithTimeout(
        `${JUPITER_BASE_URL}/tokens/v2/search?query=${encodeURIComponent(q)}`,
        {},
        DEFAULT_TIMEOUT_MS
      );
      if (!resp.ok || !Array.isArray(resp.data)) return [];
      const registry = getTokenRegistry();
      const sanitizeImg = (registry && typeof registry.sanitizeImageUrl === 'function')
        ? registry.sanitizeImageUrl
        : (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u || '').trim()) ? String(u).trim() : '');
      const symIcons = {};
      const out = [];
      for (const item of resp.data) {
        if (!item || !item.id || !item.symbol) continue;
        const symClean = String(item.symbol).trim();
        const safeIcon = sanitizeImg(item.icon);
        if (safeIcon) symIcons[symClean] = safeIcon;
        const parsedPrice = Number(item.usdPrice);
        const isXStock = /xstock/i.test(item.name || '') || /x$/i.test(symClean) && /^Xs|^Xsc|^Xsb|^Xsp|^Xsa|^Xso/i.test(item.id);
        out.push({
          symbol: symClean,
          name: item.name || symClean,
          blockchain: 'sol',
          assetId: item.id,
          contractAddress: item.id,
          decimals: typeof item.decimals === 'number' ? item.decimals : 6,
          networkName: isXStock ? 'Solana (xStocks)' : 'Solana',
          category: isXStock ? 'xstock' : undefined,
          logoURI: safeIcon || '',
          price: Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : null
        });
      }
      if (registry && typeof registry.registerDynamicTokenIcons === 'function') {
        registry.registerDynamicTokenIcons(symIcons, {});
      }
      return out;
    } catch (_) {
      return [];
    }
  }

  let _livePricesCache = { ts: 0, list: null };
  let _livePricesInFlight = null;
  let _ftIconBgStarted = false;
