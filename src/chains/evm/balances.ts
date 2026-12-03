// Chains 层 · EVM 余额 / 代币元数据 / allowance 读取的整形。
// 依赖规则：RPC 传输函数、精度换算（fromBaseUnits）与节点池状态由调用方注入；
// 本模块只负责「拼 calldata → 发读请求 → 解 ABI → 整形」，不做 UI 文案、不缓存、不伪造缺省金额。
import { EvmTransferError, isNativeEvmToken, isValidEvmAddress, type EvmAmountInput } from './erc20.ts';
import {
  MULTICALL3_ADDRESS,
  buildErc20BalanceOfCallData,
  buildErc20AllowanceCallData,
  buildMulticallEthBalanceCallData,
  chunkEvmCalls,
  decodeEvmAbiString,
  encodeMulticall3Aggregate3,
  decodeMulticall3Aggregate3Result,
  sliceUint256Word,
  type Multicall3Call
} from './multicall.ts';

const DECIMALS_OF_SELECTOR = '0x313ce567';
const SYMBOL_OF_SELECTOR = '0x95d89b41';
const MULTICALL_CHUNK_SIZE = 100;

/** 注入的 RPC 传输函数：payload 为单个请求对象或批量数组。 */
export type EvmBalanceRpc = (payload: unknown, timeoutMs: number) => Promise<unknown>;

/** 注入的精度换算（Domain 的 fromBaseUnits）：最小单位 → 人类可读数值。 */
export type EvmToUnits = (raw: string, decimals: number) => number | string;

/** 单个 ERC-20 查询。 */
export interface EvmTokenQuery {
  contract: string;
  decimals: number;
}

/** 单链原生 + 单个 ERC-20 余额。 */
export interface EvmNativeErc20Balance {
  chainKey: string;
  chainId?: EvmAmountInput | null;
  nativeRaw: string;
  nativeFormatted: number;
  tokenRaw: string | null;
  tokenFormatted: number | null;
}

/** 单链批量余额里的单个 ERC-20 结果。 */
export interface EvmTokenBalanceEntry {
  contract: string;
  raw: string;
  formatted: number;
}

/** 单链批量余额（tokens 键为小写合约地址）。 */
export interface EvmChainBalances {
  chainKey: string;
  chainId?: EvmAmountInput | null;
  nativeRaw: string;
  nativeFormatted: number;
  tokens: Record<string, EvmTokenBalanceEntry>;
}

/** ERC-20 元数据（读不到即为 null，不猜精度/代币名）。 */
export interface EvmErc20Metadata {
  address: string;
  decimals: number | null;
  symbol: string | null;
}

function requirePorts({ rpc, toUnits }: { rpc?: EvmBalanceRpc | null; toUnits?: EvmToUnits | null } = {}): void {
  if (typeof rpc !== 'function') throw new EvmTransferError('EVM_RPC_TRANSPORT_REQUIRED', 'rpc transport is required');
  if (typeof toUnits !== 'function') {
    throw new EvmTransferError('EVM_UNIT_CONVERTER_REQUIRED', 'unit converter (fromBaseUnits) is required');
  }
}

function hexResultOf(res: unknown): string | null {
  const envelope = res as { result?: unknown } | null;
  return envelope && typeof envelope.result === 'string' && envelope.result.startsWith('0x') ? envelope.result : null;
}

function normalizeTokenQueries(tokenQueries: unknown): EvmTokenQuery[] {
  return (Array.isArray(tokenQueries) ? tokenQueries : [])
    .filter((q) => q && (q as EvmTokenQuery).contract && String((q as EvmTokenQuery).contract).trim().toLowerCase() !== '')
    .filter((q) => !isNativeEvmToken((q as EvmTokenQuery).contract))
    .map((q) => ({
      contract: String((q as EvmTokenQuery).contract).trim(),
      decimals: Number.isFinite(Number((q as EvmTokenQuery).decimals)) ? Number((q as EvmTokenQuery).decimals) : 18
    }));
}

/**
 * 单条链的原生余额 +（可选）单个 ERC-20 余额。
 * 返回 null 表示读失败或无配置 —— UI 显示 `--`，绝不补默认值。
 */
export async function fetchEvmNativeAndErc20Balance({
  rpc,
  toUnits,
  chainKey = '',
  chainId,
  address,
  tokenContract = null,
  decimals = 18
}: {
  rpc?: EvmBalanceRpc | null;
  toUnits?: EvmToUnits | null;
  chainKey?: string;
  chainId?: EvmAmountInput | null;
  address?: string | null;
  tokenContract?: string | null;
  decimals?: EvmAmountInput;
} = {}): Promise<EvmNativeErc20Balance | null> {
  requirePorts({ rpc, toUnits });
  const transport = rpc as EvmBalanceRpc;
  const units = toUnits as EvmToUnits;
  const key = String(chainKey || '').toLowerCase();
  const owner = String(address || '').trim();
  if (!isValidEvmAddress(owner)) return null;

  try {
    const nativeRes = await transport(
      { jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [owner, 'latest'] },
      6500
    );
    const nativeHex = hexResultOf(nativeRes);
    if (!nativeHex) return null;
    const nativeRaw = BigInt(nativeHex === '0x' ? '0x0' : nativeHex).toString();

    let tokenRaw: string | null = null;
    let tokenFormatted: number | null = null;
    const contract = tokenContract ? String(tokenContract).trim() : '';
    if (contract && !isNativeEvmToken(contract)) {
      const tokenRes = await transport(
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'eth_call',
          params: [{ to: contract, data: buildErc20BalanceOfCallData(owner) }, 'latest']
        },
        6500
      );
      const tokenHex = hexResultOf(tokenRes);
      if (tokenHex) {
        tokenRaw = sliceUint256Word(tokenHex, 0);
        tokenFormatted = Number(units(tokenRaw, Number(decimals)));
      }
    }

    return {
      chainKey: key,
      chainId,
      nativeRaw,
      nativeFormatted: Number(units(nativeRaw, 18)),
      tokenRaw,
      tokenFormatted
    };
  } catch (_) {
    return null;
  }
}

/**
 * 单条链批量余额：Multicall3.aggregate3 单次 eth_call → JSON-RPC batch → 并发单独调用。
 * 任一层成功即返回；全部失败返回 null（不返回 0 假余额）。
 */
export async function fetchEvmChainBalancesBatch({
  rpc,
  toUnits,
  chainKey = '',
  chainId,
  address,
  tokenQueries = [],
  supportsMulticall3 = true,
  allCooling = null
}: {
  rpc?: EvmBalanceRpc | null;
  toUnits?: EvmToUnits | null;
  chainKey?: string;
  chainId?: EvmAmountInput | null;
  address?: string | null;
  tokenQueries?: unknown;
  supportsMulticall3?: boolean;
  allCooling?: (() => boolean) | null;
} = {}): Promise<EvmChainBalances | null> {
  requirePorts({ rpc, toUnits });
  const transport = rpc as EvmBalanceRpc;
  const units = toUnits as EvmToUnits;
  const key = String(chainKey || '').toLowerCase();
  const owner = String(address || '').trim();
  if (!isValidEvmAddress(owner)) return null;
  const inCooldown = (): boolean => (typeof allCooling === 'function' ? Boolean(allCooling()) : false);
  const validTokens = normalizeTokenQueries(tokenQueries);
  const tokens: Record<string, EvmTokenBalanceEntry> = {};

  const shaped = (nativeRaw: string): EvmChainBalances => ({
    chainKey: key,
    chainId,
    nativeRaw,
    nativeFormatted: Number(units(nativeRaw, 18)),
    tokens
  });
  const assignToken = (query: EvmTokenQuery, raw: string): void => {
    tokens[query.contract.toLowerCase()] = {
      contract: query.contract,
      raw,
      formatted: Number(units(raw, query.decimals))
    };
  };

  try {
    if (validTokens.length === 0) {
      const natOnlyRes = await transport(
        { jsonrpc: '2.0', id: 0, method: 'eth_getBalance', params: [owner, 'latest'] },
        5500
      );
      const nativeHex = hexResultOf(natOnlyRes);
      if (!nativeHex) return null;
      return shaped(BigInt(nativeHex === '0x' ? '0x0' : nativeHex).toString());
    }

    // 1. Multicall3.aggregate3：一次 eth_call 拿原生 + 全部 ERC-20
    if (supportsMulticall3 !== false) {
      const allCalls: Multicall3Call[] = [
        { target: MULTICALL3_ADDRESS, allowFailure: true, callData: buildMulticallEthBalanceCallData(owner) },
        ...validTokens.map((q) => ({ target: q.contract, allowFailure: true, callData: buildErc20BalanceOfCallData(owner) }))
      ];
      const decodedAll: Array<{ success: boolean; returnData: string }> = [];
      let mcOk = true;
      for (const chunk of chunkEvmCalls<Multicall3Call>(allCalls, MULTICALL_CHUNK_SIZE)) {
        const mcRes = await transport(
          {
            jsonrpc: '2.0',
            id: `mc3_${decodedAll.length}`,
            method: 'eth_call',
            params: [{ to: MULTICALL3_ADDRESS, data: encodeMulticall3Aggregate3(chunk) }, 'latest']
          },
          5500
        );
        const mcHex = hexResultOf(mcRes);
        const decoded = mcHex ? decodeMulticall3Aggregate3Result(mcHex) : null;
        if (!decoded || decoded.length !== chunk.length) {
          mcOk = false;
          break;
        }
        decodedAll.push(...decoded);
      }
      if (mcOk && decodedAll.length === allCalls.length && decodedAll[0].success) {
        validTokens.forEach((q, idx) => {
          const item = decodedAll[idx + 1];
          if (item && item.success && item.returnData && item.returnData !== '0x') {
            assignToken(q, sliceUint256Word(item.returnData, 0));
          }
        });
        return shaped(sliceUint256Word(decodedAll[0].returnData, 0));
      }
      if (inCooldown()) return null;
    }

    // 2. JSON-RPC batch 降级
    const batchPayload: Array<Record<string, unknown>> = [
      { jsonrpc: '2.0', id: 0, method: 'eth_getBalance', params: [owner, 'latest'] },
      ...validTokens.map((q, idx) => ({
        jsonrpc: '2.0',
        id: idx + 1,
        method: 'eth_call',
        params: [{ to: q.contract, data: buildErc20BalanceOfCallData(owner) }, 'latest']
      }))
    ];
    const batchRes = await transport(batchPayload, 5500);
    if (Array.isArray(batchRes) && batchRes.length > 0) {
      const byId = new Map<unknown, unknown>();
      for (const item of batchRes) {
        const row = item as { id?: unknown } | null;
        if (row && row.id !== undefined) byId.set(row.id, item);
      }
      const natItem = byId.get(0);
      const nativeHex = hexResultOf(natItem);
      if (nativeHex) {
        validTokens.forEach((q, idx) => {
          const tokenHex = hexResultOf(byId.get(idx + 1));
          if (tokenHex) assignToken(q, sliceUint256Word(tokenHex, 0));
        });
        return shaped(BigInt(nativeHex === '0x' ? '0x0' : nativeHex).toString());
      }
    }
    if (inCooldown()) return null;

    // 3. 并发单独调用降级
    const [natRes, ...ercResults] = await Promise.all([
      transport(batchPayload[0], 5500),
      ...validTokens.map((_, idx) => transport(batchPayload[idx + 1], 5500))
    ]);
    const nativeHex = hexResultOf(natRes);
    if (!nativeHex) return null;
    validTokens.forEach((q, idx) => {
      const tokenHex = hexResultOf(ercResults[idx]);
      if (tokenHex) assignToken(q, sliceUint256Word(tokenHex, 0));
    });
    return shaped(BigInt(nativeHex === '0x' ? '0x0' : nativeHex).toString());
  } catch (_) {
    return null;
  }
}

/**
 * ERC-20 元数据（decimals / symbol）：做「按返回类型解码」的整形 ——
 * decimals 必须是 uint256；symbol 兼容 ABI string 与早期 bytes32 两种写法。
 * 任一字段读失败即为 null（不猜精度，不用代币名第一字母兜底）。
 */
export async function readEvmErc20Metadata({
  rpc,
  tokenAddress
}: {
  rpc?: EvmBalanceRpc | null;
  tokenAddress?: string | null;
} = {}): Promise<EvmErc20Metadata> {
  if (typeof rpc !== 'function') throw new EvmTransferError('EVM_RPC_TRANSPORT_REQUIRED', 'rpc transport is required');
  if (!isValidEvmAddress(tokenAddress)) {
    throw new EvmTransferError('EVM_TOKEN_ADDRESS_INVALID', 'Invalid ERC-20 token address');
  }
  const transport = rpc as EvmBalanceRpc;
  const token = String(tokenAddress).trim();
  const [decimalsRes, symbolRes] = await Promise.all([
    transport({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: token, data: DECIMALS_OF_SELECTOR }, 'latest'] }, 6000).catch(() => null),
    transport({ jsonrpc: '2.0', id: 2, method: 'eth_call', params: [{ to: token, data: SYMBOL_OF_SELECTOR }, 'latest'] }, 6000).catch(() => null)
  ]);
  const decimalsHex = hexResultOf(decimalsRes);
  const symbolHex = hexResultOf(symbolRes);
  const decimals: number | null = decimalsHex ? Number(sliceUint256Word(decimalsHex, 0)) : null;
  return {
    address: token,
    decimals: decimals !== null && Number.isFinite(decimals) && decimals >= 0 && decimals <= 36 ? decimals : null,
    symbol: symbolHex ? decodeEvmAbiString(symbolHex) : null
  };
}

/** ERC-20 allowance(owner, spender) 读取 → BigInt；读失败抛错（授权不可假设额度）。 */
export async function readEvmErc20Allowance({
  rpc,
  tokenAddress,
  owner,
  spender
}: {
  rpc?: EvmBalanceRpc | null;
  tokenAddress?: string | null;
  owner?: string | null;
  spender?: string | null;
} = {}): Promise<bigint> {
  if (typeof rpc !== 'function') throw new EvmTransferError('EVM_RPC_TRANSPORT_REQUIRED', 'rpc transport is required');
  if (!isValidEvmAddress(tokenAddress) || !isValidEvmAddress(owner) || !isValidEvmAddress(spender)) {
    throw new EvmTransferError('EVM_APPROVAL_OWNER_INVALID', 'Invalid ERC-20 allowance owner/spender');
  }
  const res = await (rpc as EvmBalanceRpc)(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [{ to: String(tokenAddress).trim(), data: buildErc20AllowanceCallData(owner, spender) }, 'latest']
    },
    6000
  );
  const hex = hexResultOf(res);
  if (!hex) throw new EvmTransferError('EVM_ALLOWANCE_READ_FAILED', 'ERC-20 allowance query returned no data');
  return BigInt(sliceUint256Word(hex, 0));
}
