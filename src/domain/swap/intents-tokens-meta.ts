// Domain 层 · NEAR 链上 FT 元数据/图标回退与 Jupiter 代币检索客户端。
// 纯编排：RPC/HTTP/目录/注册表端口由调用方注入，本模块不碰私钥、不直接 import infra/chains。

import {
  INTENTS_DEFAULT_JUPITER_BASE_URL,
  INTENTS_DEFAULT_TIMEOUT_MS
} from './intents-constants.ts';

/** NEAR RPC 查询端口（Infra 注入）。 */
type NearRpcQueryPort = (payload: unknown, timeoutMs?: number) => Promise<{ ok?: unknown; data?: { result?: { result?: unknown } } } | null>;

/** 注册表端口（图标消毒 / 动态图标登记）。 */
interface TokenRegistryLike {
  sanitizeImageUrl?: (icon: unknown) => string;
  registerDynamicTokenIcons?: (icons: Record<string, string>, opts: Record<string, unknown>) => unknown;
  [field: string]: unknown;
}

/** 图标计划项。 */
interface FtIconPending {
  cid: string;
  cidLower: string;
  symUpper: string;
}

/** 图标查表计划。 */
interface FtIconPlan {
  pending: FtIconPending[];
  byContract?: unknown;
  bySymbol?: unknown;
  [field: string]: unknown;
}

/** 链上 FT 元数据入参。 */
interface NearTokenMetadataArgs {
  contractId?: unknown;
  nearRpcQuery: NearRpcQueryPort;
  registry?: TokenRegistryLike | null;
  cache?: Map<string, unknown> | null;
}

/** FT 图标回填入参。 */
interface FtMetadataIconsArgs {
  nearTokens?: unknown;
  sanitizeImg: (icon: unknown) => string;
  catalog: Record<string, unknown>;
  nearRpcQuery: NearRpcQueryPort;
  iconCache: Map<string, string>;
}

/** Jupiter 代币检索入参。 */
interface JupiterSearchArgs {
  query?: unknown;
  jupiterBaseUrl?: string;
  fetchJson: (url: string, opts: Record<string, unknown>, timeoutMs: unknown) => Promise<{ ok?: unknown; data?: unknown }>;
  timeoutMs?: unknown;
  registry?: TokenRegistryLike | null;
}

export async function fetchNearTokenMetadataOnChainClient({
  contractId,
  nearRpcQuery,
  registry = null,
  cache = null
}: NearTokenMetadataArgs = {} as NearTokenMetadataArgs) {
  const cid = String(contractId || '').trim().toLowerCase();
  if (!cid) return null;
  if (cache && cache.has(cid)) return cache.get(cid);
  const resp = await nearRpcQuery(
    {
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
    },
    3500
  ).catch(() => null);
  const rawBytes = resp && resp.ok && resp.data && resp.data.result && Array.isArray(resp.data.result.result)
    ? resp.data.result.result
    : null;
  if (!rawBytes) return null;
  try {
    const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(rawBytes)));
    if (!meta || typeof meta !== 'object') return null;
    const sanitizeImg = (registry && typeof registry.sanitizeImageUrl === 'function')
      ? registry.sanitizeImageUrl
      : (() => '');
    const out = {
      symbol: String(meta.symbol || '').trim().slice(0, 24),
      decimals: Number.isFinite(Number(meta.decimals)) ? Number(meta.decimals) : 18,
      name: String(meta.name || '').trim().slice(0, 48),
      icon: sanitizeImg(meta.icon)
    };
    if (cache) cache.set(cid, out);
    return out;
  } catch (_) {
    return null;
  }
}

export async function fetchNearFtMetadataIconsClient({
  nearTokens,
  sanitizeImg,
  catalog,
  nearRpcQuery,
  iconCache
}: FtMetadataIconsArgs = {} as FtMetadataIconsArgs) {
  const planNearFtIconLookups = catalog.planNearFtIconLookups as (tokens: unknown, opts: { cachedIcons: unknown }) => FtIconPlan;
  const isRejectedNearFtIcon = catalog.isRejectedNearFtIcon as (icon: unknown) => unknown;
  const mergeNearFtIconResults = catalog.mergeNearFtIconResults as (plan: FtIconPlan, results: unknown[]) => unknown;
  const plan = planNearFtIconLookups(nearTokens, { cachedIcons: iconCache });
  if (plan.pending.length > 0) {
    const settled = await Promise.allSettled(
      plan.pending.map(async ({ cid, cidLower, symUpper }) => {
        const resp = await nearRpcQuery(
          {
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
          },
          3500
        ).catch(() => null);
        const rawBytes = resp && resp.ok && resp.data && resp.data.result && Array.isArray(resp.data.result.result)
          ? resp.data.result.result
          : null;
        if (!rawBytes) return null;
        const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(rawBytes)));
        const rawIcon = meta && typeof meta.icon === 'string' ? meta.icon.trim() : '';
        if (isRejectedNearFtIcon(rawIcon)) return null;
        const safe = sanitizeImg(rawIcon);
        if (!safe) return null;
        iconCache.set(cidLower, safe);
        return { cidLower, symUpper, icon: safe };
      })
    );
    mergeNearFtIconResults(
      plan,
      settled.filter((r) => r.status === 'fulfilled' && r.value).map((r) => (r as PromiseFulfilledResult<unknown>).value)
    );
  }
  return { byContract: plan.byContract, bySymbol: plan.bySymbol };
}

export async function searchJupiterTokensV2Client({
  query,
  jupiterBaseUrl = INTENTS_DEFAULT_JUPITER_BASE_URL,
  fetchJson,
  timeoutMs = INTENTS_DEFAULT_TIMEOUT_MS,
  registry = null
}: JupiterSearchArgs = {} as JupiterSearchArgs) {
  const q = String(query || '').trim();
  if (!q) return [];
  try {
    const resp = await fetchJson(`${jupiterBaseUrl}/tokens/v2/search?query=${encodeURIComponent(q)}`, {}, timeoutMs);
    if (!resp.ok || !Array.isArray(resp.data)) return [];
    const sanitizeImg: (icon: unknown) => string = (registry && typeof registry.sanitizeImageUrl === 'function')
      ? registry.sanitizeImageUrl
      : (u: unknown) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u || '').trim()) ? String(u).trim() : '');
    const symIcons: Record<string, string> = {};
    const out: Record<string, unknown>[] = [];
    for (const item of resp.data) {
      if (!item || !item.id || !item.symbol) continue;
      const symClean = String(item.symbol).trim();
      const safeIcon = sanitizeImg(item.icon);
      if (safeIcon) symIcons[symClean] = safeIcon;
      const parsedPrice = Number(item.usdPrice);
      const isXStock = /xstock/i.test(item.name || '') || (/x$/i.test(symClean) && /^Xs|^Xsc|^Xsb|^Xsp|^Xsa|^Xso/i.test(item.id));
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
