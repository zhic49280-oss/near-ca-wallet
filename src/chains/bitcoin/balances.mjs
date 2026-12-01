// Chains 层 · Bitcoin 地址余额整形（Esplora `/address/:addr` → 旧层余额结构）。
// 旧分片（060-bitcoin）只做一次节点请求，不再自己解 chain_stats / mempool_stats 的差值。

const BTC_DECIMALS = 8;

function toBtcDefault(rawSats) {
  return Number(rawSats) / 10 ** BTC_DECIMALS;
}

/**
 * Esplora 地址信息 → `{ raw, formatted, confirmedRaw, confirmedFormatted, mempoolDeltaSats }`。
 * - `chain_stats` 缺失直接返回 null（节点没给数据，不伪造 0）；
 * - 未确认 delta 为负（已花但未确认）时总额按 0 兜底，与旧层一致；
 * - `toBtc(rawSats)` 是十进制换算端口（旧层注入 Domain fromBaseUnits，保证口径一致）。
 */
export function shapeBitcoinAddressBalance(data, { toBtc = toBtcDefault } = {}) {
  const cs = data && data.chain_stats;
  if (!cs) return null;
  const ms = data && data.mempool_stats;
  const confSats = BigInt(String(cs.funded_txo_sum || 0)) - BigInt(String(cs.spent_txo_sum || 0));
  const mempoolDelta = ms
    ? BigInt(String(ms.funded_txo_sum || 0)) - BigInt(String(ms.spent_txo_sum || 0))
    : 0n;
  const totalSats = confSats + mempoolDelta > 0n ? confSats + mempoolDelta : 0n;
  return {
    raw: totalSats.toString(),
    formatted: toBtc(totalSats.toString()),
    confirmedRaw: confSats.toString(),
    confirmedFormatted: toBtc((confSats > 0n ? confSats : 0n).toString()),
    mempoolDeltaSats: mempoolDelta.toString()
  };
}
