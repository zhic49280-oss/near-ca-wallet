// Domain 层 · NEAR RPC 池与余额查询编排（原生 NEAR / NEP-141 / intents.near 统一余额）。
// 纯编排：网络/存储/注册表端口由调用方注入，本模块不碰私钥、不直接 import infra/chains。

import {
  INTENTS_CONTRACT_ID,
  INTENTS_FASTNEAR_API_URL,
  INTENTS_NEAR_RPC_ENDPOINTS,
  utf8ToBase64
} from './intents-constants.mjs';
import { fetchNearTokenMetadataOnChainClient } from './intents-tokens-meta.mjs';

export function isUnknownNearAccountError(rpcError, infra) {
  return Boolean(infra && typeof infra.isUnknownNearAccountError === 'function' && infra.isUnknownNearAccountError(rpcError));
}

export function createNearRpcClient({
  endpoints = INTENTS_NEAR_RPC_ENDPOINTS,
  cooldownStore = null,
  getInfra,
  fetchJson,
  makeAbortError
} = {}) {
  let rpcPool = null;
  let deduper = null;

  const getPool = () => {
    if (rpcPool) return rpcPool;
    const infra = getInfra();
    rpcPool = infra.createRpcPool({
      endpoints,
      defaultCooldownMs: 90_000,
      cooldownStore: cooldownStore || Object.create(null)
    });
    return rpcPool;
  };

  const getDeduper = () => {
    if (deduper) return deduper;
    const infra = getInfra();
    if (!infra || typeof infra.createInFlightDeduper !== 'function') return null;
    deduper = infra.createInFlightDeduper({ makeAbortError });
    return deduper;
  };

  const execWithFallback = async (body, timeoutMs, signal = null) => {
    const infra = getInfra();
    const pool = getPool();
    let lastResp = null;
    try {
      return await pool.run(
        async (rpcUrl, legSig) => {
          const resp = await fetchJson(
            rpcUrl,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body,
              signal: legSig
            },
            timeoutMs
          );
          const decision = typeof infra.classifyNearRpcResponse === 'function'
            ? infra.classifyNearRpcResponse(resp)
            : {
                action: resp && resp.ok && resp.data && (!resp.data.error || isUnknownNearAccountError(resp.data.error, infra))
                  ? 'success'
                  : 'retry',
                cooldownMs: 30_000
              };
          if (decision.action === 'success') return infra.success(resp);
          lastResp = resp;
          return infra.retry(decision.cooldownMs);
        },
        { signal }
      );
    } catch (err) {
      if (infra && err && err.code === infra.ERR_ABORTED) throw err;
      if (signal && signal.aborted) throw makeAbortError();
      return lastResp;
    }
  };

  async function queryWithFallback(payloadObj, timeoutMs = 4500, signal = null) {
    if (signal && signal.aborted) throw makeAbortError();
    const body = typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj);
    const activeDeduper = getDeduper();
    if (!activeDeduper) return execWithFallback(body, timeoutMs, signal);
    return activeDeduper.run(body, (legSig) => execWithFallback(body, timeoutMs, legSig), { signal });
  }

  return { queryWithFallback };
}

export async function fetchNearNativeBalanceClient({
  nearAccountId,
  nearRpcQuery,
  isUnknownNearAccount,
  fromBaseUnits
} = {}) {
  const accountId = String(nearAccountId || '').trim();
  if (!accountId) return 0;

  const resp = await nearRpcQuery(
    {
      jsonrpc: '2.0',
      id: 'near-view-account',
      method: 'query',
      params: { request_type: 'view_account', finality: 'final', account_id: accountId }
    },
    5000
  ).catch(() => null);

  if (!resp || !resp.ok || !resp.data) return null;
  if (resp.data.error) return isUnknownNearAccount(resp.data.error) ? 0 : null;
  if (resp.data.result && resp.data.result.amount !== undefined) {
    return Number(fromBaseUnits(String(resp.data.result.amount), 24));
  }
  return null;
}

export async function fetchNearNep141BalancesClient({
  nearAccountId,
  contractsMap,
  defaultContracts,
  fastNearApiUrl = INTENTS_FASTNEAR_API_URL,
  fetchJson,
  nearRpcQuery,
  isUnknownNearAccount,
  normalizeContractsInput,
  isExcludedAutoContract,
  fromBaseUnits,
  resolveTokenDecimals,
  registry = null,
  cachedDefuseTokens = [],
  metaCache = null
} = {}) {
  const accountId = String(nearAccountId || '').trim();
  const isDefaultQuery = contractsMap === defaultContracts || !contractsMap;
  const map = normalizeContractsInput(contractsMap);
  const entries = Object.entries(map);
  if (!accountId || entries.length === 0) return {};

  const results = {};
  let anySuccess = false;

  const applyAliases = () => {
    const aliasPairs = (contractsMap && typeof contractsMap === 'object' && !Array.isArray(contractsMap))
      ? Object.entries(contractsMap).filter(([, v]) => typeof v === 'string' && v.trim())
      : [];
    for (const [alias, cid] of aliasPairs) {
      if (results[cid.trim()] && !results[alias]) results[alias] = results[cid.trim()];
    }
  };

  const queryDirectFtBalance = async (contractId, decimals) => {
    const argsBase64 = utf8ToBase64(JSON.stringify({ account_id: accountId }));
    try {
      const resp = await nearRpcQuery(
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
        if (isUnknownNearAccount(resp.data.error)) {
          anySuccess = true;
          results[contractId] = { raw: '0', formatted: 0 };
        }
        return;
      }
      const rawByteArray = resp.data.result && resp.data.result.result;
      if (!Array.isArray(rawByteArray)) return;
      const parsedVal = JSON.parse(new TextDecoder().decode(new Uint8Array(rawByteArray)));
      const raw = parsedVal !== null && parsedVal !== undefined ? String(parsedVal) : '0';
      const formatted = Number(fromBaseUnits(raw, decimals));
      anySuccess = true;
      results[contractId] = { raw, formatted: Number.isFinite(formatted) ? formatted : 0 };
    } catch (_) {}
  };

  if (entries.length > 2) {
    try {
      const fnResp = await fetchJson(`${fastNearApiUrl}/v1/account/${encodeURIComponent(accountId)}/ft`, {}, 4000);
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
          results[contractId] = { raw, formatted: Number.isFinite(formatted) ? formatted : 0 };
        }
        if (directFallbacks.length > 0) {
          await Promise.all(directFallbacks.map(([cid, dec]) => queryDirectFtBalance(cid, dec)));
        }
        if (isDefaultQuery) {
          const seenLower = new Set(Object.keys(results).map((k) => k.toLowerCase()));
          const unknownDynamic = [];
          const defuseList = Array.isArray(cachedDefuseTokens) ? cachedDefuseTokens : [];
          for (const tok of fnResp.data.tokens) {
            if (!tok || !tok.contract_id) continue;
            const rawCid = String(tok.contract_id).trim();
            const cidLow = rawCid.toLowerCase();
            if (seenLower.has(cidLow) || isExcludedAutoContract(cidLow)) continue;
            const rawStr = tok.balance !== null && tok.balance !== undefined ? String(tok.balance).trim() : '';
            if (!/^\d+$/.test(rawStr)) continue;
            let posBal = false;
            try { posBal = BigInt(rawStr) > 0n; } catch (_) {}
            if (!posBal) continue;
            const liveMatch = defuseList.find(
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
              const meta = await fetchNearTokenMetadataOnChainClient({ contractId: item.cid, nearRpcQuery, registry, cache: metaCache });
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

export async function fetchIntentsUnifiedBalancesClient({
  nearAccountId,
  assetIds = [],
  intentsContractId = INTENTS_CONTRACT_ID,
  nearRpcQuery,
  fromBaseUnits,
  resolveTokenDecimals
} = {}) {
  const accountId = String(nearAccountId || '').trim();
  if (!accountId || !Array.isArray(assetIds) || assetIds.length === 0) return {};

  const argsBase64 = utf8ToBase64(JSON.stringify({ account_id: accountId, token_ids: assetIds }));
  try {
    const resp = await nearRpcQuery(
      {
        jsonrpc: '2.0',
        id: 'intents-mt-batch-balance',
        method: 'query',
        params: {
          request_type: 'call_function',
          finality: 'final',
          account_id: intentsContractId,
          method_name: 'mt_batch_balance_of',
          args_base64: argsBase64
        }
      },
      5000
    );
    if (!resp || !resp.ok || !resp.data || resp.data.error) return null;
    const rawByteArray = resp.data.result && resp.data.result.result;
    if (!Array.isArray(rawByteArray)) return null;
    const balances = JSON.parse(new TextDecoder().decode(new Uint8Array(rawByteArray)));
    if (!Array.isArray(balances)) return null;

    const result = {};
    for (let i = 0; i < assetIds.length; i += 1) {
      const assetId = assetIds[i];
      const raw = balances[i] !== undefined && balances[i] !== null ? String(balances[i]) : '0';
      const formatted = Number(fromBaseUnits(raw, resolveTokenDecimals(assetId)));
      result[assetId] = { raw, formatted: Number.isFinite(formatted) ? formatted : 0 };
    }
    return result;
  } catch (_) {
    return null;
  }
}
