// Chains 层 · Solana 余额整形与费用账户（ATA）解析：唯一实现。
// 旧分片（040-solana）只做 3 个只读 RPC 调用与注入（金额换算、ATA 缓存表），不在这里重写整形。
// 不产生假数据：代币账户两路都拿不到时置 `splFetchFailed=true`，由调用方决定保留旧缓存。

import {
  aggregateTokenHoldings,
  firstTokenAccountPubkey,
  parseOwnedTokenAccounts
} from './accounts.mjs';

function toUiAmountDefault(raw, decimals = 0) {
  const value = Number(raw);
  if (!Number.isFinite(value)) return 0;
  const dec = Number(decimals) || 0;
  return dec > 0 ? value / 10 ** dec : value;
}

/**
 * `getBalance` + `getTokenAccountsByOwner`（SPL / Token-2022）原始响应 → 旧层余额结构。
 *
 * - lamports 缺失/非数字按 0 处理（节点没返回余额时不伪造金额，只代表「当前为 0 lamports」）；
 * - 代币账户两路都失败 → `splFetchFailed=true`，调用方据此保留上一次缓存；
 * - `mintAddresses` 里请求过但链上没有 ATA 的 mint 补 `{raw:'0',decimals:0,formatted:0,hasAta:false}`；
 * - `toUiAmount(raw, decimals)` 是十进制换算端口（旧层注入 Domain 的 fromBaseUnits，保证精度口径一致）。
 *
 * @returns {{ solAddress: string, nativeLamports: string, nativeSol: number, tokens: Object, ataMints: string[], splFetchFailed: boolean }}
 */
export function shapeSolanaNativeAndSplBalances({
  solAddress,
  balanceRes = null,
  splRes = null,
  token2022Res = null,
  mintAddresses = [],
  toUiAmount = toUiAmountDefault
} = {}) {
  const lamports = balanceRes && typeof balanceRes.value === 'number' ? balanceRes.value : 0;
  const holdings = aggregateTokenHoldings([
    parseOwnedTokenAccounts(splRes),
    parseOwnedTokenAccounts(token2022Res)
  ]);

  const tokens = {};
  for (const [mint, entry] of Object.entries(holdings.tokens)) {
    tokens[mint] = {
      raw: entry.raw,
      decimals: entry.decimals,
      formatted: toUiAmount(entry.raw, entry.decimals),
      hasAta: true
    };
  }

  const splFetchOk = splRes !== null || token2022Res !== null;
  if (splFetchOk && Array.isArray(mintAddresses)) {
    for (const mint of mintAddresses) {
      if (mint && !tokens[mint]) tokens[mint] = { raw: '0', decimals: 0, formatted: 0, hasAta: false };
    }
  }

  return {
    solAddress: String(solAddress || '').trim(),
    nativeLamports: String(lamports),
    nativeSol: toUiAmount(String(lamports), 9),
    tokens,
    ataMints: holdings.ataMints,
    splFetchFailed: !splFetchOk
  };
}

/**
 * 平台费接收方的目标 ATA：一次 `getTokenAccountsByOwner(owner, {mint})` → 首个代币账户地址。
 * 查不到/出错返回 null（调用方据此降级为无平台费报价），`cache` 由调用方持有（跨调用复用）。
 */
export async function resolveSolanaFeeAta({ runRpc, owner, mint, cache = null, timeoutMs = 6000 } = {}) {
  if (!owner || !mint) return null;
  if (typeof runRpc !== 'function') return null;
  const cacheKey = `${owner}:${mint}`;
  if (cache && cacheKey in cache) return cache[cacheKey];
  try {
    const res = await runRpc(
      'getTokenAccountsByOwner',
      [owner, { mint }, { encoding: 'jsonParsed' }],
      timeoutMs
    );
    const ata = firstTokenAccountPubkey(res);
    if (cache) cache[cacheKey] = ata;
    return ata;
  } catch (_) {
    return null;
  }
}
