import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { baseUnitsToNumber } from '../../src/domain/amounts/base-units.mjs';
import {
  MULTICALL3_ADDRESS,
  chunkEvmCalls,
  decodeEvmAbiString,
  decodeMulticall3Aggregate3Result,
  encodeMulticall3Aggregate3,
  sliceUint256Word
} from '../../src/chains/evm/multicall.mjs';
import {
  fetchEvmChainBalancesBatch,
  fetchEvmNativeAndErc20Balance,
  readEvmErc20Allowance,
  readEvmErc20Metadata
} from '../../src/chains/evm/balances.mjs';
import {
  assertEvmNativeBalanceCoversFee,
  computeEvmMaxFeeWei,
  normalizeEvmGasOverrides,
  resolveEvmFeeMode
} from '../../src/chains/evm/gas.mjs';

const require = createRequire(import.meta.url);
const ethers = require('../../ethers.umd.min.js');

const OWNER = '0x1111111111111111111111111111111111111111';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
const AGGREGATE3_ABI = [
  'function aggregate3(tuple(address target, bool allowFailure, bytes callData)[] calls) payable returns (tuple(bool success, bytes returnData)[])'
];

function aggregate3Return(calls) {
  const iface = new ethers.Interface(AGGREGATE3_ABI);
  return iface.encodeFunctionResult('aggregate3', [calls]);
}

function word(value) {
  return '0x' + BigInt(value).toString(16).padStart(64, '0');
}

describe('Multicall3 编码/解码', () => {
  it('aggregate3 calldata 与 ethers ABI 编码逐字节一致（known answer）', () => {
    const calls = [
      { target: MULTICALL3_ADDRESS, allowFailure: true, callData: '0x4d2301cc' + OWNER.slice(2).padStart(64, '0') },
      { target: USDC, allowFailure: true, callData: '0x70a08231' + OWNER.slice(2).padStart(64, '0') },
      { target: USDT, allowFailure: false, callData: '0x35269315' }
    ];
    const iface = new ethers.Interface(AGGREGATE3_ABI);
    const expected = iface.encodeFunctionData('aggregate3', [
      calls.map((c) => ({ target: c.target, allowFailure: c.allowFailure, callData: c.callData }))
    ]);
    expect(encodeMulticall3Aggregate3(calls)).toBe(expected);
  });

  it('空调用列表编码为长度 0 的数组', () => {
    const iface = new ethers.Interface(AGGREGATE3_ABI);
    expect(encodeMulticall3Aggregate3([])).toBe(iface.encodeFunctionData('aggregate3', [[]]));
  });

  it('解码 ethers 编码的返回值 → success/returnData', () => {
    const encoded = aggregate3Return([
      { success: true, returnData: word(1000000000000000000n) },
      { success: true, returnData: word(100000000n) },
      { success: false, returnData: '0x' }
    ]);
    expect(decodeMulticall3Aggregate3Result(encoded)).toEqual([
      { success: true, returnData: word(1000000000000000000n) },
      { success: true, returnData: word(100000000n) },
      { success: false, returnData: '0x' }
    ]);
    expect(decodeMulticall3Aggregate3Result(encoded.slice(0, 20))).toBeNull();
    expect(decodeMulticall3Aggregate3Result('not-hex')).toBeNull();
  });

  it('uint256 字切片与调用分块（known answer）', () => {
    const hex = word(1n) + word(42n).slice(2);
    expect(sliceUint256Word(hex, 0)).toBe('1');
    expect(sliceUint256Word(hex, 1)).toBe('42');
    expect(sliceUint256Word(hex, 9)).toBe('0');
    expect(chunkEvmCalls([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('ABI string：动态 string 与 bytes32 两种写法', () => {
    const iface = new ethers.Interface(['function symbol() view returns (string)']);
    expect(decodeEvmAbiString(iface.encodeFunctionResult('symbol', ['USDC']))).toBe('USDC');
    expect(decodeEvmAbiString('0x5553444300000000000000000000000000000000000000000000000000000000')).toBe('USDC');
    expect(decodeEvmAbiString('')).toBeNull();
  });
});

describe('EVM 余额整形（真实 ABI 回包 → 人类可读）', () => {
  it('原生 + 单代币余额', async () => {
    const rpc = async (payload) => {
      if (payload.method === 'eth_getBalance') return { jsonrpc: '2.0', id: payload.id, result: '0xde0b6b3a7640000' };
      expect(payload.params[0].data).toBe('0x70a08231' + OWNER.slice(2).padStart(64, '0'));
      return { jsonrpc: '2.0', id: payload.id, result: word(123456789n) };
    };
    const res = await fetchEvmNativeAndErc20Balance({
      rpc,
      toUnits: baseUnitsToNumber,
      chainKey: 'ETH',
      chainId: 1,
      address: OWNER,
      tokenContract: USDC,
      decimals: 6
    });
    expect(res).toEqual({
      chainKey: 'eth',
      chainId: 1,
      nativeRaw: '1000000000000000000',
      nativeFormatted: 1,
      tokenRaw: '123456789',
      tokenFormatted: 123.456789
    });
  });

  it('非法地址 / 读失败 → null（绝不返回 0 假余额）', async () => {
    expect(await fetchEvmNativeAndErc20Balance({ rpc: async () => null, toUnits: baseUnitsToNumber, address: '0x12' })).toBeNull();
    const failing = await fetchEvmNativeAndErc20Balance({
      rpc: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'boom' } }),
      toUnits: baseUnitsToNumber,
      chainKey: 'eth',
      address: OWNER
    });
    expect(failing).toBeNull();
    await expect(fetchEvmNativeAndErc20Balance({ rpc: async () => null, address: OWNER })).rejects.toThrow(/unit converter/);
  });
});

describe('EVM 批量余额：Multicall3 优先、失败降级', () => {
  const queries = [{ contract: USDC, decimals: 6 }, { contract: USDT, decimals: 6 }];

  it('Multicall3 单次 eth_call 即可拿到原生 + 全部代币', async () => {
    const payloads = [];
    const rpc = async (payload) => {
      payloads.push(payload);
      expect(payload.params[0].to).toBe(MULTICALL3_ADDRESS);
      return {
        jsonrpc: '2.0',
        id: payload.id,
        result: aggregate3Return([
          { success: true, returnData: word(2n * 10n ** 18n) },
          { success: true, returnData: word(200000000n) },
          { success: true, returnData: word(10000000n) }
        ])
      };
    };
    const res = await fetchEvmChainBalancesBatch({
      rpc,
      toUnits: baseUnitsToNumber,
      chainKey: 'eth',
      chainId: 1,
      address: OWNER,
      tokenQueries: queries
    });
    expect(payloads).toHaveLength(1);
    expect(res.nativeFormatted).toBe(2);
    expect(res.tokens[USDC.toLowerCase()]).toEqual({ contract: USDC, raw: '200000000', formatted: 200 });
    expect(res.tokens[USDT.toLowerCase()]).toEqual({ contract: USDT, raw: '10000000', formatted: 10 });
  });

  it('Multicall3 revert → 降级 JSON-RPC batch', async () => {
    const batchSeen = [];
    const rpc = async (payload) => {
      if (!Array.isArray(payload)) return { jsonrpc: '2.0', id: payload.id, error: { code: -32000, message: 'execution reverted' } };
      batchSeen.push(payload);
      return [
        { jsonrpc: '2.0', id: 0, result: '0x1bc16d674ec80000' },
        { jsonrpc: '2.0', id: 1, result: word(5000000n) },
        { jsonrpc: '2.0', id: 2, result: word(6000000n) }
      ];
    };
    const res = await fetchEvmChainBalancesBatch({
      rpc,
      toUnits: baseUnitsToNumber,
      chainKey: 'eth',
      chainId: 1,
      address: OWNER,
      tokenQueries: queries
    });
    expect(batchSeen).toHaveLength(1);
    expect(batchSeen[0]).toHaveLength(3);
    expect(res.nativeFormatted).toBe(2);
    expect(res.tokens[USDC.toLowerCase()].formatted).toBe(5);
    expect(res.tokens[USDT.toLowerCase()].formatted).toBe(6);
  });

  it('Multicall3 不支持 + 节点全冷却 → null（不伪造 0）', async () => {
    const res = await fetchEvmChainBalancesBatch({
      rpc: async () => null,
      toUnits: baseUnitsToNumber,
      chainKey: 'eth',
      address: OWNER,
      tokenQueries: queries,
      supportsMulticall3: false,
      allCooling: () => true
    });
    expect(res).toBeNull();
  });

  it('没有代币查询时只读原生余额', async () => {
    const rpc = async (payload) => {
      expect(payload.method).toBe('eth_getBalance');
      return { jsonrpc: '2.0', id: 0, result: '0xde0b6b3a7640000' };
    };
    const res = await fetchEvmChainBalancesBatch({ rpc, toUnits: baseUnitsToNumber, chainKey: 'eth', address: OWNER });
    expect(res.nativeRaw).toBe('1000000000000000000');
    expect(res.tokens).toEqual({});
  });
});

describe('EVM 代币元数据与 allowance', () => {
  it('decimals + string symbol', async () => {
    const iface = new ethers.Interface(['function symbol() view returns (string)']);
    const rpc = async (payload) => {
      if (payload.params[0].data === '0x313ce567') return { jsonrpc: '2.0', id: 1, result: word(6n) };
      return { jsonrpc: '2.0', id: 2, result: iface.encodeFunctionResult('symbol', ['USDC']) };
    };
    expect(await readEvmErc20Metadata({ rpc, tokenAddress: USDC })).toEqual({ address: USDC, decimals: 6, symbol: 'USDC' });
  });

  it('元数据读失败 → 字段为 null（不猜精度）', async () => {
    const rpc = async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'execution reverted' } });
    expect(await readEvmErc20Metadata({ rpc, tokenAddress: USDC })).toEqual({ address: USDC, decimals: null, symbol: null });
    await expect(readEvmErc20Metadata({ rpc, tokenAddress: '0x12' })).rejects.toThrow(/token address/i);
  });

  it('allowance(owner, spender) 解码为 BigInt（known answer）', async () => {
    const spender = '0x2222222222222222222222222222222222222222';
    const seen = [];
    const rpc = async (payload) => {
      seen.push(payload.params[0]);
      return { jsonrpc: '2.0', id: 1, result: word(115792089237316195423570985008687907853269984665640564039457584007913129639935n) };
    };
    const allowance = await readEvmErc20Allowance({ rpc, tokenAddress: USDC, owner: OWNER, spender });
    expect(allowance).toBe(ethers.MaxUint256);
    expect(seen[0].data).toBe(
      '0xdd62ed3e' + OWNER.slice(2).padStart(64, '0') + spender.slice(2).padStart(64, '0')
    );
    await expect(readEvmErc20Allowance({ rpc, tokenAddress: USDC, owner: '0x1', spender })).rejects.toThrow(/owner\/spender/i);
  });

  it('allowance 读失败必须抛错（授权额度不可假设）', async () => {
    let caught = null;
    try {
      await readEvmErc20Allowance({
        rpc: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'execution reverted' } }),
        tokenAddress: USDC,
        owner: OWNER,
        spender: OWNER
      });
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('EVM_ALLOWANCE_READ_FAILED');
  });
});

describe('EVM gas 策略（known answer）', () => {
  it('费用覆盖值归一：十进制串 / 0x 串 / 数字', () => {
    expect(normalizeEvmGasOverrides({ gasPriceWei: '0x3b9aca00' }).gasPriceWei).toBe(1000000000n);
    expect(normalizeEvmGasOverrides({ gasPriceWei: '5000000000' }).gasPriceWei).toBe(5000000000n);
    expect(normalizeEvmGasOverrides({ gasLimit: 21000 }).gasLimit).toBe(21000n);
    expect(normalizeEvmGasOverrides({}).gasPriceWei).toBeNull();
    const both = normalizeEvmGasOverrides({ maxFeePerGas: 100n, maxPriorityFeePerGas: 300n });
    expect(both.maxPriorityFeePerGas).toBe(100n);
    expect(() => normalizeEvmGasOverrides({ gasPriceWei: 'abc' })).toThrow(/gas price override/i);
    expect(() => normalizeEvmGasOverrides({ gasLimit: 0 })).toThrow(/gasLimit override/i);
  });

  it('EIP-1559 vs legacy 模式判定', () => {
    expect(resolveEvmFeeMode({ gasPriceWei: '1' })).toBe('legacy');
    expect(resolveEvmFeeMode({ maxFeePerGas: '1' })).toBe('eip1559');
    expect(resolveEvmFeeMode({ feeData: { maxFeePerGas: 10n } })).toBe('eip1559');
    expect(resolveEvmFeeMode({ feeData: { gasPrice: 10n } })).toBe('legacy');
  });

  it('费用上限与余额不足前置预检', () => {
    expect(computeEvmMaxFeeWei({ gasLimit: 21000, gasPriceWei: 1000000000 })).toBe(21000000000000n);
    const ok = assertEvmNativeBalanceCoversFee({
      balanceRaw: '1000000000000000000',
      valueWei: 900000000000000000n,
      gasLimit: 21000,
      gasPriceWei: 1000000000
    });
    expect(ok.checked).toBe(true);
    expect(ok.requiredWei).toBe(900021000000000000n);

    let caught = null;
    try {
      assertEvmNativeBalanceCoversFee({ balanceRaw: '1000', valueWei: 900n, gasLimit: 21000, gasPriceWei: 1000000000 });
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('EVM_INSUFFICIENT_FUNDS_FOR_GAS');
    expect(caught.balanceWei).toBe('1000');
    expect(caught.shortfallWei).toBe((900n + 21000000000000n - 1000n).toString());

    expect(assertEvmNativeBalanceCoversFee({ balanceRaw: null, gasLimit: 21000, gasPriceWei: 1 })).toEqual({
      checked: false,
      requiredWei: null,
      balanceWei: null
    });
  });
});
