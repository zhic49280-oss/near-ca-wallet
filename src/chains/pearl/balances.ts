// Chains 层 · Pearl 地址余额整形（blockbook `/api/v2/address/:addr` → 旧层余额结构）。
// 旧分片（050-pearl）只做一次节点请求，不再自己算确认/未确认差值。

const PRL_DECIMALS = 8;

function toPrlDefault(rawGrains: string): number {
  return Number(rawGrains) / 10 ** PRL_DECIMALS;
}

/** blockbook 地址信息里本模块读取的字段（其余字段原样忽略）。 */
export interface PearlAddressInfo {
  balance?: string | number | null;
  unconfirmedBalance?: string | number | null;
  [field: string]: unknown;
}

/** 十进制换算端口（旧层注入 Domain fromBaseUnits）。 */
export interface PearlBalancePorts {
  toPrl?: (rawGrains: string) => number;
}

/** 整形后的 Pearl 余额（旧层余额结构）。 */
export interface PearlShapedBalance {
  raw: string;
  formatted: number;
  confirmedRaw: string;
  confirmedFormatted: number;
  unconfirmedRaw: string;
  unconfirmedFormatted: number;
}

/**
 * blockbook 地址信息 → `{ raw, formatted, confirmedRaw, confirmedFormatted, unconfirmedRaw, unconfirmedFormatted }`。
 * - `balance` 与 `unconfirmedBalance` 都缺失 → null（节点没给数据，不伪造 0）；
 * - 未确认 delta 为负时保留符号（旧层行为：`abs` 换算后乘 -1）；
 * - `toPrl(rawGrains)` 是十进制换算端口（旧层注入 Domain fromBaseUnits）。
 */
export function shapePearlAddressBalance(
  data: PearlAddressInfo | null | undefined,
  { toPrl = toPrlDefault }: PearlBalancePorts = {}
): PearlShapedBalance | null {
  if (!data || (data.balance === undefined && data.unconfirmedBalance === undefined)) return null;
  const confBig = BigInt(String(data.balance || '0'));
  const unconfBig = BigInt(String(data.unconfirmedBalance || '0'));
  const totalBig = confBig + unconfBig > 0n ? confBig + unconfBig : 0n;
  const absUnconf = unconfBig < 0n ? -unconfBig : unconfBig;
  return {
    raw: totalBig.toString(),
    formatted: toPrl(totalBig.toString()),
    confirmedRaw: confBig.toString(),
    confirmedFormatted: toPrl(confBig.toString()),
    unconfirmedRaw: unconfBig.toString(),
    unconfirmedFormatted: toPrl(absUnconf.toString()) * (unconfBig < 0n ? -1 : 1)
  };
}
