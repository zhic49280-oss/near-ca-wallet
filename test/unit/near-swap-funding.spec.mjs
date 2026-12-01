// Chains · NEAR 兑换资金/存储准备真实行为测试（120-near-ref-dex 的 wrap 充值 + NEP-141 押金下沉）。
// 断言纯计划与注入式执行的调用顺序、金额与错误码；不发真实网络。
import { describe, it, expect } from 'vitest';
import {
  NEP141_STORAGE_DEPOSIT_CAP_YOCTO,
  NEP141_STORAGE_DEPOSIT_FALLBACK_YOCTO,
  ensureNep141StorageRegistered,
  prepareNearSwapFunding,
  planNearSwapFunding,
  resolveStorageDepositYocto
} from '../../src/chains/near/swap-funding.mjs';

const WRAP = 'wrap.near';

describe('resolveStorageDepositYocto（押金夹取）', () => {
  it('链上 min 优先；缺失/非法回退 0.00125 NEAR；超上限夹到 0.05 NEAR', () => {
    expect(resolveStorageDepositYocto('2000000000000000000000')).toBe('2000000000000000000000');
    expect(resolveStorageDepositYocto(null)).toBe(NEP141_STORAGE_DEPOSIT_FALLBACK_YOCTO);
    expect(resolveStorageDepositYocto('0')).toBe(NEP141_STORAGE_DEPOSIT_FALLBACK_YOCTO);
    expect(resolveStorageDepositYocto('abc')).toBe(NEP141_STORAGE_DEPOSIT_FALLBACK_YOCTO);
    expect(resolveStorageDepositYocto('100000000000000000000000000')).toBe(NEP141_STORAGE_DEPOSIT_CAP_YOCTO.toString());
    expect(NEP141_STORAGE_DEPOSIT_FALLBACK_YOCTO).toBe('1250000000000000000000');
    expect(NEP141_STORAGE_DEPOSIT_CAP_YOCTO).toBe(50_000_000_000_000_000_000_000n);
  });
});

describe('planNearSwapFunding（纯计划）', () => {
  it('wNEAR 输入：缺口 = 需求 - 已有余额（已知答案）', () => {
    const plan = planNearSwapFunding({
      inId: WRAP, outId: 'usdc.near', amountRaw: '2000000000000000000000000', wrapBalanceRaw: '500000000000000000000000'
    });
    expect(plan.wrapDepositYocto).toBe('1500000000000000000000000');
    expect(plan.needsWrapDeposit).toBe(true);
    expect(plan.storageContracts).toEqual(['usdc.near']);
  });

  it('余额充足不充值；输出是 wNEAR 时确认 wrap 注册', () => {
    const enough = planNearSwapFunding({
      inId: WRAP, outId: 'usdc.near', amountRaw: '1000', wrapBalanceRaw: '1000'
    });
    expect(enough.needsWrapDeposit).toBe(false);
    expect(enough.wrapDepositYocto).toBe('0');

    const outWrap = planNearSwapFunding({ inId: 'usdc.near', outId: WRAP, amountRaw: '1000' });
    expect(outWrap.storageContracts).toEqual([WRAP]);
    expect(outWrap.needsWrapDeposit).toBe(false);
  });

  it('非 wNEAR 输入不读余额；金额非法抛稳定 code', () => {
    const plan = planNearSwapFunding({ inId: 'usdc.near', outId: WRAP, amountRaw: '5000', wrapBalanceRaw: 'ignored' });
    expect(plan.wrapDepositYocto).toBe('0');
    for (const bad of ['0', '-1', '1.5', 'abc', null, undefined]) {
      try {
        planNearSwapFunding({ inId: WRAP, outId: 'usdc.near', amountRaw: bad });
        throw new Error('should have thrown');
      } catch (err) {
        expect(err.code, String(bad)).toBe('NEAR_SWAP_FUNDING_AMOUNT_INVALID');
      }
    }
  });
});

describe('ensureNep141StorageRegistered（注入式执行）', () => {
  const makePorts = ({ registered = false, min = '2000000000000000000000' } = {}) => {
    const calls = [];
    return {
      calls,
      ports: {
        queryStorageBalance: async (contractId, accountId) => {
          calls.push(`balance:${contractId}:${accountId}`);
          return { registered };
        },
        queryStorageMinimum: async (contractId) => {
          calls.push(`min:${contractId}`);
          return min;
        },
        sendFunctionCall: async (params) => {
          calls.push(`send:${params.methodName}:${params.depositYocto}`);
          return 'tx-hash';
        }
      }
    };
  };

  it('已注册 → 不再发 storage_deposit', async () => {
    const { ports, calls } = makePorts({ registered: true });
    await expect(ensureNep141StorageRegistered({ accountId: 'alice.near', tokenContract: 'usdc.near', ports })).resolves.toBe(true);
    expect(calls).toEqual(['balance:usdc.near:alice.near']);
  });

  it('未注册 → 按链上 min 押金注册一次（registration_only）', async () => {
    const { ports, calls } = makePorts({ registered: false, min: '2000000000000000000000' });
    await ensureNep141StorageRegistered({ accountId: 'alice.near', tokenContract: 'USDC.near', ports });
    expect(calls).toEqual([
      'balance:USDC.near:alice.near',
      'min:USDC.near',
      'send:storage_deposit:2000000000000000000000'
    ]);
  });

  it('参数不足（原生 NEAR / 空合约）直接返回 false，不发请求', async () => {
    const { ports, calls } = makePorts();
    await expect(ensureNep141StorageRegistered({ accountId: 'alice.near', tokenContract: 'near', ports })).resolves.toBe(false);
    await expect(ensureNep141StorageRegistered({ accountId: '', tokenContract: 'usdc.near', ports })).resolves.toBe(false);
    expect(calls).toEqual([]);
  });

  it('缺少能力端口抛 NEAR_SWAP_FUNDING_PORT_MISSING（不静默跳过注册）', async () => {
    await expect(ensureNep141StorageRegistered({ accountId: 'alice.near', tokenContract: 'usdc.near', ports: {} }))
      .rejects.toMatchObject({ code: 'NEAR_SWAP_FUNDING_PORT_MISSING' });
  });
});

describe('prepareNearSwapFunding（顺序：先补 wNEAR 再确认输出代币）', () => {
  it('缺口充值 + 输出代币注册，返回本次充值金额（失败回滚依据）', async () => {
    const calls = [];
    const ports = {
      queryFtBalance: async (contractId, accountId) => {
        calls.push(`ft:${contractId}:${accountId}`);
        return '500';
      },
      queryStorageBalance: async (contractId) => ({ registered: contractId === WRAP }),
      queryStorageMinimum: async () => '1000000000000000000000',
      sendFunctionCall: async (params) => {
        calls.push(`send:${params.receiverId}:${params.methodName}:${params.depositYocto}`);
        return 'tx';
      }
    };
    const res = await prepareNearSwapFunding({ accountId: 'alice.near', inId: WRAP, outId: 'usdc.near', amountRaw: '1500', ports });
    expect(res).toEqual({ wrappedShortfallYocto: '1000' });
    expect(calls).toEqual([
      'ft:wrap.near:alice.near',
      'send:wrap.near:near_deposit:1000',
      'send:usdc.near:storage_deposit:1000000000000000000000'
    ]);
  });

  it('wNEAR 充足时只注册输出代币；输出是 wNEAR 时注册失败不阻断', async () => {
    const calls = [];
    const ports = {
      queryFtBalance: async () => '5000',
      queryStorageBalance: async (contractId) => {
        calls.push(`balance:${contractId}`);
        return { registered: false };
      },
      queryStorageMinimum: async () => '1000',
      sendFunctionCall: async (params) => {
        calls.push(`send:${params.receiverId}:${params.methodName}`);
        if (params.receiverId === WRAP) throw new Error('already registered');
        return 'tx';
      }
    };
    const res = await prepareNearSwapFunding({ accountId: 'alice.near', inId: WRAP, outId: 'usdc.near', amountRaw: '1000', ports });
    expect(res.wrappedShortfallYocto).toBe('0');
    expect(calls).toEqual(['balance:usdc.near', 'send:usdc.near:storage_deposit']);

    // 输出侧是 wNEAR：注册调用失败被吞掉（wNEAR 必然可用），swap 继续
    const calls2 = [];
    const ports2 = {
      queryStorageBalance: async (contractId) => {
        calls2.push(`balance:${contractId}`);
        return { registered: false };
      },
      queryStorageMinimum: async () => '1000',
      sendFunctionCall: async () => {
        calls2.push('send');
        throw new Error('boom');
      }
    };
    await expect(prepareNearSwapFunding({ accountId: 'alice.near', inId: 'usdc.near', outId: WRAP, amountRaw: '10', ports: ports2 }))
      .resolves.toEqual({ wrappedShortfallYocto: '0' });
    expect(calls2).toEqual(['balance:wrap.near', 'send']);
  });

  it('缺少账户直接抛错（不发出任何 near_deposit）', async () => {
    const calls = [];
    await expect(prepareNearSwapFunding({
      accountId: '', inId: WRAP, outId: 'usdc.near', amountRaw: '10',
      ports: { sendFunctionCall: async () => { calls.push('send'); return 'tx'; } }
    })).rejects.toMatchObject({ code: 'NEAR_SWAP_FUNDING_ACCOUNT_REQUIRED' });
    expect(calls).toEqual([]);
  });
});
