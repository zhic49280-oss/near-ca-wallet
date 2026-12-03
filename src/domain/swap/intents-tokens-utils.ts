// Domain 层 · NEAR RPC 池与余额查询编排（原生 NEAR / NEP-141 / intents.near 统一余额）。
// 纯编排：网络/存储/注册表端口由调用方注入，本模块不碰私钥、不直接 import infra/chains。
//
// 类型口径：RPC 端口统一返回 NearRpcResponse 信封（data.result.result 是 NEAR 的 base64 字节数组）；
// 余额一律 { raw: 十进制字符串, formatted: number }，缺数据返回 null 而不是 0。

import {
  INTENTS_CONTRACT_ID,
  INTENTS_FASTNEAR_API_URL,
  INTENTS_NEAR_RPC_ENDPOINTS,
  utf8ToBase64
} from './intents-constants.mjs';
import { fetchNearTokenMetadataOnChainClient } from './intents-tokens-meta.mjs';
import type { NearRpcResponse } from './client-types.ts';

// 同层 .mjs 的 1:1 调用契约：默认值会让 tsc 把可选参数推成 null 窄类型，这里按真实调用形状重新声明；
// 运行期仍是同一个函数对象，调用点与迁移前逐字一致。
const fetchTokenMetadata = fetchNearTokenMetadataOnChainClient as unknown as (args: {
  contractId: string;
  nearRpcQuery: NearRpcQueryPort;
  registry?: TokenRegistryPort | null;
  cache?: unknown;
}) => Promise<{ symbol?: string; name?: string; decimals: number; icon?: string } | null>;

/** NEAR RPC 查询端口（RPC 池 / 单次请求统一签名）。 */
export type NearRpcQueryPort = (payload: unknown, timeoutMs?: number) => Promise<NearRpcResponse | null>;

/** HTTP 端口（Infra 注入，返回归一化信封）。 */
export type FetchJsonPort = (url: string, opts: Record<string, unknown>, timeoutMs?: number) => Promise<NearRpcResponse>;

/** RPC 池端口（Infra 提供；run 内部完成轮询/冷却）。 */
export interface NearRpcPool {
  run(
    leg: (rpcUrl: string, legSignal: AbortSignal | null) => Promise<unknown>,
    opts: { signal: AbortSignal | null }
  ): Promise<unknown>;
}

/** 单飞去重端口（同一 body 在飞行中只发一次）。 */
export interface InFlightDeduper {
  run<T>(key: string, leg: (signal: AbortSignal | null) => Promise<T>, opts: { signal: AbortSignal | null }): Promise<T>;
}

/** NEAR RPC 的 Infra 端口集合。 */
export interface NearRpcInfra {
  createRpcPool(args: {
    endpoints: readonly string[];
    defaultCooldownMs: number;
    cooldownStore: unknown;
  }): NearRpcPool;
  createInFlightDeduper?(args: { makeAbortError: () => Error }): InFlightDeduper;
  isUnknownNearAccountError?(rpcError: unknown): boolean;
  classifyNearRpcResponse?(resp: NearRpcResponse): { action: string; cooldownMs?: number };
  success(resp: NearRpcResponse): unknown;
  retry(cooldownMs: number | undefined): unknown;
  ERR_ABORTED?: string;
}

/** 余额行（raw 保持 base units 十进制字符串）。 */
export interface BalanceEntry {
  raw: string;
  formatted: number;
  symbol?: string;
  decimals?: number;
  icon?: string;
}

/** 注册表端口（可选；用于给动态发现的 NEP-141 补元数据）。 */
export interface TokenRegistryPort {
  findTokenByAssetId?(assetId: string, chain?: string): {
    symbol?: string;
    decimals?: number;
    logoURI?: string;
  } | null;
}

export function isUnknownNearAccountError(rpcError: unknown, infra: NearRpcInfra | null | undefined): boolean {
  return Boolean(infra && typeof infra.isUnknownNearAccountError === 'function' && infra.isUnknownNearAccountError(rpcError));
}

export function createNearRpcClient({
  endpoints = INTENTS_NEAR_RPC_ENDPOINTS,
  cooldownStore = null,
  getInfra,
  fetchJson,
  makeAbortError
}: {
  endpoints?: readonly string[];
  cooldownStore?: unknown;
  getInfra: () => NearRpcInfra;
  fetchJson: FetchJsonPort;
  makeAbortError: () => Error;
}): { queryWithFallback: NearRpcQueryPort } {
  let rpcPool: NearRpcPool | null = null;
  let deduper: InFlightDeduper | null = null;

  const getPool = (): NearRpcPool => {
    if (rpcPool) return rpcPool;
    const infra = getInfra();
    rpcPool = infra.createRpcPool({
      endpoints,
      defaultCooldownMs: 90_000,
      cooldownStore: cooldownStore || Object.create(null)
    });
    return rpcPool;
  };

  const getDeduper = (): InFlightDeduper | null => {
    if (deduper) return deduper;
    const infra = getInfra();
    if (!infra || typeof infra.createInFlightDeduper !== 'function') return null;
    deduper = infra.createInFlightDeduper({ makeAbortError });
    return deduper;
  };

  const execWithFallback = async (body: string, timeoutMs?: number, signal: AbortSignal | null = null): Promise<unknown> => {
    const infra = getInfra();
    const pool = getPool();
    let lastResp: NearRpcResponse | null = null;
    try {
      return await pool.run(
        async (rpcUrl: string, legSig: AbortSignal | null) => {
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
      const errCode = err && typeof err === 'object' && 'code' in err ? (err as { code?: unknown }).code : undefined;
      if (infra && errCode === infra.ERR_ABORTED) throw err;
      if (signal && signal.aborted) throw makeAbortError();
      return lastResp;
    }
  };

  async function queryWithFallback(payloadObj: unknown, timeoutMs = 4500, signal: AbortSignal | null = null): Promise<NearRpcResponse | null> {
    if (signal && signal.aborted) throw makeAbortError();
    const body = typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj);
    const activeDeduper = getDeduper();
    if (!activeDeduper) return execWithFallback(body, timeoutMs, signal) as Promise<NearRpcResponse | null>;
    return activeDeduper.run(body, (legSig) => execWithFallback(body, timeoutMs, legSig) as Promise<NearRpcResponse | null>, { signal });
  }

  return { queryWithFallback };
}

export async function fetchNearNativeBalanceClient({
  nearAccountId,
  nearRpcQuery,
  isUnknownNearAccount,
  fromBaseUnits
}: {
  nearAccountId?: unknown;
  nearRpcQuery: NearRpcQueryPort;
  isUnknownNearAccount: (rpcError: unknown) => boolean;
  fromBaseUnits: (raw: string, decimals: number) => string;
}): Promise<number | null> {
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
}: {
  nearAccountId?: unknown;
  contractsMap?: Record<string, string> | null;
  defaultContracts?: Record<string, string> | null;
  fastNearApiUrl?: string;
  fetchJson: FetchJsonPort;
  nearRpcQuery: NearRpcQueryPort;
  isUnknownNearAccount: (rpcError: unknown) => boolean;
  normalizeContractsInput: (input: unknown) => Record<string, number>;
  isExcludedAutoContract: (contractId: string) => boolean;
  fromBaseUnits: (raw: string, decimals: number) => string;
  resolveTokenDecimals: (assetId: string) => number;
  registry?: TokenRegistryPort | null;
  cachedDefuseTokens?: Array<{
    blockchain?: string;
    contractAddress?: string;
    symbol?: string;
    decimals?: number;
    logoURI?: string;
  }>;
  metaCache?: unknown;
}): Promise<Record<string, BalanceEntry> | null> {
  const accountId = String(nearAccountId || '').trim();
  const isDefaultQuery = contractsMap === defaultContracts || !contractsMap;
  const map = normalizeContractsInput(contractsMap);
  const entries = Object.entries(map);
  if (!accountId || entries.length === 0) return {};

  const results: Record<string, BalanceEntry> = {};
  let anySuccess = false;

  const applyAliases = (): void => {
    const aliasPairs = (contractsMap && typeof contractsMap === 'object' && !Array.isArray(contractsMap))
      ? Object.entries(contractsMap).filter(([, v]) => typeof v === 'string' && v.trim())
      : [];
    for (const [alias, cid] of aliasPairs) {
      if (results[cid.trim()] && !results[alias]) results[alias] = results[cid.trim()];
    }
  };

  const queryDirectFtBalance = async (contractId: string, decimals: number): Promise<void> => {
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
        const balByContract: Record<string, string> = Object.create(null) as Record<string, string>;
        const missingBalContracts = new Set<string>();
        for (const tok of fnResp.data.tokens) {
          const row = tok as { contract_id?: unknown; balance?: unknown } | null;
          if (row && row.contract_id) {
            const cidLow = String(row.contract_id).trim().toLowerCase();
            if (row.balance === null || row.balance === undefined || String(row.balance).trim() === '') {
              missingBalContracts.add(cidLow);
            } else {
              balByContract[cidLow] = String(row.balance);
            }
          }
        }
        const directFallbacks: Array<[string, number]> = [];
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
          const unknownDynamic: Array<{ cid: string; raw: string }> = [];
          const defuseList = Array.isArray(cachedDefuseTokens) ? cachedDefuseTokens : [];
          for (const tok of fnResp.data.tokens) {
            const row = tok as { contract_id?: unknown; balance?: unknown } | null;
            if (!row || !row.contract_id) continue;
            const rawCid = String(row.contract_id).trim();
            const cidLow = rawCid.toLowerCase();
            if (seenLower.has(cidLow) || isExcludedAutoContract(cidLow)) continue;
            const rawStr = row.balance !== null && row.balance !== undefined ? String(row.balance).trim() : '';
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
              const meta = await fetchTokenMetadata({ contractId: item.cid, nearRpcQuery, registry, cache: metaCache });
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
}: {
  nearAccountId?: unknown;
  assetIds?: readonly string[];
  intentsContractId?: string;
  nearRpcQuery: NearRpcQueryPort;
  fromBaseUnits: (raw: string, decimals: number) => string;
  resolveTokenDecimals: (assetId: string) => number;
}): Promise<Record<string, BalanceEntry> | null> {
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

    const result: Record<string, BalanceEntry> = {};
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
