// Chains 层 · Arc 链 USDC 参数归一（原生 18 位精度 vs 预编译 ERC-20 6 位精度）。
// 依赖规则：纯函数，不触网、不 import UI / Domain / 旧全局。
// 旧分片只保留 routeData 里的 _arcNorm* 标记读写与聚合器调用，精度换算是唯一实现。
import { ARC_USDC_PRECOMPILE, EVM_NATIVE_TOKEN_SENTINEL, type EvmAmountInput } from './erc20.ts';

/** Arc 主网 native USDC 18 位与预编译 ERC-20 USDC 6 位的换算倍数。 */
export const ARC_USDC_DECIMAL_SHIFT = 1000000000000n;
export const ARC_MAINNET_CHAIN_ID = 5042;

const NATIVE_ALIASES = new Set<string>([EVM_NATIVE_TOKEN_SENTINEL, ARC_USDC_PRECOMPILE]);

function isNativeAlias(token: unknown): boolean {
  const raw = String(token === undefined || token === null ? '' : token).trim().toLowerCase();
  return raw === '' || NATIVE_ALIASES.has(raw);
}

/** Arc 参数归一结果（旧层 routeData 的 _arcNorm* 标记同源）。 */
export interface ArcUsdcParams {
  isArcMainnet: boolean;
  arcSrcNative: boolean;
  arcDestNative: boolean;
  effSrc: string;
  effDest: string;
  effSrcDec: number;
  effDestDec: number;
  effAmtStr: string;
  scaleArcOut: (rawOutStr: string) => bigint;
}

/**
 * 把一次兑换的币种/数量/精度归一成 Arc 预编译语义：
 * - srcToken 为原生或预编译地址 → effSrc 固定为预编译地址、精度按 6 处理，18 位金额除以 1e12；
 * - destToken 为预编译地址 → 输出放大回 18 位（scaleArcOut）。
 */
export function normalizeArcUsdcParams({
  chainKey,
  chainId,
  srcToken,
  destToken,
  amountRaw,
  srcDecimals = 18,
  destDecimals = 18
}: {
  chainKey?: string | null;
  chainId?: EvmAmountInput | null;
  srcToken?: string | null;
  destToken?: string | null;
  amountRaw?: EvmAmountInput | null;
  srcDecimals?: EvmAmountInput;
  destDecimals?: EvmAmountInput;
} = {}): ArcUsdcParams {
  const key = String(chainKey || '').toLowerCase();
  const isArcMainnet = key === 'arc' || Number(chainId) === ARC_MAINNET_CHAIN_ID;
  const srcLower = String(srcToken || '').trim().toLowerCase();
  const destLower = String(destToken || '').trim().toLowerCase();
  const arcSrcNative = isArcMainnet && (!srcToken || srcLower === EVM_NATIVE_TOKEN_SENTINEL || srcLower === ARC_USDC_PRECOMPILE);
  const arcDestNative = isArcMainnet && (destLower === EVM_NATIVE_TOKEN_SENTINEL || destLower === ARC_USDC_PRECOMPILE);
  const effSrc = arcSrcNative ? ARC_USDC_PRECOMPILE : String(srcToken || EVM_NATIVE_TOKEN_SENTINEL).trim();
  const effDest = arcDestNative ? ARC_USDC_PRECOMPILE : String(destToken || '').trim();
  const effSrcDec = arcSrcNative ? 6 : Number(srcDecimals);
  const effDestDec = arcDestNative ? 6 : Number(destDecimals);
  const rawStr = String(amountRaw === undefined || amountRaw === null ? '' : amountRaw).trim();
  const effAmtStr = (arcSrcNative && Number(srcDecimals) === 18 && /^\d+$/.test(rawStr))
    ? (BigInt(rawStr) / ARC_USDC_DECIMAL_SHIFT).toString()
    : rawStr;
  const scaleArcOut = (rawOutStr: string): bigint => {
    const base = BigInt(rawOutStr);
    if (arcDestNative && Number(destDecimals) === 18) return base * ARC_USDC_DECIMAL_SHIFT;
    return base;
  };
  return { isArcMainnet, arcSrcNative, arcDestNative, effSrc, effDest, effSrcDec, effDestDec, effAmtStr, scaleArcOut };
}

/** 代币地址是否属于 Arc 原生/预编译 USDC（含原生哨兵）。 */
export function isArcUsdcNativeToken(
  token: unknown,
  { chainKey = '', chainId = null }: { chainKey?: string | null; chainId?: EvmAmountInput | null } = {}
): boolean {
  const key = String(chainKey || '').toLowerCase();
  if (key !== 'arc' && Number(chainId) !== ARC_MAINNET_CHAIN_ID) return false;
  return isNativeAlias(token);
}
