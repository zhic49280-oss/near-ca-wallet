// Chains · NEAR NEP-145 存储押金原语 + 质押会话 + 验证人动作的真实行为测试。
// 覆盖：押金调用形状（Gas/args/deposit）、最低押金取 min 且不超 0.2 NEAR 上限、
// 质押会话步骤顺序（wrap → supply、存储押金 → ft_transfer_call）、非法锁仓周期零调用、
// 验证人 unstake/withdraw 广播与缺 txHash 拒绝，以及 nearKeys 宿主与 ESM 模块共享同一份实现。
import { describe, it, expect, vi } from 'vitest';

import {
  NEAR_STORAGE_DEPOSIT_MAX_YOCTO,
  NEAR_STORAGE_GAS,
  buildStorageDepositCall,
  buildStorageUnregisterCall,
  ensureStorageDeposit,
  readStorageDeposit,
  resolveStorageDepositYocto,
  sendStorageUnregister
} from '../../src/chains/near/storage.mjs';
import {
  NEAR_STAKE_STORAGE_DEPOSIT,
  executeNearStakeSession,
  runValidatorAction,
  toRawStakeUnits
} from '../../src/chains/near/staking.mjs';
import * as nearKeysChains from '../../src/chains/near/keys.mjs';

const ACCOUNT = 'alice.near';

function viewPort(map) {
  return vi.fn(async (contractId, methodName, args) => {
    const key = `${contractId}:${methodName}`;
    if (Object.prototype.hasOwnProperty.call(map, key)) {
      const value = map[key];
      if (value instanceof Error) throw value;
      return value;
    }
    return null;
  });
}

describe('NEP-145 存储押金调用形状', () => {
  it('storage_deposit：30 TGas、registration_only=true、押金原样透传', () => {
    const call = buildStorageDepositCall({ contractId: 'token.near', accountId: ACCOUNT, depositYocto: '1250000000000000000000' });
    expect(call).toEqual({
      receiverId: 'token.near',
      methodName: 'storage_deposit',
      argsJson: JSON.stringify({ account_id: ACCOUNT, registration_only: true }),
      gas: NEAR_STORAGE_GAS.DEPOSIT,
      depositYocto: '1250000000000000000000'
    });
    expect(call.gas).toBe('30000000000000');
    expect(() => buildStorageDepositCall({ contractId: 'token.near', accountId: ACCOUNT, depositYocto: '1.5' }))
      .toThrowError(/Storage deposit must be an integer|存储押金必须是整数/);
  });

  it('storage_unregister：force=false + 1 yocto 押金（绝不强制清账）', () => {
    expect(buildStorageUnregisterCall({ contractId: 'wrap.near' })).toEqual({
      receiverId: 'wrap.near',
      methodName: 'storage_unregister',
      argsJson: '{"force":false}',
      gas: '30000000000000',
      depositYocto: '1'
    });
  });
});

describe('storage_balance_of 读数区分「未注册」与「查询失败」', () => {
  it('成功但 total 缺失 = 已确认未注册；抛错 = fetched:false', async () => {
    const unregistered = await readStorageDeposit({
      viewContractCall: viewPort({ 'wrap.near:storage_balance_of': null }),
      contractId: 'wrap.near',
      accountId: ACCOUNT
    });
    expect(unregistered).toEqual({ fetched: true, registered: false, total: null, available: null });

    const failed = await readStorageDeposit({
      viewContractCall: viewPort({ 'wrap.near:storage_balance_of': new Error('rpc timeout') }),
      contractId: 'wrap.near',
      accountId: ACCOUNT
    });
    expect(failed.fetched).toBe(false);
    expect(failed.registered).toBe(false);
  });

  it('total 为正数 = 已注册，total/available 原样字符串返回', async () => {
    const state = await readStorageDeposit({
      viewContractCall: viewPort({ 'wrap.near:storage_balance_of': { total: '1250000000000000000000', available: '0' } }),
      contractId: 'wrap.near',
      accountId: ACCOUNT
    });
    expect(state).toEqual({ fetched: true, registered: true, total: '1250000000000000000000', available: '0' });
  });
});

describe('押金取 min 且有 0.2 NEAR 上限', () => {
  it('storage_balance_bounds.min 大于期望押金时取 min', async () => {
    const deposit = await resolveStorageDepositYocto({
      viewContractCall: viewPort({ 'token.near:storage_balance_bounds': { min: '2500000000000000000000', max: null } }),
      contractId: 'token.near',
      depositYocto: '1000000000000000000000'
    });
    expect(deposit).toBe('2500000000000000000000');
  });

  it('min 超过 0.2 NEAR 安全上限 / 查询失败时退回调用方押金', async () => {
    const overCap = await resolveStorageDepositYocto({
      viewContractCall: viewPort({ 'evil.near:storage_balance_bounds': { min: '900000000000000000000000' } }),
      contractId: 'evil.near',
      depositYocto: '3000000000000000000000'
    });
    expect(overCap).toBe('3000000000000000000000');
    expect(BigInt(NEAR_STORAGE_DEPOSIT_MAX_YOCTO)).toBe(200000000000000000000000n);

    const failed = await resolveStorageDepositYocto({
      viewContractCall: viewPort({ 'token.near:storage_balance_bounds': new Error('boom') }),
      contractId: 'token.near',
      depositYocto: '3000000000000000000000'
    });
    expect(failed).toBe('3000000000000000000000');
  });
});

describe('只在确认未注册时补押金', () => {
  it('已注册 → 零广播', async () => {
    const signCall = vi.fn(async () => 'tx');
    const res = await ensureStorageDeposit({
      readStorageState: async () => ({ fetched: true, registered: true, total: '1' }),
      viewContractCall: viewPort({}),
      signCall,
      contractId: 'token.near',
      accountId: ACCOUNT,
      depositYocto: '1250000000000000000000'
    });
    expect(res).toEqual({ sent: false, registered: true, depositYocto: null });
    expect(signCall).toHaveBeenCalledTimes(0);
  });

  it('查询失败 → 零广播（不因网络抖动扣押金）', async () => {
    const signCall = vi.fn(async () => 'tx');
    const res = await ensureStorageDeposit({
      readStorageState: async () => ({ fetched: false, registered: false }),
      viewContractCall: viewPort({}),
      signCall,
      contractId: 'token.near',
      accountId: ACCOUNT,
      depositYocto: '1250000000000000000000'
    });
    expect(res.sent).toBe(false);
    expect(signCall).toHaveBeenCalledTimes(0);
  });

  it('确认未注册 → 按 min 抬高押金后广播 storage_deposit', async () => {
    const signCall = vi.fn(async () => 'tx_deposit');
    const res = await ensureStorageDeposit({
      readStorageState: async () => ({ fetched: true, registered: false }),
      viewContractCall: viewPort({ 'token.near:storage_balance_bounds': { min: '2500000000000000000000' } }),
      signCall,
      contractId: 'token.near',
      accountId: ACCOUNT,
      depositYocto: '1250000000000000000000'
    });
    expect(res).toMatchObject({ sent: true, depositYocto: '2500000000000000000000', txHash: 'tx_deposit' });
    expect(signCall).toHaveBeenCalledTimes(1);
    expect(signCall.mock.calls[0][0]).toMatchObject({
      receiverId: 'token.near',
      methodName: 'storage_deposit',
      argsJson: JSON.stringify({ account_id: ACCOUNT, registration_only: true }),
      depositYocto: '2500000000000000000000'
    });
  });

  it('缺少 readStorageState / signCall 能力时显式失败（fail-closed）', async () => {
    await expect(ensureStorageDeposit({ contractId: 'token.near', accountId: ACCOUNT, depositYocto: '1' }))
      .rejects.toMatchObject({ code: 'NEAR_STORAGE_STATE_REQUIRED' });
    await expect(ensureStorageDeposit({
      readStorageState: async () => ({ fetched: true, registered: false }),
      contractId: 'token.near',
      accountId: ACCOUNT,
      depositYocto: '1'
    })).rejects.toMatchObject({ code: 'NEAR_STORAGE_SIGN_REQUIRED' });
  });
});

describe('批量回收：注销调用形状由 Chains 决定', () => {
  it('sendStorageUnregister 发出 storage_unregister(force:false)', async () => {
    const signCall = vi.fn(async () => 'tx_unregister');
    const txHash = await sendStorageUnregister({ signCall, accountId: ACCOUNT, contractId: 'wrap.near' });
    expect(txHash).toBe('tx_unregister');
    expect(signCall.mock.calls[0][0]).toEqual({
      receiverId: 'wrap.near',
      methodName: 'storage_unregister',
      argsJson: '{"force":false}',
      gas: '30000000000000',
      depositYocto: '1'
    });
  });

  it('缺 signCall 或合约地址时本地拒绝', async () => {
    await expect(sendStorageUnregister({ accountId: ACCOUNT, contractId: 'wrap.near' }))
      .rejects.toMatchObject({ code: 'NEAR_STORAGE_SIGN_REQUIRED' });
    await expect(sendStorageUnregister({ signCall: async () => 'tx', accountId: ACCOUNT }))
      .rejects.toMatchObject({ code: 'NEAR_STORAGE_CONTRACT_REQUIRED' });
  });
});

describe('质押会话：步骤顺序与已知金额', () => {
  const BURROW_POOL = {
    id: 'burrow_near_wnear',
    chain: 'near',
    isTokenStake: true,
    isBurrowSupply: true,
    isNativeWrapSupply: true,
    contract: 'contract.main.burrow.near',
    tokenContract: 'wrap.near',
    decimals: 24
  };
  const RHEA_X = {
    id: 'rhea_xrhea',
    chain: 'near',
    isTokenStake: true,
    contract: 'xtoken.rhealab.near',
    tokenContract: 'token.rhealab.near',
    decimals: 18
  };
  const NATIVE = { id: 'metapool_stnear', chain: 'near', contract: 'meta-pool.near', decimals: 24 };

  it('wrap-supply：存储押金 → near_deposit(差额) → ft_transfer_call', async () => {
    const order = [];
    const txHash = await executeNearStakeSession({
      pool: BURROW_POOL,
      amount: 2,
      ports: {
        readChainBalance: () => 5,
        readWrappedRaw: async () => 0n,
        ensureStorage: async (step) => order.push(`storage:${step.tokenContract}:${step.depositYocto}`),
        nearCall: async (call) => { order.push(`${call.receiverId}:${call.methodName}:${call.depositYocto}`); return `tx_${order.length}`; }
      }
    });
    expect(order).toEqual([
      `storage:wrap.near:${NEAR_STAKE_STORAGE_DEPOSIT.LOCK_STAKE}`,
      'wrap.near:near_deposit:2000000000000000000000000',
      `storage:contract.main.burrow.near:${NEAR_STAKE_STORAGE_DEPOSIT.SUPPLY}`,
      'wrap.near:ft_transfer_call:1'
    ]);
    expect(txHash).toBe('tx_4');
  });

  it('wrap 余额已足够时跳过 near_deposit，只补 supply 存储押金', async () => {
    const calls = [];
    await executeNearStakeSession({
      pool: BURROW_POOL,
      amount: 2,
      ports: {
        readChainBalance: () => 5,
        readWrappedRaw: async () => 5000000000000000000000000n,
        ensureStorage: async () => {},
        nearCall: async (call) => { calls.push(call.methodName); return 'tx'; }
      }
    });
    expect(calls).toEqual(['ft_transfer_call']);
  });

  it('token-stake：rhea_xrhea 只发 ft_transfer_call（0.00125 NEAR 存储押金走 ensureStorage）', async () => {
    const storage = [];
    const calls = [];
    await executeNearStakeSession({
      pool: RHEA_X,
      amount: 10,
      ports: {
        readChainBalance: () => 5,
        ensureStorage: async (step) => storage.push(step),
        nearCall: async (call) => { calls.push(call); return 'tx_x'; }
      }
    });
    expect(storage).toEqual([{ tokenContract: 'xtoken.rhealab.near', depositYocto: '1250000000000000000000' }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ receiverId: 'token.rhealab.near', methodName: 'ft_transfer_call', gas: '80000000000000' });
    expect(JSON.parse(calls[0].argsJson)).toEqual({ receiver_id: 'xtoken.rhealab.near', amount: '10000000000000000000', msg: '' });
  });

  it('原生质押：deposit_and_stake 带 2 NEAR 的 yocto 值', async () => {
    const calls = [];
    await executeNearStakeSession({
      pool: NATIVE,
      amount: 2,
      ports: { readChainBalance: () => 5, nearCall: async (call) => { calls.push(call); return 'tx_native'; } }
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      receiverId: 'meta-pool.near',
      methodName: 'deposit_and_stake',
      depositYocto: '2000000000000000000000000'
    });
  });

  it('Gas 低于分支下限时拒绝且零调用（0.03 NEAR → 需 0.12）', async () => {
    const calls = [];
    await expect(executeNearStakeSession({
      pool: BURROW_POOL,
      amount: 2,
      ports: {
        readChainBalance: () => 0.03,
        readWrappedRaw: async () => 0n,
        ensureStorage: async () => { calls.push('storage'); },
        nearCall: async () => { calls.push('call'); return 'tx'; },
        translate: (zh) => zh
      }
    })).rejects.toMatchObject({ code: 'NEAR_STAKE_GAS_INSUFFICIENT' });
    expect(calls).toEqual([]);
  });

  it('toRawStakeUnits 已知答案：24 位 2 NEAR / 18 位 10 / 非法为 0', () => {
    expect(toRawStakeUnits(2, 24)).toBe('2000000000000000000000000');
    expect(toRawStakeUnits('10', 18)).toBe('10000000000000000000');
    expect(toRawStakeUnits('0.0001', 6)).toBe('100');
    expect(toRawStakeUnits(0, 24)).toBe('0');
    expect(toRawStakeUnits('abc', 24)).toBe('0');
    expect(toRawStakeUnits('-1', 24)).toBe('0');
  });
});

describe('验证人 unstake/withdraw 动作', () => {
  const PLAN = {
    validatorId: 'astro-stakers.poolv1.near',
    steps: [{
      kind: 'nearCall',
      receiverId: 'astro-stakers.poolv1.near',
      methodName: 'unstake_all',
      argsJson: '{}',
      gas: '80000000000000',
      depositYocto: '0'
    }]
  };

  it('按 Domain 计划广播并给出 explorer 链接', async () => {
    const signCall = vi.fn(async (call) => (call.methodName === 'unstake_all' ? 'tx_unstake' : ''));
    const res = await runValidatorAction({
      plan: PLAN,
      accountId: ACCOUNT,
      publicKeyStr: 'ed25519:pub',
      privateKeyStr: 'ed25519:priv',
      signCall
    });
    expect(res).toEqual({
      txHash: 'tx_unstake',
      explorerUrl: 'https://nearblocks.io/txns/tx_unstake',
      validatorId: 'astro-stakers.poolv1.near'
    });
    expect(signCall.mock.calls[0][0]).toMatchObject({
      accountId: ACCOUNT,
      receiverId: 'astro-stakers.poolv1.near',
      methodName: 'unstake_all',
      gas: '80000000000000',
      depositYocto: '0'
    });
  });

  it('缺步骤 / 缺签名能力 / 返回空 txHash 一律拒绝（不伪造成功）', async () => {
    const base = { accountId: ACCOUNT, publicKeyStr: 'p', privateKeyStr: 'k', signCall: async () => 'tx' };
    await expect(runValidatorAction({ ...base, plan: { steps: [] } }))
      .rejects.toMatchObject({ code: 'NEAR_VALIDATOR_STEP_REQUIRED' });
    await expect(runValidatorAction({ ...base, plan: PLAN, signCall: null }))
      .rejects.toMatchObject({ code: 'NEAR_SIGN_CALL_REQUIRED' });
    await expect(runValidatorAction({ ...base, plan: PLAN, signCall: async () => '' }))
      .rejects.toMatchObject({ code: 'NEAR_TX_HASH_MISSING' });
  });
});

describe('浏览器桥接：nearKeys 命名空间转发同一份 Chains 实现', () => {
  it('keys.mjs 转发的存储/质押函数与各自模块是同一引用', () => {
    expect(nearKeysChains.sendStorageUnregister).toBe(sendStorageUnregister);
    expect(nearKeysChains.ensureStorageDeposit).toBe(ensureStorageDeposit);
    expect(nearKeysChains.executeNearStakeSession).toBe(executeNearStakeSession);
    expect(nearKeysChains.runValidatorAction).toBe(runValidatorAction);
  });

  it('nearKeys 宿主静态解析与导出暴露质押会话与注销能力', async () => {
    const { createNearContractsHost } = await import('../../src/chains/near/contracts-host.mjs');
    const nearHost = createNearContractsHost({
      rt: {
        getInfra: () => ({}),
        V1_SIGNER_CONTRACT: 'v1.signer',
        NEAR_EXPLORER_TX: 'https://nearblocks.io/txns/',
        getNearRpcPool: () => ({}),
        translateInfraRequestError: (e) => e,
        getCryptoEngine: () => ({}),
        t: (_z, e) => e,
        toBaseUnits: () => '0',
        fromBaseUnits: () => '0',
        base64ToBytes: () => new Uint8Array(),
        fetchJsonWithTimeout: async () => ({}),
        fetchFastNearAccountFt: async () => ({}),
        ensureWalletSigningKeysAsync: async (w) => w,
        resolveWalletChainBalance: () => 0,
        validateSufficientChainBalance: () => {},
        api: {}
      }
    }, {});
    const resolved = nearHost.requireNearKeysChains('probe');
    expect(resolved).toBe(nearKeysChains);
    expect(typeof resolved.executeNearStakeSession).toBe('function');
    expect(typeof resolved.sendStorageUnregister).toBe('function');
    expect(typeof resolved.ensureStorageDeposit).toBe('function');
  });
});
